// App registry. Adding an app: add an entry here, register its factory in phone.js,
// and place its id on the home screen below (a reserved slot is replaced by the id).
//   colors: [tile top, tile bottom / glyph shade, glyph accent]
import {createView, esc, heading} from './common.js';
import {glyph} from './icons.js';
export const APPS = {
  bookshelf: {name: '书架', eyebrow: 'Bookshelf', colors: ['#e8d6af', '#96724a', '#f8ecce']},
  browser: {name: '浏览器', eyebrow: 'Browser', colors: ['#a0dfff', '#357bd4', '#b8f5e2']},
  story: {name: '剧情', eyebrow: 'Story', colors: ['#d6c7ff', '#6d57c9', '#ffd479']},
  journal: {name: '手账', eyebrow: 'Journal', colors: ['#ffd5b8', '#d46b57', '#fff0a6']},
  logs: {name: '日志', eyebrow: 'Logs', colors: ['#b9d9ed', '#557c9e', '#a7f3cb']},
  roles: {name: '角色', eyebrow: 'Character', colors: ['#9ad8ff', '#4a9af0', '#ff9dbb']},
  engines: {name: '引擎', eyebrow: 'Wallet', colors: ['#cdb6ff', '#8a6cf2', '#fff09a']},
  presets: {name: '预设', eyebrow: 'Preset', colors: ['#ffe39c', '#ffac3f', '#ff7f86']},
  library: {name: '音频收藏', eyebrow: 'Voice Library', colors: ['#ffb6cc', '#ee6690', '#fff0a0']},
  gallery: {name: '相册', eyebrow: 'Album', colors: ['#ffcfb0', '#ff8d69', '#8fd1ff']},
  notes: {name: '备忘录', eyebrow: 'Memo', colors: ['#fff4b3', '#f6c53c', '#ff9d5c']},
  listen: {name: '听取', eyebrow: 'Now Playing', colors: ['#ffa3c3', '#e9588e', '#fff09a']},
  settings: {name: '设置', eyebrow: 'Settings', colors: ['#e4e8f0', '#98a2b6', '#ffd36a']},
  draw: {name: '绘图', eyebrow: 'NovelAI', colors: ['#c3c3ff', '#6d6ff0', '#ffd46a']},
  chat: {name: '聊天', eyebrow: 'Messages', colors: ['#8fd8ff', '#3d8ff0', '#ff9dbb']},
  forum: {name: '论坛', eyebrow: 'Forum', colors: ['#b8f0d0', '#38b07a', '#ffd36a']},
  peek: {name: '查手机', eyebrow: 'Peek', colors: ['#ffc6e0', '#c85a9a', '#9fe0ff']},
  sounds: {name: '音效', eyebrow: 'Ambience', colors: ['#a8e6e0', '#2f9e95', '#ffe08a']},
  assistant: {name: '助手', eyebrow: 'Assistant', colors: ['#c1b9ff', '#7869d7', '#ffe7a4']},
  music: {name: '音乐', eyebrow: 'Music', colors: ['#ffb3c7', '#e8507a', '#ffe08a']},
  indie: {name: '大游戏', eyebrow: 'Independent Games', colors: ['#a8d4c8', '#285c68', '#f5d69b']},
  games: {name: '小游戏', eyebrow: 'Arcade', colors: ['#b9f3c9', '#33b36b', '#ffd36a']},
  paint: {name: '画画', eyebrow: 'Paint', colors: ['#ffd1e6', '#e85d9b', '#7fd0ff']},
  vn: {name: '视觉小说', eyebrow: 'Visual Novel', colors: ['#ffd49a', '#f07a45', '#fff2b8']},
  picbook: {name: '绘本', eyebrow: 'Picture Book', colors: ['#bfe6ff', '#3f8fe8', '#ffd25e']},
  ledger: {name: '账本', eyebrow: 'Ledger', colors: ['#f4d9ae', '#a8692a', '#ffe9a0']},
  wardrobe: {name: '衣柜', eyebrow: 'Wardrobe', colors: ['#f7c9d2', '#b03a5b', '#ffe3a3']},
  inspiration: {name: '服装店', eyebrow: 'Clothing Store', colors: ['#cfe0ff', '#4f7bff', '#bfe6ff']},
  generator: {name: '生成器', eyebrow: 'Generator', colors: ['#e6f6b0', '#6f9a1e', '#ffc4dc']},
  oracle: {name: '故事神谕', eyebrow: 'Story Oracle', colors: ['#b9c8ff', '#3f52c4', '#ffd76a']},
  baibai: {name: '柏宝绘', eyebrow: 'BaiBai Draw', colors: ['#ffd0e2', '#d4568f', '#ffe58a']},
  wings: {name: '焦香鸡翅', eyebrow: 'Atelier', colors: ['#ffd7ae', '#c96a2b', '#fff0a6']},
  gaga: {name: '嘎嘎人设', eyebrow: 'Persona Forge', colors: ['#b8f0e0', '#2f9e8a', '#ffe58a']},
  store: {name: '应用商城', eyebrow: 'App Store', colors: ['#ffd7e6', '#d8578f', '#ffe58a']},
  probe: {name: '探针', eyebrow: 'Diag Probe', colors: ['#c8d8ff', '#4f7bff', '#3fb950']}
};

