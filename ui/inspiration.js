// 服装店（原「灵感」App 改版）：以衣柜的形式摆满从小红书抓来的真实服装图。
// 布局：左侧竖排分类栏 + 右侧搜索/多选工具栏 + 3 列衣服卡片网格（复用衣柜 .wd-* 样式）。
// 联动：点卡片看大图/滑整篇原图 → 「放进衣柜」确认面板（沿用衣柜分类、归属、AI 识图并保持所选大类）。
import {createView, esc} from './common.js';
import {icon} from './icons.js';
import {companionEndpoint} from '../core/companion.js';
import {wdOrderedCatKeys, isWardrobeStyleCat, wdIsAccessoryCat, WD_STYLE_ORDER, WD_ACCESSORY_ORDER, WD_ACCESSORY_SUBS, WD_SUB_SUGGESTIONS, wdPartOptionsFor, wdScopeSwitchHtml, wdStoreBtnHtml, wdModeSwitchHtml, wdAccFallback} from './wardrobe.js?v=4.9.61';
import {guessWardrobePin, guessAccessorySub, STORE_CATEGORIES, storeCategory, seededShuffle, itemChannels, storeTrendKeywords, STORE_SEASONS, STORE_STYLES, STORE_PARTS, STORE_FUNCTIONAL_PARTS, STORE_SHOP_NONE, storeShopOf, itemMatchesShop, currentSeasonId, itemMatchesTier, storeTierLabels} from '../core/inspiration.js?v=4.9.61';

const SHARED_OWNER = 'shared';
const XHS_REFERER = 'https://www.xiaohongshu.com/';
const EXTRA_CATS_KEY = 'sttts-wardrobe-custom-cats';
const CAT_ORDER_KEY = 'sttts-wardrobe-cat-order';
const REC_BATCH_KEY = 'sttts-wardrobe-recognition-batch';
const PAGE_SIZE = 36;

const fileSafe = name => String(name || '').replace(/[\\/:*?"<>|\s]+/g, '').slice(0, 16) || '衣服';
const extOf = blob => /png/.test(blob?.type || '') ? 'png' : /webp/.test(blob?.type || '') ? 'webp' : 'jpg';

function readJson(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key) || ''); return v ?? fallback; } catch { return fallback; }
}

// ---------- 购物车批量加柜进度（v4.9.58） ----------
// 放在模块级 + localStorage：关掉小手机/重开服装店回来，也能看出「还在传」还是「已经断了、断在哪」
const cartJob = {running: false, scope: '', total: 0, cur: 0, ok: 0, phase: '', name: '', recTotal: 0, startedAt: 0, owner: null, lastSummary: '', summaryAt: 0, summaryShown: false};
const cartJobSubs = new Set();     // 各服装店实例的刷新回调
const jobNotified = new Set();     // 同一次会话里「上次没加完」只提示一次
const cartLs = sc => `sttts-insp-cart:${sc}`;
const jobLs = sc => `sttts-insp-cartjob:${sc}`;
function readCartFor(sc) {
  try {
    const arr = JSON.parse(localStorage.getItem(cartLs(sc)) || '[]');
    return Array.isArray(arr) ? arr.filter(x => x && x.id && x.image && (x.image.thumb || x.image.full)) : [];
  } catch { return []; }
}
function writeCartFor(sc, arr) { try { localStorage.setItem(cartLs(sc), JSON.stringify(arr)); } catch { /* quota */ } }
function readJobSnap(sc) { try { return JSON.parse(localStorage.getItem(jobLs(sc)) || 'null'); } catch { return null; } }
function writeJobSnap(sc, snap) {
  try {
    if (snap) localStorage.setItem(jobLs(sc), JSON.stringify(snap));
    else localStorage.removeItem(jobLs(sc));
  } catch { /* ignore */ }
}
function notifyCartJobSubs() { for (const fn of cartJobSubs) { try { fn(); } catch { /* ignore */ } } }
function emitCartJob() {
  if (cartJob.running) {
    writeJobSnap(cartJob.scope, {running: true, scope: cartJob.scope, total: cartJob.total, cur: cartJob.cur, ok: cartJob.ok, phase: cartJob.phase, name: cartJob.name, recTotal: cartJob.recTotal || 0, startedAt: cartJob.startedAt, at: Date.now()});
  }
  notifyCartJobSubs();
}

