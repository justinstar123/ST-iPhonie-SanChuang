// 小手机内置插件宿主（二创版）
// 把酒馆插件搬进小手机（嵌在酒馆页面里的同源 iframe）里当 App 用：
//   · 插件要的 SillyTavern 上下文 / 事件 / 设置 —— 直接接父页面（window.SillyTavern 指向 top.SillyTavern）；
//   · 插件要挂的界面（面板、弹窗）—— 搬进小手机自己的 App 页里，再套一层「原生皮肤」（plugins/<名字>/phone-skin.css），
//     看起来就和手机里别的 App 一样：同一个背景、同一种卡片和按钮；
//   · 插件文件放在小手机扩展的 plugins/<名字>/ 下（只改了必要的适配，见各目录的来源说明）；
//   · 酒馆的扩展列表里不用再单独装同一份（避免两套一起跑）。
import {createView, esc} from './common.js';
import {glyph} from './icons.js';
import {APPS} from './apps.js?v=4.9.71';

const TOP = () => { try { return window.parent && window.parent !== window ? window.parent : null; } catch { return null; } };

/**
 * 加载酒馆核心模块的小桥：小手机 iframe 里直接 import 酒馆模块会重新求值一份模块图（缺 jQuery、循环依赖报错），
 * 改成在酒馆主页面里 import（拿的是酒馆正在用的那一份），主页面还没准备好就隔半秒重试一次，实在不行才退回本地 import。
 */
function hostImport(path) {
  const top = TOP();
  if (!top) return import(path);
  const viaTop = () => {
    try { return Promise.resolve(top.eval(`import(${JSON.stringify(String(path))})`)); }
    catch (error) { return Promise.reject(error); }
  };
  return viaTop()
    .catch(() => new Promise(resolve => setTimeout(resolve, 500)).then(viaTop))
    .catch(() => import(path));
}

let shimsInstalled = false;
/** 给跑在小手机里的插件装好「酒馆环境」：SillyTavern 上下文、柏宝书接口、jQuery、toastr、藏起来的菜单/设置容器。 */
export function installPluginShims(ctx) {
  // 每次有带 notify 的 App 上下文进来就更新一次（启动预热阶段先装的那份还没 toast，后面打开 App 就能弹了）
  if (ctx && typeof ctx.notify === 'function') { try { window.__stPhoneNotify = ctx.notify; } catch { /* 忽略 */ } }
  if (shimsInstalled) return;
  shimsInstalled = true;
  const top = TOP(), doc = ctx.doc;
  // 1) 酒馆上下文：getContext() 拿到的 chat / characters / eventSource / generateRaw / extensionSettings 都是真的
  if (!window.SillyTavern && top?.SillyTavern) window.SillyTavern = top.SillyTavern;
  // 2) 柏宝书只读接口（剧情 / 人物档案）：插件想读直接读 window.STBaiBaiBook
  if (!window.STBaiBaiBook && top?.STBaiBaiBook) window.STBaiBaiBook = top.STBaiBaiBook;
  // 3) jQuery：不少酒馆插件启动时要 jQuery（$(...).ready / $('...')），借酒馆主页面那份
  if (!window.jQuery && top?.jQuery) window.jQuery = top.jQuery;
  if (!window.$ && top?.$) window.$ = top.$;
  // 4) 酒馆核心模块的加载桥（插件里改走 window.__stHostImport）
  if (!window.__stHostImport) window.__stHostImport = hostImport;
  // 5) toastr：插件弹的提示改走小手机自己的 toast（不然弹在酒馆那一页，手机全屏时看不见）
  if (!window.toastr) {
    const say = error => text => { try { window.__stPhoneNotify?.(String(text ?? ''), error ? {error: true} : undefined); } catch { /* toast 失败不要紧 */ } };
    window.toastr = {info: say(false), success: say(false), warning: say(false), error: say(true), clear() {}};
  }
  // 6) 插件 init 时会往酒馆的魔棒菜单 / 扩展设置里塞入口：给它几个藏起来的同名占位容器，入口照塞不误
  for (const id of ['extensionsMenu', 'extensions_settings', 'extensions_settings2']) {
    if (doc.getElementById(id)) continue;
    const box = doc.createElement('div');
    box.id = id;
    box.hidden = true;
    box.setAttribute('data-st-iphonie-plugin-slot', '');
    doc.body.append(box);
  }
}

function ensureStyle(href) {
  const full = new URL(href, document.baseURI);
  for (const old of document.head.querySelectorAll('link[rel="stylesheet"]')) {
    if (old.href === full.href) return;
    if (old.href && new URL(old.href).pathname === full.pathname) old.remove();
  }
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  document.head.append(link);
}

/** 等某个元素出现（最多等 timeout 毫秒）。 */
function waitFor(fn, timeout = 8000, message = '插件没能在小手机里启动（等超时了）') {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      let value = null;
      try { value = fn(); } catch { value = null; }
      if (value) return resolve(value);
      if (Date.now() - started > timeout) return reject(Error(message));
      setTimeout(tick, 80);
    };
    tick();
  });
}

/** 加载一个普通脚本（不是 ES 模块）到小手机页面里。 */
function loadClassicScript(doc, src) {
  return new Promise((resolve, reject) => {
    const s = doc.createElement('script');
    s.src = src;
    s.async = false;
    s.dataset.stIphPlugin = src;
    s.onload = () => resolve(s);
    s.onerror = () => reject(Error('插件脚本没加载上：' + src));
    doc.head.append(s);
  });
}

