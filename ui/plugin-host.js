// 小手机内置插件宿主（二创版）
// 把酒馆插件搬进小手机（嵌在酒馆页面里的同源 iframe）里当 App 用：
//   · 插件要的 SillyTavern 上下文 / 事件 / 设置 —— 直接接父页面（window.SillyTavern 指向 top.SillyTavern）；
//   · 插件要挂的界面（面板、弹窗）—— 搬进小手机自己的 App 页里，再套一层「原生皮肤」（plugins/gaga/phone-skin.css），
//     看起来就和手机里别的 App 一样：同一个背景、同一种卡片和按钮；
//   · 插件文件放在小手机扩展的 plugins/<名字>/ 下（只改了必要的适配，见 plugins/gaga/来源说明.md）；
//   · 酒馆的扩展列表里不用再单独装同一份（避免两套一起跑）。
import {createView, esc} from './common.js';
import {glyph} from './icons.js';
import {APPS} from './apps.js';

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

/** 把小手机里的嘎嘎人设生成器启动起来（它的 index.js 自己会 init；等它的面板建出来）。 */
export async function loadGagaPlugin(ctx) {
  installPluginShims(ctx);
  ensureStyle('../plugins/gaga/style.css');
  if (!gagaLoading) {
    gagaLoading = import('../plugins/gaga/index.js?v=20261225g').catch(error => { gagaLoading = null; throw error; });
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
