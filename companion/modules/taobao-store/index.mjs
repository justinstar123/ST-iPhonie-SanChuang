// 淘宝热门店铺图库模块（独立于小红书模块）：使用服务器现有浏览器里的独立淘宝标签页抓商品图。
// 只连接 127.0.0.1:9333 的现有浏览器，不自行启动或关闭浏览器，不碰小红书标签页。
import fs from 'node:fs';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

const CDP_PORT = 9333;
const CDP_BASE = `http://127.0.0.1:${CDP_PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function cdpHttp(p, method = 'GET') {
  const res = await fetch(CDP_BASE + p, { method, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`CDP HTTP ${p} -> ${res.status}`);
  return res.json();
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
  async evaluate(expression, timeoutMs = 30000) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, timeoutMs);
    if (r.exceptionDetails) throw new Error('页面脚本异常: ' + JSON.stringify(r.exceptionDetails).slice(0, 300));
    return r.result?.value;
  }
  close() { try { this.ws.close(); } catch {} }
}

function freeMemGB() {
  try {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', '[math]::Round((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1MB,2)'], { timeout: 8000, windowsHide: true }).toString().trim();
    return Number(out) || 0;
  } catch { return Math.round(os.freemem() / 1024 ** 3 * 100) / 100; }
}

export async function registerTaobaoStoreModule(router, ctx) {
  let tbTabId = '';
  let chain = Promise.resolve();
  const enqueue = fn => { const p = chain.then(fn, fn); chain = p.then(() => {}, () => {}); return p; };

  async function findTbTab() {
    const list = await cdpHttp('/json/list');
    const pages = list.filter(t => t.type === 'page');
    let t = tbTabId ? pages.find(x => x.id === tbTabId) : null;
    if (!t) {
      // 只接管我们自己打开过的淘宝登录/搜索标签页（url 带明确标记），避免碰用户其他标签
      t = pages.find(x => /login\.taobao\.com/.test(x.url || '') || /s\.taobao\.com\/search/.test(x.url || ''));
      if (t) tbTabId = t.id;
    }
    if (!t) {
      t = await cdpHttp('/json/new?about:blank', 'PUT');
      tbTabId = t.id;
    }
    return t;
  }

  async function openTbCdp() {
    const t = await findTbTab();
    const cdp = new CdpSession(t.webSocketDebuggerUrl);
    await cdp.ready;
    await cdp.send('Page.enable');
    await cdp.send('Network.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
    return { cdp, tab: t };
  }

  async function getTbCookieFlags() {
    const t = await findTbTab();
    const c = new CdpSession(t.webSocketDebuggerUrl);
    await c.ready;
    try {
      const ck = await c.send('Network.getAllCookies');
      const names = new Set((ck.cookies || []).filter(x => /taobao\.com|tmall\.com$/.test(x.domain || '')).map(x => x.name));
      return {
        hasCookie2: names.has('cookie2'),
        hasSgcookie: names.has('sgcookie'),
        hasTracknick: names.has('tracknick'),
        hasLgc: names.has('lgc'),
        names: [...names]
      };
    } finally { c.close(); }
  }

  router.get('/status', async ({ json }) => {
    try {
      const ck = await getTbCookieFlags();
      const { cdp, tab } = await openTbCdp();
      let page = {};
      try {
        page = await cdp.evaluate('({url: location.href, title: document.title, hasLoginBtn: (document.body?.innerText||"").indexOf("亲，请登录")>=0})').catch(e => ({ err: String(e.message || e) }));
      } finally { cdp.close(); }
      json({ ok: true, tabId: tab.id, ...page, cookies: ck, freeMemGB: freeMemGB() });
    } catch (e) {
      json({ ok: false, error: String(e.message || e), hint: '确保服务器浏览器（9333 端口）正在运行' }, 500);
    }
  });

  router.post('/open-login', async ({ json }) => {
    try {
      const r = await enqueue(async () => {
        const { cdp, tab } = await openTbCdp();
        try {
          await cdp.send('Page.bringToFront').catch(() => {});
          try { await cdpHttp('/json/activate/' + tab.id); } catch {}
          const target = 'https://login.taobao.com/havanaone/login/login.htm?bizName=taobao&redirectURL=' + encodeURIComponent('https://s.taobao.com/search?q=%E8%BF%9E%E8%A1%A3%E8%A3%99%20%E5%A5%B3');
          await cdp.send('Page.navigate', { url: target });
          await sleep(5000);
          // 点一下「扫码登录」标签以防默认停在密码登录
          await cdp.evaluate(`(() => {
            const els = [...document.querySelectorAll('a, span, div')].filter(e => (e.innerText||'').trim() === '扫码登录' && e.offsetParent);
            if (els.length) { els[0].click(); return 'clicked qr tab'; }
            return 'no qr tab needed';
          })()`).catch(() => '');
          await sleep(1500);
          const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 85 });
          const info = await cdp.evaluate('({url: location.href, title: document.title, hasQrImg: !!document.querySelector("img[src*=qr], img[class*=qr], canvas")})').catch(() => ({}));
          return { ...info, jpegBase64: shot.data };
        } finally { cdp.close(); }
      });
      json({ ok: true, ...r });
    } catch (e) {
      json({ ok: false, error: String(e.message || e) }, 500);
    }
  });

  router.get('/screenshot', async ({ json }) => {
    try {
      const { cdp } = await openTbCdp();
      try {
        await cdp.send('Page.bringToFront').catch(() => {});
        await sleep(400);
        const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 80 });
        const info = await cdp.evaluate('({url: location.href, title: document.title})').catch(() => ({}));
        json({ ok: true, ...info, jpegBase64: shot.data });
      } finally { cdp.close(); }
    } catch (e) {
      json({ ok: false, error: String(e.message || e) }, 500);
    }
  });


  router.get('/qr-image', async ({ json }) => {
    try {
      const { cdp } = await openTbCdp();
      try {
        const rect = await cdp.evaluate(`(() => {
          const c = [...document.querySelectorAll('canvas')].find(x => x.width >= 150 && x.width <= 300 && x.getBoundingClientRect().width > 100);
          if (!c) return null;
          const r = c.getBoundingClientRect();
          return { x: r.x + window.scrollX, y: r.y + window.scrollY, width: r.width, height: r.height };
        })()`);
        if (!rect) return json({ ok: false, error: '页面上没找到二维码，可能已登录或二维码区域已变化' });
        const pad = 16;
        const clip = { x: Math.max(0, rect.x - pad), y: Math.max(0, rect.y - pad), width: rect.width + pad * 2, height: rect.height + pad * 2, scale: 2 };
        const shot = await cdp.send('Page.captureScreenshot', { format: 'png', clip, captureBeyondViewport: true });
        json({ ok: true, pngBase64: shot.data, rect });
      } finally { cdp.close(); }
    } catch (e) {
      json({ ok: false, error: String(e.message || e) }, 500);
    }
  });

  router.post('/eval', async ({ readJson, json }) => {
    const b = await readJson(65536).catch(() => ({}));
    const expr = String(b.expr || '');
    if (!expr) return json({ ok: false, error: '缺少 expr' }, 400);
    try {
      const { cdp } = await openTbCdp();
      try {
        const u = await cdp.evaluate('location.hostname').catch(() => '');
        if (!/(^|[.])taobao[.]com$|(^|[.])tmall[.]com$/i.test(String(u))) {
          return json({ ok: false, error: '当前淘宝标签页不在淘宝域名下：' + u }, 400);
        }
        const v = await cdp.evaluate(expr, Number(b.timeoutMs) || 30000);
        json({ ok: true, value: v });
      } finally { cdp.close(); }
    } catch (e) {
      json({ ok: false, error: String(e.message || e) }, 500);
    }
  });

  return { id: 'taobao-store', name: '淘宝热门店铺图库', version: '0.1.0', mountPath: 'taobao-store', capabilities: ['taobao-store'] };
}