export const SLOT = null;

// Home screen: page 1 sits under the clock and widgets; later pages hold apps to come. Reserved places (SLOT) are not
// shown, and a page with only reserved places is left out.
export const HOME = {
  pages: [
    ['roles', 'engines', 'presets', 'gallery', 'notes', 'forum', 'peek'],
    ['sounds', 'assistant', 'music', 'games', 'paint', 'vn', 'logs', 'indie', 'picbook', 'ledger', 'wardrobe', 'generator'],
    ['store', 'bookshelf', 'browser', 'story', 'journal', 'oracle', 'baibai', 'wings', 'gaga', 'probe']
  ],
  dock: ['chat', 'draw', 'settings']
};

export const appName = id => APPS[id]?.name || id;
// 不玩 TTS：从桌面 / Dock / 搜索里彻底隐去的纯配音 App（引擎与预设因含出图、文字功能而保留，仅去内部配音区块）
export const TTS_APP_IDS = new Set(['library', 'listen']);
// 已合并进别的 App 的入口（v4.9.43 服装店并入衣柜，统一从「衣柜 → 顶部购物」进）：桌面不再单独画图标
export const MERGED_APP_IDS = new Set(['inspiration']);

// ---------- 酒馆插件入口（故事神谕 / 柏宝绘三创 / 焦香鸡翅 / 嘎嘎人设生成器） ----------
// 小手机里的快捷入口：点「打开插件」→ 小手机先收起 → 插件自己的窗口弹在酒馆页面上 → 关掉插件窗口，小手机自动回来。
// 只去点插件在酒馆里本来就有的那个入口按钮，不碰插件的代码和数据，插件原有的入口和功能照常能用。
// entries：插件自己的入口元素（按顺序找，找到第一个在页面上的就点它）；isOpen：怎么判断它的窗口正开着。
const PLUGIN_APPS = {
  oracle: {
    title: '故事神谕',
    dir: 'story-oracle',
    about: '不写进主聊天的侧边问答窗口：问剧情、查设定、修 MVU 变量。问的东西存在它自己那里，不会跑进聊天记录。',
    tips: ['酒馆里也能打开它：魔棒菜单「故事神谕」、或聊天输入栏的 🌙 按钮。', '进来后是个能拖动的侧边窗；点它的 × 或再点 🌙 就关掉。'],
    entries: ['#so-wand-button', '#so-chatbar-button'],
    isOpen: doc => { const w = doc.getElementById('so-window'); return !!w && w.ownerDocument.defaultView.getComputedStyle(w).display !== 'none'; },
  },
  baibai: {
    title: '柏宝绘·三创',
    dir: 'ST-BaiBai-Image-R3-SanChuang',
    about: '柏宝绘（三创·划线队列）：在酒馆正文里划一段字就能生图，连续划几段会排队，一张接一张地画。',
    tips: ['打开的是柏宝绘自己的面板：画风、提示词、生成记录、后端设置都在里面。', '划线生图：在酒馆正文里划选文字，点弹出的「生图」气泡；排队进度看屏幕上的小悬浮窗。', '酒馆里也能打开它：魔棒菜单「柏宝绘·二创冬雪版」，或它自己的悬浮球。'],
    entries: ['#bbi-menu-item', '#bbi-topbar-button'],
    isOpen: doc => { const h = doc.getElementById('bbi-app-host'); return !!h?.shadowRoot?.querySelector('.bbi-overlay'); },
  },
  wings: {
    title: '焦香鸡翅',
    dir: 'Burnt-chicken-wings',
    about: '整理、缝合聊天补全预设；按角色卡切换世界书和正则；还能看连接、余额、方案和体检。',
    tips: ['酒馆里也能打开它：魔棒菜单「焦香鸡翅」、它的悬浮球，或在输入框发 /atelier。', '关掉它的窗口后，小手机自动回来。'],
    entries: ['#pa-menu-entry', '#pa-ball'],
    isOpen: doc => doc.documentElement.classList.contains('pa-open'),
  },
};

