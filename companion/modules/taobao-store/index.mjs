// 淘宝热门店铺图库模块：用服务器现有已登录 Edge 里独立的淘宝标签页抓「按销量排序」的热门款商品与高清模特图。
// 铁律：只复用我们自己标记过的淘宝标签页（globalThis.__iphonieTbTabId），绝不导航/关闭小红书标签页；
// 抓完自动跳回 about:blank 释放内存（服务器只有 4G 内存），登录 Cookie 保留在浏览器里不丢。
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

// alicdn 图片去尺寸后缀拿高清原图：xxx.jpg_60x60q90.jpg_.webp -> xxx.jpg
function cleanAlImg(u) {
  let s = String(u || '').trim();
  if (!s) return '';
  if (s.startsWith('//')) s = 'https:' + s;
  s = s.replace(/^http:\/\//i, 'https://').split('?')[0];
  const m = s.match(/^https?:\/\/[^\s/]+\/[^\s]+?\.(?:jpg|jpeg|png)/i);
  return m ? m[0] : s;
}

// 清理淘宝关键词：淘宝搜「连衣裙」比搜「连衣裙 穿搭」准得多
function cleanTbKeyword(kw) {
  return String(kw || '').replace(/穿搭/g, ' ').replace(/[\[\]【】]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
}

function extractItemIdFromUrl(u) {
  const m = String(u || '').match(/[?&](?:id|itemId|item_id)=(\d{8,14})/i) || String(u || '').match(/-(\d{10,14})\.htm/);
  return m ? m[1] : '';
}

// 递归扫描 mtop JSON，找出商品卡片对象（兼容淘宝多次改字段名）
function walkProducts(root, maxDepth = 15) {
  const found = new Map();
  const seen = new Set();
  function numOrStr(v) {
    if (typeof v === 'string') return v;
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
    if (v && typeof v === 'object') {
      const sub = v.text || v.priceText || v.value || v.showText || v.price || v.content;
      if (typeof sub === 'string' || typeof sub === 'number') return String(sub);
    }
    return '';
  }
  function walk(node, depth) {
    if (!node || typeof node !== 'object' || depth > maxDepth) return;
    if (seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
      for (const x of node) walk(x, depth + 1);
      return;
    }
    const rawId = node.item_id ?? node.itemId ?? node.nid ?? node.auctionId ?? node.item_id_str ?? '';
    const iid = String(rawId || '').trim();
    const rawTitle = node.title ?? node.itemTitle ?? node.shortTitle ?? '';
    const title = typeof rawTitle === 'string' ? rawTitle.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim() : '';
    if (/^\d{8,14}$/.test(iid) && title.length >= 4) {
      const picRaw = node.picUrl || node.pic || node.pictUrl || node.itemPic || node.coverUrl || node.img || (node.pictInfo && node.pictInfo.url) || '';
      let cover = typeof picRaw === 'string' ? picRaw : '';
      if (cover.startsWith('//')) cover = 'https:' + cover;
      if (cover && !/^https?:\/\//i.test(cover)) cover = cover.includes('/') ? 'https://img.alicdn.com/imgextra/' + cover.replace(/^\/+/, '') : '';
      cover = cleanAlImg(cover);
      const shop = String(node.shopTitle || node.shopName || node.shop_name || (node.shopInfo && (node.shopInfo.shopTitle || node.shopInfo.title || node.shopInfo.name)) || node.sellerNick || node.nick || '').trim().slice(0, 40);
      const price = (numOrStr(node.price) || numOrStr(node.reservePrice) || numOrStr(node.view_price) || numOrStr(node.actualPrice) || numOrStr(node.promotionPrice) || numOrStr(node.zk_final_price) || numOrStr(node.priceShow)).match(/\d+(?:\.\d+)?/)?.[0] || '';
      const salesRaw = numOrStr(node.realSales || node.sellCount || node.volume || node.soldCount || node.sales || node.salesCount || node.payNum || node.dealCount || node.monthSold || '');
      const sales = salesRaw ? (/[人单件]+/.test(salesRaw) ? salesRaw.slice(0, 20) : `${salesRaw}人付款`) : '';
      if (!found.has(iid)) {
        found.set(iid, { itemId: iid, title: title.slice(0, 80), shop, price, sales, cover, url: `https://item.taobao.com/item.htm?id=${iid}` });
      }
    }
    for (const k of Object.keys(node)) {
      if (k === '__proto__' || k === 'constructor') continue;
      try { walk(node[k], depth + 1); } catch {}
    }
  }
  walk(root, 0);
  return [...found.values()];
}

// 从页面 DOM 抓搜索卡片（顺序与淘宝展示一致，方便按销量顺序入库）
const DOM_SEARCH_JS = `(() => {
  const links = [...document.querySelectorAll('a')].filter(a => /item\\.htm|[?&]id=\\d{8,14}/.test(a.href || '') || /detail\\.tmall\\.com\\/item/.test(a.href || ''));
  const out = new Map();
  for (const a of links) {
    const m = (a.href || '').match(/[?&](?:id|itemId|item_id)=(\\d{8,14})/i);
    if (!m) continue;
    const iid = m[1];
    let box = a;
    for (let k = 0; k < 6 && box.parentElement; k++) {
      const t = (box.innerText || '').replace(/\\s+/g, ' ').trim();
      if (t.length >= 28 && t.length <= 600) break;
      box = box.parentElement;
    }
    const lines = String(box.innerText || '').split('\\n').map(s => s.trim()).filter(Boolean);
    const imgEl = box.querySelector('img') || a.querySelector('img');
    let cover = String((imgEl && (imgEl.currentSrc || imgEl.src || imgEl.getAttribute('data-src'))) || '');
    if (cover.startsWith('//')) cover = 'https:' + cover;
    if (/alicdn\\.com/.test(cover)) {
      cover = cover.split('?')[0];
      const cm = cover.match(/^https?:\\/\\/[^\\s\\/]+\\/[^\\s]+?\\.(?:jpg|jpeg|png)/i);
      if (cm) cover = cm[0];
    } else cover = '';
    const priceLine = lines.find(s => /[¥￥]\\s*\\d/.test(s)) || '';
    const pm = priceLine.match(/(\\d+(?:\\.\\d+)?)/);
    const salesLine = lines.find(s => /(\\d.*?(人付款|人收货|已售|人购买|销量))/.test(s)) || '';
    const sm = salesLine.match(/(\\d+(?:\\.\\d+)?\\s*[万+]*\\s*(?:人付款|人收货|人购买|已售\\S*|销量\\S*))/);
    const shopLine = lines.find(s => /旗舰店|专营店|专卖店|工厂店|原创|自制/.test(s) && s.length <= 24) || '';
    let title = lines.filter(s => s.length >= 6 && s.length <= 120 && !/[¥￥]/.test(s) && !/人付款|人收货|旗舰店|专营店|回头客|官方正品|满\\d/.test(s))[0] || '';
    if (!title && imgEl && imgEl.alt) title = imgEl.alt.trim();
    const ex = out.get(iid) || {};
    out.set(iid, {
      itemId: iid,
      title: title || ex.title || '',
      shop: shopLine || ex.shop || '',
      price: (ex.price || (pm && pm[1]) || ''),
      sales: ex.sales || (sm && sm[1].replace(/\\s+/g, '')) || salesLine.slice(0, 16) || '',
      cover: cover || ex.cover || '',
      url: 'https://item.taobao.com/item.htm?id=' + iid
    });
  }
  // 兜底：按「人付款/人收货/已售」文字定位卡片容器，兼容新版卡片链接写法
  const payDivs = [...document.querySelectorAll('div')].filter(e => /人付款|人收货|已售/.test(e.innerText || ''));
  const leaves = payDivs.filter(e => !payDivs.some(o => o !== e && e.contains(o)));
  for (const leaf of leaves) {
    let box = leaf;
    for (let i = 0; i < 6 && box.parentElement; i++) {
      box = box.parentElement;
      const t = (box.innerText || '').trim();
      if (box.querySelector('img') && t.length >= 30 && t.length <= 600) break;
    }
    const html = box.innerHTML || '';
    let m = (box.querySelector('a')?.href || '').match(/[?&]id=(\d{8,14})/i) || html.match(/[?&]id=(\d{8,14})/i);
    let iid = m ? m[1] : '';
    const imgEl = box.querySelector('img');
    let cover = String((imgEl && (imgEl.currentSrc || imgEl.src)) || '');
    if (cover.startsWith('//')) cover = 'https:' + cover;
    const cm = cover.match(/^https?:\/\/[^\s\/]+\/[^\s]+?\.(?:jpg|jpeg|png)/i);
    cover = (cm && /alicdn\.com/.test(cover)) ? cm[0] : '';
    if (!iid) {
      const dm = box.outerHTML.slice(0, 2000).match(/(?:data-nid|data-id|itemid|item_id)["'=:\s]+(\d{8,14})/i);
      if (dm) iid = dm[1];
    }
    if (!iid || !cover || out.has(iid)) continue;
    const lines = String(box.innerText || '').split('\n').map(s => s.trim()).filter(Boolean);
    const title = lines.find(s => s.length >= 6 && s.length <= 120 && !/[¥￥]/.test(s) && !/人付款|人收货|已售|旗舰店|专营|回头客|官方正品|满\d|包邮|退货|补贴/.test(s)) || (imgEl && imgEl.alt || '').trim();
    const shopLine2 = lines.filter(s => s.length >= 2 && s.length <= 28 && !/[¥￥]|人付款|人收货|已售|^\d/.test(s) && /店|专营|旗舰|原创|定制|工厂|STUDIO|Studio|衣橱|女装|工作室/.test(s)).pop() || '';
    const priceLine = lines.find(s => /[¥￥]/.test(s)) || '';
    const pm = priceLine.match(/(\d+(?:\.\d+)?)/);
    const salesLine = lines.find(s => /人付款|人收货|已售/.test(s)) || '';
    const sm = salesLine.match(/[\d.]+\s*万?\+?\s*(?:人付款|人收货|人购买)/);
    out.set(iid, {
      itemId: iid,
      title: title || '淘宝商品',
      shop: shopLine2,
      price: pm ? pm[1] : '',
      sales: sm ? sm[0].replace(/\s+/g, '') : salesLine.slice(0, 16),
      cover,
      url: 'https://item.taobao.com/item.htm?id=' + iid
    });
  }
  return [...out.values()];
})()`;

// 商品详情页抓主图（5张高清模特图）+ SKU颜色图（干净单品图）
const DOM_DETAIL_JS = `(() => {
  const cleanAl = (u) => {
    let s = String(u || '').trim();
    if (s.startsWith('//')) s = 'https:' + s;
    s = s.replace(/^http:\\/\\//i, 'https://').split('?')[0];
    const m = s.match(/^https?:\\/\\/[^\\s\\/]+\\/[^\\s]+?\\.(?:jpg|jpeg|png)/i);
    return m ? m[0] : '';
  };
  const bad = /logo|icon|avatar|\\.gif|banner|sprite|loading|placeholder/i;
  const large = [], thumbs = [];
  for (const im of document.querySelectorAll('img')) {
    const raw = im.currentSrc || im.src || im.getAttribute('data-src') || '';
    if (!raw || !/alicdn\\.com/.test(raw) || bad.test(raw)) continue;
    const r = im.getBoundingClientRect();
    const u = cleanAl(raw);
    if (!u) continue;
    if (r.width >= 170 && r.height >= 170 && r.height <= r.width * 1.75 && r.top > -200 && r.top < 1600) large.push(u);
    else if (r.width >= 35 && r.width <= 110 && r.top > -100 && r.top < 1600) thumbs.push(u);
  }
  const title = (document.querySelector('h1')?.innerText || document.title || '').replace(/[-—_](淘宝网|天猫).*$/i, '').replace(/-\\s*(taobao|tmall).*$/i, '').trim().slice(0, 80);
  const bodyText = (document.body?.innerText || '').slice(0, 3000);
  const priceM = bodyText.match(/[¥￥]\\s*(\\d+(?:\\.\\d+)?)/);
  const salesM = bodyText.match(/(已售\\s*[\\d.]+\\s*[万+]*|[\\d.]+\\s*万?\\s*人付款)/);
  const shopLink = [...document.querySelectorAll('a')].find(a => /shop\\d+|\\.taobao\\.com\\/shop|tmall\\.com\\/$/.test(a.href || '') && (a.innerText || '').trim().length >= 2 && (a.innerText || '').trim().length <= 24);
  return { title, large: [...new Set(large)], thumbs: [...new Set(thumbs)], price: priceM ? priceM[1] : '', sales: salesM ? salesM[1].replace(/\\s+/g, '') : '', shopDom: shopLink ? shopLink.innerText.trim() : '', textHead: bodyText.replace(/\\s+/g, ' ').slice(0, 200) };
})()`;

function pickDetailFromBodies(bodies) {
  const mainImgs = [], skuImgs = [], other = { title: '', shop: '', price: '', sales: '' };
  const seenO = new Set();
  const cleanArr = arr => arr.map(cleanAlImg).filter(u => u && !/\.gif$/i.test(u) && /alicdn\.com/.test(u));
  function walk(node, depth, keyHint = '') {
    if (!node || typeof node !== 'object' || depth > 14 || seenO.has(node)) return;
    seenO.add(node);
    if (Array.isArray(node)) {
      // images 数组：元素全是 alicdn 图片字符串
      if (node.length >= 3 && node.length <= 20 && node.every(x => typeof x === 'string' && /alicdn\.com|O1CN|^\/\/|^i\d\//.test(x))) {
        const arr = cleanArr(node.map(x => String(x).startsWith('//') || String(x).startsWith('http') ? x : 'https://img.alicdn.com/imgextra/' + String(x).replace(/^\/+/, '')));
        if (arr.length >= 3 && /images|imageList|pics|mainImages/i.test(keyHint) && mainImgs.length < arr.length) mainImgs.push(...arr);
        else if (arr.length >= 3 && !mainImgs.length) mainImgs.push(...arr);
      }
      for (const x of node) walk(x, depth + 1, keyHint);
      return;
    }
    // SKU 颜色图字段
    for (const k of ['image', 'imgUrl', 'skuImage', 'skuImg']) {
      const v = node[k];
      if (typeof v === 'string' && /alicdn\.com|imgextra|^\/\/|^i\d\//.test(v)) {
        const u = cleanAlImg(v.startsWith('//') || v.startsWith('http') ? v : 'https://img.alicdn.com/imgextra/' + v.replace(/^\/+/, ''));
        if (u) skuImgs.push(u);
      }
    }
    if (!other.title) {
      const t = node.title || node.itemTitle || node.shortTitle;
      if (typeof t === 'string' && t.length >= 4 && t.length < 100 && !/[<>]/.test(t)) other.title = t.trim();
    }
    if (!other.shop) {
      const s = node.shopName || node.shopTitle || node.sellerNick || node.shop_name;
      if (typeof s === 'string' && s.trim().length >= 2) other.shop = s.trim().slice(0, 40);
    }
    if (!other.price) {
      const p = node.price || node.promotionPrice || node.zk_final_price || (node.priceText && typeof node.priceText === 'string' ? node.priceText : '');
      const m = String(p || '').match(/\d+(?:\.\d+)?/);
      if (m && Number(m[0]) >= 1 && Number(m[0]) < 100000) other.price = m[0];
    }
    for (const k of Object.keys(node)) {
      if (k === '__proto__' || k === 'constructor') continue;
      try { walk(node[k], depth + 1, k); } catch {}
    }
  }
  for (const b of bodies) {
    try { walk(JSON.parse(b.body), 0); } catch {}
  }
  return { mainImgs: [...new Set(mainImgs)], skuImgs: [...new Set(skuImgs)], ...other };
}

export async function registerTaobaoStoreModule(router, ctx) {
  let chain = Promise.resolve();
  const enqueue = fn => { const p = chain.then(fn, fn); chain = p.then(() => {}, () => {}); return p; };
  let lastSearchAt = 0;
  const SEARCH_GAP_MS = 7000; // 淘宝搜索防频繁保底间隔

  async function getCookieFlags() {
    try {
      const t = await findTbTab();
      const c = new CdpSession(t.webSocketDebuggerUrl);
      await c.ready;
      try {
        const ck = await c.send('Network.getAllCookies');
        const names = new Set((ck.cookies || []).filter(x => /taobao\.com|tmall\.com$/.test(x.domain || '')).map(x => x.name));
        return { cookie2: names.has('cookie2'), sgcookie: names.has('sgcookie'), lgc: names.has('lgc'), tracknick: names.has('tracknick') };
      } finally { c.close(); }
    } catch { return {}; }
  }

  async function isLoggedIn() {
    const t = await findTbTab();
    const c = new CdpSession(t.webSocketDebuggerUrl);
    await c.ready;
    try {
      const ck = await c.send('Network.getAllCookies');
      const names = new Set((ck.cookies || []).filter(x => /taobao\.com|tmall\.com$/.test(x.domain || '')).map(x => x.name));
      return names.has('cookie2') && (names.has('sgcookie') || names.has('lgc') || names.has('tracknick'));
    } finally { c.close(); }
  }

  async function findTbTab() {
    const list = await cdpHttp('/json/list');
    const pages = list.filter(t => t.type === 'page');
    const savedId = globalThis.__iphonieTbTabId || '';
    let t = savedId ? pages.find(x => x.id === savedId) : null;
    if (!t) {
      t = pages.find(x => /login\.taobao\.com|passport\.taobao\.com|s\.taobao\.com\/search|item\.taobao\.com|detail\.tmall\.com\/item/.test(x.url || ''));
    }
    if (!t) {
      t = await cdpHttp('/json/new?about:blank', 'PUT');
    }
    globalThis.__iphonieTbTabId = t.id;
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

  // 导航并收集 mtop 接口响应体
  async function navCollect(cdp, url, { apiFilter, readyJs, timeoutMs = 13000, scrolls = 1, skipNavigate = false } = {}) {
    const bodies = [];
    const reqMap = new Map();
    const onReq = p => { if (p?.request?.url && /mtop|h5api\.m\.taobao\.com/.test(p.request.url)) reqMap.set(p.requestId, p.request.url); };
    const onFin = p => {
      const u = reqMap.get(p.requestId);
      if (!u) return;
      reqMap.delete(p.requestId);
      if (!apiFilter.test(u)) return;
      if (bodies.length >= 10) return;
      cdp.send('Network.getResponseBody', { requestId: p.requestId }).then(rb => {
        if (rb && rb.body && rb.body.length > 100 && rb.body.length < 6000000) bodies.push({ url: u, body: rb.body });
      }).catch(() => {});
    };
    cdp.on('Network.requestWillBeSent', onReq);
    cdp.on('Network.loadingFinished', onFin);
    await cdpHttp('/json/activate/' + globalThis.__iphonieTbTabId).catch(() => {});
    if (!skipNavigate) await cdp.send('Page.navigate', { url });
    const t0 = Date.now();
    let lastReady = '';
    while (Date.now() - t0 < timeoutMs) {
      await sleep(800);
      const r = await cdp.evaluate(readyJs).catch(() => null);
      if (r && r.ok) { lastReady = 'ready'; break; }
      lastReady = r ? (r.state || 'wait') : 'err';
    }
    await sleep(1600);
    for (let s = 0; s < scrolls; s++) {
      await cdp.evaluate('window.scrollTo(0, (document.documentElement.scrollHeight || 2000) * 0.7)').catch(() => '');
      await sleep(1800);
    }
    await sleep(600);
    return { bodies, lastReady, elapsedMs: Date.now() - t0 };
  }

  async function releaseTab() {
    try {
      const list = await cdpHttp('/json/list');
      const t = list.find(x => x.id === globalThis.__iphonieTbTabId);
      if (t) {
        const c = new CdpSession(t.webSocketDebuggerUrl);
        await c.ready;
        await c.send('Page.navigate', { url: 'about:blank' }, 10000).catch(() => {});
        c.close();
      }
    } catch {}
  }

  async function doSearch({ keyword, cat = '', channel = 'taobao', sort = 'sale-desc', maxItems = 44, scrolls = 1, extraChannels = [] }) {
    const kwClean = cleanTbKeyword(keyword || '连衣裙 女') || '连衣裙 女';
    const finalKw = (channel === 'taobao' && !/女|裙|毛衣|大衣|针织|衬衫|卫衣|风衣|裤/.test(kwClean)) ? kwClean + ' 女' : kwClean;
    const sortKey = ['sale-desc', '_coeff', 'price-asc', 'price-desc'].includes(sort) ? sort : 'sale-desc';
    const searchUrl = `https://s.taobao.com/search?q=${encodeURIComponent(finalKw)}&sort=${encodeURIComponent(sortKey)}`;

    const gap = Date.now() - lastSearchAt;
    if (gap < SEARCH_GAP_MS) await sleep(SEARCH_GAP_MS - gap);
    lastSearchAt = Date.now();

    let rawList = [], pageState = {}, mtopCount = 0;
    try {
      const { cdp } = await openTbCdp();
      try {
        const curInfo = await cdp.evaluate('location.href').then(u => { try { return new URL(String(u || 'about:blank')); } catch { return null; } }).catch(() => null);
        let reuseCurrent = false;
        if (curInfo && curInfo.hostname === 's.taobao.com' && curInfo.pathname.indexOf('/search') === 0) {
          const curQ = (curInfo.searchParams.get('q') || '').trim();
          if (curQ === finalKw || curQ.replace(/\s+/g, '') === finalKw.replace(/\s+/g, '')) {
            const hasCards = await cdp.evaluate("(document.body && document.body.innerText ? (document.body.innerText.match(/人付款|人收货/g) || []).length : 0)").catch(() => 0);
            if (Number(hasCards || 0) >= 4) reuseCurrent = true;
          }
        }
        const readyJs = `(() => {
          const t = (document.body && document.body.innerText || '').slice(0, 1500);
          const links = [...document.querySelectorAll('a')].filter(a => /item\\.htm|[?&]id=\\d{8,14}/.test(a.href || '')).length;
          const payHits = (document.body.innerText.match(/人付款|人收货/g) || []).length;
          const hasCards = links >= 6 || payHits >= 4;
          const loginIframe = [...document.querySelectorAll('iframe')].some(f => /login\\.taobao\\.com\\/member\\/login/.test(f.src || ''));
          if (location.hostname.indexOf('login.taobao.com') >= 0 || location.hostname.indexOf('passport.taobao.com') >= 0) return {ok:false, state:'needLogin'};
          if (!hasCards && loginIframe) return {ok:false, state:'needLogin'};
          if (/安全验证|拖动滑块|按住滑块/.test(t) && !hasCards) return {ok:false, state:'captcha'};
          return {ok: hasCards, state: 'links=' + links + ',pay=' + payHits};
        })()`;
        const r = await navCollect(cdp, searchUrl, { apiFilter: /mtop\.(relationrecommend|taobao\.search|recommend|shop)/i, readyJs, timeoutMs: reuseCurrent ? 6000 : 16000, scrolls, skipNavigate: reuseCurrent });
        mtopCount = r.bodies.length;
        pageState = await cdp.evaluate(`(() => {
          const u = location.href, t = (document.body?.innerText || '').slice(0, 500);
          const payHits = (document.body.innerText.match(/人付款|人收货/g) || []).length;
          const loginIframe = [...document.querySelectorAll('iframe')].some(f => /login\\.taobao\\.com\\/member\\/login/.test(f.src || ''));
          return { url: u, title: document.title, needLogin: u.indexOf('login.taobao.com') >= 0 || u.indexOf('passport.taobao.com') >= 0 || (payHits === 0 && loginIframe), captcha: /安全验证|拖动滑块|按住滑块/.test(t) && payHits === 0, textHead: t.replace(/\\s+/g, ' ').slice(0, 120) };
        })()`).catch(() => ({ url: '', textHead: '' }));
        if (pageState.needLogin) {
          return { ok: false, needLogin: true, error: '淘宝还没登录或登录已过期，请重新扫码登录' };
        }
        if (pageState.captcha) {
          return { ok: false, captcha: true, rateLimited: true, error: '淘宝弹出了滑块验证，需要到服务器浏览器窗口滑一下' };
        }
        const mtopItems = [];
        for (const b of r.bodies) {
          try { mtopItems.push(...walkProducts(JSON.parse(b.body))); } catch {}
        }
        const domItems = await cdp.evaluate(DOM_SEARCH_JS).catch(() => []) || [];
        const mtopMap = new Map(mtopItems.map(x => [x.itemId, x]));
        const seen = new Set();
        // DOM 顺序为主（对应销量排序顺序），用 mtop 补齐字段；DOM 没抓到的 mtop 商品排后面
        const orderedIds = [...domItems.map(x => x.itemId), ...mtopItems.map(x => x.itemId)];
        for (const iid of orderedIds) {
          if (seen.has(iid)) continue;
          seen.add(iid);
          const m = mtopMap.get(iid) || {}, d = domItems.find(x => x.itemId === iid) || {};
          const cover = m.cover || d.cover || '';
          if (!cover) continue;
          rawList.push({
            id: 'tb_' + iid,
            platform: 'taobao',
            itemId: iid,
            url: m.url || d.url || `https://item.taobao.com/item.htm?id=${iid}`,
            itemUrl: m.url || d.url || `https://item.taobao.com/item.htm?id=${iid}`,
            title: m.title || d.title || '淘宝商品',
            shop: m.shop || d.shop || '',
            author: m.shop || d.shop || '',
            likes: m.sales || d.sales || '',
            price: m.price || d.price || '',
            sales: m.sales || d.sales || '',
            cover,
            images: [cover],
            noteLoaded: false,
            desc: '',
            shopUrl: '',
          });
          if (rawList.length >= Math.min(60, Math.max(8, maxItems))) break;
        }
      } finally { cdp.close(); }
    } finally {
      await releaseTab();
    }

    const bridge = globalThis.__iphonieStoreBridge;
    let merged = { added: 0, touched: [], total: 0 }, matched = [];
    if (bridge && rawList.length) {
      const extra = new Set(extraChannels);
      // 按渠道决定打标：taobao 热店频道；trend 当季流行；普通分类只挂 cats + tb 标记（也进淘宝热店）
      const optChannel = channel === 'trend' ? 'trend' : 'taobao';
      const list = rawList.map(x => {
        const chs = new Set(['tb', ...extra]);
        if (channel === 'trend') chs.add('trend');
        else chs.add('taobao');
        x.channels = [...chs];
        x.cats = cat ? [cat] : [];
        return x;
      });
      const mr = await bridge.addItems(list, cat, { channel: optChannel });
      merged = { added: mr.added, total: mr.total };
      const allList = await bridge.list();
      const wantIds = new Set(rawList.map(x => x.id));
      matched = allList.filter(x => wantIds.has(x.id)).slice(0, maxItems);
    }

    return {
      ok: true, keyword: kwClean, searchUrl, found: rawList.length, added: merged.added, total: merged.total,
      matched, touched: matched, captcha: false, rateLimited: false, source: 'taobao', mtopBodies: mtopCount,
    };
  }

  async function doFetchItem({ id, url = '' }) {
    const iid = String(id || '').replace(/^tb_/, '') || extractItemIdFromUrl(url);
    if (!/^\d{8,14}$/.test(iid)) return { ok: false, error: '商品编号无效' };
    const target = url && /taobao\.com|tmall\.com/i.test(url) ? url : `https://item.taobao.com/item.htm?id=${iid}`;
    const { cdp } = await openTbCdp();
    let detail = null, bodiesInfo = { mainImgs: [], skuImgs: [] }, pageInfo = {};
    try {
      const readyJs = `(() => {
        const u = location.href, t = (document.body?.innerText || '').slice(0, 600);
        if (u.indexOf('login.taobao.com') >= 0) return {ok:false, state:'needLogin'};
        const n = [...document.querySelectorAll('img')].filter(im => /alicdn\\.com/.test(im.src || '') && im.getBoundingClientRect().width >= 170).length;
        if (/安全验证|拖动滑块/.test(t) && n === 0) return {ok:false, state:'captcha'};
        return {ok: n >= 2 || t.length > 1500, state: 'n=' + n};
      })()`;
      const r = await navCollect(cdp, target, { apiFilter: /mtop\.taobao\.(pcdetail|detail)/i, readyJs, timeoutMs: 12000, scrolls: 0 });
      pageInfo = await cdp.evaluate('({url: location.href, needLogin: location.href.indexOf("login.taobao.com") >= 0})').catch(() => ({}));
      if (pageInfo.needLogin) return { ok: false, needLogin: true, error: '淘宝登录已失效，需要重新扫码' };
      detail = await cdp.evaluate(DOM_DETAIL_JS).catch(() => null);
      bodiesInfo = pickDetailFromBodies(r.bodies);
      const images = [...new Set([...(bodiesInfo.mainImgs || []), ...(detail?.large || []), ...(detail?.thumbs || []), ...(bodiesInfo.skuImgs || [])])].slice(0, 14);
      return {
        ok: images.length > 0,
        images,
        mainCount: (bodiesInfo.mainImgs?.length || detail?.large?.length || 0),
        skuCount: bodiesInfo.skuImgs?.length || 0,
        title: bodiesInfo.title || detail?.title || '',
        shop: bodiesInfo.shop || detail?.shopDom || '',
        price: bodiesInfo.price || detail?.price || '',
        sales: detail?.sales || bodiesInfo.sales || '',
        itemUrl: target,
        url: pageInfo.url || target,
      };
    } finally {
      cdp.close();
      await releaseTab();
    }
  }

  router.get('/status', async ({ json }) => {
    try {
      const { cdp, tab } = await openTbCdp();
      let page = {};
      try {
        page = await cdp.evaluate('({url: location.href, title: document.title, hasLoginBtn: (document.body?.innerText||"").indexOf("亲，请登录")>=0})').catch(e => ({ err: String(e.message || e) }));
      } finally { cdp.close(); }
      const cookieFlags = await getCookieFlags();
      let sessionOk = false;
      if (cookieFlags.cookie2 && /taobao\.com|tmall\.com/.test(String(page.url || ''))) {
        const { cdp: c2 } = await openTbCdp();
        try {
          const r = await c2.evaluate(`new Promise(resolve => {
            const m = window.mtop || (window.lib && window.lib.mtop);
            if (!m || !m.request) return resolve(false);
            try { m.request({api:'mtop.user.getUserSimple', v:'1.0', type:'GET', dataType:'json', data:{}}, ok => resolve(!(ok && ok.ret && String(ok.ret[0]).includes('SESSION'))), err => resolve(!(err && err.ret && String(err.ret[0]).includes('SESSION')))); } catch (e) { resolve(false); }
            setTimeout(() => resolve(false), 6000);
          })`, 9000).catch(() => false);
          sessionOk = Boolean(r);
        } finally { c2.close(); }
      }
      const loggedIn = Boolean(cookieFlags.cookie2 && sessionOk);
      json({ ok: true, tabId: tab.id, loggedIn, cookieFlags, sessionOk, ...page, freeMemGB: freeMemGB() });
    } catch (e) {
      json({ ok: false, error: String(e.message || e), hint: '确保服务器浏览器（9333 端口）正在运行' }, 500);
    }
  });

  router.post('/open-login', async ({ json }) => {
    try {
      const r = await enqueue(async () => {
        const { cdp, tab } = await openTbCdp();
        try {
          await cdpHttp('/json/activate/' + tab.id).catch(() => {});
          const target = 'https://login.taobao.com/havanaone/login/login.htm?bizName=taobao&redirectURL=' + encodeURIComponent('https://s.taobao.com/search?q=%E8%BF%9E%E8%A1%A3%E8%A3%99%20%E5%A5%B3&sort=sale-desc');
          await cdp.send('Page.navigate', { url: target });
          await sleep(5000);
          await cdp.evaluate(`(() => {
            const els = [...document.querySelectorAll('a, span, div')].filter(e => (e.innerText||'').trim() === '扫码登录' && e.offsetParent);
            if (els.length) { els[0].click(); return 'clicked qr tab'; }
            return 'no qr tab needed';
          })()`).catch(() => '');
          await sleep(1500);
          const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 85 });
          const info = await cdp.evaluate('({url: location.href, title: document.title})').catch(() => ({}));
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

  router.post('/search', async ({ readJson, json }) => {
    const b = await readJson(65536).catch(() => ({}));
    try {
      const r = await enqueue(() => doSearch({
        keyword: b.keyword || '连衣裙 女', cat: String(b.cat || ''), channel: String(b.channel || 'taobao'),
        sort: String(b.sort || 'sale-desc'), maxItems: Math.min(60, Math.max(8, Number(b.maxItems) || 44)),
        scrolls: Math.min(2, Math.max(0, Number(b.scrolls ?? 1))), extraChannels: Array.isArray(b.extraChannels) ? b.extraChannels : [],
      }));
      json(r, r.ok ? 200 : 502);
    } catch (e) {
      json({ ok: false, error: String(e?.message || e) }, 500);
    }
  });

  router.post('/item', async ({ readJson, json }) => {
    const b = await readJson(65536).catch(() => ({}));
    try {
      const out = await enqueue(() => doFetchItem({ id: String(b.id || b.itemId || ''), url: String(b.url || '') }));
      if (out.ok && globalThis.__iphonieStoreBridge) {
        const poolId = String(b.id || '').startsWith('tb_') ? String(b.id) : 'tb_' + (out.itemUrl ? extractItemIdFromUrl(out.itemUrl) : String(b.id || b.itemId || ''));
        const known = (await globalThis.__iphonieStoreBridge.list()).find(x => x.id === poolId);
        if (known) {
          await globalThis.__iphonieStoreBridge.patch(poolId, {
            images: out.images, noteLoaded: true,
            ...(out.title ? { title: out.title.slice(0, 80) } : {}),
            ...(out.shop ? { shop: out.shop, author: out.shop } : {}),
            ...(out.price ? { price: out.price } : {}),
            ...(out.sales ? { sales: out.sales, likes: out.sales } : {}),
          });
        }
      }
      json(out, out.ok || out.needLogin ? 200 : 502);
    } catch (e) {
      json({ ok: false, error: String(e?.message || e) }, 500);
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
        if (u && !/(^|[.])taobao[.]com$|(^|[.])tmall[.]com$/i.test(String(u)) && u !== 'about:blank') {
          return json({ ok: false, error: '当前淘宝标签页不在淘宝域名下：' + u }, 400);
        }
        const v = await cdp.evaluate(expr, Number(b.timeoutMs) || 30000);
        json({ ok: true, value: v });
      } finally { cdp.close(); }
    } catch (e) {
      json({ ok: false, error: String(e.message || e) }, 500);
    }
  });


  // ================= 免登录热门品牌官方商城直供（UR 官方商城，跟天猫 UR 旗舰店同一批当季款） =================
  // 优势：纯服务器后端 HTTP 请求，不需要登录淘宝、不用开浏览器、不占内存、不触发淘宝风控。
  const UR_API = 'https://kirin-api.ur.com.cn';
  // UR 官方商城真实分类 ID（来自官方 /mall/saleCategory/listAll）
  const UR_CAT_IDS = {
    dress: ['4766180823763504394', '4766180823763504395', '4766180823763504400', '4766180823763504377'],
    coat: ['4766180823763504369', '4911010956366422100', '4766180823763504371', '4766180823763504370', '4911010871851193434'],
    knit: ['4766180823763504375'],
    skirt: ['4766180823763504403', '4766180823763504405', '4766180823763504404', '4766180823763504365'],
    pants: ['4799969571315599383', '4766180823763504364', '4893637907618039818', '4893637958177228921'],
    shirt: ['4766180823763504383', '4766180823763504384', '4766180823763504385'],
    top: ['4766180823763504388', '4766180823763504391', '4766180823763504392'],
    suit: ['4766180823763504370'],
    style_work: ['4766180823763504370', '4766180823763504383'],
    style_simple: ['4766180823763504394', '4766180823763504375'],
    trend: ['4841707924029331483'], // 热销 -> 每周新品 -> 优先上新
    all: ['4766180823763504393', '4766180823763504375', '4766180823763504366', '4766180823763504402', '4766180823763504409'],
  };
  const UR_NON_CLOTH_RE = /(棒球帽|帽子|渔夫帽|针织帽|手提包|单肩包|斜挎包|托特包|腋下包|链条包|双肩包|钱包|卡包|女鞋|男鞋|运动鞋|帆布鞋|单鞋|高跟鞋|短靴|长靴|靴子|凉鞋|拖鞋|袜子|短袜|长筒袜|腰带|皮带|围巾|丝巾|披肩|项链|手链|耳环|耳钉|戒指|墨镜|太阳镜|眼镜|香水|发夹|发圈|发箍|手套)/;

  function urHeaders() {
    return {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Origin': 'https://www.ur.com.cn',
      'Referer': 'https://www.ur.com.cn/',
      'brandCode': 'UR001',
      'Content-Type': 'application/json',
    };
  }

  async function urApi(path, method = 'GET', body = null) {
    const res = await fetch(UR_API + path, {
      method,
      headers: urHeaders(),
      body: body != null ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error('UR 接口 HTTP ' + res.status);
    const d = await res.json();
    if (!d || d.success !== true) throw new Error('UR 接口返回异常：' + String(d?.message || d?.defaultMessages || '未知'));
    return d.data;
  }

  function fmtUrSales(v) {
    const n = Number(v || 0);
    if (!n) return '';
    if (n >= 10000) return (n / 10000).toFixed(n >= 100000 ? 0 : 1).replace(/\.0$/, '') + '万人付款';
    return n + '人付款';
  }

  function cleanUrTitle(name) {
    return String(name || 'UR 当季新款').replace(/^【[^】]+】/, '').replace(/[#＃].*$/, '').replace(/\++$/, '').trim() || 'UR 当季新款';
  }

  function urMediaUrl(m) {
    if (!m) return '';
    if (typeof m === 'string') return m.startsWith('http') ? m : '';
    const p = String(m.path || m.url || '');
    if (!p) return '';
    if (p.startsWith('http')) return p;
    const host = String(m.host || 'https://ufm-prod-bucket.obs.cn-south-1.myhuaweicloud.com:443').replace(/\/$/, '');
    return host + (p.startsWith('/') ? p : '/' + p);
  }

  function pickUrImages(info) {
    const groups = Array.isArray(info?.slideImageList) ? info.slideImageList : [];
    const cover = String(info?.coverImage || '');
    const coverPrefix = cover.split('/').pop().replace(/_\d+\.jpg.*$/i, '');
    let gi = groups.findIndex(g => String(g.skcCode || '') === coverPrefix);
    if (gi < 0) gi = groups.findIndex(g => (g.medias || []).some(m => urMediaUrl(m) === cover));
    if (gi < 0) gi = 0;
    const out = [];
    const push = u => { if (u && !out.includes(u)) out.push(u); };
    const primary = groups[gi];
    if (primary) {
      const urls = (primary.medias || []).map(urMediaUrl).filter(Boolean).sort((a, b) => {
        const na = parseInt((a.match(/_(\d+)\.jpg/i) || [])[1] || '99', 10);
        const nb = parseInt((b.match(/_(\d+)\.jpg/i) || [])[1] || '99', 10);
        return na - nb;
      });
      for (const u of urls) push(u);
    }
    // 补充其他颜色的上身图（第1张）和平铺图（第6张），让用户有多种颜色可挑
    for (let i = 0; i < groups.length && out.length < 10; i++) {
      if (i === gi) continue;
      const urls = (groups[i].medias || []).map(urMediaUrl).filter(Boolean);
      const u1 = urls.find(u => /_1\.jpg/i.test(u)) || urls[0];
      push(u1);
    }
    for (let i = 0; i < groups.length && out.length < 10; i++) {
      if (i === gi) continue;
      const urls = (groups[i].medias || []).map(urMediaUrl).filter(Boolean);
      const u6 = urls.find(u => /_6\.jpg/i.test(u));
      push(u6);
    }
    return out.slice(0, 10);
  }

  async function mapPoolLimit(arr, limit, worker) {
    const out = [];
    let idx = 0;
    async function next() {
      while (idx < arr.length) {
        const cur = arr[idx++];
        try { out.push(await worker(cur)); } catch { out.push(null); }
      }
    }
    await Promise.all(Array.from({ length: Math.min(limit, Math.max(1, arr.length)) }, next));
    return out.filter(Boolean);
  }

  async function urSearchOnce({ saleCategoryId = '', keyword = '', pageNum = 1, pageSize = 36 }) {
    const data = await urApi('/mall/product/search', 'POST', {
      pageNum, pageSize, keyword: String(keyword || ''), series: '', productGroupIdList: [],
      minSalePrice: '', maxSalePrice: '', saleCategoryId: String(saleCategoryId || ''), activityId: '',
      sortBySalePrice: false, sortBySalesVolume: true, sortType: 'SalesVolume',
    });
    return Array.isArray(data?.list) ? data.list : [];
  }

  async function urBuildPoolItems(rawList, cat, extraChs = [], wantN = 24) {
    const clean = rawList.filter(x => x && x.id && x.name && !UR_NON_CLOTH_RE.test(x.name));
    // 优先按列表顺序（销量从高到低），去重
    const seen = new Set();
    const dedup = [];
    for (const x of clean) { if (!seen.has(x.id)) { seen.add(x.id); dedup.push(x); } }
    const chosen = dedup.slice(0, wantN);
    const details = await mapPoolLimit(chosen, 4, async it => {
      try { return await urApi(`/mall/product/mini/${encodeURIComponent(it.id)}/info`); } catch { return null; }
    });
    const byId = new Map(details.filter(Boolean).map(d => [String(d.id), d]));
    const list = [];
    for (const it of chosen) {
      const d = byId.get(String(it.id));
      if (!d) continue;
      const imgs = pickUrImages(d);
      const cover = String(d.coverImage || imgs[0] || it.image || '');
      if (!cover) continue;
      if (UR_NON_CLOTH_RE.test(String(d.categoryName || '') + ' ' + d.name)) continue;
      const finalImgs = imgs.length ? imgs : [cover];
      const cats = cat && cat !== 'all' && !['trend', 'taobao', 'style_work', 'style_simple'].includes(cat) ? [cat] : [];
      list.push({
        id: 'ur_' + String(it.id),
        platform: 'ur',
        url: `https://www.ur.com.cn/product-detail/${it.id}`,
        itemUrl: `https://www.ur.com.cn/product-detail/${it.id}`,
        title: cleanUrTitle(d.name || it.name),
        shop: 'UR官方旗舰店',
        author: 'UR官方旗舰店',
        price: String(d.salePrice ?? it.salePrice ?? ''),
        sales: fmtUrSales(it.saleVolume),
        likes: fmtUrSales(it.saleVolume),
        saleVolume: Number(it.saleVolume || 0),
        code: String(d.code || it.code || ''),
        tbSearchUrl: `https://s.taobao.com/search?q=${encodeURIComponent('UR ' + String(d.code || it.code || '') + ' 女装')}`,
        cover,
        images: finalImgs,
        noteLoaded: true,
        desc: `${cleanUrTitle(d.name || it.name)}｜货号 ${d.code || it.code || ''}｜UR 官方旗舰店当季款`,
        cats,
        channels: [...new Set(['taobao', ...extraChs])],
      });
    }
    return list;
  }

  // ================= 免登录热店直供：甜辣/甜酷少女热店群（按淘宝卖家ID严格过滤本店货） =================
  // 服务器侧只抓「列表页」（已多次实测稳定），且外层有硬超时保护；详情多图由本地预抓后纯 JSON 入池，
  // 服务器绝不为详情页联网抓 taouq，杜绝拖卡主进程。
  const TQ_SHOPS = {
    lyt: { key: 'lyt', prefix: 'lyt_', seller: '554847844', name: '龙牙童', q: '龙牙童', aliases: ['longyatong', 'lyt', '龙牙童'], partPrefer: ['dress', 'top', 'suit', 'skirt'] },
    vock: { key: 'vock', prefix: 'vock_', seller: '56479937', name: 'VOCK', q: 'VOCK', aliases: ['vock'], partPrefer: ['suit', 'dress', 'skirt', 'coat', 'knit'] },
    pinksavior: { key: 'pinksavior', prefix: 'pkv_', seller: '424691078', name: 'PINKSAVIOR', q: 'PINKSAVIOR', aliases: ['pinksavior'], partPrefer: ['coat', 'suit', 'dress', 'skirt', 'top'] },
    mamc: { key: 'mamc', prefix: 'mamc_', seller: '2206542070226', name: 'MAMC', q: 'MAMC', aliases: ['mamc'], partPrefer: ['coat', 'top', 'suit', 'dress'] },
    // 功能性 → Cos服 的四家 Cos 店铺（卖家号已实测能稳定出本店货）
    detishe: { key: 'detishe', prefix: 'dts_', seller: '14291992', name: '得体社', q: '得体社', aliases: ['detishe', 'dts', '得体社'], partPrefer: ['suit', 'dress', 'top'] },
    malymoon: { key: 'malymoon', prefix: 'mlm_', seller: '2074996168', name: 'Malymoon', q: 'Malymoon', aliases: ['malymoon', 'mlm'], partPrefer: ['dress', 'suit'] },
    wuwuwushan: { key: 'wuwuwushan', prefix: 'wws_', seller: '2965371322', name: '污污污山', q: '污污污山cos', aliases: ['wuwuwushan', 'wws', '污污污山'], partPrefer: ['suit', 'dress'] },
    sanfen: { key: 'sanfen', prefix: 'sf_', seller: '882494193', name: '三分妄想', q: '三分妄想', aliases: ['sanfen', 'sf', '三分妄想'], partPrefer: ['suit', 'dress'] },
    // 第二批扩充的 13 家女装 / 功能性店铺（按 2027-01-01 清单，卖家号与搜索词都实测过）
    ope: { key: 'ope', prefix: 'ope_', seller: '2217989856963', name: '021ope', q: '021ope', aliases: ['ope', '021ope', '021 ope'], partPrefer: ['dress', 'suit', 'skirt'] },
    blood: { key: 'blood', prefix: 'bld_', seller: '1798613319', name: '血液供给', q: '血液供给', aliases: ['blood', 'bloodsupply', '血液供给'], partPrefer: ['dress', 'top', 'suit'] },
    sagi: { key: 'sagi', prefix: 'sgd_', seller: '206310537', name: 'SagiDolls', q: 'SagiDolls', aliases: ['sagi', 'sagidolls', '少女斗志'], partPrefer: ['top', 'skirt', 'suit'] },
    wantu: { key: 'wantu', prefix: 'wnt_', seller: '2576485550', name: '丸兔', q: '丸兔女装', aliases: ['wantu', 'onetwo', '丸兔'], partPrefer: ['dress', 'suit'] },
    zcy: { key: 'zcy', prefix: 'zcy_', seller: '3393304977', name: 'zhuchongyun', q: 'zhuchongyun', aliases: ['zcy', 'zhuchongyun', '朱崇恽'], partPrefer: ['coat', 'dress', 'skirt'] },
    lefame: { key: 'lefame', prefix: 'lfm_', seller: '3300138435', name: 'lefame', q: 'lefame', aliases: ['lefame', '拉飞姆'], partPrefer: ['coat', 'top', 'suit', 'dress'] },
    misscocoon: { key: 'misscocoon', prefix: 'msc_', seller: '468333872', name: 'MISSCOCOON', q: 'MISSCOCOON', aliases: ['misscocoon', 'msc', '可可尼'], partPrefer: ['coat', 'knit', 'top', 'dress'] },
    ling: { key: 'ling', prefix: 'ling_', seller: '3415741774', name: '绫 LINGERIE', q: '绫 LINGERIE', aliases: ['ling', 'linger', '绫'], partPrefer: [] },
    lingsihua: { key: 'lingsihua', prefix: 'lsh_', seller: '2212532907837', name: '绫 丝滑', q: '绫 丝滑', aliases: ['lingsihua', 'lsh'], partPrefer: [] },
    laimi: { key: 'laimi', prefix: 'lmi_', seller: '2215932525400', name: '涞觅', q: '涞觅', aliases: ['laimi', 'lmi', '涞觅'], partPrefer: [] },
    shirohato: { key: 'shirohato', prefix: 'sht_', seller: '1723328219', name: 'shirohato', q: 'shirohato', aliases: ['shirohato', '白鳩'], partPrefer: [] },
    renmei: { key: 'renmei', prefix: 'rnm_', seller: '728204908', name: 'Renmei Luziye', q: 'Renmei Luziye', aliases: ['renmei', 'rnm', 'luziye'], partPrefer: [] },
    bololi: { key: 'bololi', prefix: 'bll_', seller: '2207924448040', name: 'BOLOLI', q: 'BOLOLI', aliases: ['bololi', 'bll'], partPrefer: [] },
  };
  const TQ_SHOP_LIST = Object.values(TQ_SHOPS);
  const TQ_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const TQ_NON_CLOTH_RE = /(棒球帽|帽子|渔夫帽|针织帽|毛线帽|贝雷帽|手提包|单肩包|斜挎包|托特包|腋下包|链条包|双肩包|包包|钱包|卡包|女鞋|男鞋|运动鞋|帆布鞋|单鞋|高跟鞋|乐福鞋|玛丽珍|短靴|长靴|靴子|凉鞋|拖鞋|袜子|短袜|长筒袜|丝袜|腰带|皮带|围巾|丝巾|项链|手链|耳环|耳钉|耳饰|戒指|墨镜|太阳镜|眼镜框|香水|发夹|发圈|发箍|发饰|手套|内裤|内衣|文胸|胸贴|丝袜|光腿神器|打底袜|睡衣睡袍|浴袍|家居服套装)/;
  const TQ_PART_WORDS = {
    dress: ['连衣裙', '吊带裙', '连身裙'], suit: ['套装', '两件套', '三件套'], top: ['T恤', '短袖', '上衣', '吊带', '背心'],
    shirt: ['衬衫'], knit: ['毛衣', '针织', '开衫'], hoodie: ['卫衣'], coat: ['外套', '大衣', '风衣', '羽绒服', '皮衣'],
    skirt: ['半身裙', '半裙', '短裙'], pants: ['裤', '牛仔裤'],
  };

  function resolveTqShop({ brand = '', keyword = '' } = {}) {
    const b = String(brand || '').trim().toLowerCase();
    if (b && TQ_SHOPS[b]) return TQ_SHOPS[b];
    if (b) {
      const byAlias = TQ_SHOP_LIST.find(c => c.aliases.some(a => String(a).toLowerCase() === b));
      if (byAlias) return byAlias;
    }
    const kw = String(keyword || '');
    if (!kw) return null;
    return TQ_SHOP_LIST.find(c => c.aliases.some(a => kw.toLowerCase().includes(String(a).toLowerCase()))) || null;
  }

  async function taouqFetchHtml(path, tries = 3) {
    if (!path.startsWith('/w-')) throw new Error('仅允许列表页路径');
    let lastErr = '';
    for (let i = 0; i < tries; i++) {
      try {
        const res = await fetch('https://www.taouq.com' + path, {
          headers: {
            'User-Agent': TQ_UA,
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'zh-CN,zh;q=0.9',
            'Upgrade-Insecure-Requests': '1',
            'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Site': 'none', 'Sec-Fetch-User': '?1',
          },
          redirect: 'follow',
          signal: AbortSignal.timeout(5500),
        });
        const txt = await res.text();
        // 结果少的店（比如只有 3 件的 Cos 小店）页面只有 1 万多字符，阈值放宽到 4000，靠 href="/id- 判断是真列表
        if (res.status === 200 && txt.length > 4000 && txt.includes('href="/id-')) return txt;
        lastErr = 'HTTP ' + res.status + ' len=' + txt.length;
      } catch (e) {
        lastErr = String(e?.message || e);
      }
      if (i < tries - 1) await new Promise(r => setTimeout(r, 500 + i * 300));
    }
    throw new Error('热店列表暂时拉不动（' + lastErr + '）');
  }

  function cleanTqImg(u) {
    let s = String(u || '').trim().replace(/_(\d+)x(\d+).*$/i, '').replace(/_\.jpg$/i, '');
    if (/\.heic$/i.test(s)) s = s + '_800x1000.jpg';
    return s;
  }

  function salesNum(s) {
    const str = String(s || '').replace(/\+/g, '');
    if (!str) return 0;
    if (str.includes('万')) return Math.round(parseFloat(str) * 10000) || 0;
    return parseInt(str, 10) || 0;
  }

  function parseTqList(html, cfg) {
    const out = [];
    const re = /<a\b[^>]*href="(\/id-[^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
    let m;
    while ((m = re.exec(html))) {
      const href = m[1];
      const inner = m[2];
      const imgTags = inner.match(/<img\b[^>]*>/g) || [];
      let rawImg = '';
      let fullAlt = '';
      for (const tag of imgTags) {
        const cand = (tag.match(/\b(?:data-original|data-src|src)="([^"]+)"/) || [])[1] || '';
        if (cand.includes('alicdn.com')) { rawImg = cand; fullAlt = (tag.match(/\balt="([^"]+)"/) || [])[1] || ''; break; }
      }
      if (!rawImg) continue;
      const sellerM = rawImg.match(/alicdn\.com\/(?:bao\/uploaded\/)?i\d\/(\d+)\//) || rawImg.match(/!!(\d{6,})\./);
      const sellerId = sellerM ? sellerM[1] : '';
      if (sellerId !== cfg.seller) continue;
      const title = String(fullAlt || ((inner.match(/<h3[^>]*>([\s\S]*?)<\/h3>/) || [])[1] || '')).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
      const bText = String((inner.match(/<b[^>]*>([\s\S]*?)<\/b>/) || [])[1] || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      const price = (bText.match(/[\d.]+/) || [])[0] || '';
      const pText = String((inner.match(/<p[^>]*>([\s\S]*?)<\/p>/) || [])[1] || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      const sM = pText.match(/销量([\d万+.]+)/) || pText.match(/([\d万+]+)/);
      const salesRaw = sM ? sM[1] : '';
      if (!title || !rawImg || TQ_NON_CLOTH_RE.test(title)) continue;
      if (!/裙|裤|衣|衫|T恤|t恤|外套|大衣|毛衣|针织|卫衣|套装|风衣|皮衣|西装|棉服|羽绒|夹克|背心|吊带|抹胸|cos|Cos|COS|服装|c服|制服|女仆|兔女郎|二次元|角色扮演/.test(title)) continue;
      const cleanKey = href.replace(/[^a-zA-Z0-9]/g, '');
      out.push({
        id: cfg.prefix + cleanKey.slice(2),
        tqHref: href.startsWith('/') ? href : '/' + href,
        title,
        price,
        salesRaw,
        saleVolume: salesNum(salesRaw),
        cover: cleanTqImg(rawImg),
      });
    }
    return out;
  }

  function tqToPoolItem(x, cfg, part) {
    const saleStr = x.salesRaw ? (x.salesRaw.endsWith('人付款') ? x.salesRaw : x.salesRaw + '人付款') : '';
    const validParts = ['dress', 'coat', 'top', 'knit', 'skirt', 'pants', 'suit', 'shirt', 'hoodie'];
    const cats = validParts.includes(part) ? [part] : [];
    const cleanT = x.title.replace(new RegExp('^' + cfg.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(推荐)?'), '').replace(/[【】]/g, ' ').replace(/\s+/g, ' ').trim();
    const tbQ = (cfg.name + ' ' + cleanT).slice(0, 30);
    return {
      id: x.id,
      platform: 'taobao',
      url: 'https://www.taouq.com' + x.tqHref,
      itemUrl: '',
      title: x.title,
      shop: cfg.name,
      author: cfg.name,
      price: x.price,
      sales: saleStr,
      likes: saleStr,
      saleVolume: x.saleVolume,
      tbSearchUrl: `https://s.taobao.com/search?q=${encodeURIComponent(tbQ)}`,
      cover: x.cover,
      images: [x.cover],
      noteLoaded: false,
      desc: `${x.title}｜${cfg.name}淘宝店在售款`,
      cats,
      channels: ['taobao'],
    };
  }

  async function tqShopRefresh({ shopKey = 'lyt', keyword = '', cat = '', part = '', channel = 'taobao', maxItems = 40, pageNum = 1 } = {}) {
    const work = (async () => {
      if (!globalThis.__iphonieStoreBridge) return { ok: false, error: '共享图池还没就绪，请稍后再试' };
      const cfg = TQ_SHOPS[shopKey] || resolveTqShop({ brand: shopKey, keyword }) || TQ_SHOPS.lyt;
      const partKey = part || (['dress', 'coat', 'top', 'knit', 'skirt', 'pants', 'suit', 'shirt', 'hoodie'].includes(cat) ? cat : '');
      const startP = Math.max(1, Number(pageNum) || 1);
      const paths = [];
      paths.push(startP <= 1 ? `/w-${encodeURIComponent(cfg.q)}/` : `/w-${encodeURIComponent(cfg.q)}/p-${startP}/`);
      paths.push(`/w-${encodeURIComponent(cfg.q)}/p-${startP + 1}/`);
      const partWord = partKey && TQ_PART_WORDS[partKey] ? TQ_PART_WORDS[partKey][0] : '';
      if (partWord) paths.push(`/w-${encodeURIComponent(cfg.q + partWord)}/`);
      const htmls = await mapPoolLimit(paths, 2, async pth => {
        try { return await taouqFetchHtml(pth, 2); } catch { return ''; }
      });
      const all = [];
      const seen = new Set();
      for (const h of htmls) {
        for (const x of parseTqList(h, cfg)) {
          if (seen.has(x.id)) continue;
          seen.add(x.id);
          all.push(x);
        }
      }
      let chosen = all;
      const partWords = partKey && TQ_PART_WORDS[partKey] ? TQ_PART_WORDS[partKey] : [];
      if (partWords.length) {
        const hit = all.filter(x => partWords.some(w => x.title.toLowerCase().includes(w.toLowerCase())));
        if (hit.length >= 6) chosen = hit;
      }
      chosen = chosen.slice().sort((a, b) => b.saleVolume - a.saleVolume).slice(0, Math.min(50, Math.max(8, Number(maxItems) || 40)));
      const list = chosen.map(x => tqToPoolItem(x, cfg, partKey));
      if (!list.length) return { ok: false, error: `${cfg.name}这一页暂时没有新货，换个分类试试` };
      const mr = await globalThis.__iphonieStoreBridge.addItems(list, partKey, { channel: channel === 'trend' ? 'trend' : 'taobao' });
      const allItems = await globalThis.__iphonieStoreBridge.list();
      const byId = new Map(allItems.map(x => [x.id, x]));
      const touched = list.map(x => byId.get(x.id)).filter(Boolean);
      return {
        ok: true, source: 'taobao-hot-shop', shop: cfg.name, brand: cfg.key, needLogin: false, captcha: false, rateLimited: false,
        found: all.length, built: list.length, added: mr.added, total: mr.total, matched: touched.slice(0, maxItems + 8), touched,
      };
    })();
    const guard = new Promise(resolve => setTimeout(() => resolve({ ok: false, error: '热店货源响应超时，请稍后再点一次（现货可正常逛）' }), 14000));
    return Promise.race([work, guard]);
  }

  async function brandRefresh({ keyword = '', cat = '', channel = 'taobao', maxItems = 40, pageNum = 1, brand = '', part = '' } = {}) {
    if (!globalThis.__iphonieStoreBridge) return { ok: false, error: '共享图池还没就绪，请稍后再试' };
    const kw = String(keyword || '').trim();
    const tqShop = resolveTqShop({ brand, keyword: kw });
    if (tqShop || brand === 'hot') {
      const fallback = tqShop || TQ_SHOP_LIST[(Math.max(1, pageNum) - 1) % TQ_SHOP_LIST.length];
      return tqShopRefresh({ shopKey: fallback.key, keyword: kw, cat, part, channel, maxItems, pageNum });
    }
    const cleanCat = String(cat || '');
    const extraChs = channel === 'trend' ? ['trend'] : [];
    let raw = [];

    // 指定分类（且非自定义关键词）时按官方分类 ID 拉销量榜；否则按关键词搜
    const catIds = UR_CAT_IDS[cleanCat] || [];
    const isGenericKw = !kw || /穿搭|热店|新品/.test(kw);
    if (catIds.length && isGenericKw) {
      // 多子类合并后按销量排序，保证分类精准且不重样
      for (const cid of catIds.slice(0, 3)) {
        try {
          const part = await urSearchOnce({ saleCategoryId: cid, pageNum, pageSize: 36 });
          raw.push(...part);
        } catch {}
      }
    } else {
      const searchKw = kw ? kw.replace(/\s*穿搭\s*$/g, '').trim() : '连衣裙';
      raw = await urSearchOnce({ keyword: searchKw, saleCategoryId: catIds[0] || '', pageSize: 48 }).catch(() => []);
      if (!catIds.length && !raw.length) raw = await urSearchOnce({ keyword: searchKw, pageSize: 48 }).catch(() => []);
    }

    let list = await urBuildPoolItems(raw, cleanCat, extraChs, Math.min(48, Math.max(8, Number(maxItems) || 32)));
    // 若自定义关键词过滤后太少且指定了分类，用分类榜单兜底补足
    if (kw && !isGenericKw && cleanCat && UR_CAT_IDS[cleanCat] && list.length < 8) {
      const coreWords = kw.replace(/[^\u4e00-\u9fa5a-zA-Z]/g, ' ').split(/\s+/).filter(w => w.length >= 2 && !/^(女|女士|新款|秋冬|冬季)$/.test(w));
      const filtered = raw.filter(x => coreWords.some(w => x.name.includes(w)));
      if (filtered.length >= 4) list = await urBuildPoolItems(filtered, cleanCat, extraChs, maxItems);
    }

    const mr = await globalThis.__iphonieStoreBridge.addItems(list, cleanCat && cleanCat !== 'all' && !['trend'].includes(cleanCat) ? cleanCat : '', { channel: channel === 'trend' ? 'trend' : 'taobao' });
    const wantIds = new Set(list.map(x => x.id));
    const allItems = await globalThis.__iphonieStoreBridge.list();
    const matched = allItems.filter(x => wantIds.has(x.id)).slice(0, maxItems + 8);
    return {
      ok: true, source: 'ur-official', shop: 'UR官方旗舰店', needLogin: false, captcha: false, rateLimited: false,
      keyword: kw, found: raw.length, built: list.length, added: mr.added, total: mr.total, matched, touched: matched,
    };
  }

  router.post('/brand-refresh', async ({ readJson, json }) => {
    const b = await readJson(65536).catch(() => ({}));
    try {
      const out = await brandRefresh({ keyword: b.keyword || '', cat: b.cat || '', channel: b.channel || 'taobao', maxItems: b.maxItems || b.limit || 36, pageNum: Math.max(1, Number(b.pageNum) || 1), brand: b.brand || '', part: b.part || '' });
      json(out, out.ok ? 200 : 500);
    } catch (e) {
      json({ ok: false, error: String(e?.message || e) }, 500);
    }
  });

  globalThis.__iphonieTbBridge = Object.assign(globalThis.__iphonieTbBridge || {}, {
    isLoggedIn,
    search: doSearch,
    fetchItem: doFetchItem,
    brandRefresh,
    tqShopRefresh,
  });

  return { id: 'taobao-store', name: '淘宝热门店铺图库', version: '0.4.4', mountPath: 'taobao-store', capabilities: ['taobao-store', 'brand-official'] };
}
