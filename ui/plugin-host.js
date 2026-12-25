// 小手机内置插件宿主（二创版）
// 把酒馆插件原样搬到小手机（嵌在酒馆页面里的同源 iframe）里当 App 用：
//   · 插件要的 SillyTavern 上下文 / 事件 / 设置 —— 直接接父页面（window.SillyTavern 指向 top.SillyTavern）；
//   · 插件要挂的界面（弹窗、悬浮球）—— 就长在小手机自己的 document 上，屏幕里看得到；
//   · 插件文件放在小手机扩展的 plugins/<名字>/ 下（原样拷过来，不改插件代码）；
//   · 酒馆的扩展列表里不用再单独装同一份（避免两套一起跑）。
import {createView, esc, heading} from './common.js';
import {glyph} from './icons.js';
import {APPS} from './apps.js';
import {bookAvailable, bookVersion, bookSnapshot} from './baibaoku.js';

const TOP = () => { try { return window.parent && window.parent !== window ? window.parent : null; } catch { return null; } };

let shimsInstalled = false;
/** 给跑在小手机里的插件装好「酒馆环境」：SillyTavern 上下文、柏宝书接口、toastr、藏起来的菜单/设置容器。 */
export function installPluginShims(ctx) {
  if (shimsInstalled) return;
  shimsInstalled = true;
  const top = TOP(), doc = ctx.doc;
  // 1) 酒馆上下文：getContext() 拿到的 chat / characters / eventSource / generateRaw / extensionSettings 都是真的
  if (!window.SillyTavern && top?.SillyTavern) window.SillyTavern = top.SillyTavern;
  // 2) 柏宝书只读接口（剧情 / 人物档案）：插件想读直接读 window.STBaiBaiBook
  if (!window.STBaiBaiBook && top?.STBaiBaiBook) window.STBaiBaiBook = top.STBaiBaiBook;
  // 3) toastr：插件弹的提示改走小手机自己的 toast（不然弹在酒馆那一页，手机全屏时看不见）
  if (!window.toastr) {
    const say = error => text => { try { ctx.notify(String(text ?? ''), error ? {error: true} : undefined); } catch { /* toast 失败不要紧 */ } };
    window.toastr = {info: say(false), success: say(false), warning: say(false), error: say(true), clear() {}};
  }
  // 4) 插件 init 时会往酒馆的魔棒菜单 / 扩展设置里塞入口：给它几个藏起来的同名占位容器，入口照塞不误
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
  if (document.head.querySelector(`link[rel="stylesheet"][href="${href}"]`)) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  document.head.append(link);
}

/** 等某个元素出现在小手机页面里（最多等 timeout 毫秒）。 */
function waitFor(fn, timeout = 8000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      let value = null;
      try { value = fn(); } catch { value = null; }
      if (value) return resolve(value);
      if (Date.now() - started > timeout) return reject(Error('插件没能在小手机里启动（等超时了）'));
      setTimeout(tick, 80);
    };
    tick();
  });
}

// ---------------- 嘎嘎人设生成器（plugins/gaga/） ----------------
let gagaLoading = null;

/** 把小手机里的嘎嘎人设生成器启动起来（它的 index.js 自己会 init；等它的弹层建出来）。 */
export async function loadGagaPlugin(ctx) {
  installPluginShims(ctx);
  ensureStyle('../plugins/gaga/style.css');
  if (!gagaLoading) {
    gagaLoading = import('../plugins/gaga/index.js?v=20261225c').catch(error => { gagaLoading = null; throw error; });
  }
  await gagaLoading;
  const doc = ctx.doc;
  await waitFor(() => doc.getElementById('pf-overlay'));
  const fab = doc.getElementById('pf-fab');
  if (fab) fab.style.display = 'none';   // 它自己的悬浮球藏起来：改用小手机的 App 入口打开
  return true;
}

/** 柏宝书数据链路的连接状态（给 app 页面显示一行字）。 */
function bookLine() {
  if (!bookAvailable()) return '柏宝书：没检测到（酒馆里装了柏宝书后自动接上）';
  const snap = bookSnapshot(), who = snap?.chat?.characterName || '';
  return `柏宝书：已接上${bookVersion() ? ' v' + bookVersion() : ''}${who ? ' · ' + who : ''}${snap?.coverage?.complete === false ? ' · 有缺档楼层' : ''}`;
}

