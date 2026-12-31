// 小红书服装店图库模块：服务器真实 Edge 浏览器抓小红书衣服封面与原图，落盘缓存到伴侣 data 目录。
// Optional test module: run a real Chrome/Edge on the server to fetch Xiaohongshu note detail + comments.
// Zero third-party deps (uses Node 22 global WebSocket + fetch). CDP bound to 127.0.0.1 only.
// Routes are mounted by SillyTavern under /api/plugins/st-iphonie-companion/xhs-comments and protected by ST Basic Auth.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';

const CDP_PORT = 9333;
const CDP_BASE = `http://127.0.0.1:${CDP_PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function findBrowserExe() {
  const pf = process.env['ProgramFiles'] || 'C:\\Program Files';
  const pfx86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const candidates = [
    path.join(pf, 'Google\\Chrome\\Application\\chrome.exe'),
    path.join(pfx86, 'Google\\Chrome\\Application\\chrome.exe'),
    path.join(pf, 'Microsoft\\Edge\\Application\\msedge.exe'),
    path.join(pfx86, 'Microsoft\\Edge\\Application\\msedge.exe'),
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  for (const p of [...new Set(candidates)]) {
    try { if (fs.existsSync(p)) return p; } catch {}
  }
  try {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', "(Get-ItemProperty -Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe' -ErrorAction SilentlyContinue).Path"], { timeout: 5000, windowsHide: true }).toString().trim();
    if (out && fs.existsSync(out)) return out;
  } catch {}
  return '';
}

async function cdpHttp(p, method = 'GET') {
  const res = await fetch(CDP_BASE + p, { method, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`CDP HTTP ${p} -> ${res.status}`);
  return res.json();
}

async function isCdpAlive() {
  try { await cdpHttp('/json/version'); return true; } catch { return false; }
}

class CdpSession {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', () => resolve());
      this.ws.addEventListener('error', e => reject(new Error('CDP WebSocket error: ' + (e.message || 'unknown'))));
    });
    this.ws.addEventListener('message', ev => {
      let msg;
      try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data)); } catch { return; }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || 'CDP error'));
        else resolve(msg.result);
      } else if (msg.method) {
        const arr = this.listeners.get(msg.method);
        if (arr) for (const fn of arr) { try { fn(msg.params); } catch {} }
      }
    });
  }
  send(method, params = {}, timeoutMs = 30000) {
    return this.ready.then(() => new Promise((resolve, reject) => {
      const id = ++this.id;
      const timer = setTimeout(() => {
        if (this.pending.has(id)) { this.pending.delete(id); reject(new Error('CDP timeout: ' + method)); }
      }, timeoutMs);
      this.pending.set(id, {
        resolve: v => { clearTimeout(timer); resolve(v); },
        reject: e => { clearTimeout(timer); reject(e); },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    }));
  }
  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }
  async evaluate(expression) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, 30000);
    if (r.exceptionDetails) throw new Error('页面脚本异常: ' + JSON.stringify(r.exceptionDetails).slice(0, 400));
    return r.result?.value;
  }
  close() { try { this.ws.close(); } catch {} }
}

export async function registerXhsCommentsModule(router, ctx) {
  const profileDir = path.resolve(ctx.pluginRoot, '..', '..', 'data', 'xhs-browser-profile');
  const workDir = path.join(ctx.pluginRoot, 'data', 'xhs-test');
  fs.mkdirSync(profileDir, { recursive: true });
  fs.mkdirSync(workDir, { recursive: true });

  let lastChild = null;

  async function getPageWsUrl(createIfMissing = true) {
    const list = await cdpHttp('/json/list');
    const pages = list.filter(t => t.type === 'page');
    let target = pages.find(t => /xiaohongshu\.com/.test(t.url || '')) || pages[0];
    if (!target && createIfMissing) {
      try { target = await cdpHttp('/json/new?about:blank', 'PUT'); } catch { target = await cdpHttp('/json/new?about:blank'); }
    }
    if (!target) throw new Error('没有可用的浏览器标签页');
    return { target, pages };
  }

  async function closeExtraPages() {
    try {
      const list = await cdpHttp('/json/list');
      const pages = list.filter(t => t.type === 'page');
      const xhs = pages.find(t => /xiaohongshu\.com/.test(t.url || '')) || pages[0];
      for (const p of pages) {
        if (xhs && p.id !== xhs.id) {
          try { await cdpHttp('/json/close/' + p.id); } catch {}
        }
      }
      return xhs;
    } catch { return null; }
  }

  async function connectPage(preferUrl) {
    const { target } = await getPageWsUrl(true);
    const cdp = new CdpSession(target.webSocketDebuggerUrl);
    await cdp.ready;
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
    // Remove Headless marker from UA and navigator.webdriver so XHS treats it like normal desktop Chrome/Edge
    const ua = await cdp.evaluate('navigator.userAgent').catch(() => '');
    if (ua) {
      const cleanUa = ua.replace(/HeadlessChrome/g, 'Chrome');
      await cdp.send('Network.setUserAgentOverride', { userAgent: cleanUa, acceptLanguage: 'zh-CN,zh;q=0.9', platform: 'Win32' }).catch(() => {});
    }
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: 'Object.defineProperty(navigator,"webdriver",{get:function(){return undefined}});window.chrome=window.chrome||{runtime:{}};',
    }).catch(() => {});
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 960, deviceScaleFactor: 1, mobile: false }).catch(() => {});
    return cdp;
  }

  async function checkLogin(cdp) {
    try {
      const r = await cdp.send('Network.getCookies', { urls: ['https://www.xiaohongshu.com', 'https://xiaohongshu.com'] });
      const cookies = r.cookies || [];
      const ws = cookies.find(c => c.name === 'web_session' && c.value);
      return { loggedIn: Boolean(ws), cookieNames: cookies.map(c => c.name) };
    } catch (e) { return { loggedIn: false, error: String(e.message || e) }; }
  }

  async function startBrowserIfNeeded() {
    if (await isCdpAlive()) {
      await closeExtraPages();
      return { started: false, alreadyRunning: true };
    }
    const exe = findBrowserExe();
    if (!exe) throw new Error('服务器上没找到 Chrome 或 Edge 浏览器');
    fs.mkdirSync(profileDir, { recursive: true });
    const args = [
      `--remote-debugging-port=${CDP_PORT}`,
      '--remote-debugging-address=127.0.0.1',
      '--remote-allow-origins=*',
      `--user-data-dir=${profileDir}`,
      '--headless=new',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-blink-features=AutomationControlled',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      '--disable-gpu',
      '--window-size=1280,960',
      '--lang=zh-CN',
      'about:blank',
    ];
    const child = spawn(exe, args, { stdio: 'ignore', windowsHide: true, detached: true });
    child.unref();
    lastChild = child;
    for (let i = 0; i < 30; i++) {
      await sleep(500);
      if (await isCdpAlive()) return { started: true, alreadyRunning: false, pid: child.pid, exe };
    }
    throw new Error('浏览器启动超时（15 秒内 9333 调试端口未就绪）');
  }

  // ---------- Routes ----------
  router.get('/status', async ({ json }) => {
    const exe = findBrowserExe();
    const alive = await isCdpAlive();
    const out = {
      ok: true,
      browserExe: exe || null,
      browserFound: Boolean(exe),
      cdpAlive: alive,
      freeMemGB: +(os.freemem() / 1073741824).toFixed(2),
      profileDir,
    };
    if (alive) {
      try {
        const { pages } = await getPageWsUrl(false);
        out.tabs = pages.map(p => ({ id: p.id, url: p.url, title: p.title }));
        const cdp = await connectPage();
        try { out.login = await checkLogin(cdp); } finally { cdp.close(); }
      } catch (e) { out.statusError = String(e.message || e); }
    }
    json(out);
  });

  router.post('/start', async ({ readJson, json }) => {
    const body = await readJson(65536).catch(() => ({}));
    const info = await startBrowserIfNeeded();
    const cdp = await connectPage();
    try {
      const url = body.url || 'https://www.xiaohongshu.com';
      const loaded = new Promise(resolve => {
        const t = setTimeout(resolve, 15000);
        cdp.on('Page.loadEventFired', () => { clearTimeout(t); resolve(); });
      });
      await cdp.send('Page.navigate', { url });
      await loaded;
      await sleep(2500);
      const state = await cdp.evaluate('({url: location.href, title: document.title, bodyText: (document.body?.innerText||"").slice(0,200)})');
      const login = await checkLogin(cdp);
      json({ ok: true, ...info, ...state, login });
    } finally { cdp.close(); }
  });

  router.get('/shot', async ({ query, json }) => {
    const cdp = await connectPage();
    try {
      const wantUrl = query?.nav ? String(query.nav) : null;
      if (wantUrl) {
        const loaded = new Promise(resolve => {
          const t = setTimeout(resolve, 15000);
          cdp.on('Page.loadEventFired', () => { clearTimeout(t); resolve(); });
        });
        await cdp.send('Page.navigate', { url: wantUrl });
        await loaded;
        await sleep(3000);
      }
      const clipMode = query?.full === '1' ? null : await cdp.evaluate(`(() => {
        const sels = ['.login-container', '.login-modal', '[class*="login-box"]', '[class*="login-modal"]', 'canvas', 'img[src^="data:image"]'];
        for (const s of sels) {
          const el = document.querySelector(s);
          if (el) { const r = el.getBoundingClientRect(); if (r.width > 80 && r.height > 80) return { x: Math.max(0, r.x - 30), y: Math.max(0, r.y - 30), width: Math.min(1280, r.width + 60), height: Math.min(960, r.height + 60) }; }
        }
        return null;
      })()`);
      const params = { format: 'png', captureBeyondViewport: true };
      if (clipMode) params.clip = { ...clipMode, scale: 1 };
      const shot = await cdp.send('Page.captureScreenshot', params, 30000);
      const file = path.join(workDir, `shot-${Date.now()}.png`);
      fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
      const state = await cdp.evaluate('({url: location.href, title: document.title, text: (document.body?.innerText||"").slice(0,160)})').catch(() => ({}));
      const login = await checkLogin(cdp);
      json({ ok: true, base64: 'data:image/png;base64,' + shot.data, savedTo: file, ...state, login });
    } finally { cdp.close(); }
  });

  router.post('/login-check', async ({ json }) => {
    if (!(await isCdpAlive())) return json({ ok: false, error: '浏览器还没启动' }, 400);
    const cdp = await connectPage();
    try {
      const login = await checkLogin(cdp);
      const state = await cdp.evaluate('({url: location.href, title: document.title, hasLoginBtn: !!document.querySelector(".login-btn"), nick: (document.querySelector(".user-info .user-name, .reds-dropdown .user-name, .user-name, .nickname")?.innerText || "").trim().slice(0,40), initialLoggedIn: window.__INITIAL_STATE__?.user?.loggedIn ?? null})').catch(() => ({}));
      json({ ok: true, ...login, ...state });
    } finally { cdp.close(); }
  });

  router.post('/search', async ({ readJson, json }) => {
    const body = await readJson(65536).catch(() => ({}));
    const keyword = String(body.keyword || '穿搭').slice(0, 60);
    const limit = Math.min(10, Math.max(1, Number(body.limit) || 6));
    await startBrowserIfNeeded();
    const cdp = await connectPage();
    try {
      const url = `https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(keyword)}&source=web_search_result_notes`;
      await cdp.send('Page.navigate', { url });
      await sleep(6500);
      const items = await cdp.evaluate(`(() => {
        const out = []; const seen = new Set();
        for (const a of document.querySelectorAll('a[href*="xsec_token"]')) {
          try {
            const u = new URL(a.href, location.origin);
            const m = u.pathname.match(/(?:explore|search_result)[/]([0-9a-f]{24})/i);
            if (!m || seen.has(m[1])) continue;
            seen.add(m[1]);
            const card = a.closest('section') || a.closest('.note-item') || a.parentElement;
            const titleEl = card ? card.querySelector('.title, span') : null;
            out.push({ id: m[1], url: u.origin + u.pathname + '?xsec_token=' + encodeURIComponent(u.searchParams.get('xsec_token') || '') + '&xsec_source=pc_search', title: (titleEl?.innerText || a.innerText || '').trim().slice(0, 60) });
          } catch (e) {}
        }
        return out;
      })()`);
      const state = await cdp.evaluate('({url: location.href, text: (document.body?.innerText||"").slice(0,180)})');
      const login = await checkLogin(cdp);
      json({ ok: true, keyword, count: items.length, items: items.slice(0, limit), state, login });
    } finally { cdp.close(); }
  });

  router.post('/scrape', async ({ readJson, json }) => {
    const body = await readJson(262144).catch(() => ({}));
    const urls = Array.isArray(body.urls) ? body.urls.map(u => String(u || '').trim()).filter(Boolean).slice(0, 5) : [];
    if (!urls.length) return json({ ok: false, error: '请提供 urls 数组（最多 5 条）' }, 400);
    const maxRounds = Math.min(40, Math.max(2, Number(body.rounds) || 14));
    await startBrowserIfNeeded();
    await closeExtraPages();
    const results = [];

    for (const inputUrl of urls) {
      const t0 = Date.now();
      const cdp = await connectPage();
      try {
        const loaded = new Promise(resolve => {
          const t = setTimeout(resolve, 15000);
          cdp.on('Page.loadEventFired', () => { clearTimeout(t); resolve(); });
        });
        await cdp.send('Page.navigate', { url: inputUrl });
        await loaded;
        await sleep(3800);

        const scraped = await cdp.evaluate(`(async () => {
          const sleep = ms => new Promise(r => setTimeout(r, ms));
          const cap = [];
          const of = window.fetch;
          window.fetch = async function(...args) {
            const res = await of.apply(this, args);
            try {
              const u = (typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url)) || '';
              if (u.indexOf('/comment/') >= 0) {
                res.clone().json().then(j => cap.push({ url: u.split('?')[0], code: j.code, msg: j.msg || '', data: j.data })).catch(() => {});
              }
            } catch (e) {}
            return res;
          };
          const oo = XMLHttpRequest.prototype.open;
          XMLHttpRequest.prototype.open = function(m, u, ...rest) {
            if (u && String(u).indexOf('/comment/') >= 0) {
              this.addEventListener('load', () => {
                try { const j = JSON.parse(this.responseText); cap.push({ url: String(u).split('?')[0], code: j.code, msg: j.msg || '', data: j.data }); } catch (e) {}
              });
            }
            return oo.call(this, m, u, ...rest);
          };

          const map = window.__INITIAL_STATE__?.note?.noteDetailMap || {};
          const pathM = location.pathname.match(/([0-9a-f]{24})/i);
          const entry = (pathM && map[pathM[1]]) || Object.values(map)[0] || {};
          const n = entry.note || {};
          const ii = n.interactInfo || {};
          const initialList = entry.comments?.list || [];
          const targetCount = Number(String(ii.commentCount || '').replace(/[^0-9]/g, '')) || 0;

          const sc = document.querySelector('.note-scroller') || document.querySelector('.interaction-container') || document.scrollingElement;
          let stagnant = 0, lastTotal = initialList.length;
          for (let r = 0; r < ${maxRounds}; r++) {
            if (sc) {
              sc.scrollTop = sc.scrollHeight * 0.7;
              sc.dispatchEvent(new Event('scroll', { bubbles: true }));
              await sleep(250);
              sc.scrollTop = sc.scrollHeight + 3000;
              sc.dispatchEvent(new Event('scroll', { bubbles: true }));
            }
            const moreBtns = Array.from(document.querySelectorAll('.show-more')).filter(b => (b.innerText || '').indexOf('展开') >= 0).slice(0, 6);
            for (const b of moreBtns) { try { b.click(); } catch (e) {} }
            await sleep(1100);
            const curDom = document.querySelectorAll('.parent-comment').length;
            if (targetCount > 0 && curDom >= targetCount && r >= 3 && moreBtns.length === 0) break;
            if (curDom <= lastTotal) stagnant++; else stagnant = 0;
            lastTotal = Math.max(lastTotal, curDom);
            if (stagnant >= 5 && targetCount === 0) break;
            if (stagnant >= 8) break;
          }
          await sleep(1500);

          const cleanImg = s => String(s || '').replace('http://', 'https://');
          const getUser = c => c.user_info || c.userInfo || {};
          const getSubs = c => c.sub_comments || c.subComments || [];
          const mainMap = new Map();
          const pushMain = c => {
            if (!c || !c.id) return;
            const u = getUser(c);
            const prev = mainMap.get(c.id) || { id: c.id, name: u.nickname || u.nickName || '', avatar: cleanImg(u.image || u.avatar), content: c.content || '', likes: Number(c.like_count ?? c.likeCount ?? 0) || 0, ip: c.ip_location || c.ipLocation || '', at: Number(c.create_time ?? c.createTime ?? 0) || 0, pictures: [], isAuthor: (c.show_tags || []).indexOf('is_author') >= 0, _subs: new Map() };
            if (Array.isArray(c.pictures) && c.pictures.length) prev.pictures = c.pictures;
            for (const s of getSubs(c)) if (s && s.id) prev._subs.set(s.id, s);
            mainMap.set(c.id, prev);
          };
          for (const c of initialList) pushMain(c);

          let mainApiPages = 0, subApiPages = 0, apiCodeErr = '';
          for (const x of cap) {
            if (x.code !== 0) { if (!apiCodeErr) apiCodeErr = x.code + ':' + x.msg; continue; }
            const arr = x.data?.comments || [];
            if (x.url.indexOf('comment/sub/page') >= 0) {
              subApiPages++;
              for (const s of arr) {
                // find owning main via target chain (checked later); temporarily store in global pool
                if (s && s.id) mainMap.get('__orphan_pool__')?.set?.(s.id, s);
              }
            } else {
              mainApiPages++;
              for (const c of arr) pushMain(c);
            }
          }
          // Collect all subs (embedded + standalone sub/page) into global sub pool then attach by target chain
          const subPool = new Map();
          for (const [k, v] of mainMap) for (const [sid, s] of v._subs) subPool.set(sid, s);
          for (const x of cap) {
            if (x.code === 0 && x.url.indexOf('comment/sub/page') >= 0) {
              for (const s of (x.data?.comments || [])) if (s && s.id) subPool.set(s.id, s);
            }
          }
          const allById = new Map();
          for (const [k, v] of mainMap) allById.set(k, v);
          for (const [k, v] of subPool) allById.set(k, v);

          const fmtSub = (s, replyToName) => {
            const u = getUser(s);
            return { id: s.id || '', name: u.nickname || u.nickName || '', avatar: cleanImg(u.image || u.avatar), content: s.content || '', likes: Number(s.like_count ?? s.likeCount ?? 0) || 0, ip: s.ip_location || s.ipLocation || '', at: Number(s.create_time ?? s.createTime ?? 0) || 0, pictures: Array.isArray(s.pictures) ? s.pictures.map(pickPic).filter(Boolean) : [], replyTo: replyToName || '' };
          };
          const pickPic = p => {
            if (!p) return null;
            if (typeof p === 'string') return cleanImg(p);
            return cleanImg(p.url_default || p.urlDefault || p.url || (Array.isArray(p.info_list) && (p.info_list.find(i => i.image_scene === 'WB_DFT') || p.info_list[0])?.url) || (Array.isArray(p.infoList) && p.infoList[0]?.url) || '');
          };
          const rootOf = (s) => {
            let cur = s, hops = 0;
            while (cur && hops < 12) {
              const tid = cur.target_comment?.id || cur.targetComment?.id || '';
              if (!tid || mainMap.has(tid)) return tid || '';
              cur = subPool.get(tid) || null;
              hops++;
            }
            return '';
          };
          const out = [];
          for (const [id, m] of mainMap) {
            if (String(id).startsWith('__')) continue;
            const subs = [];
            for (const [sid, s] of subPool) {
              const root = rootOf(s);
              const directMain = s.target_comment?.id && mainMap.has(s.target_comment.id) ? s.target_comment.id : '';
              if (root === id || (!root && directMain === id)) {
                const tc = s.target_comment || s.targetComment || {};
                const tu = tc.user_info || tc.userInfo || {};
                subs.push(fmtSub(s, directMain ? '' : (tu.nickname || '')));
              }
            }
            subs.sort((a, b) => (a.at || 0) - (b.at || 0));
            out.push({ id: m.id, name: m.name, avatar: m.avatar, content: m.content, likes: m.likes, ip: m.ip, at: m.at, pictures: (m.pictures || []).map(pickPic).filter(Boolean), isAuthor: m.isAuthor, sub: subs });
          }
          out.sort((a, b) => (b.likes - a.likes) || (b.at - a.at));
          const bodyText = document.body?.innerText || '';
          return {
            state: {
              finalUrl: location.href, title: n.title || document.title || '', desc: (n.desc || '').slice(0, 400),
              images: (n.imageList || []).map(im => cleanImg(im.urlDefault || im.urlPre || im.infoList?.[0]?.url || '')).filter(Boolean),
              author: n.user?.nickname || '', liked: ii.likedCount ?? '', commentCount: ii.commentCount ?? '',
              hasCaptcha: Boolean(document.querySelector('#captcha')) || /安全验证|滑块/.test(bodyText.slice(0, 500)),
              bodyHead: bodyText.slice(0, 120),
            },
            mainApiPages, subApiPages, apiCodeErr,
            comments: out,
          };
        })()`);

        const cmts = scraped?.comments || [];
        const subTotal = cmts.reduce((n, c) => n + c.sub.length, 0);
        const picCount = cmts.filter(c => c.pictures.length).length + cmts.reduce((n, c) => n + c.sub.filter(s => s.pictures.length).length, 0);
        results.push({
          inputUrl, ok: true, ms: Date.now() - t0, ...scraped.state,
          mainApiPages: scraped.mainApiPages, subApiPages: scraped.subApiPages, apiCodeErr: scraped.apiCodeErr,
          totalMain: cmts.length, totalSub: subTotal, totalAll: cmts.length + subTotal, withPictures: picCount,
          comments: cmts.slice(0, 60),
        });
      } catch (e) {
        results.push({ inputUrl, ok: false, ms: Date.now() - t0, error: String(e.message || e) });
      } finally {
        cdp.close();
      }
      await sleep(4000); // polite pacing to reduce risk-control triggers
    }

    const file = path.join(workDir, `scrape-${Date.now()}.json`);
    try { fs.writeFileSync(file, JSON.stringify(results, null, 2)); } catch {}
    json({ ok: true, results, savedTo: file });
  });

  router.post('/eval', async ({ readJson, json }) => {
    const body = await readJson(65536).catch(() => ({}));
    const expr = String(body.expr || 'location.href');
    const cdp = await connectPage();
    try {
      const val = await cdp.evaluate(expr);
      json({ ok: true, value: val });
    } catch (e) {
      json({ ok: false, error: String(e.message || e) });
    } finally { cdp.close(); }
  });

  router.post('/nav', async ({ readJson, json }) => {
    const body = await readJson(65536).catch(() => ({}));
    const url = String(body.url || 'https://www.xiaohongshu.com/explore');
    await startBrowserIfNeeded();
    await closeExtraPages();
    const cdp = await connectPage();
    const apiLogs = [];
    cdp.on('Network.responseReceived', async p => {
      const u = p.response?.url || '';
      if (u.includes('/api/sns/web/v1/login') || u.includes('qrcode') || u.includes('login')) {
        try {
          const r = await cdp.send('Network.getResponseBody', { requestId: p.requestId }, 6000);
          apiLogs.push({ url: u.split('?')[0], status: p.response.status, body: r.body.slice(0, 600) });
        } catch {}
      }
    });
    try {
      await cdp.send('Network.enable');
      await cdp.send('Page.navigate', { url });
      await sleep(Number(body.waitMs) || 5000);
      json({ ok: true, url: await cdp.evaluate('location.href'), title: await cdp.evaluate('document.title'), text: await cdp.evaluate('(document.body?.innerText||"").slice(0,300)'), apiLogs });
    } finally { cdp.close(); }
  });

  router.post('/watch-qr', async ({ readJson, json }) => {
    const body = await readJson(65536).catch(() => ({}));
    const secs = Math.min(120, Number(body.seconds) || 60);
    await startBrowserIfNeeded();
    await closeExtraPages();
    const cdp = await connectPage();
    const events = [];
    cdp.on('Network.responseReceived', async p => {
      const u = p.response?.url || '';
      if (/qrcode|login|passport|user\/me|selfinfo/i.test(u)) {
        let bodyTxt = '';
        try {
          const r = await cdp.send('Network.getResponseBody', { requestId: p.requestId }, 6000);
          bodyTxt = r.body.slice(0, 800);
        } catch {}
        events.push({ t: Date.now(), url: u.split('?')[0], status: p.response.status, body: bodyTxt });
      }
    });
    try {
      await cdp.send('Network.enable');
      const t0 = Date.now();
      let finalDom = null;
      while (Date.now() - t0 < secs * 1000) {
        await sleep(2000);
        try {
          const st = await cdp.evaluate(`(() => {
            const redBtns = Array.from(document.querySelectorAll('.side-bar *')).filter(e => e.children.length === 0 && e.innerText && e.innerText.trim() === '登录').length;
            const modalTxt = (document.querySelector('.login-container')?.innerText || '').slice(0, 120).replace(/\\n+/g, ' | ');
            let lv = null; try { const l = window.__INITIAL_STATE__.user.loggedIn; lv = (l && typeof l === 'object') ? (l.value ?? l._value) : l; } catch(e) {}
            return { redLoginBtns: redBtns, lv: lv, modalTxt };
          })()`);
          finalDom = st;
          if (st.redLoginBtns === 0 && st.lv !== false) break;
        } catch {}
      }
      const cookies = await cdp.send('Network.getCookies', { urls: ['https://www.xiaohongshu.com'] });
      json({ ok: true, finalDom, cookies: (cookies.cookies || []).map(c => ({ name: c.name, valueHead: String(c.value || '').slice(0, 24), domain: c.domain })), events: events.slice(-40) });
    } finally { cdp.close(); }
  });

  router.post('/adopt-user-session', async ({ json }) => {
    try {
      // 1) Close previous test browser on CDP_PORT FIRST so it doesn't lock destination files
      if (await isCdpAlive()) {
        try {
          const v = await cdpHttp('/json/version');
          const b = new CdpSession(v.webSocketDebuggerUrl);
          await b.ready; await b.send('Browser.close').catch(() => {}); b.close();
        } catch {}
        for (let i = 0; i < 20; i++) { await sleep(500); if (!(await isCdpAlive())) break; }
        await sleep(1500);
      }

      const dstUserData = 'C:\\SillyTavern\\data\\xhs-user-profile-' + Date.now();
      const vssLines = [
        '$ErrorActionPreference = "Stop"',
        '$r = Invoke-CimMethod -ClassName Win32_ShadowCopy -MethodName Create -Arguments @{ Volume = "C:\\"; Context = "ClientAccessible" }',
        '$sh = Get-CimInstance Win32_ShadowCopy | Where-Object { $_.ID -eq $r.ShadowID }',
        '$dev = $sh.DeviceObject + "\\"',
        '$link = "C:\\SillyTavern\\data\\vss_snap"',
        'if (Test-Path $link) { cmd /c rmdir $link }',
        'cmd /c mklink /d $link "$dev" | Out-Null',
        '$srcBase = Join-Path $link "Users\\Administrator\\AppData\\Local\\Microsoft\\Edge\\User Data"',
        '$dst = "' + dstUserData.replace(/\\/g, '\\\\') + '"',
        'New-Item -ItemType Directory -Force -Path (Join-Path $dst "Default\\Network") | Out-Null',
        'Copy-Item (Join-Path $srcBase "Local State") (Join-Path $dst "Local State") -Force',
        'Copy-Item (Join-Path $srcBase "Default\\Network\\Cookies") (Join-Path $dst "Default\\Network\\Cookies") -Force',
        'cmd /c rmdir $link',
        '$sh | Remove-CimInstance',
        'Write-Output "VSS_COPY_OK"',
      ];
      const vssPs = vssLines.join('\r\n');
      const vssFile = path.join(workDir, 'vss-copy-' + Date.now() + '.ps1');
      fs.writeFileSync(vssFile, vssPs, 'utf8');
      fs.mkdirSync(path.join(dstUserData, 'Default', 'Network'), { recursive: true });
      execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', vssFile], { timeout: 45000, windowsHide: true });
      const copied = ['VSS:Local State', 'VSS:Cookies'];


      const exe = findBrowserExe();
      const args = [
        `--remote-debugging-port=${CDP_PORT}`,
        '--remote-debugging-address=127.0.0.1',
        '--remote-allow-origins=*',
        `--user-data-dir=${dstUserData}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-blink-features=AutomationControlled',
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows',
        '--disable-gpu',
        '--window-size=1280,960',
        '--lang=zh-CN',
        'https://www.xiaohongshu.com/explore',
      ];
      const child = spawn(exe, args, { stdio: 'ignore', windowsHide: false, detached: true });
      child.unref();
      lastChild = child;
      let alive = false;
      for (let i = 0; i < 40; i++) {
        await sleep(500);
        if (await isCdpAlive()) { alive = true; break; }
      }
      if (!alive) return json({ ok: false, error: '复制配置后启动有头 Edge 超时（调试端口未就绪）', copied }, 500);
      await sleep(6000);
      const cdp = await connectPage();
      try {
        const st = await cdp.evaluate(`(() => {
          const redBtns = Array.from(document.querySelectorAll('.side-bar *')).filter(e => e.children.length === 0 && e.innerText && e.innerText.trim() === '登录').length;
          let lv = null; try { const l = window.__INITIAL_STATE__.user.loggedIn; lv = (l && typeof l === 'object') ? (l.value ?? l._value) : l; } catch(e) {}
          return { url: location.href, title: document.title, redBtns, lv, text: (document.body?.innerText||'').slice(0, 180) };
        })()`);
        json({ ok: true, copied, state: st });
      } finally { cdp.close(); }
    } catch (e) {
      json({ ok: false, error: String(e.message || e) }, 500);
    }
  });

  router.post('/dbcheck', async ({ json }) => {
    try {
      const psLines = [
        '$dst = "' + path.join('C:\\SillyTavern\\data', '') + '"',
        '$dirs = Get-ChildItem "C:\\SillyTavern\\data" -Directory -Filter "xhs-user-profile-*" | Sort-Object LastWriteTime -Descending | Select-Object -First 3',
        'foreach ($d in $dirs) {',
        '  $ck = Join-Path $d.FullName "Default\\Network\\Cookies"',
        '  if (Test-Path $ck) {',
        '    $bytes = [System.IO.File]::ReadAllBytes($ck)',
        '    $txt = [System.Text.Encoding]::ASCII.GetString($bytes)',
        '    $xhsCount = ([regex]::Matches($txt, "xiaohongshu")).Count',
        '    $wsCount = ([regex]::Matches($txt, "web_session")).Count',
        '    Write-Output ($d.Name + " size=" + $bytes.Length + " xhs=" + $xhsCount + " web_session=" + $wsCount)',
        '  } else { Write-Output ($d.Name + " NO_COOKIES_FILE") }',
        '}',
        '$ls = Get-ChildItem "C:\\SillyTavern\\data" -Directory -Filter "xhs-user-profile-*" | Sort-Object LastWriteTime -Descending | Select-Object -First 1',
        'if ($ls) { $lj = Get-Content (Join-Path $ls.FullName "Local State") -Raw | ConvertFrom-Json; Write-Output ("encrypted_key prefix=" + $lj.os_crypt.encrypted_key.Substring(0,30)) }',
      ];
      const f = path.join(workDir, 'dbcheck.ps1');
      fs.writeFileSync(f, psLines.join('\r\n'), 'utf8');
      const out = execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', f], { timeout: 15000, windowsHide: true }).toString();
      json({ ok: true, out });
    } catch (e) { json({ ok: false, error: String(e.message || e) }, 500); }
  });

  router.post('/test-profile-load', async ({ json }) => {
    const tag = String(Date.now());
    const dstUserData = 'C:\\SillyTavern\\data\\xhs-pfull-' + tag;
    try {
      // Close previous test browser on CDP_PORT first
      if (await isCdpAlive()) {
        try {
          const v = await cdpHttp('/json/version');
          const b = new CdpSession(v.webSocketDebuggerUrl);
          await b.ready; await b.send('Browser.close').catch(() => {}); b.close();
        } catch {}
        for (let i = 0; i < 20; i++) { await sleep(500); if (!(await isCdpAlive())) break; }
        await sleep(1200);
      }

      const linkPath = 'C:\\SillyTavern\\data\\vss_pfull_' + tag;
      const vssLines = [
        '$ErrorActionPreference = "Stop"',
        '$r = Invoke-CimMethod -ClassName Win32_ShadowCopy -MethodName Create -Arguments @{ Volume = "C:\\"; Context = "ClientAccessible" }',
        '$sh = Get-CimInstance Win32_ShadowCopy | Where-Object { $_.ID -eq $r.ShadowID }',
        '$dev = $sh.DeviceObject + "\\"',
        '$link = "' + linkPath.replace(/\\/g, '\\\\') + '"',
        'cmd /c mklink /d $link "$dev" | Out-Null',
        '$srcBase = Join-Path $link "Users\\Administrator\\AppData\\Local\\Microsoft\\Edge\\User Data"',
        '$dst = "' + dstUserData.replace(/\\/g, '\\\\') + '"',
        'New-Item -ItemType Directory -Force -Path (Join-Path $dst "Default") | Out-Null',
        'Copy-Item (Join-Path $srcBase "Local State") (Join-Path $dst "Local State") -Force',
        'foreach ($f in @("Preferences", "Secure Preferences", "Cookies", "Cookies-journal")) { $p = Join-Path $srcBase ("Default\\Network\\" + $f); if (-not (Test-Path $p)) { $p = Join-Path $srcBase ("Default\\" + $f) }; if (Test-Path $p) { $out = Join-Path $dst "Default\\Network\\"; if ($f -like "Pref*" -or $f -like "Sec*") { $out = Join-Path $dst "Default\\" }; New-Item -ItemType Directory -Force -Path $out | Out-Null; Copy-Item $p (Join-Path $out $f) -Force } }',
        'cmd /c rmdir $link',
        '$sh | Remove-CimInstance',
        'Write-Output "OK"',
      ];
      const vssFile = path.join(workDir, 'vss-pfull-' + tag + '.ps1');
      fs.writeFileSync(vssFile, vssLines.join('\r\n'), 'utf8');
      execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', vssFile], { timeout: 45000, windowsHide: true });

      // Inspect raw DB metadata (prefixes only, no values)
      const ckDb = path.join(dstUserData, 'Default', 'Network', 'Cookies');
      const metaJs = [
        'import { DatabaseSync } from "node:sqlite";',
        'const db = new DatabaseSync(process.argv[2]);',
        'const rows = db.prepare("SELECT host_key, name, length(value) as vl, length(encrypted_value) as el, CAST(substr(encrypted_value,1,3) AS TEXT) as hexp, hex(substr(encrypted_value,1,3)) as hx FROM cookies WHERE host_key LIKE ?").all("%xiaohongshu%");',
        'db.close();',
        'console.log(JSON.stringify(rows));',
      ].join('\n');
      const metaFile = path.join(workDir, 'meta-' + tag + '.mjs');
      fs.writeFileSync(metaFile, metaJs, 'utf8');
      const metaOut = execFileSync(process.execPath, ['--experimental-sqlite', '--no-warnings', metaFile, ckDb], { timeout: 20000, windowsHide: true }).toString().trim();

      // Launch headed Edge with this copied profile on about:blank (DO NOT visit XHS yet)
      const exe = findBrowserExe();
      const args = [
        `--remote-debugging-port=${CDP_PORT}`,
        '--remote-debugging-address=127.0.0.1',
        '--remote-allow-origins=*',
        `--user-data-dir=${dstUserData}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-blink-features=AutomationControlled',
        '--disable-gpu',
        '--window-size=1280,960',
        '--lang=zh-CN',
        'about:blank',
      ];
      const child = spawn(exe, args, { stdio: 'ignore', windowsHide: false, detached: true });
      child.unref();
      lastChild = child;
      for (let i = 0; i < 40; i++) { await sleep(500); if (await isCdpAlive()) break; }
      await sleep(3000);

      const cdp = await connectPage();
      try {
        await cdp.send('Network.enable');
        const before = await cdp.send('Network.getCookies', { urls: ['https://www.xiaohongshu.com'] });
        const summarize = list => (list.cookies || []).map(c => ({ name: c.name, len: String(c.value || '').length, domain: c.domain }));
        const beforeSummary = summarize(before);
        const beforeWs = (before.cookies || []).find(c => c.name === 'web_session');

        // Now visit XHS and check state + cookies after
        await cdp.send('Page.navigate', { url: 'https://www.xiaohongshu.com/explore' });
        await sleep(7000);
        const after = await cdp.send('Network.getCookies', { urls: ['https://www.xiaohongshu.com'] });
        const afterSummary = summarize(after);
        const afterWs = (after.cookies || []).find(c => c.name === 'web_session');
        const st = await cdp.evaluate(`(() => {
          const redBtns = Array.from(document.querySelectorAll('.side-bar *')).filter(e => e.children.length === 0 && e.innerText && e.innerText.trim() === '登录').length;
          let lv = null, nick = ''; try { const u = window.__INITIAL_STATE__.user; const l = u.loggedIn; lv = (l && typeof l === 'object') ? (l.value ?? l._value) : l; const ui = u.userInfo || {}; const o = ui.userInfo || ui; nick = o.nickname || o.nickName || ''; } catch(e) {}
          return { url: location.href, title: document.title, redBtns, lv, nick, text: (document.body?.innerText||'').slice(0, 160) };
        })()`);
        json({
          ok: true,
          rawDbMeta: JSON.parse(metaOut),
          beforeVisit: { count: beforeSummary.length, hasWebSession: Boolean(beforeWs), webSessionLen: beforeWs ? String(beforeWs.value).length : 0, cookies: beforeSummary },
          afterVisit: { count: afterSummary.length, webSessionLen: afterWs ? String(afterWs.value).length : 0 },
          state: st,
        });
      } finally { cdp.close(); }
    } catch (e) {
      json({ ok: false, error: String(e.message || e) }, 500);
    }
  });

  router.post('/import-user-cookies', async ({ json }) => {
    const tag = String(Date.now());
    const tmpDir = path.join(workDir, 'ck-' + tag);
    fs.mkdirSync(tmpDir, { recursive: true });
    try {
      // 1) VSS snapshot to read locked Cookies DB safely (without closing user's Edge)
      const linkPath = 'C:\\SillyTavern\\data\\vss_ck_' + tag;
      const vssLines = [
        '$ErrorActionPreference = "Stop"',
        '$r = Invoke-CimMethod -ClassName Win32_ShadowCopy -MethodName Create -Arguments @{ Volume = "C:\\"; Context = "ClientAccessible" }',
        '$sh = Get-CimInstance Win32_ShadowCopy | Where-Object { $_.ID -eq $r.ShadowID }',
        '$dev = $sh.DeviceObject + "\\"',
        '$link = "' + linkPath.replace(/\\/g, '\\\\') + '"',
        'cmd /c mklink /d $link "$dev" | Out-Null',
        '$srcBase = Join-Path $link "Users\\Administrator\\AppData\\Local\\Microsoft\\Edge\\User Data"',
        '$dst = "' + tmpDir.replace(/\\/g, '\\\\') + '"',
        'Copy-Item (Join-Path $srcBase "Local State") (Join-Path $dst "Local State") -Force',
        'Copy-Item (Join-Path $srcBase "Default\\Network\\Cookies") (Join-Path $dst "Cookies") -Force',
        'foreach ($extra in @("Cookies-wal","Cookies-shm","Cookies-journal")) { $p = Join-Path $srcBase ("Default\\Network\\" + $extra); if (Test-Path $p) { Copy-Item $p (Join-Path $dst $extra) -Force } }',
        'cmd /c rmdir $link',
        '$sh | Remove-CimInstance',
        'Write-Output "COPY_OK"',
      ];
      const vssFile = path.join(tmpDir, 'vss.ps1');
      fs.writeFileSync(vssFile, vssLines.join('\r\n'), 'utf8');
      execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', vssFile], { timeout: 45000, windowsHide: true });

      // 2) DPAPI unprotect os_crypt.encrypted_key using CurrentUser (administrator)
      const dpLines = [
        '$ErrorActionPreference = "Stop"',
        'try {',
        '  Add-Type -AssemblyName System.Security',
        '  $lsPath = "' + path.join(tmpDir, 'Local State').replace(/\\/g, '\\\\') + '"',
        '  $ls = Get-Content $lsPath -Raw | ConvertFrom-Json',
        '  $enc = [Convert]::FromBase64String($ls.os_crypt.encrypted_key)',
        '  if ($enc.Length -gt 5 -and [System.Text.Encoding]::ASCII.GetString($enc, 0, 5) -eq "DPAPI") { $enc = $enc[5..($enc.Length - 1)] }',
        '  elseif ($enc.Length -gt 4 -and [System.Text.Encoding]::ASCII.GetString($enc, 0, 4) -eq "APPB") { throw ("APPB_ENCRYPTION_NOT_SUPPORTED: " + $enc.Length) }',
        '  $key = [System.Security.Cryptography.ProtectedData]::Unprotect($enc, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)',
        '  if ($key.Length -gt 5) { $ascii = [System.Text.Encoding]::ASCII.GetString($key, 0, 5); if ($ascii -eq "DPAPI") { $key = $key[5..($key.Length - 1)] } }',
        '  $hex = ([BitConverter]::ToString($key) -replace "-","")',
        '  [System.IO.File]::WriteAllText("' + path.join(tmpDir, 'aes.hex').replace(/\\/g, '\\\\') + '", $hex)',
        '  Write-Output ("KEY_OK len=" + $key.Length)',
        '} catch { Write-Output ("DP_ERR: " + $_.Exception.ToString()); exit 3 }',
      ];
      const dpFile = path.join(tmpDir, 'dp.ps1');
      fs.writeFileSync(dpFile, dpLines.join('\r\n'), 'utf8');
      let keyOut = '';
      try {
        keyOut = execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', dpFile], { timeout: 15000, windowsHide: true }).toString().trim();
      } catch (de) {
        return json({ ok: false, stage: 'dpapi', error: String(de.message || de), stdout: String(de.stdout || ''), stderr: String(de.stderr || '') }, 500);
      }
      if (!fs.existsSync(path.join(tmpDir, 'aes.hex'))) {
        return json({ ok: false, stage: 'no-aes-file', keyOut, files: fs.readdirSync(tmpDir) }, 500);
      }

      // 3) Node script to read SQLite rows & AES-GCM decrypt cookie values
      const jsLines = [
        "import fs from 'node:fs';",
        "import path from 'node:path';",
        "import crypto from 'node:crypto';",
        "import { createRequire } from 'node:module';",
        'const dir = process.argv[2];',
        'const keyHex = fs.readFileSync(path.join(dir, "aes.hex"), "utf8").trim();',
        'const key = Buffer.from(keyHex, "hex");',
        'let rows = [];',
        'let sqliteErr = "";',
        'try {',
        '  const m = await import("node:sqlite");',
        '  const db = new m.DatabaseSync(path.join(dir, "Cookies"));',
        '  rows = db.prepare("SELECT host_key, name, value, encrypted_value, path, CAST(expires_utc AS TEXT) AS exp_str, is_secure, is_httponly FROM cookies WHERE host_key LIKE ?").all("%xiaohongshu%");',
        '  db.close();',
        '} catch (e1) {',
        '  sqliteErr = "first: " + (e1 && e1.message);',
        '  try {',
        '    for (const ext of ["Cookies-wal", "Cookies-shm", "Cookies-journal"]) { try { fs.rmSync(path.join(dir, ext), { force: true }); } catch {} }',
        '    fs.copyFileSync(path.join(dir, "Cookies"), path.join(dir, "C2.db"));',
        '    const m = await import("node:sqlite");',
        '    const db = new m.DatabaseSync(path.join(dir, "C2.db"));',
        '    rows = db.prepare("SELECT host_key, name, value, encrypted_value, path, CAST(expires_utc AS TEXT) AS exp_str, is_secure, is_httponly FROM cookies WHERE host_key LIKE ?").all("%xiaohongshu%");',
        '    db.close();',
        '    sqliteErr += " | second OK";',
        '  } catch (e2) {',
        '    sqliteErr += " | second: " + (e2 && e2.message);',
        '    throw new Error(sqliteErr);',
        '  }',
        '}',
        'const out = [];',
        'let fail = 0;',
        'for (const r of rows) {',
        '  try {',
        '    let val = r.value || "";',
        '    const ev = r.encrypted_value;',
        '    if (ev && ev.length > 0) {',
        '      const b = Buffer.isBuffer(ev) ? ev : Buffer.from(ev);',
        '      const prefix = b.subarray(0, 3).toString("utf8");',
        '      if (prefix === "v10" || prefix === "v11") {',
        '        const nonce = b.subarray(3, 15);',
        '        const tag = b.subarray(b.length - 16);',
        '        const data = b.subarray(15, b.length - 16);',
        '        const dec = crypto.createDecipheriv("aes-256-gcm", key, nonce);',
        '        dec.setAuthTag(tag);',
        '        const plain = Buffer.concat([dec.update(data), dec.final()]);',
        '        let s = plain.toString("utf8");',
        '        if (s.includes("\\uFFFD")) s = plain.subarray(32).toString("utf8");',
        '        val = s;',
        '      }',
        '    }',
        '    if (val) out.push({ name: r.name, value: val, domain: r.host_key, path: r.path || "/", secure: !!r.is_secure, httpOnly: !!r.is_httponly, ...(r.exp_str ? { expires: Math.floor(Number(r.exp_str) / 1e6 - 11644473600) } : {}) });',
        '  } catch (e) { fail++; }',
        '}',
        'fs.writeFileSync(path.join(dir, "out.json"), JSON.stringify(out));',
        'console.log(JSON.stringify({ rows: rows.length, decrypted: out.length, fail, names: out.map(c => c.name) }));',
      ];
      const jsFile = path.join(tmpDir, 'dec.mjs');
      fs.writeFileSync(jsFile, jsLines.join('\n'), 'utf8');
      const nodeOut = execFileSync(process.execPath, ['--experimental-sqlite', '--no-warnings', jsFile, tmpDir], { timeout: 20000, windowsHide: true }).toString().trim();
      const summary = JSON.parse(nodeOut.split(/\r?\n/).pop());
      const allCookies = JSON.parse(fs.readFileSync(path.join(tmpDir, 'out.json'), 'utf8'));

      // 4) Inject into our controllable CDP browser (without touching user's own Edge)
      if (!(await isCdpAlive())) return json({ ok: false, summary, keyOut, error: '测试浏览器没在运行（CDP 9333 不在线）' }, 400);
      const cdp = await connectPage();
      try {
        await cdp.send('Network.enable');
        for (const c of allCookies) {
          const params = { name: c.name, value: c.value, domain: c.domain, path: c.path, secure: c.secure, httpOnly: c.httpOnly };
          if (c.expires && c.expires > Date.now() / 1000) params.expires = c.expires;
          await cdp.send('Network.setCookie', params).catch(() => {});
        }
        await cdp.send('Page.navigate', { url: 'https://www.xiaohongshu.com/explore' });
        await sleep(6500);
        const st = await cdp.evaluate(`(() => {
          const redBtns = Array.from(document.querySelectorAll('.side-bar *')).filter(e => e.children.length === 0 && e.innerText && e.innerText.trim() === '登录').length;
          let lv = null, nick = ''; try { const u = window.__INITIAL_STATE__.user; const l = u.loggedIn; lv = (l && typeof l === 'object') ? (l.value ?? l._value) : l; const ui = u.userInfo || {}; const o = ui.userInfo || ui; nick = o.nickname || o.nickName || ''; } catch(e) {}
          return { url: location.href, title: document.title, redBtns, lv, nick, text: (document.body?.innerText||'').slice(0, 180) };
        })()`);
        json({ ok: true, keyOut, summary: { rows: summary.rows, decrypted: summary.decrypted, fail: summary.fail, hasWebSession: summary.names.includes('web_session'), cookieNames: summary.names }, state: st });
      } finally { cdp.close(); }
    } catch (e) {
      json({ ok: false, error: String(e.message || e) }, 500);
    } finally {
      // Wipe sensitive temporary files (plaintext cookies, decrypted key, sqlite copy)
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    }
  });

  router.post('/backup-session', async ({ json }) => {
    try {
      if (!(await isCdpAlive())) return json({ ok: false, error: 'CDP 浏览器未运行' }, 400);
      const cdp = await connectPage();
      try {
        await cdp.send('Network.enable');
        const res = await cdp.send('Network.getAllCookies');
        const ck = (res.cookies || []).filter(c => /xiaohongshu|xhscdn/i.test(c.domain || ''));
        const file = 'C:\\SillyTavern\\data\\xhs-cookies-backup.json';
        fs.writeFileSync(file, JSON.stringify({ savedAt: new Date().toISOString(), cookies: ck }), 'utf8');
        const st = await cdp.evaluate(`(() => {
          const redBtns = Array.from(document.querySelectorAll('.side-bar *')).filter(e => e.children.length === 0 && e.innerText && e.innerText.trim() === '登录').length;
          let lv = null, nick = ''; try { const u = window.__INITIAL_STATE__.user; const l = u.loggedIn; lv = (l && typeof l === 'object') ? (l.value ?? l._value) : l; const ui = u.userInfo || {}; const o = ui.userInfo || ui; nick = o.nickname || o.nickName || ''; } catch(e) {}
          return { redBtns, lv, nick };
        })()`);
        json({ ok: true, saved: ck.length, names: ck.map(c => c.name), hasWebSession: ck.some(c => c.name === 'web_session'), hasIdToken: ck.some(c => c.name === 'id_token'), state: st });
      } finally { cdp.close(); }
    } catch (e) { json({ ok: false, error: String(e.message || e) }, 500); }
  });

  router.post('/restore-session', async ({ json }) => {
    try {
      const file = 'C:\\SillyTavern\\data\\xhs-cookies-backup.json';
      if (!fs.existsSync(file)) return json({ ok: false, error: '还没有备份文件' }, 404);
      if (!(await isCdpAlive())) return json({ ok: false, error: 'CDP 浏览器未运行' }, 400);
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      const cdp = await connectPage();
      try {
        await cdp.send('Network.enable');
        let okN = 0;
        for (const c of data.cookies || []) {
          const p = { name: c.name, value: c.value, domain: c.domain, path: c.path || '/', secure: !!c.secure, httpOnly: !!c.httpOnly };
          if (c.expires && c.expires > 0) p.expires = c.expires;
          if (c.sameSite) p.sameSite = c.sameSite;
          const r = await cdp.send('Network.setCookie', p).catch(() => null);
          if (r && r.success !== false) okN++;
        }
        await cdp.send('Page.navigate', { url: 'https://www.xiaohongshu.com/explore' });
        await sleep(7000);
        const st = await cdp.evaluate(`(() => {
          const redBtns = Array.from(document.querySelectorAll('.side-bar *')).filter(e => e.children.length === 0 && e.innerText && e.innerText.trim() === '登录').length;
          let lv = null, nick = ''; try { const u = window.__INITIAL_STATE__.user; const l = u.loggedIn; lv = (l && typeof l === 'object') ? (l.value ?? l._value) : l; const ui = u.userInfo || {}; const o = ui.userInfo || ui; nick = o.nickname || o.nickName || ''; } catch(e) {}
          return { redBtns, lv, nick, text: (document.body?.innerText||'').slice(0, 120) };
        })()`);
        json({ ok: true, restored: okN, state: st });
      } finally { cdp.close(); }
    } catch (e) { json({ ok: false, error: String(e.message || e) }, 500); }
  });

  router.post('/reopen-user-edge', async ({ json }) => {
    try {
      // 1) Snapshot current main msedge processes before closing
      const listPs = "Get-CimInstance Win32_Process -Filter \"name='msedge.exe'\" | Where-Object { $_.CommandLine -notlike '*--type=*' } | ForEach-Object { [pscustomobject]@{ pid=$_.ProcessId; session=$_.SessionId; cmd=$_.CommandLine } } | ConvertTo-Json -Compress";
      const beforeRaw = execFileSync('powershell.exe', ['-NoProfile', '-Command', listPs], { timeout: 10000, windowsHide: true }).toString().trim();
      const beforeList = beforeRaw ? (beforeRaw.startsWith('[') ? JSON.parse(beforeRaw) : [JSON.parse(beforeRaw)]) : [];

      // 2) Gracefully close user's Edge, then force stop any lingering main msedge.exe (only ours/default profile)
      const closePs = [
        "$procs = Get-CimInstance Win32_Process -Filter \"name='msedge.exe'\" | Where-Object { $_.CommandLine -notlike '*--type=*' }",
        "$pids = @($procs | ForEach-Object { $_.ProcessId })",
        "foreach ($p in $pids) { try { $gp = Get-Process -Id $p -ErrorAction Stop; $gp.CloseMainWindow() | Out-Null } catch {} }",
        "Start-Sleep -Seconds 3",
        "foreach ($p in $pids) { try { Stop-Process -Id $p -Force -ErrorAction Stop } catch {} }",
        "Start-Sleep -Seconds 2",
        "Write-Output 'CLOSED'",
      ].join('; ');
      execFileSync('powershell.exe', ['-NoProfile', '-Command', closePs], { timeout: 20000, windowsHide: true });

      // 3) Allow remote debugging policy
      try {
        const regPs = [
          "New-Item -Path 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge' -Force | Out-Null",
          "Set-ItemProperty -Path 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge' -Name 'RemoteDebuggingAllowed' -Value 1 -Type DWord",
          "New-Item -Path 'HKCU:\\SOFTWARE\\Policies\\Microsoft\\Edge' -Force | Out-Null",
          "Set-ItemProperty -Path 'HKCU:\\SOFTWARE\\Policies\\Microsoft\\Edge' -Name 'RemoteDebuggingAllowed' -Value 1 -Type DWord",
        ].join('; ');
        execFileSync('powershell.exe', ['-NoProfile', '-Command', regPs], { timeout: 10000, windowsHide: true });
      } catch {}

      const realUserData = process.env.LOCALAPPDATA + '\\Microsoft\\Edge\\User Data';
      const exe = findBrowserExe();

      const tryLaunch = async (userDataDir, label) => {
        if (await isCdpAlive()) {
          try {
            const v = await cdpHttp('/json/version');
            const b = new CdpSession(v.webSocketDebuggerUrl);
            await b.ready; await b.send('Browser.close').catch(() => {}); b.close();
          } catch {}
          for (let i = 0; i < 16; i++) { await sleep(500); if (!(await isCdpAlive())) break; }
          await sleep(1000);
        }
        const args = [
          `--remote-debugging-port=${CDP_PORT}`,
          '--remote-debugging-address=127.0.0.1',
          '--remote-allow-origins=*',
          `--user-data-dir=${userDataDir}`,
          '--no-first-run',
          '--no-default-browser-check',
          '--disable-blink-features=AutomationControlled',
          '--lang=zh-CN',
          '--window-size=1280,960',
          'https://www.xiaohongshu.com/explore',
        ];
        const child = spawn(exe, args, { stdio: 'ignore', windowsHide: false, detached: true });
        child.unref();
        lastChild = child;
        for (let i = 0; i < 40; i++) { await sleep(500); if (await isCdpAlive()) break; }
        if (!(await isCdpAlive())) return { label, alive: false };
        await sleep(6000);
        const cdp = await connectPage();
        try {
          await cdp.send('Network.enable');
          const ck = await cdp.send('Network.getCookies', { urls: ['https://www.xiaohongshu.com'] });
          const names = (ck.cookies || []).map(c => c.name);
          const st = await cdp.evaluate(`(() => {
            const redBtns = Array.from(document.querySelectorAll('.side-bar *')).filter(e => e.children.length === 0 && e.innerText && e.innerText.trim() === '登录').length;
            let lv = null, nick = ''; try { const u = window.__INITIAL_STATE__.user; const l = u.loggedIn; lv = (l && typeof l === 'object') ? (l.value ?? l._value) : l; const ui = u.userInfo || {}; const o = ui.userInfo || ui; nick = o.nickname || o.nickName || ''; } catch(e) {}
            return { url: location.href, title: document.title, redBtns, lv, nick, ua: navigator.userAgent, text: (document.body?.innerText||'').slice(0, 140) };
          })()`);
          return { label, alive: true, cookieCount: names.length, hasIdToken: names.includes('id_token'), cookieNames: names, state: st };
        } finally { cdp.close(); }
      };

      // Attempt A: junction path pointing at real User Data (non-default string, original files)
      const linkPath = 'C:\\SillyTavern\\data\\xhs-orig-link';
      try { fs.unlinkSync(linkPath); } catch {}
      execFileSync('cmd.exe', ['/c', 'mklink', '/d', linkPath, realUserData], { timeout: 8000, windowsHide: true });

      const attemptA = await tryLaunch(linkPath, 'junction');
      if (attemptA.alive) {
        return json({ ok: true, beforeCount: beforeList.length, beforeCmds: beforeList.map(x => x.cmd.slice(0, 180)), attemptA });
      }
      // Attempt B: direct default profile path
      const attemptB = await tryLaunch(realUserData, 'direct-default');
      return json({ ok: attemptB.alive, attemptA, attemptB });
    } catch (e) {
      json({ ok: false, error: String(e.message || e) }, 500);
    }
  });

  router.post('/sys', async ({ json }) => {
    try {
      const ps = [
        "$ErrorActionPreference='SilentlyContinue'",
        "Get-CimInstance Win32_Process -Filter \"name='msedge.exe' or name='chrome.exe'\" | Where-Object { $_.CommandLine -notlike '*--type=*' } | ForEach-Object { [pscustomobject]@{ pid=$_.ProcessId; session=$_.SessionId; exe=$_.ExecutablePath; cmd=$_.CommandLine } } | ConvertTo-Json -Depth 3",
        "Write-Output '===NODE==='",
        "Get-CimInstance Win32_Process -Filter \"name='node.exe'\" | ForEach-Object { [pscustomobject]@{ pid=$_.ProcessId; session=$_.SessionId; cmd=$_.CommandLine } } | ConvertTo-Json -Depth 3",
        "Write-Output '===PROFILE==='",
        "$paths = @(\"$env:LOCALAPPDATA\\Google\\Chrome\\User Data\", \"$env:LOCALAPPDATA\\Microsoft\\Edge\\User Data\")",
        "$paths | ForEach-Object { if (Test-Path $_) { $ck = Join-Path $_ 'Default\\Network\\Cookies'; [pscustomobject]@{ dir=$_; cookieExists=(Test-Path $ck); cookieMtime=(Get-Item $ck -ErrorAction SilentlyContinue).LastWriteTime.ToString('s') } } } | ConvertTo-Json",
        "Write-Output '===ME==='",
        "whoami",
        "Get-Process -Id $PID | Select-Object SessionId | ConvertTo-Json",
      ].join('; ');
      const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { timeout: 15000, windowsHide: true }).toString();
      json({ ok: true, out });
    } catch (e) {
      json({ ok: false, error: String(e.message || e) });
    }
  });

  // ==================== 服装店（小红书衣服图池） ====================
  // 不抓评论，只拿搜索页封面图和单篇笔记原图；结果持久化到伴侣 data 目录（升级不丢）。
  const STORE_NS = 'xhs-store', STORE_KEY = 'pool', STORE_MAX = 4000;
  let storeRateLimitUntil = 0;   // 限流冷却截止时间：冷却期内不再向小红书发任何搜索请求，避免重置对方计时器
  let lastStoreNavAt = 0;        // 上次搜索导航时间戳（保底间隔防手快连点触发限流）
  let poolCache = null, storeChain = Promise.resolve(), storeJobs = 0;
  const saveTimers = { t: null };

  async function loadStorePool() {
    if (poolCache) return poolCache;
    try {
      const saved = await ctx.store.readJson(STORE_NS, STORE_KEY, null);
      poolCache = saved && Array.isArray(saved.items) ? { items: saved.items, updatedAt: Number(saved.updatedAt) || 0 } : { items: [], updatedAt: 0 };
    } catch { poolCache = { items: [], updatedAt: 0 }; }
    return poolCache;
    let poolDirty = false;
    for (const it of poolCache.items) {
      if (!Array.isArray(it.channels)) { it.channels = ['xhs']; poolDirty = true; }
      if (!it.shop) {
        const sh = extractShop(it.title || '');
        if (sh) { it.shop = sh; if (!it.channels.includes('taobao')) it.channels.push('taobao'); poolDirty = true; }
      }
    }
    if (poolDirty) scheduleSavePool();
  }

  function scheduleSavePool() {
    poolCache.updatedAt = Date.now();
    if (saveTimers.t) clearTimeout(saveTimers.t);
    saveTimers.t = setTimeout(() => {
      saveTimers.t = null;
      ctx.store.writeJson(STORE_NS, STORE_KEY, poolCache).catch(e => console.warn('[xhs-store] save pool failed:', e?.message || e));
    }, 400);
  }

  function runStoreJob(fn) {
    const run = storeChain.then(async () => {
      storeJobs++;
      try { return await fn(); } finally { storeJobs--; }
    }, fn);
    storeChain = run.then(() => {}, () => {});
    return run;
  }

  const STORE_HARVEST_JS = `(() => {
    const out = [];
    for (const s of document.querySelectorAll('section.note-item')) {
      const a = s.querySelector('a[href*="xsec_token"]');
      if (!a) continue;
      const href = a.getAttribute('href') || '';
      const m = href.match(/(?:explore|search_result)[/]([0-9a-f]{24})/i);
      if (!m) continue;
      const u = new URL(href, location.origin);
      const tok = u.searchParams.get('xsec_token') || '';
      const img = s.querySelector('a.cover img') || s.querySelector('img');
      const cover = String((img && (img.currentSrc || img.src || img.getAttribute('data-src'))) || '').replace('http://', 'https://');
      if (!cover) continue;
      const titleEl = s.querySelector('a.title') || s.querySelector('.title');
      const authorEl = s.querySelector('.author .name') || s.querySelector('.author');
      const likeEl = s.querySelector('.like-wrapper .count') || s.querySelector('.count');
      out.push({
        id: m[1],
        url: 'https://www.xiaohongshu.com' + u.pathname + '?xsec_token=' + encodeURIComponent(tok) + '&xsec_source=pc_search',
        title: String(titleEl ? titleEl.textContent : '').trim().slice(0, 80),
        author: String(authorEl ? authorEl.textContent : '').split(String.fromCharCode(10))[0].trim().slice(0, 30),
        likes: String(likeEl ? likeEl.textContent : '').trim().slice(0, 12),
        cover,
        isVideo: Boolean(s.querySelector('video, .play-icon'))
      });
    }
    const bodyText = (document.body && document.body.innerText || '').slice(0, 300);
    return { items: out, captcha: !!document.querySelector('#captcha') || document.title === '安全验证' || location.pathname.indexOf('/website-login/captcha') >= 0 || bodyText.indexOf('安全验证') >= 0 || bodyText.indexOf('请求太频繁') >= 0, bodyHead: bodyText.slice(0, 80) };
  })()`;

  const STORE_SCROLL_JS = `(() => {
    let scrolled = 0;
    const els = [document.scrollingElement, document.documentElement, document.body, ...document.querySelectorAll('div,main,section')];
    for (const el of els) {
      if (el && el.clientHeight > 200 && el.scrollHeight > el.clientHeight + 120) {
        try { el.scrollTop = el.scrollHeight + 1000; scrolled++; } catch (e) {}
      }
    }
    try { window.scrollTo(0, document.documentElement.scrollHeight + 2000); } catch (e) {}
    const cont = document.querySelector('.feeds-container');
    if (cont) { cont.scrollTop = cont.scrollHeight + 1000; try { cont.dispatchEvent(new Event('scroll', {bubbles: true})); } catch (e) {} }
    return { scrolled, cards: document.querySelectorAll('section.note-item').length };
  })()`;

  const storeNoteExpr = noteId => `(() => {
    const want = ${JSON.stringify(String(noteId || ''))};
    const map = (window.__INITIAL_STATE__ && window.__INITIAL_STATE__.note && window.__INITIAL_STATE__.note.noteDetailMap) || {};
    const pathM = location.pathname.match(/([0-9a-f]{24})/i);
    const key = want || (pathM && pathM[1]) || Object.keys(map)[0] || '';
    const entry = map[key] || {};
    const n = entry.note || {};
    const realId = String(n.noteId || n.note_id || key || '');
    const pickPic = im => {
      if (!im) return '';
      const info = Array.isArray(im.infoList) ? im.infoList : (Array.isArray(im.info_list) ? im.info_list : []);
      const dft = info.find(i => (i.image_scene || i.imageScene) === 'WB_DFT') || info[0] || {};
      return String(im.urlDefault || im.url_default || im.urlPre || im.url_pre || dft.url || '').replace('http://', 'https://');
    };
    const images = Array.isArray(n.imageList) ? n.imageList.map(pickPic).filter(Boolean) : [];
    return {
      match: !want || realId === want || (pathM && pathM[1] === want && key === want),
      url: location.href,
      title: n.title || document.title || '',
      desc: String(n.desc || '').slice(0, 400),
      author: n.user && n.user.nickname || '',
      images,
      found: Boolean(want ? (realId === want && images.length) : images.length)
    };
  })()`;

  async function openStoreCdp() {
    await startBrowserIfNeeded();
    const { target } = await getPageWsUrl(true);
    try { await cdpHttp('/json/activate/' + target.id); } catch {}
    const cdp = new CdpSession(target.webSocketDebuggerUrl);
    await cdp.ready;
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
    // 不锁死窗口尺寸，避免后台窗口高度卡在 960 导致虚拟列表不加载；开启焦点模拟防后台节流
    await cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
    await cdp.send('Page.bringToFront').catch(() => {});
    return cdp;
  }

  function coverKey(u) {
    const s = String(u || '');
    const last = s.slice(s.lastIndexOf('/') + 1);
    return last.split('!')[0] || s;
  }


  const STORE_SPECIAL_CATS = new Set(['all', 'trend', 'taobao']);
  const STORE_POPULAR_SHOPS = [
    // 商场/快时尚品牌（淘宝天猫大店）
    '优衣库', 'UR', 'ZARA', 'H&M', 'COS', 'GAP', '太平鸟', '乐町', 'ONLY', 'VERO MODA', '伊芙丽', '麦檬',
    'MO&Co', 'moco', 'edition', 'Edition', '欧时力', '地素', 'DAZZLE', "d'zzit", '江南布衣', 'JNBY', '茵曼',
    '妖精的口袋', '韩都衣舍', '拉夏贝尔', '森马', '三福',
    // 淘宝网红女装店
    '戎美', '南瓜谷', '大喜自制', 'ASM ANNA', '安娜家', '雪梨家', '钱夫人', '美美的夏夏', '金蘑菇菇', '蘑菇家',
    '于momo', '于MOMO', '小谷粒', 'MG小象', '林珊珊', '张大奕', '烈儿', '陈洁kiki', '吾欢喜的衣橱',
    // 国风/汉服/JK/Lo 热门淘宝店
    '十三余', '重回汉唐', '汉尚华莲', '织羽集', '川黛', '花朝记', '池夏', '钟灵记', '瞳莞', '兰若庭',
    '芥子记', '涂七七', '有香如故', '七月夕', '远山乔', '春山集', '古典玩偶', '仲夏物语', '玻璃纸之夜',
    '榛果可可花束', '告白气球', '摇篮曲', '天使街道', '熊之工作室',
    // 质感设计师品牌店
    '致知', '之禾', 'ICICLE', '素然', 'ZUCZUG', '内外', 'NEIWAI', '安高若',
  ];

  function extractShop(text) {
    const s = String(text || '');
    if (!s) return '';
    // 显式标注：店铺：XXX / 店名：XXX / 🍑：XXX
    const explicit = s.match(/(?:店铺名称|店铺名|店名|淘宝店|淘宝店铺|店铺|淘宝|🍑|tb)\s*[:：]\s*([^\s，,。；;#@【】\[\]]{2,24})/i);
    if (explicit && explicit[1]) {
      const clean = explicit[1].replace(/[^一-龥A-Za-z0-9&·\-].*$/u, '').slice(0, 18);
      if (clean.length >= 2 && !/^(旗舰店|天猫|淘宝|女装|穿搭)$/i.test(clean)) return clean;
    }
    // 旗舰店：XX旗舰店
    const flag = s.match(/([一-龥A-Za-z0-9&·]{2,12})旗舰店/);
    if (flag && flag[1] && !/^(天猫|淘宝|官方|品牌|正品)$/i.test(flag[1])) return `${flag[1]}旗舰店`;
    // 热门店铺/品牌词库命中（纯英文品牌用词边界 + 大小写规则防误伤 summer/only 等英文词）
    const ciAscii = new Set(['ZARA', 'MO&Co', 'moco', 'edition', 'DAZZLE', "d'zzit", 'ICICLE', 'NEIWAI', 'ZUCZUG', 'H&M', 'ASM ANNA']);
    for (const name of STORE_POPULAR_SHOPS) {
      if (/^[A-Za-z0-9&.'\-\s]+$/.test(name)) {
        const escName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp('(?:^|[^A-Za-z0-9])' + escName + '(?:$|[^A-Za-z0-9])', ciAscii.has(name) ? 'i' : '');
        if (re.test(s)) return name;
      } else if (s.includes(name)) {
        return name;
      }
    }
    return '';
  }

  function guessCatsFromTitle(title) {
    const s = String(title || '').toLowerCase();
    if (!s) return [];
    const out = [];
    const add = id => { if (!out.includes(id) && out.length < 2) out.push(id); };
    const has = (...ws) => ws.some(w => s.includes(w.toLowerCase()));
    if (has('半身裙', '半裙', '百褶裙', 'a字裙', '短裙', '长裙')) add('skirt');
    if (has('连衣裙', '连身裙')) add('dress');
    if (has('羽绒服', '棉服', '大衣', '风衣', '外套', '皮衣', '西装', '夹克', '皮草')) add('coat');
    if (has('毛衣', '针织', '开衫')) add('knit');
    if (has('衬衫', '衬衣')) add('shirt');
    if (has('卫衣', '帽衫')) add('hoodie');
    if (has('阔腿裤', '牛仔裤', '直筒裤', '休闲裤', '鲨鱼裤', '裤装', '长裤', '短裤')) add('pants');
    if (has('套装', '两件套', '三件套')) add('suit');
    if (has('新中式', '国风', '马面裙', '旗袍')) add('chinese');
    if (has('汉服')) add('hanfu');
    if (has('lolita', '洛丽塔', 'lo裙')) add('lolita');
    if (has('jk制服', 'jk日常', 'jk穿搭')) add('jk');
    if (has('t恤', '短袖', '上衣', '背心', '吊带')) add('top');
    if (!out.length) {
      if (has('裙子', '裙')) add('dress');
      else if (has('裤')) add('pants');
      else if (has('韩系', '韩风')) add('style_korean');
      else if (has('通勤', '职场')) add('style_work');
      else if (has('甜妹', '甜美', '少女')) add('style_sweet');
      else if (has('辣妹', '酷飒')) add('style_cool');
      else if (has('简约', '极简', '老钱')) add('style_simple');
    }
    return out;
  }

  function mergeStoreItems(harvested, cat, opts = {}) {
    const channel = ['taobao', 'trend', 'xhs'].includes(opts.channel) ? opts.channel : 'xhs';
    const validCat = cat && !STORE_SPECIAL_CATS.has(cat) ? cat : '';
    const map = new Map(poolCache.items.map(x => [x.id, x]));
    const coverSet = new Set(poolCache.items.map(x => coverKey(x.cover)).filter(Boolean));
    let added = 0;
    const touched = [];
    for (const raw of harvested || []) {
      if (!raw || !raw.id) continue;
      const guessedCats = guessCatsFromTitle(raw.title);
      const catsToAdd = [...new Set([validCat, ...guessedCats].filter(Boolean))];
      const shop = extractShop(raw.title || '');
      if (map.has(raw.id)) {
        const ex = map.get(raw.id);
        let changed = false;
        const chs = Array.isArray(ex.channels) ? ex.channels : ['xhs'];
        if (!chs.includes(channel)) { chs.push(channel); changed = true; }
        ex.channels = chs;
        ex.cats = Array.isArray(ex.cats) ? ex.cats : [];
        for (const cid of catsToAdd) if (!ex.cats.includes(cid)) { ex.cats.push(cid); changed = true; }
        if (!ex.shop && shop) { ex.shop = shop; changed = true; }
        if (shop && !chs.includes('taobao')) { chs.push('taobao'); changed = true; }
        if (ex.noteLoaded && !ex.shop && ex.desc) {
          const s2 = extractShop(`${ex.title} ${ex.desc}`);
          if (s2) { ex.shop = s2; changed = true; }
          if (s2 && !chs.includes('taobao')) { chs.push('taobao'); changed = true; }
        }
        if (!ex.title || ex.title === '穿搭分享') { if (raw.title) { ex.title = raw.title; changed = true; } }
        if (changed) touched.push(ex);
        continue;
      }
      const ck = coverKey(raw.cover);
      if (ck && coverSet.has(ck)) continue;
      if (ck) coverSet.add(ck);
      const channels = [channel];
      if (shop && !channels.includes('taobao')) channels.push('taobao');
      const item = {
        id: raw.id, url: raw.url, title: raw.title || '穿搭分享', author: raw.author || '', likes: raw.likes || '',
        cover: raw.cover, images: raw.cover ? [raw.cover] : [], noteLoaded: false,
        desc: '', cats: catsToAdd, channels, shop, addedAt: Date.now(),
      };
      poolCache.items.unshift(item);
      map.set(item.id, item);
      added++;
      touched.push(item);
    }
    if (poolCache.items.length > STORE_MAX) poolCache.items.length = STORE_MAX;
    return { added, touched };
  }

  router.get('/store-items', async ({ json }) => {
    await loadStorePool();
    json({ ok: true, items: poolCache.items, updatedAt: poolCache.updatedAt, busy: storeJobs > 0 });
  });

  router.post('/store-refresh', async ({ readJson, json }) => {
    const body = await readJson(65536).catch(() => ({}));
    const keyword = String(body.keyword || '穿搭').trim().slice(0, 40) || '穿搭';
    const cat = String(body.cat || '').trim().slice(0, 24);
    const channel = ['taobao', 'trend', 'xhs'].includes(body.channel) ? body.channel : 'xhs';
    const sort = ['general', 'popularity_descending', 'time_descending'].includes(body.sort) ? body.sort : 'general';
    const scrolls = Math.min(4, Math.max(0, Number(body.scrolls) || 1));
    await loadStorePool();
    const nowMs = Date.now();
    if (nowMs < storeRateLimitUntil) {
      return json({ ok: true, keyword, found: 0, added: 0, total: poolCache.items.length, matched: [], touched: [], captcha: false, rateLimited: true, cooldownSec: Math.ceil((storeRateLimitUntil - nowMs) / 1000) });
    }
    try {
      const result = await runStoreJob(async () => {
        const nowInJob = Date.now();
        if (nowInJob < storeRateLimitUntil) {
          return { ok: true, keyword, found: 0, added: 0, total: poolCache.items.length, matched: [], touched: [], captcha: false, rateLimited: true, cooldownSec: Math.ceil((storeRateLimitUntil - nowInJob) / 1000) };
        }
        const minGap = 12000;
        if (nowInJob - lastStoreNavAt < minGap) await sleep(minGap - (nowInJob - lastStoreNavAt));
        lastStoreNavAt = Date.now();
        const cdp = await openStoreCdp();
        try {
          const searchUrl = `https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(keyword)}&source=web_search_result_notes${sort !== 'general' ? '&sort=' + sort : ''}`;
          const curUrl = await cdp.evaluate('location.href').catch(() => '');
          let curKw = '', curSort = 'general';
          try { const u = new URL(curUrl); curKw = u.searchParams.get('keyword') || ''; curSort = u.searchParams.get('sort') || 'general'; } catch {}
          if (curKw !== keyword || curSort !== sort) {
            await cdp.send('Page.navigate', { url: searchUrl });
            // 用 Node 侧计时轮询卡片出现（不受后台页面 setTimeout 节流影响）
            let ready = false;
            for (let i = 0; i < 14; i++) {
              await sleep(700);
              const n = await cdp.evaluate('document.querySelectorAll("section.note-item").length').catch(() => 0);
              if (n >= 8) { ready = true; break; }
            }
            if (!ready) await sleep(2500);
          } else {
            await sleep(800);
          }
          const harvestMap = new Map();
          let lastFlags = { captcha: false };
          const collect = async () => {
            const raw = await cdp.evaluate(STORE_HARVEST_JS).catch(() => null);
            const obj = typeof raw === 'string' ? JSON.parse(raw) : (raw || null);
            if (obj && Array.isArray(obj.items)) {
              for (const it of obj.items) if (it && it.id) harvestMap.set(it.id, it);
              if (obj.captcha) lastFlags.captcha = true;
            }
          };
          await collect();
          for (let r = 0; r < scrolls; r++) {
            await cdp.evaluate(STORE_SCROLL_JS).catch(() => '');
            await sleep(2600);
            await collect();
          }
          const harvested = [...harvestMap.values()];
          const merged = mergeStoreItems(harvested, cat, { channel });
          scheduleSavePool();
          const byId = new Map(poolCache.items.map(x => [x.id, x]));
          const matched = harvested.map(h => byId.get(h.id)).filter(Boolean);
          const state = await cdp.evaluate('({url: location.href, title: document.title, hasCaptcha: !!document.querySelector("#captcha") || document.title === "安全验证" || location.pathname.indexOf("/website-login/captcha") >= 0, rateText: (document.body && document.body.innerText || "").indexOf("请求太频繁") >= 0})').catch(() => ({}));
          const isCap = Boolean(lastFlags.captcha || state?.hasCaptcha);
          const isRate = Boolean(state?.rateText);
          if (isCap) storeRateLimitUntil = Date.now() + 120000;
          return { ok: true, keyword, found: harvested.length, added: isCap ? 0 : merged.added, total: poolCache.items.length, matched: isCap ? [] : matched, touched: isCap ? [] : merged.touched, captcha: isCap, rateLimited: isCap, cooldownSec: isCap ? 120 : 0 };
        } finally { cdp.close(); }
      });
      json(result);
    } catch (e) {
      json({ ok: false, error: String(e?.message || e) }, 500);
    }
  });

  router.post('/store-note', async ({ readJson, json }) => {
    const body = await readJson(65536).catch(() => ({}));
    const id = String(body.id || '').trim();
    const inputUrl = String(body.url || '').trim();
    await loadStorePool();
    let known = poolCache.items.find(x => x.id === id) || null;
    if (known && known.noteLoaded && Array.isArray(known.images) && known.images.length) {
      return json({ ok: true, cached: true, id: known.id, title: known.title, desc: known.desc, author: known.author, images: known.images, shop: known.shop || '', channels: Array.isArray(known.channels) ? known.channels : ['xhs'] });
    }
    const targetUrl = inputUrl || known?.url || '';
    let parsedUrl = null;
    try { parsedUrl = new URL(targetUrl); } catch {}
    if (!parsedUrl || !/(^|[.])xiaohongshu[.]com$/i.test(parsedUrl.hostname)) {
      return json({ ok: false, error: '笔记链接无效，请换一件试试' }, 400);
    }
    const noteId = id || (parsedUrl.pathname.match(/[0-9a-f]{24}/i)?.[0] || '');
    const noteExpr = storeNoteExpr(noteId);
    try {
      const out = await runStoreJob(async () => {
        known = poolCache.items.find(x => x.id === id) || known;
        const cdp = await openStoreCdp();
        try {
          const curUrl = await cdp.evaluate('location.href').catch(() => '');
          if (!curUrl.includes(parsedUrl.pathname) && (!noteId || !curUrl.includes(noteId))) {
            await cdp.send('Page.navigate', { url: targetUrl });
          }
          let lastP = {}, found = false;
          for (let i = 0; i < 12; i++) {
            await sleep(700);
            const st = await cdp.evaluate(noteExpr).catch(() => null);
            const p = typeof st === 'string' ? JSON.parse(st) : (st || {});
            if (p && p.images && p.images.length && (p.found || p.match !== false)) { lastP = p; found = Boolean(p.found); if (p.found || i >= 4) break; }
          }
          await sleep(found ? 600 : 800);
          const st = await cdp.evaluate(noteExpr).catch(() => null);
          const lastObj = typeof st === 'string' ? JSON.parse(st) : (st || {});
          const p = (lastObj.images && lastObj.images.length) ? lastObj : lastP;
          const imgs = Array.isArray(p.images) && p.images.length ? p.images : (known?.cover ? [known.cover] : []);
          if (known) {
            known.images = imgs;
            known.noteLoaded = Boolean(p.found);
            if (p.title) known.title = p.title.slice(0, 80);
            if (p.desc) known.desc = p.desc;
            if (p.author) known.author = p.author;
            const shopFound = extractShop(`${known.title || ''} ${known.desc || ''}`);
            if (shopFound && !known.shop) known.shop = shopFound;
            const chs = Array.isArray(known.channels) ? known.channels : ['xhs'];
            if (shopFound && !chs.includes('taobao')) chs.push('taobao');
            known.channels = chs;
            scheduleSavePool();
          }
          return { ok: true, cached: false, id: known?.id || id, title: known?.title || p.title || '', desc: known?.desc || p.desc || '', author: known?.author || p.author || '', images: imgs, shop: known?.shop || '', channels: known?.channels || ['xhs'], found: Boolean(p.found) };
        } finally { cdp.close(); }
      });
      json(out);
    } catch (e) {
      json({ ok: false, error: String(e?.message || e) }, 500);
    }
  });



  // 临时探测路由：测试淘宝/天猫直抓可行性（Node mtop 接口 + 独立新标签页，不碰小红书标签页）
  router.post('/tb-probe', async ({ readJson, json }) => {
    const body = await readJson(32768).catch(() => ({}));
    const mode = String(body.mode || 'all');
    const out = {};
    // 1) CDP 查看淘宝相关 cookie 是否存在登录字段（只返回布尔）
    try {
      const { target } = await getPageWsUrl(false);
      const c0 = new CdpSession(target.webSocketDebuggerUrl);
      await c0.ready;
      const ck = await c0.send('Network.getAllCookies');
      c0.close();
      const tck = (ck.cookies || []).filter(c => /taobao|tmall|alibaba|alicdn/.test(c.domain || ''));
      const names = new Set(tck.map(c => c.name));
      out.cookies = { count: tck.length, hasCookie2: names.has('cookie2'), hasSgcookie: names.has('sgcookie'), hasTbToken: names.has('_tb_token_'), sampleNames: [...names].slice(0, 30) };
    } catch (e) { out.cookiesErr = String(e.message || e); }

    // 2) Node 直连 mtop H5 接口（带 _m_h5_tk 签名）
    if (mode === 'all' || mode === 'mtop') {
      const crypto = (await import('node:crypto')).default;
      const appKey = '12574478';
      async function mtop(api, v, dataObj, extra = {}) {
        const dataStr = JSON.stringify(dataObj);
        const mkUrl = (sign) => {
          const t = String(Date.now());
          const u = new URL(`https://h5api.m.taobao.com/h5/${api.toLowerCase()}/${v}/`);
          u.searchParams.set('jsv', '2.7.4'); u.searchParams.set('appKey', appKey);
          u.searchParams.set('t', t); u.searchParams.set('sign', sign);
          u.searchParams.set('api', api); u.searchParams.set('v', v);
          u.searchParams.set('dataType', 'json'); u.searchParams.set('type', 'originaljson');
          if (extra.ecode !== undefined) u.searchParams.set('ecode', String(extra.ecode));
          if (extra.mtopid) u.searchParams.set('type', 'originaljson');
          u.searchParams.set('data', dataStr);
          return { u: u.toString(), t };
        };
        const headers = {
          'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
          'Referer': 'https://h5.m.taobao.com/',
          'Origin': 'https://h5.m.taobao.com'
        };
        // 第一次请求拿 _m_h5_tk
        const r0 = await fetch(mkUrl('0').u, { headers });
        const sc = r0.headers.getSetCookie ? r0.headers.getSetCookie() : [];
        let mhk = '';
        for (const c of sc) { const m = c.match(/_m_h5_tk=([^;]+)/); if (m) mhk = m[1]; }
        const token = mhk.split('_')[0] || '';
        const hash = (t) => crypto.createHash('md5').update(`${token}&${t}&${appKey}&${dataStr}`).digest('hex');
        // 用拿到的 token 重新签名（t 必须一致）
        const t2 = String(Date.now());
        const u2 = mkUrl(hash(t2)).u.replace(/t=\d+/, `t=${t2}`);
        const r2 = await fetch(u2, { headers: { ...headers, ...(mhk ? { Cookie: `_m_h5_tk=${mhk}` } : {}) } });
        const txt = await r2.text();
        return { http: r2.status, retHead: txt.slice(0, 1400), len: txt.length };
      }
      out.mtop = {};
      try {
        out.mtop.detailH5 = await mtop('mtop.taobao.pcdetail.data.get', '1.0', { id: '1002175343927' });
      } catch (e) { out.mtop.detailH5Err = String(e.message || e); }
      try {
        out.mtop.detailOld = await mtop('mtop.taobao.detail.getdetail', '6.0', { itemNumId: '1002175343927' });
      } catch (e) { out.mtop.detailOldErr = String(e.message || e); }
    }

    // 3) 独立新标签页测试页面（不碰小红书标签页，测完关闭）
    if (mode === 'all' || mode === 'pages') {
      const urls = Array.isArray(body.urls) && body.urls.length ? body.urls.slice(0, 3) : [
        'https://detail.tmall.com/item.htm?id=1002175343927',
        'https://clothing.taobao.com/topic/yurongfu_20/71d40ba2c7a3f56529805807d818805c.html',
        'https://s.taobao.com/search?q=%E8%BF%9E%E8%A1%A3%E8%A3%99%20%E5%A5%B3&sort=sale-desc'
      ];
      out.pages = [];
      for (const url of urls) {
        let tid = '';
        const mtopCalls = [];
        try {
          const t = await cdpHttp('/json/new?about:blank', 'PUT');
          tid = t.id;
          const cdp = new CdpSession(t.webSocketDebuggerUrl);
          await cdp.ready;
          await cdp.send('Page.enable');
          await cdp.send('Network.enable');
          await cdp.send('Runtime.enable');
          await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
          const pending = new Map();
          // CdpSession 是否支持事件监听？用属性兜底
          cdp.on('Network.requestWillBeSent', (p2) => {
            const u = p2?.request?.url || '';
            if (/mtop|h5api/.test(u)) pending.set(p2.requestId, u);
          });
          cdp.on('Network.loadingFinished', (p2) => {
            const rid = p2.requestId;
            if (pending.has(rid)) {
              const u = pending.get(rid); pending.delete(rid);
              cdp.send('Network.getResponseBody', { requestId: rid }).then(rb => {
                if (mtopCalls.length < 12) mtopCalls.push({ url: u.slice(0, 200), body: String(rb?.body || '').slice(0, 700) });
              }).catch(() => {});
            }
          });
          try { await cdp.send('Page.bringToFront'); } catch {}
          await cdp.send('Page.navigate', { url });
          await sleep(Number(body.waitMs) || 11000);
          const info = await cdp.evaluate(`(() => {
            const txt = (document.body?.innerText || '').replace(/\\s+/g, ' ');
            const links = [...document.querySelectorAll('a')].map(a => a.href).filter(h => /item\\.htm|detail\\.tmall|id=\\d{10,}/.test(h));
            const imgs = [...document.querySelectorAll('img')].map(i => i.src || i.getAttribute('data-src') || i.getAttribute('data-ks-lazyload') || '').filter(s => /alicdn/.test(s) && !/\\.gif|icon|logo/i.test(s));
            const st = window.__INITIAL_STATE__ ? Object.keys(window.__INITIAL_STATE__) : null;
            return {
              url: location.href, title: document.title, textHead: txt.slice(0, 450),
              itemLinkCount: links.length, itemLinks: [...new Set(links)].slice(0, 10),
              imgCount: imgs.length, imgs: [...new Set(imgs)].slice(0, 12),
              hasLoginIframe: !!document.querySelector('iframe[src*="login"]'),
              gpageKeys: window.g_page_config ? Object.keys(window.g_page_config) : null,
              initKeys: window.__INIT_DATA__ ? Object.keys(window.__INIT_DATA__).slice(0,10) : null,
              bodyLen: txt.length
            };
          })()`).catch(e => ({ err: String(e.message || e) }));
          out.pages.push({ ...info, mtopCalls });
          cdp.close();
        } catch (e) {
          out.pages.push({ url, fatal: String(e.message || e), mtopCalls });
        } finally {
          if (tid) { try { await cdpHttp('/json/close/' + tid); } catch {} }
        }
      }
      // 恢复激活小红书标签页（只激活不导航，不触发小红书搜索）
      try { const { target } = await getPageWsUrl(false); await cdpHttp('/json/activate/' + target.id); } catch {}
      try {
        const list = await cdpHttp('/json/list');
        out.afterTabs = list.filter(x => x.type === 'page').map(x => ({ id: x.id.slice(0, 6), url: (x.url || '').slice(0, 60) }));
      } catch {}
    }
    json({ ok: true, ...out });
  });

  router.post('/stop', async ({ json }) => {
    try {
      if (await isCdpAlive()) {
        const v = await cdpHttp('/json/version');
        if (v.webSocketDebuggerUrl) {
          const b = new CdpSession(v.webSocketDebuggerUrl);
          await b.ready;
          await b.send('Browser.close').catch(() => {});
          b.close();
        }
      }
      json({ ok: true });
    } catch (e) { json({ ok: false, error: String(e.message || e) }, 500); }
  });

  return {
    id: 'xhs-comments',
    name: '小红书服装店图库',
    version: '0.2.0',
    capabilities: ['xhs-comments', 'xhs-store'],
    dispose() { /* keep browser alive across module hot-reloads */ },
  };
}