/** 启动中 / 出错时 App 页里显示的小卡片（和手机原生列表卡片一样）。 */
function stateHtml(id, phase, error = '') {
  const meta = APPS[id];
  const tile = `<span class="mini-tile" style="--t1:${meta.colors[0]};--t2:${meta.colors[1]};--tac:${meta.colors[2]}">${glyph(id)}</span>`;
  if (phase === 'loading') {
    return `<div class="group pad plugin-state"><div class="list-row">${tile}<span><strong>${esc(meta.name)}</strong><small>正在启动…</small></span></div></div>`;
  }
  return `<div class="group pad plugin-state"><div class="list-row">${tile}<span><strong>${esc(meta.name)}</strong><small>没启动起来</small></span></div>
    <p class="hint error-copy" style="padding:0 0 4px">${esc(error)}</p>
    <div class="actions"><button type="button" class="secondary" data-action="retry">再试一次</button></div></div>`;
}

/** 给新搬进来的插件 App 建一个空壳：root 里就一个挂载点（插件的界面会被搬到这里）。 */
function pluginShell(ctx, id) {
  const v = createView(ctx, id);
  v.root.classList.add('plugin-native');
  v.draw('<div class="plugin-mount" data-plugin-mount></div>');
  return v;
}

// =====================================================================
//  嘎嘎人设生成器（plugins/gaga/）
// =====================================================================
let gagaLoading = null;

/** 把小手机里的嘎嘎人设生成器启动起来（它的 index.js 自己会 init；等它的面板建出来）。 */
export async function loadGagaPlugin(ctx) {
  installPluginShims(ctx);
  ensureStyle('../plugins/gaga/style.css?v=4.9.71');
  if (!gagaLoading) {
    gagaLoading = import('../plugins/gaga/index.js?v=4.9.71').catch(error => { gagaLoading = null; throw error; });
  }
  await gagaLoading;
  const doc = ctx.doc;
  await waitFor(() => doc.getElementById('pf-overlay'));
  const fab = doc.getElementById('pf-fab');
  if (fab) fab.style.display = 'none';   // 它自己的悬浮球藏起来：改用小手机的 App 入口打开
  return true;
}

/**
 * 嘎嘎人设生成器的小手机 App：
 * 打开就直接是它自己的界面（不是弹窗盖在手机上，而是长在 App 页里），
 * 标题、卡片、按钮、输入框都按小手机原生的样子排（phone-skin.css）。
 */
export function gagaApp(ctx) {
  const v = createView(ctx, 'gaga'), meta = APPS.gaga, doc = ctx.doc;
  let phase = 'loading', error = '';
  const overlay = () => doc.getElementById('pf-overlay');
  const mount = () => v.root.querySelector('[data-gaga-mount]');
  const tile = () => `<span class="mini-tile" style="--t1:${meta.colors[0]};--t2:${meta.colors[1]};--tac:${meta.colors[2]}">${glyph('gaga')}</span>`;

  v.root.classList.add('gaga-native-view');
  v.draw('<div class="gaga-mount" data-gaga-mount></div>');

  function renderState() {
    const m = mount();
    if (!m || phase === 'ready') return;
    if (phase === 'loading') {
      m.innerHTML = `<div class="group pad gaga-state">
        <div class="list-row">${tile()}<span><strong>嘎嘎人设生成器</strong><small>正在启动…</small></span></div>
      </div>`;
      return;
    }
    m.innerHTML = `<div class="group pad gaga-state">
      <div class="list-row">${tile()}<span><strong>嘎嘎人设生成器</strong><small>没启动起来</small></span></div>
      <p class="hint error-copy" style="padding:0 0 4px">${esc(error)}</p>
      <div class="actions"><button type="button" class="secondary" data-action="retry">再试一次</button></div>
    </div>`;
  }

  /** 把嘎嘎的面板从「整屏弹窗」搬进 App 页里，顺便点一下它的打开按钮把数据刷新起来。 */
  async function boot() {
    phase = 'loading'; error = '';
    const m = mount();
    if (m) renderState();
    try {
      await loadGagaPlugin(ctx);
      const ov = overlay();
      if (!ov) throw Error('嘎嘎的界面没建出来');
      const holder = mount();
      if (!holder) return;
      // 顶部大标题换成小手机里的 App 名（和桌面图标上写的一致），版本号留在眉题里
      const title = ov.querySelector('#pf-title');
      if (title) title.textContent = meta.name;
      const kicker = ov.querySelector('.pf-kicker');
      if (kicker) {
        const ver = kicker.querySelector('.pf-version')?.textContent || '';
        kicker.innerHTML = `${esc(meta.eyebrow || 'Persona Forge')}${ver ? ` <span class="pf-version">${esc(ver)}</span>` : ''}`;
      }
      holder.replaceChildren(ov);
      v.root.classList.add('gaga-ready');
      if (!ov.classList.contains('is-open')) {
        // 它设置面板里那个自带的「打开」按钮（不依赖悬浮球——用户可能把悬浮球关了）
        const opener = doc.getElementById('pf-open-settings') || doc.getElementById('pf-fab');
        if (opener) opener.click(); else ov.classList.add('is-open');
      }
      await waitFor(() => ov.classList.contains('is-open'), 10000).catch(() => {
        throw Error('嘎嘎的界面没能打开（可能卡在读当前角色/世界书）');
      });
      phase = 'ready';
    } catch (e) {
      phase = 'error';
      error = e?.message || String(e || '启动失败');
      const holder = mount();
      if (holder) { holder.replaceChildren(); renderState(); }
    }
  }

  v.on('click', '[data-action=retry]', () => boot());
  v.refresh = () => {
    if (phase !== 'ready') { if (phase !== 'loading') boot(); return; }
    const ov = overlay();
    if (ov && !ov.classList.contains('is-open')) doc.getElementById('pf-open-settings')?.click();
  };
  boot();
  return v;
}