export function inspirationApp(ctx, hooks = {}) {
  const {api} = ctx, v = createView(ctx, 'inspiration');
  v.root.classList.add('ins-root');
  const scope = String(api.getState?.().scope || 'default');
  const LS = {
    saved: `sttts-insp-saved:${scope}`,
    cart: `sttts-insp-cart:${scope}`,
    dislike: `sttts-insp-dislike:${scope}`,
  };

  let selSeason = 'all';            // 三级筛选：季节（all = 不限）
  let selStyle = 'all';             // 三级筛选：风格（all = 不限）
  let selPart = 'all';              // 三级筛选：部位（all = 不限）
  let selShop = 'all';              // 店铺筛选：all = 不限，STORE_SHOP_NONE = 未标店铺，其余 = 店铺名
  let filterOpen = (() => { try { return ctx.win.localStorage.getItem('sttts-store-filter-open') === '1'; } catch { return false; } })();
  const tierKey = () => `${selSeason}|${selStyle}|${selPart}`;
  let viewFilter = 'all';           // 细分胶囊：all | unsaved | saved
  let query = '';                   // 搜索框本地过滤词
  let activeSearch = '';            // 已执行的小红书搜索词（非空时展示该次搜索结果）
  let searchResults = [];           // 自定义搜索命中的 item id 列表（有序）
  let openItemId = '';              // 非空 = 正在看这件衣服的大图详情
  let curSlide = 0;                 // 详情当前图片页码

  let poolMap = new Map();          // id -> store item（含 title/cover/images/cats/author/likes/desc）
  let poolLoaded = false, loadError = '', loadingPool = false;
  let proxyReady = false;
  let limit = PAGE_SIZE;
  let restockBusy = false, restockLabel = '';
  let multi = false;
  let picked = new Set();           // 多选模式选中的商品 id
  const restockCursor = {};         // 每个分类下次「上新」轮换到哪个词
  const kwCursor = {};              // 单个分类内部关键词游标
  const autoTriedCats = new Set();  // 每个分类本次会话自动补过货一次（避免反复请求）
  const noteBusy = new Set();       // 正在拉整篇原图的商品 id
  const noteDone = new Set();       // 已经尝试拉过整篇原图的商品 id

  let savedItems = readJson(LS.saved, []);
  // 不感兴趣（v4.9.55）：点过的衣服直接从货架删掉（本地记住 + 同步删服务器图池），刷新/换设备也不再出现
  const rawDislike = readJson(LS.dislike, []);
  let disliked = new Set(Array.isArray(rawDislike) ? rawDislike.filter(x => typeof x === 'string' && x) : []);
  // 购物车（v4.9.54）：在「放进衣柜」面板里选好分类先加购物车，之后在购物车一次批量加进衣柜
  let cartItems = readCartFor(scope);
  let savedNoteIds = new Set(), savedCovers = new Set();
  function rebuildSavedSets() {
    savedNoteIds = new Set(savedItems.map(s => s.noteId || s.postId).filter(Boolean));
    savedCovers = new Set(savedItems.map(s => s.cover || s.thumb || s.full).filter(Boolean));
  }
  rebuildSavedSets();

  let disposed = false;
  const ac = new AbortController();

  const saveArr = (key, arr) => { try { localStorage.setItem(key, JSON.stringify(arr)); } catch { /* quota */ } };
  const findItem = id => poolMap.get(id) || null;
  const cartCount = () => cartItems.length;
  function syncCartBadges() {
    const fab = v.root.querySelector('[data-cart-fab]');
    if (!fab) return;
    const n = cartCount();
    fab.dataset.on = n > 0 ? '1' : '0';
    const b = fab.querySelector('.wd-fab-badge');
    if (b) { b.textContent = String(n); b.hidden = !n; }
    fab.setAttribute('aria-label', n ? `购物车 ${n} 件，点击查看` : '购物车是空的，点击查看');
  }
  function syncCartLabels() {
    try { ctx.doc.querySelectorAll('[data-p-cart-count]').forEach(el => { el.textContent = String(cartItems.length); }); } catch { /* ignore */ }
  }
  function saveCart() {
    writeCartFor(scope, cartItems);
    if (!cartItems.length && !(cartJob.running && cartJob.scope === scope)) writeJobSnap(scope, null);
    syncCartBadges();
    syncCartLabels();
  }

  // ---------- 批量加柜进度（v4.9.58）：逐件落盘 + 首页/购物车里都能看到「在传/中断」 ----------
  let cartDlgLive = null;            // 当前开着的购物车弹窗刷新钩子
  const instToken = {};              // 当前服装店实例的身份（判断「这批是不是我发起的」）
  let jobWasRunning = false;
  function jobState() {
    if (cartJob.running && cartJob.scope === scope) {
      return {mode: 'running', total: cartJob.total, cur: cartJob.cur, ok: cartJob.ok, phase: cartJob.phase, name: cartJob.name, recTotal: cartJob.recTotal};
    }
    let snap = readJobSnap(scope);
    if (!snap) return null;
    if (snap.running) {
      // 记着「在跑」但其实没有任务在跑 = 上次被打断了（关了小手机 / 刷新页面）
      snap = {running: false, scope, total: snap.total || 0, cur: snap.total || 0, ok: snap.ok || 0, stopped: true, at: snap.at || Date.now()};
      writeJobSnap(scope, snap);
    }
    if (snap.stopped) return {mode: 'interrupted', total: snap.total || 0, cur: snap.cur || 0, ok: snap.ok || 0};
    if (snap.done) return snap.shown ? null : {mode: 'done', total: snap.total || 0, ok: snap.ok || 0, summary: snap.summary || ''};
    return null;
  }
  function markJobNoteShown() {
    const snap = readJobSnap(scope);
    if (snap && snap.done && !snap.shown) { snap.shown = true; writeJobSnap(scope, snap); }
  }
  function jobText(st) {
    if (!st) return '';
    if (st.mode === 'running') {
      if (st.phase === 'rec') {
        const rt = st.recTotal || 1;
        return `正在识图 ${Math.min((st.cur || 0) + 1, rt)}/${rt}${st.name ? ' · ' + st.name : ''}`;
      }
      if (st.phase === 'role') return '正在放进对应角色的衣柜…';
      return `正在加进衣柜 ${Math.min((st.cur || 0) + 1, st.total)}/${st.total}${st.name ? ' · ' + st.name : ''}`;
    }
    if (st.mode === 'done') return `上次加的 ${st.ok || 0} 件衣服已经进衣柜了`;
    const left = cartItems.length;
    return `上次没加完（成功 ${st.ok || 0}/${st.total || 0}）${left ? `，还剩 ${left} 件在购物车` : ''}`;
  }
  function cartAddBtnText() {
    const st = jobState(), n = cartItems.length;
    if (st?.mode === 'running') return `正在加进衣柜 ${Math.min((st.cur || 0) + 1, st.total)}/${st.total}…`;
    if (st?.mode === 'interrupted') return `继续加进衣柜（${n} 件）`;
    return `全部加进衣柜（${n} 件）`;
  }
  function jobPillHtml(st) {
    if (!st) return '';
    return `<button type="button" class="store-job-pill" data-job-pill data-mode="${st.mode}" aria-label="查看购物车与加柜进度">${st.mode === 'running' ? '<span class="store-job-spin"></span>' : ''}<span class="store-job-txt" data-job-txt>${esc(jobText(st))}</span></button>`;
  }
  function jobProgressHtml(st) {
    if (!st) return '';
    if (st.mode === 'running') {
      const pct = st.total ? Math.max(0, Math.min(100, Math.round(((st.phase === 'save' ? (st.cur || 0) : st.ok || 0) / st.total) * 100))) : 0;
      return `<div class="ins-cart-prog is-run"><span class="ins-cart-prog-row"><span class="store-job-spin"></span><span data-job-txt>${esc(jobText(st))}</span></span><span class="ins-cart-bar"><i style="width:${pct}%"></i></span></div>`;
    }
    if (st.mode === 'done') return `<div class="ins-cart-prog is-stop"><span data-job-txt>${esc(jobText(st))}</span></div>`;
    return `<div class="ins-cart-prog is-stop"><span data-job-txt>${esc(jobText(st))}</span><small>再点一次「继续加进衣柜」接着加就行：已经进衣柜的会自动跳过，不会重复。</small></div>`;
  }
  function syncJobUi() {
    const st = jobState();
    if (v.root.querySelector('.wd-store-shell')) {
      let pill = v.root.querySelector('[data-job-pill]');
      if (!st) { if (pill) pill.remove(); }
      else {
        if (!pill) {
          const fab = v.root.querySelector('.store-cart-fab');
          if (fab) { fab.insertAdjacentHTML('beforebegin', jobPillHtml(st)); pill = v.root.querySelector('[data-job-pill]'); }
        }
        if (pill) pill.outerHTML = jobPillHtml(st);   // 模式/文字都可能变（在跑↔没加完↔已加完），整颗重画
      }
    }
    const fab = v.root.querySelector('.store-cart-fab');
    if (fab) fab.classList.toggle('is-busy', Boolean(st && st.mode === 'running'));
    try { cartDlgLive?.paint?.(); } catch { /* ignore */ }
  }
  function removeCartEntries(ids) {
    const drop = new Set(ids);
    const left = readCartFor(scope).filter(x => !drop.has(x.id));
    writeCartFor(scope, left);
    cartItems = left;
    syncCartBadges();
    syncCartLabels();
  }
  function markCartEntry(id, patch) {
    const cur = readCartFor(scope);
    let hit = false;
    const next = cur.map(x => { if (x.id !== id) return x; hit = true; return {...x, ...patch}; });
    if (hit) { writeCartFor(scope, next); cartItems = next; }
  }
  function finishCartJob(okCount) {
    const left = Math.max(0, cartJob.total - okCount);
    cartJob.running = false; cartJob.phase = ''; cartJob.name = '';
    if (left > 0) writeJobSnap(scope, {running: false, scope, total: cartJob.total, cur: cartJob.total, ok: okCount, phase: '', name: '', at: Date.now(), stopped: true});
    else writeJobSnap(scope, {done: true, scope, ok: okCount, total: cartJob.total, at: Date.now(), summary: cartJob.lastSummary || '', shown: false});
    notifyCartJobSubs();
  }
  function onCartJobChange() {
    const wasRunning = jobWasRunning;
    jobWasRunning = cartJob.running && cartJob.scope === scope;
    if (cartJob.scope === scope) {
      const fresh = readCartFor(scope);
      cartItems = fresh;
    }
    syncCartBadges();
    syncCartLabels();
    syncJobUi();
    // 这批不是我在这个窗口点的（原来那个窗口已经关了）→ 跑完了在这里说一声
    if (!cartJob.running && cartJob.summaryAt && cartJob.owner !== instToken && !cartJob.summaryShown && !v.disposed) {
      cartJob.summaryShown = true;
      markJobNoteShown();
      ctx.notify(cartJob.lastSummary);
      syncJobUi();
    }
  }

  // 不感兴趣（删除）：本地立即隐藏并记住，同时通知服务器把它从图池里删掉
  function dislikeItem(it) {
    if (!it || !it.id) return;
    const id = String(it.id);
    disliked.add(id);
    while (disliked.size > 6000) disliked.delete(disliked.values().next().value);
    saveArr(LS.dislike, [...disliked]);
    poolMap.delete(id);
    picked.delete(id);
    const inDetail = openItemId === id;
    if (inDetail) { openItemId = ''; curSlide = 0; }
    if (inDetail) render(); else refreshGridOnly(false);
    ctx.notify('已移除 · 这件不再出现在货架上');
    try {
      Promise.resolve(api.companionRequest?.('/xhs-comments/store-clean', {method: 'POST', body: {ids: [id]}, timeoutMs: 15000})).catch(() => {});
    } catch { /* 离线时只在本机隐藏，联网后刷新也不会再出现 */ }
  }

  function isSaved(item) {
    if (!item) return false;
    return savedNoteIds.has(item.id) || savedCovers.has(item.cover);
  }

  function mergeItems(list) {
    for (const raw of list || []) {
      if (!raw || !raw.id || disliked.has(raw.id)) continue;
      const prev = poolMap.get(raw.id);
      if (prev) {
        poolMap.set(raw.id, {
          ...raw,
          title: raw.title || prev.title,
          images: prev.noteLoaded && prev.images?.length ? prev.images : (raw.images?.length ? raw.images : prev.images),
          noteLoaded: Boolean(prev.noteLoaded || raw.noteLoaded),
          desc: prev.desc || raw.desc || '',
          cats: [...new Set([...(raw.cats || []), ...(prev.cats || [])])],
          channels: [...new Set([...(itemChannels(raw)), ...(itemChannels(prev))])],
          shop: raw.shop || prev.shop || '',
        });
      } else {
        poolMap.set(raw.id, {...raw, images: raw.images?.length ? raw.images : (raw.cover ? [raw.cover] : [])});
      }
    }
  }

  // ---------- 图片地址：伴侣防盗链代理 + 直连回退 ----------
  function refererFor(u) {
    if (/myhuaweicloud\.com/i.test(String(u || ''))) return 'https://www.ur.com.cn/';
    return /alicdn\.com/i.test(String(u || '')) ? 'https://www.taobao.com/' : XHS_REFERER;
  }

  function isUr(it) {
    return Boolean(it && (it.platform === 'ur' || String(it.id || '').startsWith('ur_')));
  }

  function isLyt(it) {
    return Boolean(it && (it.shop === '龙牙童' || String(it.id || '').startsWith('lyt_')));
  }

  function isHotShopItem(it) {
    if (!it) return false;
    return /^(lyt_|vock_|pkv_|mamc_|dts_|mlm_|wws_|sf_|ope_|bld_|sgd_|wnt_|zcy_|lfm_|msc_|ling_|lsh_|lmi_|sht_|rnm_|bll_)/.test(String(it.id || '')) || ['龙牙童', 'VOCK', 'PINKSAVIOR', 'MAMC', '得体社', 'Malymoon', '污污污山', '三分妄想', '021ope', '血液供给', 'SagiDolls', '丸兔', 'zhuchongyun', 'lefame', 'MISSCOCOON', '绫 LINGERIE', '绫 丝滑', '涞觅', 'shirohato', 'Renmei Luziye', 'BOLOLI'].includes(it.shop || '');
  }

  function isPureTb(it) {
    return Boolean(it && (it.platform === 'taobao' || isUr(it) || String(it.id || '').startsWith('tb_') || String(it.id || '').startsWith('ur_')));
  }

  function imgUrl(u) {
    const raw = String(u || '').trim();
    if (!raw) return '';
    if (!proxyReady) return raw;
    return companionEndpoint(api.readState?.().companion || {}, '/proxy/image', {url: raw, referer: refererFor(raw)});
  }

  function imgHtml(url, {cls = '', alt = '衣服'} = {}) {
    const primary = imgUrl(url);
    const orig = String(url || '').replace(/^http:/, 'https:');
    return `<img ${cls ? `class="${cls}"` : ''} src="${esc(primary)}" data-orig="${esc(orig)}" referrerpolicy="no-referrer" loading="lazy" decoding="async" draggable="false" alt="${esc(alt)}">`;
  }

  function onImgError(e) {
    const im = e.target;
    if (!im || im.tagName !== 'IMG' || !im.dataset?.orig || im.dataset.origTried) return;
    if (im.src !== im.dataset.orig) { im.dataset.origTried = '1'; im.src = im.dataset.orig; }
  }
  v.root.addEventListener('error', onImgError, true);

  async function fetchImageBlob(im, signal = ac.signal) {
    const tryUrls = [...new Set([im.full, im.thumb].filter(Boolean))];
    let lastErr = null;
    if (api.companionRequest && proxyReady) {
      for (const u of tryUrls) {
        try {
          const blob = await api.companionRequest('/proxy/image', {params: {url: u, referer: refererFor(u)}, responseType: 'blob', timeoutMs: 30000});
          if (blob && blob.size > 500 && /^image\//.test(blob.type || 'image/jpeg')) return blob;
        } catch (e) { lastErr = e; }
      }
    }
    for (const u of tryUrls) {
      try {
        const res = await fetch(u, {referrerPolicy: 'no-referrer', credentials: 'omit', signal: signal || undefined});
        if (res.ok) {
          const b = await res.blob();
          if (b && b.size > 500) return new Blob([b], {type: b.type.startsWith('image/') ? b.type : 'image/jpeg'});
        }
      } catch (e) { lastErr = e; }
    }
    throw lastErr || Error('这张图片暂时下载不下来，换一张试试');
  }

  async function normalizeBlob(blob) {
    const t = blob?.type || '';
    if (/^image\/(png|jpeg|webp)$/.test(t)) return blob;
    try {
      const bmp = await createImageBitmap(blob);
      const canvas = ctx.doc.createElement('canvas');
      canvas.width = bmp.width; canvas.height = bmp.height;
      canvas.getContext('2d').drawImage(bmp, 0, 0);
      bmp.close?.();
      const out = await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.92));
      if (out) return out;
    } catch { /* keep original */ }
    return blob;
  }

  async function ensureProxy() {
    try {
      const h = await api.companionHealth?.({force: false});
      proxyReady = !!(h?.connected && (h.capabilities || []).includes('proxy.image'));
    } catch { proxyReady = false; }
  }

  // ---------- 数据拉取 ----------
  async function loadPool({silent = false} = {}) {
    if (loadingPool) return;
    loadingPool = true;
    if (!silent) { loadError = ''; render(); }
    try {
      await ensureProxy();
      const d = await api.companionRequest('/xhs-comments/store-items', {timeoutMs: 20000});
      if (d?.ok && Array.isArray(d.items)) {
        mergeItems(d.items);
        poolLoaded = true;
        loadError = '';
      } else {
        throw Error(d?.error || '服装店图库暂时打不开');
      }
    } catch (e) {
      poolLoaded = poolMap.size > 0;
      loadError = String(e?.message || e || '读取图库失败');
    } finally {
      loadingPool = false;
      render();
      // 图库还是空的（或当前分类太少），自动去小红书补一次货
      const key = tierKey();
      if (!disposed && !activeSearch && selShop === 'all' && filteredItems().length < 6 && !autoTriedCats.has(key)) {
        autoTriedCats.add(key);
        doRestock({auto: true});
      }
    }
  }

  function itemsForTier({ season = selSeason, style = selStyle, part = selPart } = {}) {
    return [...poolMap.values()].filter(it => itemMatchesTier(it, { season, style, part })).sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
  }

  function pinHintForCat() {
    const pmap = { top: '上衣', skirt: '裙子', pants: '长裤', shorts: '短裤', suit: '套装', swim: '泳装', lingerie: '情趣内衣', sleepwear: '睡衣', underwear: '内衣', socks: '袜子', shapewear: '塑身衣', cos: 'Cos服' };
    if (selPart && pmap[selPart]) return pmap[selPart];
    const st = STORE_STYLES.find(x => x.id === selStyle);
    return st && st.id !== 'all' ? st.name : '';
  }

  function filteredItems() {
    let list;
    if (activeSearch) {
      const ids = new Set(searchResults);
      list = [...poolMap.values()].filter(it => ids.has(it.id));
      const order = new Map(searchResults.map((id, i) => [id, i]));
      list.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
    } else {
      // 固定按加入时间倒序：刚上新的排最前面
      list = itemsForTier();
    }
    if (selShop !== 'all') list = list.filter(it => itemMatchesShop(it, selShop));
    if (viewFilter === 'unsaved') list = list.filter(it => !isSaved(it));
    else if (viewFilter === 'saved') list = list.filter(it => isSaved(it));
    const q = query.trim().toLowerCase();
    if (q) list = list.filter(it => `${it.title || ''} ${it.author || ''} ${it.shop || ''} ${it.desc || ''}`.toLowerCase().includes(q));
    return list;
  }

  function pickRestockTarget(kwCustom = '') {
    const partKey = selPart && selPart !== 'all' ? selPart : '';
    const pmap = { top: '上衣', skirt: '裙子', pants: '长裤', shorts: '短裤', suit: '套装', swim: '泳装', lingerie: '情趣内衣', sleepwear: '睡衣', underwear: '内衣', socks: '袜子', shapewear: '塑身衣', cos: 'Cos服' };
    const kwStyleMap = { pure: '纯欲', sexy: '性感', hot: '辣妹', sweet: '甜系', gentle: '温柔', minimal: '简约', work: '通勤', gufeng: '古风', chinese: '新中式', sport: '运动', functional: '功能性内衣' };
    const partKw = pmap[partKey] || (kwCustom ? '' : '女装新款');
    const styleKw = kwStyleMap[selStyle] || '';
    const byStyle = {
      pure: ['lyt', 'pinksavior', 'ope', 'wantu'],
      sexy: ['mamc', 'pinksavior'],
      hot: ['lyt', 'pinksavior', 'mamc', 'ope', 'blood', 'sagi'],
      sweet: ['pinksavior', 'lyt'],
      gentle: ['vock', 'ur', 'pinksavior', 'lefame', 'misscocoon'],
      minimal: ['ur', 'vock'],
      work: ['ur'], gufeng: ['ur'], chinese: ['zcy', 'ur'], sport: ['ur', 'mamc'], functional: ['mamc', 'ur'],
    };
    // 功能性 → Cos服 只从 Cos 店铺上新；袜子/内衣/情趣各有专门店铺；其它组合按风格轮换
    const cosPool = ['detishe', 'malymoon', 'wuwuwushan', 'sanfen'];
    const funcPartPool = { socks: ['ling', 'lingsihua', 'laimi'], underwear: ['shirohato'], lingerie: ['renmei', 'bololi'] };
    const shopPool = partKey === 'cos' ? cosPool
      : (selStyle === 'functional' && funcPartPool[partKey]) ? funcPartPool[partKey]
      : (byStyle[selStyle] || ['lyt', 'pinksavior', 'vock', 'mamc', 'ur']);
    const ck = 'shop:' + tierKey();
    const idx = Number(restockCursor[ck]) || 0;
    restockCursor[ck] = idx + 1;
    const shopKey = kwCustom ? '' : shopPool[idx % shopPool.length];
    const pageKey = 'pg:' + shopKey;
    const pgIdx = Number(restockCursor[pageKey]) || 0;
    restockCursor[pageKey] = pgIdx + 1;
    const pageNum = 1 + (pgIdx % 6);
    const kw = kwCustom || (shopKey === 'ur' ? (partKw || '连衣裙') + ' 穿搭' : ((partKw && partKw !== '女装新款' ? partKw : styleKw) || '连衣裙'));
    const label = shopKey === 'ur' ? 'UR官方店' : (shopKey ? ({ lyt: '龙牙童', vock: 'VOCK', pinksavior: 'PINKSAVIOR', mamc: 'MAMC', detishe: '得体社', malymoon: 'Malymoon', wuwuwushan: '污污污山', sanfen: '三分妄想', ope: '021ope', blood: '血液供给', sagi: 'SagiDolls', wantu: '丸兔', zcy: 'zhuchongyun', lefame: 'lefame', misscocoon: 'MISSCOCOON', ling: '绫 LINGERIE', lingsihua: '绫 丝滑', laimi: '涞觅', shirohato: 'shirohato', renmei: 'Renmei', bololi: 'BOLOLI' }[shopKey] || shopKey) : '热店');
    return { keyword: kw, partKey, brand: shopKey, pageNum, label };
  }

  async function doRestock({ customKeyword = '', auto = false } = {}) {
    if (restockBusy) { if (!auto) ctx.notify('正在淘新衣服，稍等一下…'); return; }
    restockBusy = true;
    const isCustom = Boolean(customKeyword);
    const kwRaw = customKeyword.trim().slice(0, 40);
    const plan = pickRestockTarget(kwRaw);
    restockLabel = isCustom
      ? `正在按「${kwRaw}」免登录搜热店新货…`
      : `正在 ${plan.label} 按当前筛选拉新款…`;
    refreshToolbarMeta();
    try {
      const d = await api.companionRequest('/xhs-comments/store-refresh', {
        method: 'POST',
        body: {
          keyword: plan.keyword, cat: plan.partKey || '', part: plan.partKey || '', channel: 'taobao',
          brand: plan.brand || '', pageNum: plan.pageNum, maxItems: 40, sort: 'sale-desc', source: 'taobao',
        },
        timeoutMs: 95000,
      });
      if (!d?.ok) throw Error(d?.error || '热店货源暂时没拉到，稍后再点一次');
      const list = Array.isArray(d.matched) && d.matched.length ? d.matched : (Array.isArray(d.touched) ? d.touched : []);
      mergeItems(list);
      poolLoaded = true;
      if (isCustom) {
        activeSearch = kwRaw;
        searchResults = list.map(x => x.id);
        query = '';
        limit = PAGE_SIZE;
      }
      refreshCatsAndGrid(true);
      if (!auto) {
        ctx.notify(isCustom
          ? `搜到 ${list.length} 件衣服（新增 ${d.added || 0} 件）`
          : `已从${d.shop || plan.label}补货：新增 ${d.added || 0} 件，当前筛选下有 ${filteredItems().length} 件`);
      }
    } catch (e) {
      if (!auto) ctx.notify(e.message || '补货没成功，现货照常能逛', { error: true });
      refreshCatsAndGrid(false);
    } finally {
      restockBusy = false;
      restockLabel = '';
      refreshToolbarMeta();
    }
  }

  // ---------- 单篇整图补齐 ----------
  async function loadNoteImages(item) {
    if (!item || item.noteLoaded || noteBusy.has(item.id)) return;
    noteBusy.add(item.id);
    updateDetailStatusOnly();
    try {
      const d = await api.companionRequest('/xhs-comments/store-note', {
        method: 'POST',
        body: {id: item.id, url: item.url},
        timeoutMs: 60000,
      });
      if (d?.ok) {
        if (Array.isArray(d.images) && d.images.length) item.images = d.images;
        if (d.title && (!item.title || item.title === '穿搭分享')) item.title = d.title;
        if (d.desc) item.desc = d.desc;
        if (d.author) item.author = d.author;
        if (d.shop) item.shop = d.shop;
        if (Array.isArray(d.channels)) item.channels = d.channels;
        if (d.price) item.price = d.price;
        if (d.sales) item.sales = d.sales;
        if (d.itemUrl) item.itemUrl = d.itemUrl;
        if (d.code) item.code = d.code;
        if (d.tbSearchUrl) item.tbSearchUrl = d.tbSearchUrl;
        if (d.platform) item.platform = d.platform;
        item.noteLoaded = true;
        noteDone.add(item.id);
        noteBusy.delete(item.id);
        if (!disposed && openItemId === item.id) render();
        else refreshGridOnly();
      } else if (!disposed && openItemId === item.id) {
        item.noteErr = d?.error || '高清图暂未取到';
        updateDetailStatusOnly();
      }
    } catch (e) {
      item.noteErr = String(e?.message || e || '');
      if (!disposed && openItemId === item.id) updateDetailStatusOnly();
    } finally {
      noteBusy.delete(item.id);
    }
  }

  // ---------- 渲染：衣柜式货架 ----------
  /** 店铺列表（按当前季节/风格/部位筛完后的商品统计，按件数多少排，最后补一个「未标店铺」）。 */
  function shopOptions() {
    const base = [...poolMap.values()].filter(it => itemMatchesTier(it, { season: selSeason, style: selStyle, part: selPart }));
    const counts = new Map();
    let none = 0;
    for (const it of base) {
      const s = storeShopOf(it);
      if (!s) { none++; continue; }
      counts.set(s, (counts.get(s) || 0) + 1);
    }
    const opts = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN')).map(([name, c]) => ({id: name, name, count: c}));
    if (none) opts.push({id: STORE_SHOP_NONE, name: '未标店铺', count: none});
    return { total: base.length, opts };
  }

  function tierFiltersHtml() {
    const curSeason = currentSeasonId();
    const countOf = probe => poolMap.size ? [...poolMap.values()].reduce((n, it) => n + (itemMatchesTier(it, probe) ? 1 : 0), 0) : 0;
    const chip = (kind, o, on, c, label) => `<button type="button" class="store-tier-chip" data-tier="${kind}" data-val="${esc(o.id)}" aria-pressed="${on}"><span>${esc(label ?? o.name)}</span>${c ? `<i class="store-tier-num">${c > 999 ? '999+' : c}</i>` : ''}</button>`;
    const row = (kind, label, opts, activeVal) => {
      const chips = opts.map(o => {
        const on = activeVal === o.id;
        const name = kind === 'season' && o.id === curSeason && o.id !== 'all' ? `${o.name}·当季` : o.name;
        const probe = kind === 'season' ? { season: o.id, style: selStyle, part: selPart, shop: selShop }
          : kind === 'style' ? { season: selSeason, style: o.id, part: selPart, shop: selShop }
          : { season: selSeason, style: selStyle, part: o.id, shop: selShop };
        return chip(kind, o, on, countOf(probe), name);
      }).join('');
      return `<div class="store-tier-row"><span class="store-tier-label">${label}</span><div class="store-tier-scroll" data-tier-scroll="${kind}">${chips}</div></div>`;
    };
    const partOpts = selStyle === 'functional' ? [{id: 'all', name: '全部'}, ...STORE_FUNCTIONAL_PARTS] : STORE_PARTS;
    const shops = shopOptions();
    const shopRow = shops.opts.length
      ? `<div class="store-tier-row"><span class="store-tier-label">店铺</span><div class="store-tier-scroll" data-tier-scroll="shop">${chip('shop', {id: 'all', name: '全部'}, selShop === 'all', shops.total, '全部') + shops.opts.map(o => chip('shop', o, selShop === o.id, o.count)).join('')}</div></div>`
      : '';
    return shopRow
      + row('season', '季节', STORE_SEASONS, selSeason)
      + row('style', '风格', STORE_STYLES, selStyle)
      + row('part', '部位', partOpts, selPart);
  }

  const activeTierCount = () => [selShop, selSeason, selStyle, selPart].filter(v => v && v !== 'all').length;
  const partOptsAll = () => [{id: 'all', name: '全部'}, ...STORE_FUNCTIONAL_PARTS, ...STORE_PARTS.filter(x => x.id !== 'all')];
  const tierName = (kind, id) => {
    if (kind === 'shop') return id === STORE_SHOP_NONE ? '未标店铺' : String(id);
    const list = kind === 'season' ? STORE_SEASONS : kind === 'style' ? STORE_STYLES : partOptsAll();
    const found = list.find(x => x.id === id);
    if (!found) return id;
    return kind === 'season' && id === currentSeasonId() && id !== 'all' ? `${found.name}·当季` : found.name;
  };
  function filterToggleHtml() {
    const n = activeTierCount();
    return `<button type="button" class="store-filter-btn" data-act="toggle-filters" aria-expanded="${filterOpen}" data-on="${filterOpen || n ? 1 : 0}">${icon('sliders')}<span>筛选</span><i class="store-filter-arrow">▾</i>${n ? `<b class="store-filter-badge">${n}</b>` : ''}</button>`;
  }
  function tierPanelHtml() {
    const n = activeTierCount();
    return tierFiltersHtml()
      + `<div class="store-tier-foot"><span class="store-tier-foot-tip">${n ? '已选 ' + n + ' 个条件（同时生效）' : '点 店铺 / 季节 / 风格 / 部位 可组合筛选'}</span>`
      + `<span class="store-tier-foot-acts">${n ? `<button type="button" class="store-tier-reset" data-act="reset-tier">重置</button>` : ''}<button type="button" class="store-tier-collapse" data-act="toggle-filters">收起 ▴</button></span></div>`;
  }
  function activeFiltersHtml() {
    const chips = [];
    if (selShop !== 'all') chips.push(`<button type="button" class="store-af-chip" data-clear-f="shop">店铺：${esc(tierName('shop', selShop))} ✕</button>`);
    if (selSeason !== 'all') chips.push(`<button type="button" class="store-af-chip" data-clear-f="season">${esc(tierName('season', selSeason))} ✕</button>`);
    if (selStyle !== 'all') chips.push(`<button type="button" class="store-af-chip" data-clear-f="style">${esc(tierName('style', selStyle))} ✕</button>`);
    if (selPart !== 'all') chips.push(`<button type="button" class="store-af-chip" data-clear-f="part">${esc(tierName('part', selPart))} ✕</button>`);
    if (activeSearch) chips.push(`<button type="button" class="store-af-chip" data-clear-f="search">「${esc(activeSearch)}」 ✕</button>`);
    return chips.join('');
  }
  function metaRowHtml() {
    const list = filteredItems();
    const tabs = [['all', '全部'], ['unsaved', '未入柜'], ['saved', '已入柜']]
      .map(([k, label]) => `<button type="button" class="store-vf-tab" data-vf="${k}" aria-pressed="${viewFilter === k}">${label}</button>`).join('');
    return `<div class="store-vf-tabs" role="group" aria-label="入柜状态">${tabs}</div>`
      + `<span class="store-meta-right"><span data-count-text>${list.length} 件</span><span class="store-sort-tip">最新在前</span></span>`;
  }

  function cardHtml(it) {
    const id = esc(it.id), sel = picked.has(it.id), saved = isSaved(it);
    const imgs = it.images?.length || (it.cover ? 1 : 0);
    const name = it.title || '衣服';
    const shop = it.shop || '';
    const isTb = itemChannels(it).includes('taobao') || Boolean(shop);
    const sub = isPureTb(it) ? `🍑 ${shop || '淘宝热销'}${it.price ? ` · ¥${it.price}` : ''}` : (shop ? `🍑 ${shop}` : (isTb ? '🍑 淘宝热店' : [it.author, it.likes ? `♥ ${it.likes}` : ''].filter(Boolean).join(' · ')));
    return `<div class="wd-card store-card" data-item="${id}" data-picked="${sel}" data-saved="${saved}">
      <button type="button" class="wd-card-main" data-act="open-item" data-id="${id}" aria-pressed="${multi ? sel : false}" aria-label="查看 ${esc(name)}">
        <span class="wd-photo">${imgHtml(it.cover, {alt: name})}<span class="wd-worn-pill store-saved-pill"${saved ? '' : ' hidden'}>已入柜</span><span class="wd-pick-ring">${icon('check')}</span>${imgs > 1 ? `<span class="store-multi-tag">${imgs}图</span>` : ''}</span>
        <span class="wd-name">${esc(name)}</span>
        ${sub ? `<span class="store-card-sub${shop || isTb ? ' is-shop' : ''}" title="${esc(shop ? '来源：淘宝热店/品牌 · ' + shop : '来源：淘宝热店精选')}">${esc(sub)}</span>` : ''}
      </button>
      <button type="button" class="store-dislike" data-act="dislike" data-id="${id}" title="不感兴趣（删除）" aria-label="不感兴趣（删除这件）">${icon('close')}</button>
      <button type="button" class="wd-more store-quick-add" data-act="quick-add" data-id="${id}" aria-label="把这件放进衣柜">${icon('add')}</button>
    </div>`;
  }

  function gridHtml() {
    if (!poolLoaded && loadingPool) {
      return `<div class="wd-grid-empty"><p>正在打开服装店货架…</p></div>`;
    }
    if (!poolLoaded && loadError) {
      return `<div class="wd-grid-empty">${icon('hanger')}<p>${esc(loadError)}</p><p class="store-empty-sub">需要伴侣后端连接正常，并且服务器上的小红书浏览器保持登录。</p><button type="button" class="wd-btn wd-btn-primary" data-act="reload">${icon('check')}重新加载</button></div>`;
    }
    const list = filteredItems(), slice = list.slice(0, limit), rest = list.length - slice.length;
    if (!list.length) {
      const tLabels = storeTierLabels({ season: selSeason, style: selStyle, part: selPart, shop: selShop });
      const emptyText = query ? `没有找到「${esc(query)}」相关的衣服` : viewFilter === 'saved' ? '还没有从服装店买过衣服' : viewFilter === 'unsaved' ? '这一类都买齐啦（都已入柜）' : (tLabels.length ? `「${esc(tLabels.join(' · '))}」这一格暂时缺货` : '这一格货架暂时是空的');
      return `<div class="wd-grid-empty">${icon('hanger')}<p>${emptyText}</p>
        <button type="button" class="wd-btn wd-btn-primary" data-act="restock">${icon('add')}去热店补这一类新款</button></div>`;
    }
    return `<div class="wd-grid">${slice.map(cardHtml).join('')}</div>`
      + (rest > 0 ? `<button type="button" class="wd-more-btn" data-act="load-more">再显示 ${Math.min(PAGE_SIZE, rest)} 件（还有 ${rest} 件）</button>` : '');
  }

  function selectBarHtml() {
    if (!multi && !picked.size) return '';
    return `<div class="wd-select-bar store-select-bar" role="toolbar" aria-label="批量操作">
      <span class="wd-select-count">已选 ${picked.size} 件</span>
      <button type="button" class="wd-btn store-pick-cart" data-act="pick-cart" ${picked.size ? '' : 'disabled'} aria-label="给选中的衣服分类并加入购物车">加入购物车</button>
      <button type="button" class="wd-btn wd-btn-primary" data-act="pick-add" ${picked.size ? '' : 'disabled'}>放进衣柜</button>
      <button type="button" class="wd-link-btn" data-act="pick-cancel">取消</button>
    </div>`;
  }

  function cartFabHtml() {
    const n = cartCount();
    return `<button type="button" class="wd-fab store-cart-fab" data-cart-fab data-on="${n ? 1 : 0}" aria-label="${n ? `购物车 ${n} 件，点击查看` : '购物车是空的，点击查看'}">
      <span class="wd-fab-ic">${icon('bag')}</span>
      <span class="wd-fab-badge"${n ? '' : ' hidden'}>${n}</span>
    </button>`;
  }

  function homeHtml() {
    const list = filteredItems();
    const headTitle = activeSearch ? `搜索「${esc(activeSearch)}」` : '服装店';
    return `<div class="wd-store-shell">
      <div class="wd-top">
        <div class="wd-nav">
          ${wdScopeSwitchHtml(hooks.lastScope?.() === 'library' ? 'library' : 'wardrobe')}
          <div class="wd-nav-actions">
            ${wdStoreBtnHtml(true)}
            <button type="button" class="wd-circle-btn" data-act="menu" aria-label="服装店菜单">${icon('more')}</button>
            <button type="button" class="wd-add-btn" data-act="restock" ${restockBusy ? 'disabled' : ''}>${icon('add')}<span data-restock-btn-txt>${restockBusy ? '淘货中' : '上新'}</span></button>
          </div>
        </div>
      </div>
      <div class="wd-body">
        <section class="wd-main">
          <div class="wd-toolbar">
            <form class="wd-search store-search-form" data-store-search-form="1">
              ${icon('search')}<input type="search" data-field="storeSearch" data-store-input="1" value="${esc(query)}" placeholder="搜款式、风格、店名…" aria-label="搜索衣服" autocomplete="off">${query || activeSearch ? `<button type="button" data-act="clear-search" aria-label="清空搜索" style="${query || activeSearch ? '' : 'display:none!important'}" data-clear-btn="1">${icon('close')}</button>` : ''}
            </form>
            <span data-filter-toggle="1">${filterToggleHtml()}</span>
            <button type="button" class="wd-multi-btn" data-act="toggle-multi" aria-pressed="${multi}">${multi ? '完成' : '多选'}</button>
          </div>
          <div class="store-tier-panel" data-tier-panel="1"${filterOpen ? '' : ' hidden'}>${tierPanelHtml()}</div>
          <div class="store-active-filters" data-active-filters="1"${activeFiltersHtml() ? '' : ' hidden'}>${activeFiltersHtml()}</div>
          <div class="wd-list-meta store-meta-row" data-meta-row="1">${metaRowHtml()}</div>
          <div class="wd-grid-scroll" data-keep-scroll="store-grid"><div data-grid-slot>${gridHtml()}</div></div>
        </section>
      </div>
      <div data-bar-slot>${selectBarHtml()}</div>
      ${jobPillHtml(jobState())}
      ${cartFabHtml()}
    </div>`;
  }

  function detailImgs(it) {
    const arr = (it.images && it.images.length ? it.images : [it.cover]).filter(Boolean);
    return [...new Set(arr)];
  }

  function taobaoSearchUrl(it) {
    if (it.tbSearchUrl) return it.tbSearchUrl;
    if (isUr(it) && it.code) return `https://s.taobao.com/search?q=${encodeURIComponent('UR ' + it.code + ' 女装')}`;
    if (it.itemUrl && /taobao\.com|tmall\.com/i.test(it.itemUrl)) return it.itemUrl;
    if (isPureTb(it) && it.url && /taobao\.com|tmall\.com/i.test(it.url)) return it.url;
    const shopPart = it.shop ? String(it.shop).replace(/旗舰店$/, '') + ' ' : '';
    const titlePart = String(it.title || '衣服').replace(/#[^#\s]+/g, ' ').replace(/[【】\[\]]/g, ' ').replace(/\s+/g, ' ').trim();
    const q = (shopPart + titlePart).slice(0, 28).trim() || '女装';
    return `https://s.taobao.com/search?q=${encodeURIComponent(q)}`;
  }

  function detailStatusHtml(it) {
    const n = detailImgs(it).length;
    if (noteBusy.has(it.id)) return isUr(it) ? '正在整理 UR 官方旗舰店模特图…' : (isPureTb(it) ? '正在从淘宝取这件的高清模特图与颜色图…' : '正在从小红书取这篇的全部高清原图（大概几秒）…');
    if (it.noteLoaded && n > 1) return `已取到本篇全部 ${n} 张图，滑动或用下方小图切换，看中哪张就点下面放进衣柜`;
    if (it.noteLoaded || noteDone.has(it.id)) return n > 1 ? `本篇共 ${n} 张图` : '当前为封面高清图，可直接放进衣柜';
    if (it.noteErr) return '高清原图这次没取到，可以先用封面入柜';
    return '';
  }

  function detailHtml(it) {
    const imgs = detailImgs(it);
    if (curSlide >= imgs.length) curSlide = Math.max(0, imgs.length - 1);
    const idx = curSlide;
    return `<div class="store-detail">
      <div class="store-detail-top">
        <button type="button" class="store-back-btn" data-act="back">‹ 购物</button>
        <strong class="store-detail-ttl">衣服详情</strong>
        <a class="store-ext-link" href="${esc(isUr(it) ? (it.itemUrl || it.url) : (isPureTb(it) ? taobaoSearchUrl(it) : it.url))}" target="_blank" rel="noopener noreferrer">${isUr(it) ? '官方商城 ›' : (isPureTb(it) ? '去淘宝搜 ›' : '小红书原帖 ›')}</a>
      </div>
      <div class="store-detail-scroll" data-keep-scroll="store-detail-scroll">
        <div class="store-stage">
          <div class="store-track" data-track="1">
            ${imgs.map((u, i) => `<div class="store-slide">${imgHtml(u, {alt: `${it.title || '衣服'} ${i + 1}`}).replace('loading="lazy"', i < 2 ? 'loading="eager"' : 'loading="lazy"')}<button type="button" class="store-zoom-hit" data-zoom="${i}" aria-label="放大看这张"></button></div>`).join('')}
          </div>
          ${imgs.length > 1 ? `<button type="button" class="store-arrow left" data-act="prev-slide" aria-label="上一张">‹</button><button type="button" class="store-arrow right" data-act="next-slide" aria-label="下一张">›</button>` : ''}
          <span class="store-idx-badge" data-idx-badge="1">${idx + 1}/${imgs.length}</span>
          <button type="button" class="store-zoom-tip" data-zoom="${idx}">放大</button>
        </div>
        ${imgs.length > 1 ? `<div class="store-thumbs" data-thumbs="1">${imgs.map((u, i) => `<button type="button" class="store-thumb" data-thumb="${i}" aria-pressed="${i === idx}" aria-label="第 ${i + 1} 张">${imgHtml(u, {alt: ''})}</button>`).join('')}</div>` : ''}
        <div class="store-info">
          <h2 class="store-info-title">${esc(it.title || '衣服')}</h2>
          <p class="store-info-meta">${isUr(it) ? `🍑 UR 官方旗舰店当季款（模特实拍+平铺图）${it.price ? ` · ¥${esc(it.price)}` : ''}${it.sales ? ` · ${esc(it.sales)}` : ''}` : (isLyt(it) ? `🍑 龙牙童热店爆款（模特实拍棚拍图）${it.price ? ` · ¥${esc(it.price)}` : ''}${it.sales ? ` · 销量 ${esc(it.sales)}` : ''}` : (isPureTb(it) ? `🍑 淘宝模特实拍商品图${it.price ? ` · ¥${esc(it.price)}` : ''}${it.sales ? ` · ${esc(it.sales)}` : ''}` : `${itemChannels(it).includes('taobao') || it.shop ? '🍑 淘宝热店精选 · ' : ''}穿搭图来自小红书${it.author ? ` · @${esc(it.author)}` : ''}${it.likes ? ` · ♥ ${esc(it.likes)}` : ''}`))}</p>
          <div class="store-tb-box">
            <span class="store-tb-name">${it.shop ? `🍑 店铺：${esc(it.shop)}${it.code ? `（款号 ${esc(it.code)}）` : ''}` : (itemChannels(it).includes('taobao') || it.shop ? '🍑 淘宝热店精选款' : '🍑 看中款式想去淘宝买？')}</span>
            <a class="store-tb-go" href="${esc(taobaoSearchUrl(it))}" target="_blank" rel="noopener noreferrer">${isPureTb(it) && !isUr(it) ? '去淘宝看这件 ›' : '去淘宝搜同款 ›'}</a>
          </div>
          ${it.desc ? `<p class="store-info-desc">${esc(it.desc.replace(/\s+/g, ' ').slice(0, 180))}${it.desc.length > 180 ? '…' : ''}</p>` : ''}
          <p class="store-note-status ${noteBusy.has(it.id) ? 'is-busy' : ''}" data-note-status="1">${esc(detailStatusHtml(it))}</p>
        </div>
      </div>
      <div class="store-cta">
        <button type="button" class="store-cta-sub store-cta-dislike" data-act="dislike" data-id="${esc(it.id)}">${icon('close')}不感兴趣（删除）</button>
        <button type="button" class="store-cta-main" data-act="detail-add">${icon('add')}放进衣柜（当前这张）</button>
      </div>
    </div>`;
  }

  function render() {
    if (disposed) return;
    if (openItemId) {
      const it = findItem(openItemId);
      if (it) {
        v.draw(detailHtml(it), root => bindTrack(root, true));
        return;
      }
      openItemId = '';
    }
    v.draw(homeHtml(), root => {
      if (multi || picked.size) root.classList.add('store-multi-on');
    });
    syncJobUi();
  }

  function bindTrack(root, setInitial) {
    const track = root.querySelector('[data-track]');
    if (!track) return;
    if (setInitial && curSlide > 0 && track.clientWidth) track.scrollLeft = track.clientWidth * curSlide;
    let t = null;
    track.addEventListener('scroll', () => {
      if (t) clearTimeout(t);
      t = setTimeout(() => {
        if (!track.isConnected || !track.clientWidth) return;
        const i = Math.round(track.scrollLeft / track.clientWidth);
        if (i !== curSlide) { curSlide = i; syncSlideUi(root); }
      }, 60);
    }, {passive: true});
  }

  function syncSlideUi(root) {
    const it = findItem(openItemId);
    if (!it) return;
    const total = detailImgs(it).length;
    const badge = root.querySelector('[data-idx-badge]');
    if (badge) badge.textContent = `${curSlide + 1}/${total}`;
    root.querySelectorAll('.store-thumb').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.thumb) === curSlide)));
  }

  function updateDetailStatusOnly() {
    const it = findItem(openItemId);
    const el = v.root.querySelector('[data-note-status]');
    if (it && el) { el.textContent = detailStatusHtml(it); el.classList.toggle('is-busy', noteBusy.has(it.id)); }
  }

  function goSlide(delta) {
    const it = findItem(openItemId);
    if (!it) return;
    const n = detailImgs(it).length;
    if (n < 2) return;
    curSlide = (curSlide + delta + n) % n;
    const track = v.root.querySelector('[data-track]');
    if (track && track.clientWidth) track.scrollTo({left: track.clientWidth * curSlide, behavior: 'smooth'});
    syncSlideUi(v.root);
  }

  // 局部刷新（不重画搜索框，不打断输入）
  function refreshGridOnly(resetScroll = false) {
    const slot = v.root.querySelector('[data-grid-slot]');
    if (!slot || openItemId) { if (!openItemId) render(); return; }
    slot.innerHTML = gridHtml();
    syncFilterUi();
    refreshToolbarMeta();
    if (resetScroll) { const sc = v.root.querySelector('.wd-grid-scroll'); if (sc) sc.scrollTop = 0; }
  }
  function refreshCatsOnly() { /* 分类已改为顶部三级面板，由 refreshGridOnly 一并刷新 */ }
  function refreshCatsAndGrid(resetScroll = false) { refreshCatsOnly(); refreshGridOnly(resetScroll); }
  function syncFilterUi() {
    if (openItemId) return;
    const tg = v.root.querySelector('[data-filter-toggle]');
    if (tg) tg.innerHTML = filterToggleHtml();
    const af = v.root.querySelector('[data-active-filters]');
    if (af) { const html = activeFiltersHtml(); af.innerHTML = html; af.hidden = !html; }
    const panel = v.root.querySelector('[data-tier-panel]');
    if (panel) {
      const sl = {};
      for (const el of panel.querySelectorAll('[data-tier-scroll]')) sl[el.getAttribute('data-tier-scroll')] = el.scrollLeft;
      panel.innerHTML = tierPanelHtml();
      panel.hidden = !filterOpen;
      for (const el of panel.querySelectorAll('[data-tier-scroll]')) el.scrollLeft = sl[el.getAttribute('data-tier-scroll')] || 0;
    }
  }
  function refreshToolbarMeta() {
    if (openItemId) return;
    const list = filteredItems();
    const cnt = v.root.querySelector('[data-count-text]');
    if (cnt) cnt.textContent = `${list.length} 件`;
    for (const b of v.root.querySelectorAll('.store-vf-tab[data-vf]')) b.setAttribute('aria-pressed', String(b.dataset.vf === viewFilter));
    const rBtn = v.root.querySelector('[data-act="restock"]');
    if (rBtn && rBtn.classList.contains('wd-add-btn')) rBtn.disabled = restockBusy;
    const rTxt = v.root.querySelector('[data-restock-btn-txt]');
    if (rTxt) rTxt.textContent = restockBusy ? '淘货中' : '上新';
    const bar = v.root.querySelector('[data-bar-slot]');
    if (bar) bar.innerHTML = selectBarHtml();
    const mt = v.root.querySelector('[data-act="toggle-multi"]');
    if (mt) { mt.setAttribute('aria-pressed', String(multi)); mt.textContent = multi ? '完成' : '多选'; }
    v.root.classList.toggle('store-multi-on', !!(multi || picked.size));
  }
  function refreshMultiUI() { refreshToolbarMeta(); refreshGridOnly(false); }

  // ---------- 全屏看大图（可滑动、点图放大、确认入柜） ----------
  function openZoom(it, startIdx = 0) {
    const urls = detailImgs(it);
    if (!urls.length) return;
    let zCur = Math.min(Math.max(0, Number(startIdx) || 0), urls.length - 1);
    const trackHtml = `<div class="store-z-track" data-z-track>${urls.map((u, i) => `<div class="store-z-slide"><img data-z-img src="${esc(imgUrl(u))}" data-orig="${esc(String(u).replace(/^http:/, 'https:'))}" referrerpolicy="no-referrer" alt="大图 ${i + 1}"></div>`).join('')}</div>`;
    const d = ctx.dialog('大图', `<div class="store-z-wrap">
        <div class="store-z-top"><span data-z-cnt>${zCur + 1}/${urls.length}</span><button type="button" class="store-z-close" data-z-close aria-label="关闭大图">${icon('close')}</button></div>
        ${trackHtml}
        ${urls.length > 1 ? `<button type="button" class="store-z-arrow left" data-z-prev aria-label="上一张">‹</button><button type="button" class="store-z-arrow right" data-z-next aria-label="下一张">›</button>` : ''}
        <div class="store-z-foot">
          <div class="store-z-info"><strong>${esc(it.title || '衣服')}</strong><small>点图片可放大看细节 · 来自小红书${it.author ? ' @' + esc(it.author) : ''}</small></div>
          <button type="button" class="store-z-add" data-z-add>${icon('hanger')}放进衣柜</button>
        </div>
      </div>`, {over: true});
    d.overlay.classList.add('store-zoom-overlay');
    d.body.addEventListener('error', onImgError, true);

    const track = d.body.querySelector('[data-z-track]');
    const go = n => {
      zCur = (n + urls.length) % urls.length;
      if (track && track.clientWidth) track.scrollTo({left: track.clientWidth * zCur, behavior: 'smooth'});
      const c = d.body.querySelector('[data-z-cnt]'); if (c) c.textContent = `${zCur + 1}/${urls.length}`;
    };
    if (track) {
      const setInit = () => { if (track.clientWidth) track.scrollLeft = track.clientWidth * zCur; };
      setInit(); requestAnimationFrame(setInit);
      let tm = null;
      track.addEventListener('scroll', () => {
        clearTimeout(tm);
        tm = setTimeout(() => {
          if (!d.live || !track.clientWidth) return;
          const i = Math.round(track.scrollLeft / track.clientWidth);
          if (i !== zCur) { zCur = i; const c = d.body.querySelector('[data-z-cnt]'); if (c) c.textContent = `${zCur + 1}/${urls.length}`; }
        }, 60);
      }, {passive: true});
    }
    d.body.addEventListener('click', e => {
      if (e.target.closest('[data-z-close]')) { d.close(); return; }
      if (e.target.closest('[data-z-prev]')) { go(zCur - 1); return; }
      if (e.target.closest('[data-z-next]')) { go(zCur + 1); return; }
      if (e.target.closest('[data-z-add]')) {
        openWardrobeSheet({title: it.title, desc: it.desc, images: itemImagesForSheet(it), noteId: it.id, cover: it.cover, pinHint: pinHintForCat()}, {focusIdx: zCur, onSaved: () => { if (d.live) d.close(); }});
        return;
      }
      const im = e.target.closest('[data-z-img]');
      if (im) im.classList.toggle('is-zoomed');
    });
    return d;
  }

  function showAddedDone(doneText) {
    const doneDlg = ctx.dialog('已加进衣柜 ✅', `<p class="store-done-text">${esc(doneText)}</p>
      <div class="store-done-acts">
        <button type="button" class="store-done-btn is-ghost" data-d-close>继续逛购物</button>
        <button type="button" class="store-done-btn is-main" data-d-go>去衣柜穿</button>
      </div>`, {over: true});
    doneDlg.body.querySelector('[data-d-close]')?.addEventListener('click', () => doneDlg.close());
    doneDlg.body.querySelector('[data-d-go]')?.addEventListener('click', () => { doneDlg.close(); ctx.open('wardrobe'); });
  }

  // ---------- 放进衣柜确认面板（沿用衣柜大类、细分、归属与识图） ----------
  function wardrobeMeta() {
    const extraCats = (() => { try { return JSON.parse(localStorage.getItem(EXTRA_CATS_KEY) || '[]').filter(x => typeof x === 'string' && x.trim()); } catch { return []; } })();
    let customOrder = [];
    try { customOrder = JSON.parse(localStorage.getItem(CAT_ORDER_KEY) || '[]') || []; } catch { customOrder = []; }
    return {extraCats, customOrder};
  }

  function itemImagesForSheet(it) {
    return detailImgs(it).map(u => ({thumb: u, full: u}));
  }

  async function openWardrobeSheet(target, {focusIdx = 0, selectAll = false, onSaved = null} = {}) {
    // target: {title, desc, images: [{thumb, full}], noteId, cover, pinHint}
    const images = (target.images || []).filter(im => im && (im.thumb || im.full));
    if (!images.length) { ctx.notify('这组图是空的，换一件试试', {error: true}); return; }
    const safeFocus = Math.min(Math.max(0, focusIdx), images.length - 1);
    const pickedImgs = selectAll ? new Set(images.map((_, i) => i)) : new Set([safeFocus]);
    const guessText = `${target.pinHint || ''} ${target.title || ''} ${target.desc || ''}`;
    const defaultPin = guessWardrobePin(guessText, [...WD_STYLE_ORDER, ...wardrobeMeta().extraCats], WD_STYLE_ORDER);
    const pin = {cat: defaultPin.cat, isStyle: defaultPin.isStyle, sub: defaultPin.isStyle ? '' : (defaultPin.sub || '')};
    let ownerVal = '', autoRec = true, busyAdd = false, lastErrMsg = '';

    let preWardrobe = {items: []};
    try { preWardrobe = await api.wardrobe(); } catch { preWardrobe = {items: []}; }
    const {extraCats, customOrder} = wardrobeMeta();

    const catKeys = () => {
      const keys = wdOrderedCatKeys(preWardrobe.items, extraCats, customOrder);
      // 11 个风格类别和单品配饰始终列出来（衣柜库还空着、或某风格一件都没有时也能选）
      return [...new Set([...keys, ...WD_STYLE_ORDER, ...WD_ACCESSORY_ORDER])];
    };

    const contacts = (() => { try { return api.chatContacts?.() || []; } catch { return []; } })();
    const roleOptions = contacts.filter(c => c?.name).map(c => ({key: `role:${c.name}`, name: c.name}));
    const userLabel = (() => { try { return api.userName?.() || '我'; } catch { return '我'; } })();

    const initialGuess = guessWardrobePin(guessText, catKeys(), WD_STYLE_ORDER);
    if (catKeys().includes(initialGuess.cat)) {
      pin.cat = initialGuess.cat; pin.isStyle = isWardrobeStyleCat(pin.cat, preWardrobe.items, extraCats);
      pin.sub = pin.isStyle ? '' : (initialGuess.sub || '');
    }

    const pinFields = () => {
      if (!pin.cat) return {category: '', collections: [], subCategory: ''};
      if (pin.isStyle) return {collections: [pin.cat], category: pin.sub || '', subCategory: ''};
      return {category: pin.cat, collections: [], subCategory: wdIsAccessoryCat(pin.cat) ? (pin.sub || '') : ''};
    };

    const d = ctx.dialog('放进衣柜', `<div class="ins-add-sheet" data-sheet-root>${sheetHtml()}</div>`, {over: true});

    function addPickedToCart() {
      const root = d.body.querySelector('[data-sheet-root]');
      const nameInput = root?.querySelector('[data-p-name]')?.value?.trim() || '';
      const idxs = [...pickedImgs].sort((a, b) => a - b);
      if (!idxs.length) { ctx.notify('先勾选至少一张图', {error: true}); return; }
      const fields = pinFields();
      const now = Date.now();
      const entries = idxs.map((i, k) => {
        const im = images[i];
        const thumb = im.thumb || im.full, full = im.full || im.thumb;
        return {
          id: `cart:${now}:${k}:${Math.random().toString(36).slice(2, 7)}`,
          noteId: target.noteId || '',
          itemTitle: target.title || '衣服',
          shop: target.shop || '',
          image: {thumb, full},
          cover: target.cover || thumb,
          name: nameInput,
          fields: {collections: [...(fields.collections || [])], category: fields.category || '', subCategory: fields.subCategory || ''},
          pin: {cat: pin.cat || '衣柜', isStyle: !!pin.isStyle, sub: pin.sub || ''},
          owner: ownerVal,
          autoRec: !!autoRec,
          at: now,
        };
      });
      cartItems.unshift(...entries);
      saveCart();
      ctx.notify(`已放进购物车（${entries.length} 件），可继续逛，回头在购物车批量加进衣柜`);
      refreshSheetDom();
    }

    function sheetHtml() {
      const keys = catKeys();
      if (!keys.includes(pin.cat) && keys.length) {
        pin.cat = keys[0]; pin.isStyle = isWardrobeStyleCat(pin.cat, preWardrobe.items, extraCats);
        pin.sub = pin.isStyle ? '' : (guessAccessorySub(guessText, pin.cat) || '');
      }
      const selCount = pickedImgs.size;
      const accList = pin.isStyle ? null : WD_ACCESSORY_SUBS[pin.cat];
      const subRow = pin.isStyle
        ? `<div class="ins-sub-row"><button type="button" class="ins-sub-chip" data-on="${!pin.sub ? 1 : 0}" data-psub="">细分自动识别</button>${wdPartOptionsFor(pin.cat).map(s => `<button type="button" class="ins-sub-chip" data-on="${pin.sub === s ? 1 : 0}" data-psub="${esc(s)}">${esc(s)}</button>`).join('')}</div>`
        : (accList ? `<div class="ins-sub-row"><span class="ins-sub-cap">细分（不选算「${esc(wdAccFallback(pin.cat))}」）</span><button type="button" class="ins-sub-chip" data-on="${!pin.sub ? 1 : 0}" data-psub="">不分</button>${accList.map(s => `<button type="button" class="ins-sub-chip" data-on="${pin.sub === s ? 1 : 0}" data-psub="${esc(s)}">${esc(s)}</button>`).join('')}</div>` : '');
      return `
        <div class="ins-pick-head"><span>选图放进衣柜（点缩略图可增减）</span><button type="button" class="ins-pick-all" data-pa="all">${selCount === images.length ? '只选第一张' : `全选 ${images.length} 张`}</button></div>
        <div class="ins-pick-strip">${images.map((im, i) => `<button type="button" class="ins-pick-item" data-sel="${pickedImgs.has(i) ? 1 : 0}" data-pi="${i}" aria-label="选择第 ${i + 1} 张图">
          <img src="${esc(imgUrl(im.thumb || im.full))}" data-orig="${esc(String(im.thumb || im.full).replace(/^http:/, 'https:'))}" referrerpolicy="no-referrer" alt="">
          <span class="ins-pick-check">${pickedImgs.has(i) ? icon('check') : ''}</span>
        </button>`).join('')}</div>

        <div class="ins-sec-label">放进分类<span>已选 ${selCount} 张图，将存为 ${selCount} 件衣服</span></div>
        <div class="ins-cat-grid">${keys.map(k => `<button type="button" class="ins-cat-chip" data-on="${k === pin.cat ? 1 : 0}" data-pcat="${esc(k)}">${esc(k)}</button>`).join('')}</div>
        <div data-sub-wrap>${subRow}</div>

        <div class="ins-sec-label">放进谁的衣柜<span>衣服都会先存进衣柜库</span></div>
        <select class="ins-owner-sel" data-p-owner aria-label="放进谁的衣柜">
          <option value="" ${ownerVal === '' ? 'selected' : ''}>只放进衣柜库（之后在衣柜里挑给谁）</option>
          <option value="me" ${ownerVal === 'me' ? 'selected' : ''}>同时放进 ${esc(userLabel)} 的衣柜</option>
          ${roleOptions.map(r => `<option value="${esc(r.key)}" ${ownerVal === r.key ? 'selected' : ''}>同时放进 ${esc(r.name)} 的衣柜</option>`).join('')}
        </select>

        <div class="ins-sec-label">名字（可选）</div>
        <input type="text" class="ins-add-name" data-p-name maxlength="40" placeholder="留空则由 AI 识图自动起名" aria-label="衣服名字">

        <label class="ins-rec-box">
          <div class="ins-rec-txt"><strong>自动识别这件衣服</strong><span>自动写外观描述、英文名和出图标签；会保持在你选的大类里</span></div>
          <input type="checkbox" class="switch" data-p-rec ${autoRec ? 'checked' : ''}>
        </label>

        <div class="ins-add-foot">
          <div class="ins-add-row">
            <button type="button" class="ins-add-main" data-p-submit>${icon('hanger')}<span data-p-submit-txt>加进衣柜${selCount > 1 ? `（${selCount} 件）` : ''}</span></button>
            <button type="button" class="ins-add-cart" data-p-cart-add>${icon('bag')}<span>加入购物车</span></button>
          </div>
          <div class="ins-add-links">
            <button type="button" class="ins-add-cartlink" data-p-cart-open>${icon('bag')}<span>购物车（<span data-p-cart-count>${cartCount()}</span>）</span></button>
            <button type="button" class="ins-add-sub" data-p-close>先不加，返回</button>
          </div>
        </div>`;
    }

    function refreshSheetDom() {
      const root = d.body.querySelector('[data-sheet-root]');
      if (!root) return;
      const nameVal = root.querySelector('[data-p-name]')?.value || '';
      root.innerHTML = sheetHtml();
      const nameInput = root.querySelector('[data-p-name]');
      if (nameInput) nameInput.value = nameVal;
    }

    async function submitAdd() {
      if (busyAdd) return;
      const root = d.body.querySelector('[data-sheet-root]');
      const nameInput = root?.querySelector('[data-p-name]')?.value?.trim() || '';
      const idxs = [...pickedImgs].sort((a, b) => a - b);
      if (!idxs.length) { ctx.notify('先勾选至少一张图', {error: true}); return; }
      busyAdd = true;
      const mainBtn = root.querySelector('[data-p-submit]'), mainTxt = root.querySelector('[data-p-submit-txt]');
      mainBtn.disabled = true;
      const setStep = text => { if (mainTxt) mainTxt.textContent = text; };

      const forOwner = ownerVal;
      const fields = pinFields();
      const ids = [], newSaved = [];
      let downloadedFail = 0, dupSkipped = 0;
      try {
        for (let i = 0; i < idxs.length; i++) {
          const im = images[idxs[i]];
          setStep(`正在下载图片 ${i + 1}/${idxs.length}…`);
          let blob;
          try { blob = await normalizeBlob(await fetchImageBlob(im)); }
          catch (err) { downloadedFail++; lastErrMsg = err.message; continue; }
          setStep(`正在放进衣柜 ${i + 1}/${idxs.length}…`);
          const ext = extOf(blob);
          const photo = await api.addPhoto({name: `服装店-${fileSafe(nameInput || target.title)}-${Date.now()}${i ? '-' + i : ''}.${ext}`, blob});
          const item = await api.saveWardrobeItem({owner: SHARED_OWNER, shared: true, photoId: photo.id, ...fields, ...(nameInput ? {name: nameInput} : {})});
          // 防重复：同一张图衣柜里已经有了 → 跳过，删掉刚上传的多余照片
          if (item?.deduped) { dupSkipped++; try { await api.deletePhoto?.(photo.id); } catch { /* ignore */ } continue; }
          ids.push(item.id);
          newSaved.push({
            itemId: item.id, noteId: target.noteId || '', cover: target.cover || im.thumb || im.full,
            title: nameInput || String(target.title || '衣服').slice(0, 24),
            thumb: im.thumb, full: im.full, cat: pin.cat || '衣柜',
            owner: forOwner || SHARED_OWNER, ownerLabel: forOwner === '' ? '衣柜库' : forOwner === 'me' ? userLabel : String(forOwner).replace(/^role:/, ''),
            at: Date.now(),
          });
        }
        if (!ids.length && !dupSkipped) throw Error(lastErrMsg || '图片下载失败，请换一张或检查伴侣后端连接');
        if (forOwner && ids.length) {
          try {
            const doc = (preWardrobe.members || []).find(m => m.owner === forOwner);
            await api.setWardrobeMembers(forOwner, [...new Set([...(doc?.refs || []), ...ids])]);
          } catch (error) { ctx.notify('衣服已存进衣柜库，但没能放进 TA 的衣柜：' + error.message, {error: true}); }
        }

        let recCount = 0;
        if (autoRec && ids.length) {
          let batchSize = 1;
          try { batchSize = Math.min(4, Math.max(1, Number(localStorage.getItem(REC_BATCH_KEY)) || 1)); } catch { batchSize = 1; }
          if (batchSize > 1 && ids.length > 1 && !api.wardrobeRecognizeBatch) batchSize = 1;
          for (let i = 0; i < ids.length; i += batchSize) {
            const group = ids.slice(i, i + batchSize);
            setStep(`正在识图 ${Math.min(ids.length, i + group.length)}/${ids.length}…`);
            try {
              if (group.length > 1 && api.wardrobeRecognizeBatch) { await api.wardrobeRecognizeBatch(group); recCount += group.length; }
              else { await api.wardrobeRecognize(group[0], {onlyEmpty: !nameInput}); recCount++; }
            } catch { /* 识图失败保留衣服本体 */ }
          }
          // 保持落在用户选定的大类里（识图后 pin 回，与衣柜一致）
          try {
            const latest = (await api.wardrobe()).items;
            for (const id of ids) {
              const item = latest.find(x => x.id === id);
              if (!item) continue;
              const next = {...fields};
              if (pin.isStyle && !pin.sub && item.category) next.category = item.category;
              const nextSub = pin.isStyle ? '' : (next.subCategory || '');
              const changed = item.category !== (next.category || item.category) || JSON.stringify(item.collections || []) !== JSON.stringify(next.collections)
                || (pin.isStyle ? '' : String(item.subCategory || '')) !== nextSub || (nameInput && item.name !== nameInput);
              if (changed) {
                await api.saveWardrobeItem({...item, category: next.category || item.category, collections: next.collections, ...(pin.isStyle ? {} : {subCategory: nextSub}), ...(nameInput ? {name: nameInput} : {}), keepNaiTags: true});
              }
            }
          } catch { /* ignore */ }
          try {
            const updated = (await api.wardrobe()).items;
            for (const rec of newSaved) {
              const cur = updated.find(x => x.id === rec.itemId);
              if (cur?.name) rec.title = cur.name;
            }
          } catch { /* ignore */ }
        }

        savedItems = [...newSaved.reverse(), ...savedItems].slice(0, 400);
        saveArr(LS.saved, savedItems);
        rebuildSavedSets();
        if (disposed) { d.close(); return; }
        d.close();
        try { onSaved?.(); } catch { /* ignore */ }
        multi = false; picked.clear();
        render();
        if (!ids.length) {
          ctx.notify(`这 ${dupSkipped} 张图衣柜里已经有了，没有重复添加`);
          return;
        }
        const whoLabel = forOwner === '' ? '衣柜库' : forOwner === 'me' ? userLabel : String(forOwner).replace(/^role:/, '');
        const doneText = `已放进衣柜库 ${ids.length} 件衣服（${pin.cat || '衣柜'}${forOwner ? ` · 也放进了${whoLabel}的衣柜` : ''}）。`
          + (autoRec ? (recCount === ids.length ? '自动识图也完成了，名字和描述都写好了。' : `自动识图完成 ${recCount}/${ids.length} 件，没识别上的可在衣柜里点「⋯」补描述。`) : '可去衣柜里查看。')
          + (dupSkipped ? `（另有 ${dupSkipped} 张衣柜里已经有了，自动跳过）` : '')
          + (downloadedFail ? `（另有 ${downloadedFail} 张图下载失败未保存）` : '');
        showAddedDone(doneText);
      } catch (e) {
        busyAdd = false;
        mainBtn.disabled = false;
        setStep(`加进衣柜${idxs.length > 1 ? `（${idxs.length} 件）` : ''}`);
        ctx.notify(e.message || '放进衣柜失败，请重试', {error: true});
      }
    }

    d.body.addEventListener('error', onImgError, true);
    d.body.addEventListener('click', e => {
      const pi = e.target.closest('[data-pi]');
      if (pi) {
        const idx = Number(pi.dataset.pi);
        if (pickedImgs.has(idx)) { if (pickedImgs.size > 1) pickedImgs.delete(idx); else { ctx.notify('至少保留一张图'); return; } }
        else pickedImgs.add(idx);
        refreshSheetDom();
        return;
      }
      if (e.target.closest('[data-pa="all"]')) {
        if (pickedImgs.size === images.length) { pickedImgs.clear(); pickedImgs.add(safeFocus); }
        else images.forEach((_, i) => pickedImgs.add(i));
        refreshSheetDom();
        return;
      }
      const pc = e.target.closest('[data-pcat]');
      if (pc) {
        pin.cat = pc.dataset.pcat;
        pin.isStyle = isWardrobeStyleCat(pin.cat, preWardrobe.items, extraCats);
        pin.sub = pin.isStyle ? '' : (guessAccessorySub(guessText, pin.cat) || '');
        refreshSheetDom();
        return;
      }
      const ps = e.target.closest('[data-psub]');
      if (ps) { pin.sub = ps.dataset.psub || ''; refreshSheetDom(); return; }
      if (e.target.closest('[data-p-close]')) { if (!busyAdd) d.close(); return; }
      if (e.target.closest('[data-p-cart-add]')) { if (!busyAdd) addPickedToCart(); return; }
      if (e.target.closest('[data-p-cart-open]')) { if (!busyAdd) openCartDialog(); return; }
      if (e.target.closest('[data-p-submit]')) submitAdd();
    });
    d.body.addEventListener('change', e => {
      if (e.target.matches('[data-p-owner]')) ownerVal = e.target.value;
      if (e.target.matches('[data-p-rec]')) autoRec = e.target.checked;
    });
    return d;
  }

  // ---------- 购物车弹窗（v4.9.54）：列出先放购物车的衣服，可单件移除/清空，一键全部加进衣柜 ----------
  // v4.9.58：批量加柜逐件落盘 + 进度一直在（关掉小手机回来也能看出还在跑、还是断在哪、还剩几件）
  function cartOwnerLabel(owner, userLabel, contacts) {
    if (!owner) return '衣柜库';
    if (owner === 'me') return userLabel;
    const nm = String(owner).replace(/^role:/, '');
    return (contacts || []).find(c => c?.name === nm)?.name || nm;
  }
  function cartTagText(e) {
    const p = e.pin || {};
    const head = p.cat || '衣柜', sub = p.sub || '';
    return sub ? `${head} · ${sub}` : head;
  }

  function openCartDialog() {
    cartItems = readCartFor(scope);
    if (jobState()?.mode === 'done') markJobNoteShown();
    const contacts = (() => { try { return api.chatContacts?.() || []; } catch { return []; } })();
    const userLabel = (() => { try { return api.userName?.() || '我'; } catch { return '我'; } })();
    const d = ctx.dialog('购物车', `<div class="ins-cart-sheet" data-cart-root>${cartHtml()}</div>`, {over: true});
    d.body.addEventListener('error', onImgError, true);
    const rootInit = d.body.querySelector('[data-cart-root]');
    if (rootInit) rootInit.dataset.sig = cartSig();
    const live = {paint};
    cartDlgLive = live;
    d.onClose?.(() => { if (cartDlgLive === live) cartDlgLive = null; syncCartBadges(); syncCartLabels(); syncJobUi(); });

    function cartSig() { return cartItems.map(x => `${x.id}${x.fail ? '*' : ''}`).join(','); }
    function cartRowsHtml() {
      return cartItems.map(e => {
        const src = e.image?.thumb || e.image?.full || '';
        const ownerTxt = e.owner ? `放进${cartOwnerLabel(e.owner, userLabel, contacts)}的衣柜` : '只进衣柜库';
        return `<div class="ins-cart-row" data-cart-row="${esc(e.id)}">
          <span class="ins-cart-thumb"><img src="${esc(imgUrl(src))}" data-orig="${esc(String(src).replace(/^http:/, 'https:'))}" referrerpolicy="no-referrer" alt=""></span>
          <span class="ins-cart-info"><strong>${esc(e.name || e.itemTitle || '衣服')}</strong><small>${esc(cartTagText(e))} · ${esc(ownerTxt)}${e.autoRec ? ' · 自动识图' : ''}${e.fail ? ' · <em class="ins-cart-fail">上次没保存成功</em>' : ''}</small></span>
          <button type="button" class="ins-cart-rm" data-cart-rm="${esc(e.id)}" aria-label="移出购物车">${icon('close')}</button>
        </div>`;
      }).join('');
    }
    function cartHtml() {
      const st = jobState(), running = st?.mode === 'running';
      const prog = `<div class="ins-cart-progress" data-cart-progress>${jobProgressHtml(st)}</div>`;
      if (!cartItems.length) {
        return `${prog}<div class="ins-cart-empty">${icon('bag')}<p>购物车还是空的</p><small>在「放进衣柜」面板里选好分类，点「加入购物车」就能先放这里，攒够一次批量加进衣柜。</small></div>`;
      }
      return `${prog}<div class="ins-cart-tip">购物车里有 ${cartItems.length} 件 · 都带着你选好的分类和归属</div>
        <div class="ins-cart-list">${cartRowsHtml()}</div>
        <div class="ins-cart-foot">
          <button type="button" class="ins-cart-clear" data-cart-clear ${running ? 'disabled' : ''}>清空</button>
          <button type="button" class="ins-add-main ins-cart-addall" data-cart-addall ${running || !cartItems.length ? 'disabled' : ''}><span data-cart-addall-txt>${esc(cartAddBtnText())}</span></button>
        </div>`;
    }
    // 进度刷新：购物车条目变了（成功一件拿掉一件）就整块重画，否则只更新进度文字/按钮
    function paint() {
      const root = d.body.querySelector('[data-cart-root]');
      if (!root) return;
      if (root.dataset.sig !== cartSig()) { root.innerHTML = cartHtml(); root.dataset.sig = cartSig(); return; }
      const st = jobState(), running = st?.mode === 'running';
      root.classList.toggle('is-busy', running);
      const pr = root.querySelector('[data-cart-progress]');
      if (pr) pr.innerHTML = jobProgressHtml(st);
      const t = root.querySelector('[data-cart-addall-txt]');
      if (t) t.textContent = cartAddBtnText();
      const btn = root.querySelector('[data-cart-addall]');
      if (btn) btn.disabled = running || !cartItems.length;
      root.querySelectorAll('[data-cart-clear],[data-cart-rm]').forEach(b => { b.disabled = running; });
    }
    function redraw() {
      const root = d.body.querySelector('[data-cart-root]');
      if (root) { root.innerHTML = cartHtml(); root.dataset.sig = cartSig(); }
      syncCartBadges();
      syncCartLabels();
    }

    async function addAll() {
      if (cartJob.running) { ctx.notify('上一批还在加进衣柜，等它跑完再点'); return; }
      const entries = [...cartItems];
      if (!entries.length) return;
      // 开跑：写进度（模块级 + localStorage），关掉小手机回来也能看出在跑
      cartJob.running = true; cartJob.scope = scope; cartJob.total = entries.length; cartJob.cur = 0; cartJob.ok = 0;
      cartJob.phase = 'save'; cartJob.name = entries[0] ? (entries[0].name || entries[0].itemTitle || '衣服') : '';
      cartJob.recTotal = 0; cartJob.startedAt = Date.now();
      cartJob.owner = instToken; cartJob.lastSummary = ''; cartJob.summaryAt = 0; cartJob.summaryShown = false;
      jobWasRunning = true;
      emitCartJob();
      const added = [], failed = [], dups = [];
      let recDone = 0;
      try {
        for (let i = 0; i < entries.length; i++) {
          const e = entries[i];
          const nm = e.name || e.itemTitle || '衣服';
          cartJob.cur = i; cartJob.name = nm; cartJob.ok = added.length + dups.length;
          emitCartJob();
          try {
            // 传 null：批量加柜是后台任务，关掉小手机/退出服装店也不能被顺手掐断（进度和断点另有记录）
            const blob = await normalizeBlob(await fetchImageBlob(e.image || {}, null));
            const ext = extOf(blob);
            const photo = await api.addPhoto({name: `服装店-${fileSafe(nm)}-${Date.now()}${i ? '-' + i : ''}.${ext}`, blob});
            const f = e.fields || {};
            const item = await api.saveWardrobeItem({owner: SHARED_OWNER, shared: true, photoId: photo.id, category: f.category || '', collections: [...(f.collections || [])], subCategory: f.subCategory || '', ...(e.name ? {name: e.name} : {})});
            // 防重复：同一张图衣柜里已经有了 → 跳过（同时从购物车清掉），删掉刚上传的多余照片
            if (item?.deduped) {
              dups.push(e);
              try { await api.deletePhoto?.(photo.id); } catch { /* ignore */ }
              removeCartEntries([e.id]); cartJob.ok = added.length + dups.length; emitCartJob();
              continue;
            }
            added.push({entry: e, item});
            // 这件已经进衣柜了 → 立刻从购物车拿掉并落盘（就算中途退出，也不会再看到它留在车里）
            removeCartEntries([e.id]); cartJob.ok = added.length + dups.length; emitCartJob();
          } catch (err) {
            failed.push(nm);
            markCartEntry(e.id, {fail: 1});
            cartJob.ok = added.length + dups.length; emitCartJob();
          }
        }
        if (!added.length && !dups.length) throw Error('图片都没下载下来，请稍后再试');

        // 放进对应角色的衣柜（只进衣柜库的不动 members）
        cartJob.phase = 'role'; cartJob.name = ''; emitCartJob();
        try {
          const owners = [...new Set(added.map(a => a.entry.owner).filter(Boolean))];
          if (owners.length) {
            const w0 = await api.wardrobe();
            for (const o of owners) {
              const ids = added.filter(a => a.entry.owner === o).map(a => a.item.id);
              const doc = (w0.members || []).find(m => m.owner === o);
              await api.setWardrobeMembers(o, [...new Set([...(doc?.refs || []), ...ids])]);
            }
          }
        } catch (error) { ctx.notify('衣服已存进衣柜库，但没能放进对应角色的衣柜：' + error.message, {error: true}); }

        // 自动识图
        const recList = added.filter(a => a.entry.autoRec);
        cartJob.recTotal = recList.length;
        if (recList.length) { cartJob.phase = 'rec'; cartJob.cur = 0; cartJob.name = recList[0].entry.name || recList[0].entry.itemTitle || '衣服'; emitCartJob(); }
        for (let i = 0; i < recList.length; i++) {
          const a = recList[i];
          cartJob.cur = i; cartJob.name = a.entry.name || a.entry.itemTitle || '衣服'; emitCartJob();
          try { await api.wardrobeRecognize(a.item.id, {onlyEmpty: !a.entry.name}); recDone++; } catch { /* 识图失败保留衣服本体 */ }
        }

        // 记进「已入柜」列表 + 保持用户选的分类（识图后把分类钉回去）
        const newSaved = added.map(a => ({
          itemId: a.item.id,
          noteId: a.entry.noteId || '',
          cover: a.entry.cover || a.entry.image?.thumb || a.entry.image?.full,
          title: a.entry.name || String(a.entry.itemTitle || '衣服').slice(0, 24),
          thumb: a.entry.image?.thumb || a.entry.image?.full,
          full: a.entry.image?.full || a.entry.image?.thumb,
          cat: a.entry.pin?.cat || '衣柜',
          owner: a.entry.owner || SHARED_OWNER,
          ownerLabel: cartOwnerLabel(a.entry.owner, userLabel, contacts),
          at: Date.now(),
        }));
        try {
          let latest = (await api.wardrobe()).items || [];
          for (const a of added) {
            const cur = latest.find(x => x.id === a.item.id);
            if (!cur) continue;
            const p = a.entry.pin || {}, f = a.entry.fields || {};
            const next = {category: f.category || '', collections: [...(f.collections || [])], subCategory: f.subCategory || ''};
            if (p.isStyle && !p.sub && cur.category) next.category = cur.category;
            const nextSub = p.isStyle ? '' : (next.subCategory || '');
            const changed = cur.category !== (next.category || cur.category)
              || JSON.stringify(cur.collections || []) !== JSON.stringify(next.collections)
              || (p.isStyle ? '' : String(cur.subCategory || '')) !== nextSub
              || (a.entry.name && cur.name !== a.entry.name);
            if (changed) await api.saveWardrobeItem({...cur, category: next.category || cur.category, collections: next.collections, ...(p.isStyle ? {} : {subCategory: nextSub}), ...(a.entry.name ? {name: a.entry.name} : {}), keepNaiTags: true});
          }
          latest = (await api.wardrobe()).items || [];
          for (const rec of newSaved) { const cur = latest.find(x => x.id === rec.itemId); if (cur?.name) rec.title = cur.name; }
        } catch { /* ignore */ }

        cartItems = readCartFor(scope);
        savedItems = [...newSaved.reverse(), ...savedItems].slice(0, 400);
        saveArr(LS.saved, savedItems);
        rebuildSavedSets();
        const recTotal = added.filter(a => a.entry.autoRec).length;
        const recTxt = recTotal ? (recDone === recTotal ? '自动识图也完成了，名字和描述都写好了。' : `自动识图完成 ${recDone}/${recTotal} 件，没识别上的可在衣柜里点「⋯」补描述。`) : '';
        const dupTxt = dups.length ? `（另有 ${dups.length} 件衣柜里已经有了，自动跳过）` : '';
        const failTxt = failed.length ? `（有 ${failed.length} 件没保存成功：${failed.slice(0, 3).join('、')}${failed.length > 3 ? '…' : ''}，已留在购物车里，可稍后再试）` : '';
        const doneText = added.length ? (`已从购物车加进衣柜库 ${added.length} 件衣服。` + recTxt + dupTxt + failTxt) : `这 ${dups.length} 件衣服衣柜里已经有了，没有重复添加`;
        cartJob.lastSummary = doneText; cartJob.summaryAt = Date.now();
        saveCart();
        finishCartJob(added.length + dups.length);
        markJobNoteShown();
        try { if (d.live) d.close(); } catch { /* ignore */ }
        if (v.disposed) return;
        multi = false; picked.clear();
        render();
        if (!added.length) { ctx.notify(doneText); return; }
        showAddedDone(doneText);
      } catch (e) {
        cartItems = readCartFor(scope);
        finishCartJob(added.length + dups.length);
        syncCartBadges();
        syncCartLabels();
        try { cartDlgLive?.paint?.(); } catch { /* ignore */ }
        ctx.notify(e.message || '加进衣柜失败，请稍后再试', {error: true});
      }
    }

    d.body.addEventListener('click', async e => {
      if (cartJob.running) return;
      const rm = e.target.closest('[data-cart-rm]');
      if (rm) { cartItems = readCartFor(scope).filter(x => x.id !== rm.dataset.cartRm); saveCart(); redraw(); return; }
      if (e.target.closest('[data-cart-clear]')) {
        if (!cartItems.length) return;
        const ok = ctx.confirm ? await ctx.confirm('清空购物车？', `购物车里的 ${cartItems.length} 件会全部移除（不会加进衣柜）。`, {over: true}) : true;
        if (!ok) return;
        cartItems = []; saveCart(); writeJobSnap(scope, null); notifyCartJobSubs(); redraw();
        return;
      }
      if (e.target.closest('[data-cart-addall]')) { await addAll(); return; }
    });
  }

  // ---------- 批量加入购物车（v4.9.56）：多选多件 → 每件单独选分类/细分 → 一起放进购物车 ----------
  async function openBatchCartDialog() {
    const list = [...picked].map(id => findItem(id)).filter(Boolean);
    if (!list.length) { ctx.notify('先点衣服勾选要加购物车的款式'); return; }
    let preWardrobe = {items: []};
    try { preWardrobe = await api.wardrobe(); } catch { preWardrobe = {items: []}; }
    const {extraCats, customOrder} = wardrobeMeta();
    const keys = [...new Set([...wdOrderedCatKeys(preWardrobe.items, extraCats, customOrder), ...WD_STYLE_ORDER, ...WD_ACCESSORY_ORDER])];
    const contacts = (() => { try { return api.chatContacts?.() || []; } catch { return []; } })();
    const roleOptions = contacts.filter(c => c?.name).map(c => ({key: `role:${c.name}`, name: c.name}));
    const userLabel = (() => { try { return api.userName?.() || '我'; } catch { return '我'; } })();
    const hint = pinHintForCat();
    const rows = list.map(it => {
      const guessText = `${hint} ${it.title || ''} ${it.desc || ''}`;
      const g = guessWardrobePin(guessText, keys, WD_STYLE_ORDER);
      const cat = keys.includes(g.cat) ? g.cat : (keys[0] || '');
      const isStyle = isWardrobeStyleCat(cat, preWardrobe.items, extraCats);
      return {it, guessText, cat, isStyle, sub: isStyle ? '' : (g.sub || '')};
    });
    let ownerVal = '', autoRec = true;

    const subOptsOf = r => r.isStyle
      ? [['', '细分自动识别'], ...wdPartOptionsFor(r.cat).map(s => [s, s])]
      : (WD_ACCESSORY_SUBS[r.cat] ? [['', `不选（算「${wdAccFallback(r.cat)}」）`], ...WD_ACCESSORY_SUBS[r.cat].map(s => [s, s])] : []);

    function bodyHtml() {
      const rowsHtml = rows.map((r, i) => {
        const it = r.it, subs = subOptsOf(r);
        const cover = it.cover || '';
        return `<div class="ins-bcart-row" data-brow="${i}">
          <span class="ins-bcart-thumb"><img src="${esc(imgUrl(cover))}" data-orig="${esc(String(cover).replace(/^http:/, 'https:'))}" referrerpolicy="no-referrer" alt=""></span>
          <div class="ins-bcart-info">
            <strong>${esc(it.title || '衣服')}</strong>
            <small>${esc(it.shop ? '🍑 ' + it.shop : (it.author ? '@' + it.author : '🍑 淘宝热店'))}</small>
            <div class="ins-bcart-sels">
              <select class="ins-bcart-sel" data-bcat="${i}" aria-label="这件的分类">${keys.map(k => `<option value="${esc(k)}"${k === r.cat ? ' selected' : ''}>${esc(k)}</option>`).join('')}</select>
              ${subs.length ? `<select class="ins-bcart-sel" data-bsub="${i}" aria-label="这件的细分">${subs.map(([v, t]) => `<option value="${esc(v)}"${v === r.sub ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>` : ''}
            </div>
          </div>
        </div>`;
      }).join('');
      return `<p class="ins-bcart-tip">已选 ${rows.length} 件 · 给每件选好分类，再加入购物车；之后在购物车里可一键全部加进衣柜。</p>
        <div class="ins-bcart-list">${rowsHtml}</div>
        <div class="ins-sec-label">放进谁的衣柜<span>衣服都会先存进衣柜库</span></div>
        <select class="ins-owner-sel" data-b-owner aria-label="放进谁的衣柜">
          <option value=""${ownerVal === '' ? ' selected' : ''}>只放进衣柜库（之后在衣柜里挑给谁）</option>
          <option value="me"${ownerVal === 'me' ? ' selected' : ''}>同时放进 ${esc(userLabel)} 的衣柜</option>
          ${roleOptions.map(r => `<option value="${esc(r.key)}"${ownerVal === r.key ? ' selected' : ''}>同时放进 ${esc(r.name)} 的衣柜</option>`).join('')}
        </select>
        <label class="ins-rec-box">
          <div class="ins-rec-txt"><strong>自动识别这些衣服</strong><span>加进衣柜时自动写外观描述、英文名和出图标签；会保持在你选的分类里</span></div>
          <input type="checkbox" class="switch" data-b-rec${autoRec ? ' checked' : ''}>
        </label>
        <div class="ins-bcart-foot">
          <button type="button" class="ins-bcart-cancel" data-bcancel>先不加，返回</button>
          <button type="button" class="ins-add-main" data-badd><span data-badd-txt>加入购物车（${rows.length} 件）</span></button>
        </div>`;
    }

    const d = ctx.dialog('批量加入购物车', `<div class="ins-bcart-sheet" data-bc-root>${bodyHtml()}</div>`, {over: true});
    d.body.addEventListener('error', onImgError, true);
    d.onClose?.(() => { syncCartBadges(); syncCartLabels(); });

    function redraw() {
      const root = d.body.querySelector('[data-bc-root]');
      if (root) root.innerHTML = bodyHtml();
    }

    d.body.addEventListener('change', e => {
      if (e.target.matches('[data-bcat]')) {
        const r = rows[Number(e.target.dataset.bcat)];
        if (!r) return;
        r.cat = e.target.value;
        r.isStyle = isWardrobeStyleCat(r.cat, preWardrobe.items, extraCats);
        r.sub = r.isStyle ? '' : (guessAccessorySub(r.guessText, r.cat) || '');
        redraw();
        return;
      }
      if (e.target.matches('[data-bsub]')) {
        const r = rows[Number(e.target.dataset.bsub)];
        if (r) r.sub = e.target.value;
        return;
      }
      if (e.target.matches('[data-b-owner]')) { ownerVal = e.target.value; return; }
      if (e.target.matches('[data-b-rec]')) { autoRec = e.target.checked; }
    });

    d.body.addEventListener('click', e => {
      if (e.target.closest('[data-bcancel]')) { d.close(); return; }
      if (!e.target.closest('[data-badd]')) return;
      const now = Date.now();
      const entries = rows.map((r, k) => {
        const it = r.it;
        const fields = r.isStyle
          ? {collections: [r.cat], category: r.sub || '', subCategory: ''}
          : {category: r.cat, collections: [], subCategory: wdIsAccessoryCat(r.cat) ? (r.sub || '') : ''};
        return {
          id: `cart:${now}:${k}:${Math.random().toString(36).slice(2, 7)}`,
          noteId: it.id || '',
          itemTitle: it.title || '衣服',
          shop: it.shop || '',
          image: {thumb: it.cover, full: it.cover},
          cover: it.cover || '',
          name: '',
          fields,
          pin: {cat: r.cat || '衣柜', isStyle: !!r.isStyle, sub: r.sub || ''},
          owner: ownerVal,
          autoRec: !!autoRec,
          at: now,
        };
      }).filter(x => x.image.thumb || x.image.full);
      if (!entries.length) { ctx.notify('选中的衣服没有图片，换几件试试', {error: true}); return; }
      cartItems.unshift(...entries);
      saveCart();
      d.close();
      multi = false; picked.clear();
      refreshMultiUI();
      ctx.notify(`已加入购物车 ${entries.length} 件，可在购物车里一键全部加进衣柜`);
    });
  }

  function openStoreMenu() {
    const d = ctx.dialog('购物', `<div class="wd-sheet store-menu-sheet">
      <button type="button" class="store-menu-row" data-m="wardrobe">${icon('hanger')}<span><strong>去我的衣柜</strong><small>穿上刚放进衣柜的衣服</small></span></button>
      <button type="button" class="store-menu-row" data-m="sync">${icon('check')}<span><strong>同步最新货架</strong><small>拉取服务器上刚补进图库的新衣服</small></span></button>
      <button type="button" class="store-menu-row" data-m="unsaved">${icon('add')}<span><strong>只看还没入柜的</strong><small>自动隐藏已经买过的衣服</small></span></button>
    </div>`, {over: true});
    d.body.addEventListener('click', async e => {
      const b = e.target.closest('[data-m]');
      if (!b) return;
      const m = b.dataset.m;
      d.close();
      if (m === 'wardrobe') ctx.open('wardrobe');
      else if (m === 'sync') { await loadPool(); ctx.notify('货架已同步'); }
      else if (m === 'unsaved') { viewFilter = 'unsaved'; if (openItemId) openItemId = ''; render(); }
    });
  }

  // ---------- 事件 ----------
  v.on('input', '[data-store-input]', el => {
    query = el.value || '';
    limit = PAGE_SIZE;
    refreshGridOnly(false);
    const clearBtn = v.root.querySelector('[data-clear-btn]');
    if (clearBtn) clearBtn.style.setProperty('display', (query || activeSearch) ? 'inline-flex' : 'none', 'important');
  });

  v.root.addEventListener('submit', e => {
    if (e.target.matches('[data-store-search-form]')) {
      e.preventDefault();
      const kw = query.trim();
      if (!kw) return;
      // 回车：先本地筛；若结果太少或用户明确想搜新货，则直接去小红书搜这个关键词
      doRestock({customKeyword: kw});
    }
  });

  v.root.addEventListener('keydown', e => {
    if (e.key === 'Escape' && openItemId) { openItemId = ''; render(); }
  });

  v.root.addEventListener('click', e => {
    if (e.target.closest('[data-job-pill]')) {
      if (jobState()?.mode === 'done') { markJobNoteShown(); syncJobUi(); return; }
      openCartDialog(); return;
    }
    if (e.target.closest('[data-cart-fab]')) { openCartDialog(); return; }
    const btn = e.target.closest('button[data-act], button[data-thumb], button[data-zoom], button[data-tier], button[data-vf], button[data-wd-tab], button[data-wd-scope], button[data-clear-f]');
    if (btn && btn.dataset.clearF) {
      const k = btn.dataset.clearF;
      if (k === 'season') selSeason = 'all';
      else if (k === 'style') selStyle = 'all';
      else if (k === 'part') selPart = 'all';
      else if (k === 'shop') selShop = 'all';
      else if (k === 'search') { activeSearch = ''; searchResults = []; query = ''; const inp = v.root.querySelector('[data-store-input]'); if (inp) inp.value = ''; }
      limit = PAGE_SIZE;
      refreshGridOnly(false);
      return;
    }
    if (!btn || !v.root.contains(btn)) return;
    const act = btn.dataset.act;
    if (btn.dataset.wdScope) { hooks.switchTo?.('wardrobe', {scope: btn.dataset.wdScope === 'library' ? 'library' : 'wardrobe'}); return; }
    if (btn.dataset.wdTab) { if (btn.dataset.wdTab === 'wardrobe') hooks.switchTo?.('wardrobe'); return; }
    if (btn.dataset.tier) {
      const val = btn.dataset.val || 'all';
      if (btn.dataset.tier === 'season') selSeason = val;
      else if (btn.dataset.tier === 'style') {
        selStyle = val;
        const partOk = selStyle === 'functional' ? STORE_FUNCTIONAL_PARTS.some(p => p.id === selPart) : STORE_PARTS.some(p => p.id === selPart);
        if (!partOk) selPart = 'all';
      }
      else if (btn.dataset.tier === 'part') selPart = val;
      else if (btn.dataset.tier === 'shop') selShop = val;
      activeSearch = ''; searchResults = []; query = '';
      limit = PAGE_SIZE; multi = false; picked.clear();
      refreshGridOnly(true);
      const inp = v.root.querySelector('[data-store-input]'); if (inp) inp.value = '';
      const key = tierKey();
      if (poolLoaded && !activeSearch && selShop === 'all' && filteredItems().length < 6 && !autoTriedCats.has(key)) {
        autoTriedCats.add(key);
        doRestock({ auto: true });
      }
      return;
    }
    if (btn.dataset.vf) { viewFilter = btn.dataset.vf; limit = PAGE_SIZE; refreshGridOnly(true); return; }
    if (btn.dataset.thumb !== undefined) {
      const i = Number(btn.dataset.thumb) || 0;
      curSlide = i;
      const track = v.root.querySelector('[data-track]');
      if (track && track.clientWidth) track.scrollTo({left: track.clientWidth * i, behavior: 'smooth'});
      syncSlideUi(v.root);
      return;
    }
    if (btn.dataset.zoom !== undefined) {
      const it = findItem(openItemId); if (it) openZoom(it, Number(btn.dataset.zoom) || 0);
      return;
    }
    if (!act) return;
    if (act === 'open-item') {
      const id = btn.dataset.id;
      if (multi) {
        if (picked.has(id)) picked.delete(id); else picked.add(id);
        refreshMultiUI();
        return;
      }
      const it = findItem(id);
      if (!it) return;
      openItemId = id; curSlide = 0;
      render();
      loadNoteImages(it);
      return;
    }
    if (act === 'quick-add') {
      const it = findItem(btn.dataset.id);
      if (!it) return;
      openWardrobeSheet({title: it.title, desc: it.desc, images: itemImagesForSheet(it), noteId: it.id, cover: it.cover, pinHint: pinHintForCat()}, {focusIdx: 0});
      return;
    }
    if (act === 'back') { openItemId = ''; render(); return; }
    if (act === 'prev-slide') { goSlide(-1); return; }
    if (act === 'next-slide') { goSlide(1); return; }
    if (act === 'detail-add') {
      const it = findItem(openItemId); if (!it) return;
      openWardrobeSheet({title: it.title, desc: it.desc, images: itemImagesForSheet(it), noteId: it.id, cover: it.cover, pinHint: pinHintForCat()}, {focusIdx: curSlide});
      return;
    }
    if (act === 'dislike') {
      const it = findItem(btn.dataset.id) || findItem(openItemId);
      if (it) dislikeItem(it);
      return;
    }
    if (act === 'restock') { doRestock({}); return; }
    if (act === 'toggle-filters') {
      filterOpen = !filterOpen;
      try { ctx.win.localStorage.setItem('sttts-store-filter-open', filterOpen ? '1' : '0'); } catch { /* ignore */ }
      refreshGridOnly(false);
      return;
    }
    if (act === 'reset-tier') {
      selShop = 'all'; selSeason = 'all'; selStyle = 'all'; selPart = 'all'; activeSearch = ''; searchResults = []; query = ''; limit = PAGE_SIZE;
      const inp = v.root.querySelector('[data-store-input]'); if (inp) inp.value = '';
      refreshGridOnly(true);
      return;
    }
    if (act === 'reload') { loadPool(); return; }
    if (act === 'clear-search') {
      if (activeSearch) { activeSearch = ''; searchResults = []; render(); }
      else { query = ''; render(); }
      return;
    }
    if (act === 'toggle-multi') { multi = !multi; if (!multi) picked.clear(); refreshMultiUI(); return; }
    if (act === 'pick-cancel') { multi = false; picked.clear(); refreshMultiUI(); return; }
    if (act === 'pick-add') {
      const list = [...picked].map(id => findItem(id)).filter(Boolean);
      if (!list.length) { ctx.notify('先点衣服勾选要买的款式'); return; }
      const images = list.map(it => ({thumb: it.cover, full: it.cover})).filter(x => x.thumb);
      openWardrobeSheet({title: list[0].title || '服装店衣服', desc: '', images, noteId: list.length === 1 ? list[0].id : '', cover: '', pinHint: pinHintForCat()}, {selectAll: true, focusIdx: 0});
      return;
    }
    if (act === 'pick-cart') { openBatchCartDialog().catch(e => ctx.notify(String(e?.message || e), {error: true})); return; }
    if (act === 'load-more') { limit += PAGE_SIZE; refreshGridOnly(false); return; }
    if (act === 'menu') { openStoreMenu(); return; }
    if (act === 'open-wardrobe') { ctx.open('wardrobe'); return; }
  });

  v.root.addEventListener('scroll', () => {}, {passive: true});
  // 滚动到底部附近自动再显示一批（挂在 grid 滚动容器上，用委托捕获）
  v.root.addEventListener('scroll', e => {
    const sc = e.target;
    if (!sc || !sc.classList?.contains('wd-grid-scroll') || openItemId) return;
    if (!sc.clientHeight || sc.scrollTop + sc.clientHeight < sc.scrollHeight - 260) return;
    const total = filteredItems().length;
    if (total > limit) { limit += PAGE_SIZE; refreshGridOnly(false); }
  }, true);

  // 详情路径接在货架路径后面：这样从详情返回时，common.js 的 draw 能把货架（含网格滚动）恢复到离开前的位置
  v.pagePath = () => openItemId ? ['store', selSeason, selStyle, selPart, 'detail', openItemId] : ['store', selSeason, selStyle, selPart];
  v.back = () => {
    if (openItemId) { openItemId = ''; render(); return true; }
    if (multi || picked.size) { multi = false; picked.clear(); refreshMultiUI(); return true; }
    if (activeSearch) { activeSearch = ''; searchResults = []; render(); return true; }
    return false;
  };
  v.refresh = () => loadPool();
  v.leave = () => {};
  const baseDispose = v.dispose;
  v.dispose = () => {
    cartJobSubs.delete(onCartJobChange);
    if (cartDlgLive) cartDlgLive = null;
    ac.abort();
    baseDispose();
  };

  cartJobSubs.add(onCartJobChange);
  render();
  loadPool();
  // 上次批量加柜被打断（关了小手机/刷新）→ 回到服装店时说一声，并留着悬浮提示
  setTimeout(() => {
    if (v.disposed) return;
    const st = jobState();
    if (st?.mode === 'interrupted' && cartItems.length) {
      const k = `${scope}:${st.total}:${st.ok}:${cartItems.length}`;
      if (!jobNotified.has(k)) {
        jobNotified.add(k);
        ctx.notify(`上次批量加进衣柜没做完，还剩 ${cartItems.length} 件在购物车里（点右下角购物车接着加）`);
      }
    } else if (st?.mode === 'done') {
      markJobNoteShown();
      ctx.notify(st.summary || `上次加的 ${st.ok || 0} 件衣服已经进衣柜了`);
      syncJobUi();
    }
  }, 500);
  return v;
}