/** One of the four tavern-plugin entries, as a phone app: a card with a button that opens the plugin's own window. */
export function pluginApp(id) {
  return ctx => {
    const spec = PLUGIN_APPS[id], meta = APPS[id];
    if (!spec || !meta) throw Error('没有这个插件入口：' + id);
    const title = spec.title || meta.name, v = createView(ctx, id);
    // 小手机是嵌在酒馆页面里的 iframe：同源可以直接拿到酒馆那一页的 document 和按钮。
    const host = (() => { try { return ctx.win.parent && ctx.win.parent !== ctx.win ? ctx.win.parent : null; } catch { return null; } })();
    let version = '';

    const hostDoc = () => { try { return host?.document || null; } catch { return null; } };
    const entryOf = doc => {
      if (!doc) return null;
      for (const sel of spec.entries) {
        let el = null;
        try { el = doc.querySelector(sel); } catch { el = null; }
        if (el && el.isConnected) return el;
      }
      return null;
    };
    const tile = () => `<span class="mini-tile" style="--t1:${meta.colors[0]};--t2:${meta.colors[1]};--tac:${meta.colors[2]}">${glyph(id)}</span>`;

    async function checkVersion() {
      try {
        const url = new URL(`../../${spec.dir}/manifest.json`, ctx.win.location.href).href;
        const r = await ctx.win.fetch(url, {cache: 'no-store'});
        if (!r.ok) return;
        const j = await r.json(), next = String(j?.version || '');
        if (next && next !== version) { version = next; paint(); }
      } catch { /* 读不到版本号不要紧 */ }
    }

    function paint() {
      if (v.disposed) return;
      const doc = hostDoc(), installed = !!entryOf(doc);
      const status = installed ? `已装好${version ? ` · v${version}` : ''}` : (doc ? '没在酒馆里找到它' : '不在酒馆里');
      v.draw(heading(title, '', spec.eyebrow || meta.eyebrow) + `
        <div class="group pad">
          <div class="list-row">
            ${tile()}
            <span><strong>${esc(title)}</strong><small>${esc(status)}</small></span>
          </div>
          <p class="hint" style="padding:0 0 4px">${esc(spec.about)}</p>
          <div class="actions">${installed ? '<button type="button" class="primary" data-action="launch">打开插件</button>' : '<button type="button" class="secondary" data-action="recheck">重新检查</button>'}</div>
          ${installed ? '' : `<p class="hint error-copy">${esc(doc ? '酒馆里还没有这个插件的入口：可能没装好，或者页面刚刷新还没加载完。刷新一下酒馆页面再试。' : '现在不是从酒馆里打开的小手机，点了也打不开插件。')}</p>`}
        </div>
        <div class="group-title">怎么用</div>
        <div class="group pad">
          <p class="hint">点「打开插件」后，小手机先收起，插件自己的窗口会弹在酒馆页面上；用完把插件窗口关掉，小手机自己回来。</p>
          ${spec.tips.map(t => `<p class="hint">· ${esc(t)}</p>`).join('')}
        </div>
      `);
    }

    /** 等插件的窗口先打开、再被关掉；关掉后把小手机叫回来（回到这个 app）。5 秒都没打开就不再等。 */
    function waitClosed(doc, then) {
      const started = Date.now();
      let opened = false, timer = 0, stopped = false;
      const finish = () => { if (stopped) return; stopped = true; if (timer) ctx.win.clearInterval(timer); then(opened); };
      timer = ctx.win.setInterval(() => {
        let open = false;
        try { open = spec.isOpen(doc); } catch { open = false; }
        if (open) opened = true;
        else if (opened) return finish();
        const waited = Date.now() - started;
        if (!opened && waited > 5000) return finish();
        if (waited > 30 * 60 * 1000) finish();
      }, 250);
    }

    async function launch() {
      const doc = hostDoc();
      if (!doc) { ctx.notify('现在不是从酒馆里打开的小手机，没法打开插件', {error: true}); return; }
      const entry = entryOf(doc);
      if (!entry) { ctx.notify(`没找到「${title}」的入口，刷新一下酒馆页面再试`, {error: true}); paint(); return; }
      if (spec.isOpen(doc)) { doc.getElementById('sttts-panel')?.close?.(); return; }   // 本来开着：只把小手机收起来
      doc.getElementById('sttts-panel')?.close?.();
      await new Promise(r => ctx.win.setTimeout(r, 80));
      try { entry.click(); } catch { /* 点在插件自己的入口按钮上 */ }
      waitClosed(doc, opened => {
        try {
          if (!opened) ctx.notify(`「${title}」的窗口没弹出来：可能它的入口被隐藏了，刷新酒馆页面后再试一次`, {error: true});
          const panel = doc.getElementById('sttts-panel');
          if (panel?.open) return;                  // 用户已经自己把小手机开回来了，就不用再跳
          host.stIphonie?.open?.(id);
        } catch { /* 打不开就算了 */ }
      });
    }

    v.on('click', '[data-action=launch]', launch);
    v.on('click', '[data-action=recheck]', () => { paint(); checkVersion(); });
    v.refresh = () => { paint(); };
    paint();
    checkVersion();
    return v;
  };
}