// =====================================================================
//  焦香鸡翅（plugins/bcw/）
// =====================================================================
let bcwLoading = null;

async function loadBcw(ctx) {
  installPluginShims(ctx);
  if (!bcwLoading) {
    bcwLoading = loadClassicScript(document, '../plugins/bcw/index.js?v=20261225b')
      .then(() => waitFor(() => window.__presetAtelier?.open, 20000, '焦香鸡翅没能启动起来'))
      .catch(error => { bcwLoading = null; throw error; });
  }
  return bcwLoading;
}

/** 焦香鸡翅的小手机 App：它自己的面板（#pa-root）搬进 App 页，套小手机原生皮肤。 */
export function wingsApp(ctx) {
  const v = pluginShell(ctx, 'wings'), doc = ctx.doc;
  let phase = 'loading', error = '';
  const mount = () => v.root.querySelector('[data-plugin-mount]');

  async function boot() {
    phase = 'loading'; error = '';
    if (!mount()?.querySelector('#pa-root')) mount().innerHTML = stateHtml('wings', 'loading');
    try {
      await loadBcw(ctx);
      const api = window.__presetAtelier;
      let root = doc.getElementById('pa-root');
      if (!root || root.hidden) { try { api.open(); } catch { /* 它自己会建 */ } }
      await waitFor(() => doc.getElementById('pa-root'), 12000, '焦香鸡翅的界面没建出来');
      root = doc.getElementById('pa-root');
      doc.getElementById('pa-ball')?.remove();      // 它自己的悬浮球不要了：改用小手机的 App 入口
      root.hidden = false;
      root.classList.add('pa-phone');
      // 二创：小手机里固定按浅色皮肤走。插件读不到酒馆主题色时会把面板判成「深色底」（pa-dark），
      // 卡片、统计条、预设名按钮会被写死成深灰；这里把 pa-dark 摘掉，底色交给小手机主题变量与 phone-skin.css。
      const noDark = () => { if (root.classList.contains('pa-dark')) root.classList.remove('pa-dark'); };
      noDark();
      const darkWatch = new MutationObserver(noDark);
      darkWatch.observe(root, {attributes: true, attributeFilter: ['class']});
      const releaseDark = v.dispose;
      v.dispose = () => { darkWatch.disconnect(); releaseDark?.(); };
      mount().replaceChildren(root);
      v.root.classList.add('plugin-ready');
      phase = 'ready';
    } catch (e) {
      phase = 'error'; error = e?.message || String(e || '启动失败');
      const m = mount(); if (m) m.innerHTML = stateHtml('wings', 'error', error);
    }
  }

  v.on('click', '[data-action=retry]', () => boot());
  v.refresh = () => {
    if (phase !== 'ready') { if (phase !== 'loading') boot(); return; }
    const root = doc.getElementById('pa-root');
    if (root && root.hidden) { try { window.__presetAtelier?.open?.(); } catch { /* 忽略 */ } }
  };
  boot();
  return v;
}

// =====================================================================
//  故事神谕（plugins/so/）
// =====================================================================
let soLoading = null;

async function loadOracle(ctx) {
  installPluginShims(ctx);
  ensureStyle('../plugins/so/style.css?v=20261229e');
  // 故事神谕的按钮用小图标（Font Awesome），把酒馆那套图标样式也借进小手机 iframe
  ensureStyle('/css/fontawesome.min.css');
  ensureStyle('/css/solid.min.css');
  if (!soLoading) {
    soLoading = loadClassicScript(document, '../plugins/so/index.js?v=20261229e')
      .then(() => waitFor(() => document.getElementById('so-window') || document.getElementById('so-wand-button'), 20000, '故事神谕没能启动起来'))
      .catch(error => { soLoading = null; throw error; });
  }
  await soLoading;
  await waitFor(() => document.getElementById('so-window'), 10000, '故事神谕的界面没建出来');
  return true;
}

/** 故事神谕的小手机 App：侧边问答窗（#so-window）搬进 App 页，套小手机原生皮肤。 */
export function oracleApp(ctx) {
  const v = pluginShell(ctx, 'oracle'), doc = ctx.doc;
  let phase = 'loading', error = '';
  const mount = () => v.root.querySelector('[data-plugin-mount]');

  async function boot() {
    phase = 'loading'; error = '';
    if (!mount()?.querySelector('#so-window')) mount().innerHTML = stateHtml('oracle', 'loading');
    try {
      await loadOracle(ctx);
      const win = doc.getElementById('so-window');
      if (!win) throw Error('故事神谕的界面没建出来');
      if (win.style.display === 'none') {
        const wand = doc.getElementById('so-wand-button');
        if (wand) wand.click(); else win.style.display = 'flex';
      }
      await waitFor(() => win.style.display !== 'none', 5000, '故事神谕的窗口没能打开').catch(() => {});
      win.classList.add('so-phone');
      mount().replaceChildren(win);
      v.root.classList.add('plugin-ready');
      phase = 'ready';
      // 窗口搬进 App 页了：让剧情引导浮窗立刻收起（方案条回到窗口里）
      try { window.__soPlacePlanBar?.(); } catch { /* 忽略 */ }
    } catch (e) {
      phase = 'error'; error = e?.message || String(e || '启动失败');
      const m = mount(); if (m) m.innerHTML = stateHtml('oracle', 'error', error);
    }
  }

  v.on('click', '[data-action=retry]', () => boot());
  v.refresh = () => {
    if (phase !== 'ready') { if (phase !== 'loading') boot(); return; }
    const win = doc.getElementById('so-window');
    if (win && win.style.display === 'none') doc.getElementById('so-wand-button')?.click();
    try { window.__soPlacePlanBar?.(); } catch { /* 忽略 */ }
  };
  // 离开 App / 小手机收起 / 锁屏时窗口看不见了 → 剧情引导浮窗放回酒馆主页面
  const refreshFloat = () => { setTimeout(() => { try { window.__soPlacePlanBar?.(); } catch { /* 忽略 */ } }, 0); };
  v.leave = refreshFloat;
  v.resume = refreshFloat;
  boot();
  return v;
}