/** 嘎嘎人设生成器的小手机 App：打开就把它的面板叫出来（面板关掉后露出这页，可以再打开）。 */
export function gagaApp(ctx) {
  const v = createView(ctx, 'gaga'), meta = APPS.gaga, doc = ctx.doc;
  let phase = 'loading', error = '', observing = null;
  const overlay = () => doc.getElementById('pf-overlay');
  const tile = () => `<span class="mini-tile" style="--t1:${meta.colors[0]};--t2:${meta.colors[1]};--tac:${meta.colors[2]}">${glyph('gaga')}</span>`;

  function watchOverlay() {
    const el = overlay();
    if (!el || observing) return;
    observing = new MutationObserver(() => { if (!v.disposed) paint(); });
    observing.observe(el, {attributes: true, attributeFilter: ['class']});
  }

  /** 离开这个 App（回桌面 / 切到别的 App）时，把还开着的嘎嘎面板收掉，别让它盖住手机。 */
  function closeOverlay() {
    const el = overlay();
    if (el?.classList.contains('is-open')) doc.getElementById('pf-close')?.click();
  }

  function paint() {
    if (v.disposed) return;
    const ready = phase === 'ready', openNow = !!overlay()?.classList.contains('is-open');
    v.draw(heading('嘎嘎人设', '', meta.eyebrow) + `
      <div class="group pad">
        <div class="list-row">
          ${tile()}
          <span><strong>嘎嘎人设生成器</strong><small>${ready ? '内置版 · 已经装在小手机里' : phase === 'error' ? '没启动起来' : '正在启动…'}</small></span>
        </div>
        <p class="hint" style="padding:0 0 4px">读当前角色卡和世界书，生成 / 优化适合这个世界观的你的人设。现在它住在小手机里，酒馆的扩展列表里不用再单独装它了。</p>
        <div class="actions">${phase === 'error'
          ? '<button type="button" class="secondary" data-action="retry">再试一次</button>'
          : `<button type="button" class="primary" data-action="open">${ready && openNow ? '生成器开着' : '打开人设生成器'}</button>`}</div>
        ${phase === 'error' ? `<p class="hint error-copy">${esc(error)}</p>` : ''}
      </div>
      <div class="group-title">数据链路</div>
      <div class="group pad">
        <p class="hint">· ${esc(bookLine())}</p>
      </div>
    `);
  }

  async function openGaga() {
    try {
      if (phase !== 'ready') { phase = 'loading'; error = ''; paint(); await loadGagaPlugin(ctx); phase = 'ready'; watchOverlay(); }
      const el = overlay();
      if (el?.classList.contains('is-open')) { paint(); return; }
      // 优先点它设置面板里那个自带的「打开嘎嘎人设生成器」按钮（不依赖悬浮球——用户可能把悬浮球关了）
      const opener = doc.getElementById('pf-open-settings') || doc.getElementById('pf-fab');
      if (!opener) throw Error('没找到嘎嘎的打开入口（它的设置面板没挂上）');
      opener.click();
      await waitFor(() => overlay()?.classList.contains('is-open'), 8000).catch(() => {
        throw Error('嘎嘎面板没能打开（可能卡在读当前角色/世界书）');
      });
      paint();
    } catch (e) {
      phase = 'error';
      error = e?.message || String(e || '启动失败');
      paint();
    }
  }

  v.on('click', '[data-action=open]', openGaga);
  v.on('click', '[data-action=retry]', () => { phase = 'loading'; paint(); openGaga(); });
  v.refresh = () => { paint(); if (!overlay()?.classList.contains('is-open')) openGaga(); };
  v.leave = closeOverlay;
  const origDispose = v.dispose;
  v.dispose = () => { observing?.disconnect(); observing = null; origDispose(); };
  paint();
  openGaga();   // 点开图标就直接把它的面板叫出来
  return v;
}