// =====================================================================
//  柏宝绘·三创（plugins/r3/）——跑在酒馆主页面里，保留划线生图等全部聊天功能
// =====================================================================
const R3_HOST = 'bbi-app-host';
let r3Loading = null;

// 二创：柏宝绘的影子树里原本用 <link> 引样式。跨文档把宿主元素搬进小手机 iframe 后（尤其 iOS Safari），
// 影子树里的 <link> 不会重新加载，页面就变成没样式的白屏/卡死。改成把样式读成文字塞进 <style>，搬来搬去都有效。
const r3CssCache = new Map();
async function r3CssText(href) {
  if (r3CssCache.has(href)) return r3CssCache.get(href);
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 8000);
  try {
    const res = await fetch(href, {credentials: 'same-origin', signal: ac.signal});
    if (!res.ok) throw Error('样式加载失败 ' + res.status);
    const text = await res.text();
    r3CssCache.set(href, text);
    return text;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 柏宝绘为了划线生图 / 楼层卡片，脚本是加载到「酒馆主页面」里跑的，它启动时会顺手往酒馆的魔棒菜单
 * 塞一个入口（#bbi-menu-item）。现在入口已经是小手机里的「柏宝绘」App 了，这条就藏起来不再重复出现；
 * 元素仍留在 DOM 里（小手机 App 打开面板时还要点它一下，藏着也能点）。
 */
function hideHostWandEntry(top) {
  try {
    const td = top.document;
    if (td.getElementById('st-iphonie-hide-bbi-wand')) return;
    const style = td.createElement('style');
    style.id = 'st-iphonie-hide-bbi-wand';
    style.textContent = '#extensionsMenu .extension_container:has(#bbi-menu-item), #extensionsMenu #bbi-menu-item { display: none !important; }';
    td.head.append(style);
  } catch { /* 忽略 */ }
}

/** 把柏宝绘三创的脚本加载到「酒馆主页面」里跑（它的划线生图 / 楼层卡片 / 队列浮窗都要跟酒馆聊天在同一个页面）。 */
function loadBaibai(ctx) {
  const top = TOP();
  if (!top) return Promise.reject(Error('现在不是从酒馆里打开的小手机，柏宝绘要跟酒馆聊天一起用'));
  // 以「影子树里 Vue 已挂载（出现 [data-v-app]）」为就绪标准：模块顶层可能还在等文件仓等慢请求，
  // 不傻等 import() 的 Promise（否则面板明明能开，却要陪着慢请求卡在「正在启动…」几分钟）。
  const isR3Host = (h) => !!h && h.dataset?.bbiR3 === '1' && typeof top.__stBbiClosePanel === 'function';
  const hostReady = () => {
    const h = top.document.getElementById(R3_HOST);
    return !!(isR3Host(h) && h.shadowRoot && h.shadowRoot.querySelector('[data-v-app]') && h.shadowRoot.querySelector('.bbi-root'));
  };
  if (!r3Loading) {
    const url = new URL('../plugins/r3/index.js?v=20270102b', import.meta.url).href;
    r3Loading = new Promise((resolve, reject) => {
      let importErr = null;
      // 注意：只看 #bbi-app-host 是否存在不够（官方同名脚本可能先建了空宿主）；R3 没接管就必须导入 R3 模块
      if (!isR3Host(top.document.getElementById(R3_HOST)) || typeof top.__stBbiOpenPanel !== 'function') {
        try {
          const p = top.eval(`import(${JSON.stringify(url)})`);
          if (p && typeof p.catch === 'function') p.catch(e => { importErr = e || Error('柏宝绘脚本加载失败'); });
        } catch (e) { importErr = e; }
      }
      const started = Date.now();
      const tick = () => {
        try {
          if (hostReady()) { hideHostWandEntry(top); resolve(); return; }
        } catch { /* 忽略读取异常 */ }
        if (importErr) { reject(importErr); return; }
        if (Date.now() - started > 45000) { reject(Error('柏宝绘没能启动起来')); return; }
        setTimeout(tick, 120);
      };
      tick();
    }).catch(error => { r3Loading = null; throw error; });
  }
  return r3Loading;
}

/**
 * 柏宝绘的小手机 App：
 *   · 它的脚本和界面平时留在酒馆页面里（这样在聊天里划线生图、队列小浮窗、楼层卡片全都不受影响）；
 *   · 打开这个 App 时，把它的界面（#bbi-app-host 的影子树）临时搬进小手机 App 页，套小手机原生皮肤；
 *   · 离开 App 或把手机收起来时，再把它搬回酒馆页面，恢复原来「划词气泡 / 弹窗盖在聊天上」的用法。
 */
export function baibaiApp(ctx) {
  const v = pluginShell(ctx, 'baibai'), doc = ctx.doc;
  let phase = 'loading', error = '', active = false, poll = 0;
  let epoch = 0, latestAttempt = 0, lastMenuClick = 0;
  let guardedHost = null;
  const hostGuard = new (doc.defaultView?.MutationObserver || MutationObserver)(() => {
    if (wantOpen() && inMount() && guardedHost) makeHostVisible(guardedHost);
  });
  const mount = () => v.root.querySelector('[data-plugin-mount]');
  const topDoc = () => { try { return TOP()?.document || null; } catch { return null; } };
  const hostEl = () => doc.getElementById(R3_HOST) || topDoc()?.getElementById(R3_HOST);
  const inMount = () => { const h = doc.getElementById(R3_HOST); return !!h && !!mount()?.contains(h); };
  /** 小手机面板开着且页面可见（回到桌面时也为 true，需配合 viewShown() 判断是否停在柏宝绘 App）。 */
  const phoneOpen = () => {
    try { const p = topDoc()?.getElementById('sttts-panel'); return !!p && p.open && !doc.hidden; }
    catch { return false; }
  };
  /** 当前是否真的停在这个 App 页上（桌面/其他 App/手机收起时为 false）。 */
  function viewShown() {
    try {
      if (v.root.hidden || !v.root.isConnected) return false;
      for (let el = v.root.parentElement; el; el = el.parentElement) {
        if (el.hidden) return false;
        if (el.classList?.contains('screen')) return el.dataset.view === 'app';
      }
      return false;
    } catch { return false; }
  }
  const wantOpen = () => active && phoneOpen() && viewShown();

  /**
   * 面板「真的开着」：柏宝绘用 v-if="gt.open" + <transition> 渲染 .bbi-overlay。
   * 不能看 inline style.display（手动改 display 会和 Vue 的异步卸载打架：看着像开着就没触发打开，随后被 Vue 卸载成空白），
   * 必须：有 .bbi-overlay 且内部有 .bbi-window、不在离场过渡里、计算样式可见。
   */
  function panelOpen(h = hostEl()) {
    const sr = h?.shadowRoot;
    if (!sr) return false;
    const ov = [...sr.querySelectorAll('.bbi-overlay')].find(el => !String(el.className).includes('bbi-fade-leave')) || null;
    if (!ov || !ov.querySelector('.bbi-window')) return false;
    try {
      const cs = (ov.ownerDocument?.defaultView || doc.defaultView).getComputedStyle(ov);
      return cs.display !== 'none' && cs.visibility !== 'hidden';
    } catch { return true; }
  }

  /** 关闭主面板：只调柏宝绘自己的关闭函数（gt.open=false），不手动改浮层样式、不乱点按钮。 */
  function closePanel() {
    // 先收掉划线预览（包括点 × 变成「最小化」但没销毁的残留实例与小气泡），避免它的容器跟着搬进小手机挡点击
    try { TOP()?.__stBbiCloseSelectionPreview?.(); } catch { /* 忽略 */ }
    // 离开 App 时若大图查看器（Lightbox）还开着，先点它自己的关闭钮干净卸载，避免随宿主搬回酒馆后残留遮挡
    try { hostEl()?.shadowRoot?.querySelector('.bbi-lightbox .bbi-lb-btn[title="关闭 (Esc)"]')?.click(); } catch { /* 忽略 */ }
    try { TOP()?.__stBbiClosePanel?.(); } catch { /* 忽略 */ }
    try { window.__stBbiClosePanel?.(); } catch { /* 忽略 */ }
  }

  /** 把小手机皮肤样式内联进影子树（不用抽签换文档后可能失效的 <link>）。 */
  const SKIN_VER = '20270102a';
  async function ensureSkin(h) {
    const sr = h?.shadowRoot;
    if (!sr) return;
    const cur = sr.querySelector('style[data-st-iphone-skin]');
    if (cur && cur.dataset.skinVer === SKIN_VER && cur.textContent) return;
    const href = new URL(`../plugins/r3/phone-skin.css?v=${SKIN_VER}`, location.href).href;
    try {
      const text = await r3CssText(href);
      if (!h.isConnected || h.shadowRoot !== sr) return;
      let style = sr.querySelector('style[data-st-iphone-skin]');
      if (!style) {
        style = doc.createElement('style');
        style.dataset.stIphoneSkin = '';
        sr.append(style);
      }
      style.textContent = text;
      style.dataset.skinVer = SKIN_VER;
      sr.querySelectorAll('link[data-st-iphone-skin]').forEach(l => l.remove());
    } catch {
      if (h.isConnected && h.shadowRoot === sr && !sr.querySelector('link[data-st-iphone-skin]')) {
        const link = doc.createElement('link');
        link.rel = 'stylesheet';
        link.href = href;
        link.dataset.stIphoneSkin = '';
        sr.append(link);
      }
    }
  }

  /** 把影子树里的样式表 <link> 全部换成内联 <style>（内容读一次缓存住，跨文档搬动/重进都稳）。 */
  async function inlineShadowStyles(h) {
    const sr = h?.shadowRoot;
    if (!sr) return;
    for (const link of [...sr.querySelectorAll('link[rel="stylesheet"]')]) {
      const href = link.href || link.getAttribute('href');
      if (!href) continue;
      try {
        const text = await r3CssText(href);
        if (!link.isConnected || link.ownerDocument !== (h.ownerDocument || doc)) {
          // 跨文档搬动后原 link 所属 document 可能不同，直接按 href 找当前影子树里的对应项替换
          const cur = h.shadowRoot ? [...h.shadowRoot.querySelectorAll('link[rel="stylesheet"]')].find(l => l.href === href) : null;
          if (!cur) continue;
          const style = doc.createElement('style');
          style.dataset.stInlinedHref = href;
          style.textContent = text;
          cur.replaceWith(style);
          continue;
        }
        const style = (h.ownerDocument || doc).createElement('style');
        for (const attr of [...link.attributes]) if (attr.name.startsWith('data-')) style.setAttribute(attr.name, attr.value);
        style.dataset.stInlinedHref = href;
        style.textContent = text;
        link.replaceWith(style);
      } catch { /* 读不到就先留着原 link，不阻断打开 */ }
    }
  }

  /** 清掉非离场浮层上的内联 display:none（离场中的节点交给 Vue 自己清理，不动它）。 */
  function clearOverlayHiding(h) {
    try {
      h?.shadowRoot?.querySelectorAll('.bbi-overlay').forEach(el => {
        if (String(el.className).includes('bbi-fade-leave')) return;
        if (el.style.getPropertyValue('display') === 'none') el.style.removeProperty('display');
      });
    } catch { /* 忽略 */ }
  }

  /** 盯着宿主元素：在 App 展示期间若被外层缓存引用再次打上隐藏样式，立即恢复可见。 */
  function ensureGuard(h) {
    if (guardedHost === h) return;
    try { hostGuard.disconnect(); } catch { /* 忽略 */ }
    guardedHost = h;
    try { if (h) hostGuard.observe(h, {attributes: true, attributeFilter: ['style', 'data-sttts-panel-hidden']}); } catch { /* 忽略 */ }
  }

  /** 全屏手机时外层会把 body 下元素隐藏（内联 !important），搬进 App 后显式设回可见，彻底防白屏。 */
  function makeHostVisible(h) {
    if (!h) return;
    try {
      if (h.hasAttribute('data-sttts-panel-hidden')) h.removeAttribute('data-sttts-panel-hidden');
      const put = (prop, val) => {
        if (h.style.getPropertyValue(prop) !== val || h.style.getPropertyPriority(prop) !== 'important') h.style.setProperty(prop, val, 'important');
      };
      put('visibility', 'visible');
      put('opacity', '1');
      put('content-visibility', 'visible');
      put('pointer-events', 'auto');
    } catch { /* 忽略 */ }
  }

  /** 搬回酒馆页面前，把我们设过的可见内联样式撤掉，恢复它原本的内联属性。 */
  function restoreHostInline(h) {
    try {
      for (const prop of ['content-visibility', 'visibility', 'opacity', 'pointer-events']) h.style.removeProperty(prop);
    } catch { /* 忽略 */ }
  }

  /** 点一下酒馆的柏宝绘入口（对应它内部的 cu()：幂等地设置 gt.open=true，重复点不会关）。 */
  function triggerOpenMenu() {
    try {
      if (typeof TOP()?.__stBbiOpenPanel === 'function') {
        lastMenuClick = Date.now();
        TOP().__stBbiOpenPanel();
        return true;
      }
    } catch { /* 忽略 */ }
    const menu = topDoc()?.getElementById('bbi-menu-item');
    if (!menu) return false;
    lastMenuClick = Date.now();
    try { menu.click(); return true; } catch { return false; }
  }

  async function attach(ep, attempt) {
    const alive = () => attempt === latestAttempt && ep === epoch && wantOpen();
    const h = hostEl();
    if (!h) throw Error('柏宝绘没启动起来');
    // 样式内联只是防闪白的优化：给它单独超时，绝不能让慢请求把界面打开卡死在这里。
    const raceTimeout = (ms) => new Promise(r => setTimeout(r, ms));
    await Promise.race([inlineShadowStyles(h), raceTimeout(8000)]);
    if (!alive()) return;
    await Promise.race([ensureSkin(h), raceTimeout(5000)]);
    if (!alive()) return;

    const m = mount();
    if (!m) return;
    // 搬进 App 前先把残留的划线预览（含最小化未销毁的容器）彻底卸载，杜绝空容器盖在 App 上挡点击
    try { TOP()?.__stBbiCloseSelectionPreview?.(); } catch { /* 忽略 */ }
    if (!m.contains(h)) {
      m.replaceChildren();
      m.append(h);                  // 从酒馆页面「借」过来（同源，直接搬）
    } else {
      for (const el of [...m.children]) if (el !== h) el.remove();
    }
    h.dataset.bbiR3 = '1';
    try { h.shadowRoot?.querySelector('.bbi-root')?.parentElement?.setAttribute('data-st-bbi-main', '1'); } catch { /* 忽略 */ }
    h.classList.add('in-phone');
    ensureGuard(h);
    makeHostVisible(h);
    clearOverlayHiding(h);

    // 每次都主动触发一次打开（cu 是幂等的 gt.open=true）：不管残留 DOM 处于什么状态，都纠正到打开态。
    triggerOpenMenu();

    const started = Date.now();
    let ok = false;
    while (Date.now() - started < 9000) {
      if (!alive()) return;         // 中途切走了：立即停手，绝不把面板抓回来或把状态改乱
      makeHostVisible(h);
      clearOverlayHiding(h);
      if (panelOpen(h)) { ok = true; break; }
      // 过渡卡住兜底：超过 1.6 秒还没开出来，把残留的过渡类清掉并再点一次打开
      if (Date.now() - started > 1600) {
        try {
          h.shadowRoot?.querySelectorAll('.bbi-overlay').forEach(el => {
            for (const cls of [...el.classList]) if (cls.startsWith('bbi-fade-')) el.classList.remove(cls);
          });
        } catch { /* 忽略 */ }
      }
      if (Date.now() - lastMenuClick > 400) triggerOpenMenu();
      await new Promise(r => setTimeout(r, 90));
    }
    if (!alive()) return;
    if (!ok && !panelOpen(h)) throw Error('柏宝绘的面板没能打开');
    phase = 'ready';
    error = '';
    v.root.classList.add('plugin-ready');
  }

  function detach() {
    latestAttempt++;
    const h = hostEl();
    if (!h) return;
    closePanel();
    h.classList.remove('in-phone');
    restoreHostInline(h);
    const td = topDoc();
    if (td?.body && h.ownerDocument !== td) td.body.append(h);   // 搬回酒馆页面（样式已是内联，划词气泡等照旧）
  }

  function showError(message) {
    v.root.classList.remove('plugin-ready');
    const m = mount();
    if (!m) return;
    try {
      m.replaceChildren();
      m.innerHTML = stateHtml('baibai', 'error', message || '打开失败');
    } catch { /* 忽略 */ }
  }

  function ensureAttach() {
    if (!wantOpen()) return Promise.resolve();
    const ep = epoch, attempt = ++latestAttempt;
    return attach(ep, attempt).catch(e => {
      if (attempt !== latestAttempt || ep !== epoch || !wantOpen()) return;
      showError(e?.message || String(e || '打开失败'));
    });
  }

  function pollOnce() {
    if (!active) return;
    if (wantOpen()) {
      if (!inMount()) ensureAttach().catch(() => {});
      else makeHostVisible(hostEl());
    } else if (inMount()) {
      detach();                     // 已不在柏宝绘页（桌面/别的 App/手机收起），确保宿主已归还酒馆
    }
  }

  async function boot() {
    phase = 'loading'; error = '';
    active = true;                 // 首次由 open() 创建时不会调 refresh，必须在这里把「想打开」置上
    if (mount() && !mount().querySelector(`#${R3_HOST}`)) mount().innerHTML = stateHtml('baibai', 'loading');
    try {
      await loadBaibai(ctx);
    } catch (e) {
      phase = 'error'; error = e?.message || String(e || '启动失败');
      const m = mount(); if (m && !m.querySelector(`#${R3_HOST}`)) m.innerHTML = stateHtml('baibai', 'error', error);
      return;
    }
    phase = 'ready';
    if (!poll) poll = setInterval(pollOnce, 600);
    if (wantOpen()) ensureAttach().catch(() => {});
  }

  v.on('click', '[data-action=retry]', () => { if (phase !== 'loading') boot(); });
  v.refresh = () => {
    active = true;
    if (phase === 'loading') return;   // 首次还在启动，boot 结束后会按 wantOpen() 自动接上
    phase = 'ready';
    ensureAttach().catch(() => {});
  };
  v.leave = () => { active = false; epoch++; detach(); };
  v.resume = () => {
    active = true;
    if (phase === 'loading') return;
    phase = 'ready';
    ensureAttach().catch(() => {});
  };
  const origDispose = v.dispose;
  v.dispose = () => { active = false; epoch++; clearInterval(poll); poll = 0; try { hostGuard.disconnect(); } catch { /* 忽略 */ } detach(); origDispose(); };
  boot();
  return v;
}

/** 小手机一启动就在酒馆主页面里先把柏宝绘加载好：划线生图、楼层卡片这些不能等用户打开 App 才生效。 */
export function warmPlugins() {
  const top = TOP();
  if (!top) return;
  loadBaibai({}).catch(() => {});
  // 故事神谕也在启动时就把脚本跑起来：不用先点开 App，剧情引导浮窗就会出现在酒馆主页面，
  // 引导注入（setExtensionPrompt）也照常注册（和原来作为酒馆扩展时装机即生效一致）。
  // 此时还没拿到 App 的 toast 通知器，先给个只有 doc 的最小上下文；打开 App 后会用真实上下文补上。
  loadOracle({doc: document}).catch(() => {});
}

// =====================================================================
//  诊断探针（plugins/probe/phone-skin.css）——小手机自带的独立日志查看页
//  只读服务端 /api/plugins/diag/* 接口，不往酒馆主页面搬窗口、不注入脚本：
//  原版探针的悬浮球和浮动小窗完全归原版自己管，离开 App / 关小手机绝不会在酒馆页面上弹窗。
// =====================================================================
const PROBE_KEY = 'diag6666';
const PROBE_EVENT_CN = {
  SETTINGS_UPDATED: '设置已保存',
  MESSAGE_SENT: '你发了消息',
  MESSAGE_RECEIVED: '收到 AI 回复',
  GENERATION_STARTED: '开始生成',
  GENERATION_ENDED: '生成结束',
  GENERATION_STOPPED: '停止生成',
  CHAT_CHANGED: '切换聊天',
};
function probeUrlCn(u) {
  const s = String(u || '');
  const map = [
    ['/api/settings/save', '保存设置'], ['/api/settings/get', '读取设置'],
    ['/api/chats/save', '保存聊天'], ['/api/chats/get', '读取聊天'],
    ['/api/backends/chat-completions/generate', '请求 AI 生成'], ['/api/backends/chat-completions/status', '检查 AI 连接'],
    ['/api/plugins/baibaoku/v1/tokenizers/bulk-count', '柏宝书·统计字数'], ['/api/plugins/baibaoku/v1/vec/reconcile', '柏宝书·整理向量记忆'],
    ['/api/plugins/baibaoku/v1/status', '柏宝书·查状态'], ['/api/quick-replies/save', '保存快捷回复'],
    ['/api/worldinfo/get', '读取世界书'], ['/api/characters/get', '读取角色卡'],
    ['/api/avatars/get', '读取头像'], ['/api/extensions/version', '检查插件版本'], ['/api/images/upload', '上传图片'],
  ];
  for (const [k, label] of map) if (s.includes(k)) return label;
  return s.replace(/^https?:\/\/[^/]+/, '');
}
function probeFormatLog(raw) {
  return String(raw || '').trim().split('\n').filter(Boolean).slice(-300).map(line => {
    try {
      const o = JSON.parse(line);
      if (o.kind === 'fetch') return `${o.t}  ${o.ms}ms  ${o.status}  ${probeUrlCn(o.url || '')}`;
      if (o.kind === 'ttft') return `${o.t}  首包 ${(o.ms / 1000).toFixed(2)}s  <- 接口/线路延时${o.note ? `（${o.note}）` : ''}`;
      if (o.kind === 'stats') return `${o.t}  [统计] ${o.note || ''}`;
      if (o.kind === 'fail') return `${o.t}  [失败] ${o.sm ? o.sm + ' ' : ''}${(o.ms / 1000).toFixed(1)}s  ${o.note || ''}`;
      if (o.kind === 'event') return `${o.t}  [事件] ${PROBE_EVENT_CN[o.event] || o.event || ''}`;
      if (o.kind === 'stage') return `${o.t}  [阶段] ${o.note || ''}`;
      if (o.kind === 'srv') return `${o.t}  [服务端] ${o.note || ''}`;
      if (o.kind === 'info') return `${o.t}  ${o.note || ''}`;
      return `${o.t || ''}  ${o.kind || ''}  ${o.note || ''}`;
    } catch { return line; }
  }).join('\n');
}

let probeLastTab = 'log';

export function probeApp(ctx) {
  const v = pluginShell(ctx, 'probe');
  v.draw(`<div class="probe-shell" data-plugin-mount>
    <div class="probe-bar">
      <div class="probe-tabs" role="tablist">
        <button type="button" role="tab" class="probe-tab" data-probe-tab="log">事件</button>
        <button type="button" role="tab" class="probe-tab" data-probe-tab="console">控制台</button>
      </div>
      <div class="probe-acts">
        <button type="button" class="probe-btn" data-probe-action="pause">暂停</button>
        <button type="button" class="probe-btn" data-probe-action="refresh">刷新</button>
      </div>
    </div>
    <div class="probe-meta" data-probe-meta>正在连接探针日志服务…</div>
    <pre class="probe-body" data-probe-body aria-live="off">正在加载日志…</pre>
  </div>`);
  v.root.classList.add('plugin-ready');

  let tab = probeLastTab, paused = false, visible = true, destroyed = false, inFlight = false;
  let timer = null, firstDraw = true, errSince = 0;
  const body = () => v.root.querySelector('[data-probe-body]');
  const metaEl = () => v.root.querySelector('[data-probe-meta]');

  function paintChrome() {
    v.root.querySelectorAll('.probe-tab').forEach(b => {
      const on = b.dataset.probeTab === tab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    const pb = v.root.querySelector('[data-probe-action=pause]');
    if (pb) pb.textContent = paused ? '继续' : '暂停';
  }

  function schedule(delay = 2500) {
    clearTimeout(timer); timer = null;
    if (destroyed || !visible || paused) return;
    timer = ctx.win.setTimeout(() => pull(), delay);
  }

  async function pull(force = false) {
    if (destroyed || !visible || (paused && !force) || inFlight) return;
    inFlight = true;
    const el = body(), meta = metaEl();
    try {
      const url = (tab === 'log' ? `/api/plugins/diag/log?limit=300&key=${PROBE_KEY}` : `/api/plugins/diag/console?lines=300&key=${PROBE_KEY}`) + `&t=${Date.now()}`;
      // 用 iframe 自己的 fetch，避免经过主页面被探针包装过的 fetch、把「读日志」本身又记成一条日志
      const res = await ctx.win.fetch(url, { credentials: 'same-origin', cache: 'no-store' });
      if (!res.ok) {
        const why = res.status === 404 ? '探针服务接口没找到（404）：服务端探针插件可能没启动'
          : res.status === 401 || res.status === 403 ? '登录状态已失效，请刷新酒馆网页后再试'
          : `探针服务返回错误（${res.status}）`;
        throw new Error(why);
      }
      const raw = await res.text();
      if (destroyed || !el) return;
      const text = tab === 'log' ? probeFormatLog(raw) : raw;
      const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      el.textContent = text.trim() ? text : '暂时没有日志内容。\n\n小提示：事件要由原版探针采集后才会出现；如果你还没装探针，或刚开启，去酒馆正常聊几句再回来看看。';
      if (nearBottom || firstDraw) el.scrollTop = el.scrollHeight;
      firstDraw = false;
      errSince = 0;
      const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
      if (meta) {
        meta.textContent = `每 2.5 秒自动更新 · 最近更新 ${time}`;
        meta.classList.remove('is-error');
      }
      schedule(2500);
    } catch (e) {
      if (!destroyed) {
        const msg = e?.message || '网络连接异常';
        if (!errSince) errSince = Date.now();
        if (meta) {
          meta.textContent = `${msg}（自动重试中，也可点「刷新」）`;
          meta.classList.add('is-error');
        }
        if (el && firstDraw) el.textContent = `暂时读不到探针日志：${msg}\n\n请确认酒馆服务端的「探针」插件已开启，然后点右上角「刷新」。`;
        schedule(5000);
      }
    } finally {
      inFlight = false;
    }
  }

  v.on('click', '[data-probe-tab]', el => {
    const next = el.dataset.probeTab;
    if (next !== 'log' && next !== 'console') return;
    if (tab !== next) { tab = next; probeLastTab = next; firstDraw = true; if (body()) body().textContent = '正在加载…'; }
    paintChrome();
    pull();
  });
  v.on('click', '[data-probe-action=refresh]', () => { pull(true); });
  v.on('click', '[data-probe-action=pause]', () => {
    paused = !paused;
    paintChrome();
    if (paused) { clearTimeout(timer); timer = null; } else pull();
    const meta = metaEl();
    if (meta && paused) meta.textContent = '已暂停自动更新（点「继续」恢复）';
  });

  v.refresh = () => { if (!destroyed) pull(); };
  v.leave = () => { visible = false; clearTimeout(timer); timer = null; };
  v.resume = () => { visible = true; if (!paused) pull(); };
  const origDispose = v.dispose;
  v.dispose = () => { destroyed = true; visible = false; clearTimeout(timer); timer = null; origDispose(); };

  paintChrome();
  pull();
  return v;
}
