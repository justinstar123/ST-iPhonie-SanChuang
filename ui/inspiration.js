// 灵感 App：像小红书一样的刷灵感社区，首个板块是「穿搭」（后续可扩展更多板块）。
// 数据：伴侣后端代理拉取百度图片聚合的小红书/得物等真实穿搭帖图与标题简介；
// 评论区：地道小红书版式（IP 属地/楼中楼/热评）的同风格穿搭讨论（诚实标注非原帖评论），附参考穿搭图看大图入柜；
// 联动：评论参考图点击 → 全屏大图查看 → 确认「放进衣柜」；详情图直接进衣柜面板。
import {createView, esc, menu} from './common.js';
import {icon, spark} from './icons.js';
import {companionEndpoint} from '../core/companion.js';
import {wdOrderedCatKeys, isWardrobeStyleCat, WD_STYLE_ORDER, WD_SUB_SUGGESTIONS} from './wardrobe.js?v=4.9.30';
import {
  INSPIRATION_BOARDS, outfitBoard, boardTag, queryFor, baiduForwardBody,
  parseBaiduOutfitRows, rankBySource, mergePosts, localCommentsFor,
  buildCommentPrompt, parseAiComments, guessWardrobePin, fmtCount, hash32,
  ipForName, XHS_REFERER, DEWU_REFERER,
} from '../core/inspiration.js?v=4.9.30';

const SHARED_OWNER = 'shared';
const EXTRA_CATS_KEY = 'sttts-wardrobe-custom-cats';
const CAT_ORDER_KEY = 'sttts-wardrobe-cat-order';
const REC_BATCH_KEY = 'sttts-wardrobe-recognition-batch';
const CACHE_TTL = 6 * 3600 * 1000;

const fileSafe = name => String(name || '').replace(/[\\/:*?"<>|\s]+/g, '').slice(0, 16) || '穿搭';
const extOf = blob => /png/.test(blob?.type || '') ? 'png' : /webp/.test(blob?.type || '') ? 'webp' : 'jpg';

function agoText(at) {
  const s = Math.max(1, (Date.now() - (Number(at) || Date.now())) / 1000);
  if (s < 60) return '刚刚';
  if (s < 3600) return `${Math.floor(s / 60)}分钟前`;
  if (s < 86400) return `${Math.floor(s / 3600)}小时前`;
  if (s < 2 * 86400) return '昨天';
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}天前`;
  if (s < 30 * 86400) return `${Math.max(1, Math.floor(s / (7 * 86400)))}周前`;
  if (s < 365 * 86400) return `${Math.max(1, Math.floor(s / (30 * 86400)))}个月前`;
  return `${Math.floor(s / (365 * 86400))}年前`;
}

function avatarHtml(name, extra = '') {
  const ch = String(name || '搭').trim().slice(0, 1) || '搭';
  return `<span class="ins-ava ${extra} ins-ava-${hash32(name) % 8}">${esc(ch)}</span>`;
}

function readJson(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key) || ''); return v ?? fallback; } catch { return fallback; }
}

export function inspirationApp(ctx) {
  const {api} = ctx, v = createView(ctx, 'inspiration');
  v.root.classList.add('ins-root');
  const scope = String(api.getState?.().scope || 'default');
  const LS = {
    liked: `sttts-insp-liked:${scope}`,
    star: `sttts-insp-star:${scope}`,
    follow: `sttts-insp-follow:${scope}`,
    saved: `sttts-insp-saved:${scope}`,
    aiComments: `sttts-insp-aic:${scope}`,
    myComments: `sttts-insp-myc:${scope}`,
    feed: k => `sttts-insp-feed:${scope}:${k}`,
  };

  const boards = INSPIRATION_BOARDS;
  let boardId = boards[0].id;
  let tagId = 'all';
  let customQuery = '';           // 搜索框提交后的自定义搜索词（空 = 正常推荐流）
  let searchDraft = '';
  let mainTab = 'home';           // home | liked | saved
  let likedFilter = 'liked';      // liked | star （喜欢页内的细分）
  let openPostId = '';
  let loading = false, loadingMore = false, feedError = '', proxyReady = false;
  let salt = 0, nextPn = 30;
  let posts = [];                 // 当前 feed 展示的帖子
  let allLoaded = [];             // 会话内所有拉到的帖子池（供评论配图、搜索后跳转详情用）
  let likedIds = new Set(readJson(LS.liked, []));
  let starIds = new Set(readJson(LS.star, []));
  let followNames = new Set(readJson(LS.follow, []));
  let savedItems = readJson(LS.saved, []);   // [{itemId, postId, title, thumb, cat, owner, at}]
  let aiCommentsCache = readJson(LS.aiComments, {});
  let myComments = readJson(LS.myComments, {});
  const localSalt = {}, aiBusy = new Set();
  const expandedSubs = new Set(); // 楼中楼已展开的评论 key
  let commentCursors = {};        // 详情轮播当前页码
  let disposed = false, lastAutoLoadAt = 0;
  const ac = new AbortController();

  const saveArr = (key, arr) => { try { localStorage.setItem(key, JSON.stringify(arr)); } catch { /* quota */ } };
  const saveObj = (key, obj) => { try { localStorage.setItem(key, JSON.stringify(obj)); } catch { /* quota */ } };
  const feedCacheKey = (b = boardId, t = tagId) => customQuery ? `${b}:q:${customQuery.slice(0, 20)}` : `${b}:${t}`;

  const board = () => boards.find(b => b.id === boardId) || outfitBoard();
  const findPost = id => posts.find(p => p.id === id) || allLoaded.find(p => p.id === id) || null;

  function poolForComments() {
    const seen = new Set(), pool = [];
    for (const p of [...posts, ...allLoaded]) {
      if (!p?.images?.length || seen.has(p.id)) continue;
      seen.add(p.id); pool.push(p);
    }
    return pool;
  }

  function addToPool(list) {
    const map = new Map(allLoaded.map(p => [p.id, p]));
    for (const p of list || []) map.set(p.id, p);
    allLoaded = [...map.values()].slice(-400);
  }

  // ---------- 图片地址：走伴侣防盗链代理，失败回退百度缓存直链 ----------
  function refererFor(url) {
    const s = String(url || '');
    if (/xiaohongshu|xhscdn/i.test(s)) return XHS_REFERER;
    if (/dewu|poizon/i.test(s)) return DEWU_REFERER;
    return '';
  }

  function imgUrl(u, {preferThumb = false} = {}) {
    const raw = String(u || '');
    if (!raw) return '';
    if (!proxyReady) return raw;
    const params = {url: raw};
    const ref = refererFor(raw);
    if (ref) params.referer = ref;
    return companionEndpoint(api.readState?.().companion || {}, '/proxy/image', params);
  }

  function imgTag(im, {cls = '', alt = '穿搭图', lazy = true} = {}) {
    const primary = imgUrl(im.thumb || im.full);
    const origThumb = String(im.thumb || '').replace(/^http:/, 'https:');
    const fullProxy = proxyReady && im.full ? imgUrl(im.full) : '';
    return `<img ${cls ? `class="${cls}"` : ''} src="${esc(primary)}" ${fullProxy ? `data-full="${esc(fullProxy)}"` : ''} data-orig="${esc(origThumb)}" referrerpolicy="no-referrer" ${lazy ? 'loading="lazy"' : ''} alt="${esc(alt)}">`;
  }

  async function fetchImageBlob(im) {
    const tryUrls = [im.full, im.thumb].filter(Boolean);
    let lastErr = null;
    if (api.companionRequest && proxyReady) {
      for (const u of tryUrls) {
        try {
          const params = {url: u};
          const ref = refererFor(u);
          if (ref) params.referer = ref;
          const blob = await api.companionRequest('/proxy/image', {params, responseType: 'blob', timeoutMs: 25000});
          if (blob && blob.size > 500 && /^image\//.test(blob.type || 'image/jpeg')) return blob;
        } catch (e) { lastErr = e; }
      }
    }
    for (const u of tryUrls) {
      try {
        const res = await fetch(u, {referrerPolicy: 'no-referrer', credentials: 'omit', signal: ac.signal});
        if (res.ok) {
          const b = await res.blob();
          if (b && b.size > 500) return new Blob([b], {type: b.type.startsWith('image/') ? b.type : 'image/jpeg'});
        }
      } catch (e) { lastErr = e; }
    }
    throw lastErr || Error('这张图片暂时下载不下来，换一张试试');
  }

  // 某些上游返回 avif/gif，衣柜只认 png/jpeg/webp，必要时转成 jpeg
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

  // ---------- 数据拉取 ----------
  async function ensureProxy() {
    try {
      const h = await api.companionHealth?.({force: false});
      proxyReady = !!(h?.connected && (h.capabilities || []).includes('proxy.image'));
    } catch { proxyReady = false; }
  }

  function restoreCachedFeed() {
    const key = feedCacheKey();
    const cached = readJson(LS.feed(key), null);
    if (Array.isArray(cached?.posts) && cached.posts.length) {
      posts = cached.posts;
      addToPool(posts);
      feedError = '';
      return true;
    }
    posts = [];
    return false;
  }

  async function fetchBatch({reset = false, more = false} = {}) {
    if (reset) {
      loading = true; feedError = ''; salt += 1; nextPn = 0;
      if (!more) render();
    } else {
      loadingMore = true;
      render();
    }
    try {
      if (!proxyReady) await ensureProxy();
      if (!proxyReady || !api.companionRequest) throw Object.assign(Error('需要连接伴侣后端才能刷网络穿搭图'), {code: 'NO_COMPANION'});
      const b = boardId, t = tagId, qStr = customQuery;
      const q = qStr ? `${qStr.trim().slice(0, 40)} 穿搭` : queryFor(b, t, salt, salt, '');
      const pn = nextPn;
      const json = await api.companionRequest('/proxy/forward', {method: 'POST', body: baiduForwardBody(q, pn, 30), timeoutMs: 24000});
      nextPn = pn + 30;
      const parsed = rankBySource(parseBaiduOutfitRows(json, {keyword: q, board: b}), 'all');
      addToPool(parsed);
      // 换一批时若关键词没变，合并进新列表放前面；加载更多直接追加去重
      const merged = more ? mergePosts(posts, parsed, 200) : mergePosts(parsed, posts, 80);
      if (boardId === b && tagId === t && customQuery === qStr) {
        posts = merged;
        saveObj(LS.feed(feedCacheKey(b, t)), {at: Date.now(), posts: posts.slice(0, 60)});
      }
      feedError = parsed.length ? '' : feedError;
    } catch (e) {
      feedError = e?.message || '加载失败，请稍后重试';
    } finally {
      loading = false; loadingMore = false;
      if (!disposed) render();
    }
  }

  function switchTag(nextTag, custom = '') {
    tagId = nextTag;
    customQuery = custom;
    searchDraft = custom;
    openPostId = '';
    if (mainTab !== 'home') mainTab = 'home';
    if (!restoreCachedFeed()) fetchBatch({reset: true});
    else { render(); lastAutoLoadAt = Date.now(); }
  }

  // ---------- 评论读取与生成 ----------
  function normalizeComment(c) {
    return {
      ...c,
      ip: c.mine ? '' : (c.ip || ipForName(c.name)),
      replies: Array.isArray(c.replies) ? c.replies : [],
    };
  }

  function commentsOf(post) {
    const ai = Array.isArray(aiCommentsCache[post.id]) && aiCommentsCache[post.id].length
      ? aiCommentsCache[post.id] : null;
    const base = (ai || localCommentsFor(post, poolForComments(), {count: 9, salt: localSalt[post.id] || 0})).map(c => normalizeComment(c));
    const mine = (myComments[post.id] || []).map(c => normalizeComment({...c, mine: true}));
    return [...mine, ...base];
  }

  function totalCommentCount(list) {
    return (list || []).reduce((n, c) => n + 1 + (Array.isArray(c.replies) ? c.replies.length : 0), 0);
  }

  async function generateAiComments(post) {
    if (aiBusy.has(post.id)) return;
    if (typeof api.storeAsk !== 'function') {
      ctx.notify('模型接口还没加载：按 Ctrl+F5 刷新酒馆页面后再试', {error: true});
      return;
    }
    aiBusy.add(post.id);
    render();
    try {
      const {system, prompt} = buildCommentPrompt(post);
      const raw = await api.storeAsk({system, prompt, responseLength: 900});
      const saltN = (localSalt[post.id] || 0) + 1;
      localSalt[post.id] = saltN;
      const parsed = parseAiComments(raw, post, poolForComments(), saltN);
      if (!parsed) throw Error('模型这次写的评论没解析出来，再点一次试试');
      aiCommentsCache = {...aiCommentsCache, [post.id]: parsed};
      // 只保留最近 25 篇帖子的 AI 评论缓存
      const keys = Object.keys(aiCommentsCache);
      if (keys.length > 25) { const next = {...aiCommentsCache}; for (const k of keys.slice(0, keys.length - 25)) delete next[k]; aiCommentsCache = next; }
      saveObj(LS.aiComments, aiCommentsCache);
      ctx.notify('已生成更贴这套穿搭的讨论（含参考图分享）');
    } catch (e) {
      ctx.notify(e.message || 'AI 写评论失败，可先用当前评论', {error: true});
    } finally {
      aiBusy.delete(post.id);
      if (!disposed) render();
    }
  }

  // ---------- 渲染 ----------
  v.pagePath = () => openPostId ? ['detail', openPostId] : [mainTab];

  function visibleFeedPosts() {
    const kw = customQuery.trim().toLowerCase();
    return posts.filter(p => {
      if (kw && !`${p.title} ${p.desc} ${(p.tags || []).join(' ')} ${p.keyword || ''}`.toLowerCase().includes(kw)) return false;
      return true;
    });
  }

  function cardHtml(p) {
    const liked = likedIds.has(p.id);
    const nLikes = (p.likes || 0) + (liked ? 1 : 0);
    const im = p.images[0] || {};
    const ratio = im.boxRatio || 0.75;
    const addedCount = savedItems.filter(s => s.postId === p.id).length;
    return `<article class="ins-card" data-card="${esc(p.id)}">
      <div class="ins-cover" data-act="open-post" data-id="${esc(p.id)}" role="button" tabindex="0" style="aspect-ratio:${ratio}" aria-label="看穿搭详情：${esc(p.title)}">
        <span class="ins-plat" data-k="${esc(p.platformKind)}">${esc(p.platform)}</span>
        ${p.images.length > 1 ? `<span class="ins-multi">${icon('copy') || ''}${p.images.length}图</span>` : ''}
        ${addedCount ? `<span class="ins-added-pill">${icon('check')}已入柜</span>` : ''}
        ${imgTag(im, {alt: p.title})}
      </div>
      <div class="ins-card-info">
        <button type="button" class="ins-card-title" data-act="open-post" data-id="${esc(p.id)}">${esc(p.title)}</button>
        <div class="ins-card-meta">
          ${avatarHtml(p.blogger)}
          <span class="ins-author">${esc(p.blogger)}</span>
          <button type="button" class="ins-like-mini" data-liked="${liked ? 1 : 0}" data-act="toggle-like" data-id="${esc(p.id)}" aria-label="${liked ? '取消点赞' : '点赞'}">${icon('heart', liked)}<span>${fmtCount(nLikes)}</span></button>
        </div>
      </div>
    </article>`;
  }

  function waterfallHtml(list) {
    const width = Math.max(120, ((v.root.clientWidth || 360) - 32) / 2);
    const cols = [[], []], heights = [0, 0];
    for (const p of list) {
      const ratio = p.images?.[0]?.boxRatio || 0.75;
      const est = width / ratio + 74;
      const idx = heights[0] <= heights[1] ? 0 : 1;
      cols[idx].push(cardHtml(p));
      heights[idx] += est + 9;
    }
    return `<div class="ins-waterfall"><div class="ins-col">${cols[0].join('')}</div><div class="ins-col">${cols[1].join('')}</div></div>`;
  }

  function topHtml() {
    const b = board();
    return `<div class="ins-top">
      <div class="ins-bar">
        <button type="button" class="ins-logo" data-act="go-home" aria-label="回到灵感首页">灵感</button>
        <div class="ins-channels" role="tablist" aria-label="灵感板块">
          ${boards.map(item => `<button type="button" class="ins-ch-btn" role="tab" aria-selected="${item.id === boardId}" data-on="${item.id === boardId && mainTab === 'home' ? 1 : 0}" data-act="switch-board" data-board="${esc(item.id)}">${esc(item.name)}</button>`).join('')}
        </div>
        <button type="button" class="ins-more-btn" data-act="top-menu" aria-label="更多选项" title="更多">${icon('more')}</button>
      </div>
      ${mainTab === 'home' ? `
      <div class="ins-tools">
        <form class="ins-search" data-ins-search-form>
          ${icon('search')}
          <input type="search" placeholder="${esc(b.placeholder)}" value="${esc(searchDraft)}" data-ins-search="1" enterkeyhint="search" aria-label="搜索穿搭灵感">
          ${searchDraft ? `<button type="button" class="ins-search-clear" data-act="clear-search" aria-label="清空搜索">${icon('close')}</button>` : ''}
        </form>
        <button type="button" class="ins-refresh-btn" data-act="refresh" ${loading || loadingMore ? 'disabled' : ''} title="换一批新图">${icon('refresh')}<span>${loading ? '刷新中' : '换一批'}</span></button>
      </div>
      <div class="ins-tags" data-keep-scroll="ins-tags">
        ${b.tags.map(t => `<button type="button" class="ins-tag-chip" data-on="${t.id === tagId && !customQuery ? 1 : 0}" data-act="switch-tag" data-tag="${esc(t.id)}">${esc(t.name)}</button>`).join('')}
      </div>` : ''}
    </div>`;
  }

  function tabbarHtml() {
    const likedCount = posts.filter(p => likedIds.has(p.id)).length || likedIds.size;
    return `<nav class="ins-tabbar" aria-label="底部导航">
      <button type="button" class="ins-tab" data-on="${mainTab === 'home' ? 1 : 0}" data-act="switch-tab" data-tab="home">${icon(mainTab === 'home' ? 'compass' : 'grid')}<span>首页</span></button>
      <button type="button" class="ins-tab" data-on="${mainTab === 'liked' ? 1 : 0}" data-act="switch-tab" data-tab="liked">${icon('heart', mainTab === 'liked')}<span>喜欢</span>${likedIds.size ? `<i class="ins-tab-n">${likedIds.size > 99 ? '99+' : likedIds.size}</i>` : ''}</button>
      <button type="button" class="ins-tab" data-on="${mainTab === 'saved' ? 1 : 0}" data-act="switch-tab" data-tab="saved">${icon('hanger')}<span>已入柜</span>${savedItems.length ? `<i class="ins-tab-n">${savedItems.length > 99 ? '99+' : savedItems.length}</i>` : ''}</button>
    </nav>`;
  }

  function stateCardHtml({iconKey = 'spark', title, text, btnLabel, act, extraBtn}) {
    const ic = iconKey === 'spark' ? spark('icon') : icon(iconKey);
    return `<div class="ins-state-card">
      <div class="ins-state-icon">${ic}</div>
      <p class="ins-state-title">${esc(title)}</p>
      <p class="ins-state-text">${esc(text)}</p>
      ${btnLabel ? `<button type="button" class="ins-primary-btn" data-act="${esc(act)}">${esc(btnLabel)}</button>` : ''}
      ${extraBtn || ''}
    </div>`;
  }

  function homeBodyHtml() {
    if (loading && !posts.length) {
      return stateCardHtml({iconKey: 'spark', title: '正在刷博主们的穿搭…', text: '第一次加载在从网络拉取真实穿搭图，稍等几秒'});
    }
    if (feedError && !posts.length) {
      if (/伴侣/.test(feedError) || !proxyReady) {
        return stateCardHtml({
          iconKey: 'alert', title: '还没连上伴侣后端',
          text: '「灵感」要靠小手机的伴侣后端拉取网上的穿搭图（你服务器上已经装了它）。点下面按钮检查连接，装好后回来点重试。',
          btnLabel: '检查伴侣后端连接', act: 'companion-settings',
          extraBtn: `<div style="margin-top:10px"><button type="button" class="ins-mini-btn" data-act="refresh">我已连接，重试刷新</button></div>`,
        });
      }
      return stateCardHtml({iconKey: 'alert', title: '这批图没刷出来', text: feedError, btnLabel: '重新刷一批', act: 'refresh'});
    }
    const list = visibleFeedPosts();
    if (!list.length) {
      return stateCardHtml({iconKey: 'hanger', title: customQuery ? '没找到相关穿搭' : '这里还没有内容', text: customQuery ? '换个关键词试试，比如「小香风」「风衣」「韩系」' : '点「换一批」刷点新穿搭吧', btnLabel: '换一批看看', act: 'refresh'});
    }
    return waterfallHtml(list) + `<div class="ins-foot-status">${loadingMore ? '正在往下刷更多穿搭…' : feedError ? esc(feedError) + ' · 点下方按钮重试' : '刷灵感不用急，慢慢挑'}</div>
      ${!loadingMore ? `<button type="button" class="ins-more-btn-line" data-act="load-more">加载更多穿搭</button>` : ''}`;
  }

  function likedBodyHtml() {
    const allLiked = allLoaded.filter(p => likedIds.has(p.id) || starIds.has(p.id));
    const list = allLiked.filter(p => likedFilter === 'liked' ? likedIds.has(p.id) : starIds.has(p.id));
    return `<div class="ins-body-inner">
      <div class="ins-sub-row" style="margin:0 0 10px">
        <button type="button" class="ins-sub-chip" data-on="${likedFilter === 'liked' ? 1 : 0}" data-act="liked-filter" data-f="liked">点赞过的</button>
        <button type="button" class="ins-sub-chip" data-on="${likedFilter === 'star' ? 1 : 0}" data-act="liked-filter" data-f="star">收藏过的</button>
      </div>
      ${list.length ? waterfallHtml(list) : stateCardHtml({iconKey: 'heart', title: '还没有点过这里的赞', text: '刷到喜欢的穿搭，点笔记里的小心心或收藏星标，就会收在这里。'})}
    </div>`;
  }

  function savedBodyHtml() {
    if (!savedItems.length) {
      return `<div class="ins-body-inner">${stateCardHtml({iconKey: 'hanger', title: '还没有从灵感放进衣柜的衣服', text: '刷穿搭时点进笔记，点图片或「加进衣柜」，挑中的衣服就会直接放进你的衣柜里。'})}</div>`;
    }
    return `<div class="ins-saved-list">
      ${savedItems.map(s => `<div class="ins-saved-row">
        <button type="button" class="ins-saved-thumb" data-act="add-again" data-item="${esc(s.itemId)}" aria-label="再加一次">${imgTag({thumb: s.thumb, full: s.full || s.thumb}, {alt: s.title || '衣服'})}</button>
        <div class="ins-saved-info">
          <div class="ins-saved-name">${esc(s.title || '衣柜单品')}</div>
          <div class="ins-saved-sub">${esc(s.cat || '衣柜')} · ${esc(s.ownerLabel || '通用衣柜')} · ${agoText(s.at)}加入</div>
          <div class="ins-saved-acts">
            <button type="button" class="ins-mini-btn" data-kind="primary" data-act="go-wardrobe">去衣柜穿</button>
            <button type="button" class="ins-mini-btn" data-act="add-again" data-item="${esc(s.itemId)}">换个分类再存</button>
          </div>
        </div>
      </div>`).join('')}
    </div>`;
  }

  function subRowHtml(r, post) {
    const likedKey = `${post.id}:${r.id}`;
    const cLiked = likedIds.has(likedKey);
    const likeN = (r.likes || 0) + (cLiked ? 1 : 0);
    return `<div class="ins-csub-row">
      ${avatarHtml(r.name, 'ins-c-ava ins-csub-ava')}
      <div class="ins-c-main">
        <div class="ins-c-name">${esc(r.name)}${r.mine ? '<i class="ins-c-me">我</i>' : ''}</div>
        <div class="ins-c-text">${esc(r.text)}</div>
        <div class="ins-c-foot">
          <span>${agoText(r.at)}${r.ip ? ` · ${esc(r.ip)}` : ''}</span>
          <button type="button" class="ins-c-link" data-act="reply-c" data-name="${esc(r.name)}">回复</button>
        </div>
      </div>
      <button type="button" class="ins-c-like ins-csub-like" data-on="${cLiked ? 1 : 0}" data-act="like-comment" data-key="${esc(likedKey)}">${icon('heart', cLiked)}${likeN > 0 ? `<span>${fmtCount(likeN)}</span>` : ''}</button>
    </div>`;
  }

  function commentHtml(c, post) {
    const likedKey = `${post.id}:${c.id}`;
    const cLiked = likedIds.has(likedKey);
    const likeN = (c.likes || 0) + (cLiked ? 1 : 0);
    const subs = Array.isArray(c.replies) ? c.replies : [];
    const subKey = `${post.id}:${c.id}`;
    const subOpen = expandedSubs.has(subKey);
    const shownSubs = subOpen ? subs : subs.slice(0, 1);
    return `<div class="ins-c-row">
      ${avatarHtml(c.name, 'ins-c-ava')}
      <div class="ins-c-main">
        <div class="ins-c-name">${esc(c.name)}${c.mine ? '<i class="ins-c-me">我</i>' : ''}</div>
        <div class="ins-c-text">${esc(c.text)}</div>
        ${c.photos?.length ? `<div class="ins-c-imgs">${c.photos.map((im, idx) => `<button type="button" class="ins-c-img-btn" data-act="open-cphoto" data-post="${esc(post.id)}" data-cid="${esc(c.id)}" data-idx="${idx}" aria-label="点开看穿搭大图" title="点图看大图">${imgTag(im, {alt: '参考穿搭图'})}${c.photos.length > 1 ? `<span class="ins-c-img-n">${idx + 1}/${c.photos.length}</span>` : ''}<span class="ins-c-img-zoom" aria-hidden="true">⤢</span></button>`).join('')}</div>` : ''}
        <div class="ins-c-foot">
          <span>${agoText(c.at)}${c.ip ? ` · ${esc(c.ip)}` : ''}</span>
          ${c.mine ? `<button type="button" class="ins-c-link" data-act="del-comment" data-cid="${esc(c.id)}" data-id="${esc(post.id)}">删除</button>` : `<button type="button" class="ins-c-link ins-c-reply-btn" data-act="reply-c" data-name="${esc(c.name)}">回复</button>`}
        </div>
        ${subs.length ? `<div class="ins-sub-list">${shownSubs.map(r => subRowHtml(normalizeComment(r), post)).join('')}${subs.length > 1 ? `<button type="button" class="ins-sub-fold" data-act="toggle-sub" data-key="${esc(subKey)}">${subOpen ? '收起回复' : `展开 ${subs.length - 1} 条回复`}</button>` : ''}</div>` : ''}
      </div>
      <button type="button" class="ins-c-like" data-on="${cLiked ? 1 : 0}" data-act="like-comment" data-key="${esc(likedKey)}">${icon('heart', cLiked)}${likeN > 0 ? `<span>${fmtCount(likeN)}</span>` : ''}</button>
    </div>`;
  }

  function detailHtml(post) {
    const liked = likedIds.has(post.id), starred = starIds.has(post.id);
    const likedN = (post.likes || 0) + (liked ? 1 : 0);
    const comments = commentsOf(post);
    const aiOn = !!(aiCommentsCache[post.id]?.length);
    const busy = aiBusy.has(post.id);
    const curIdx = commentCursors[post.id] || 0;
    const following = followNames.has(post.blogger);
    const imagesHtml = post.images.map((im, idx) => `<div class="ins-slide" data-act="img-to-wardrobe" data-id="${esc(post.id)}" data-idx="${idx}" role="button" aria-label="点开这张图加进衣柜">
      ${imgTag(im, {alt: `${post.title} 图${idx + 1}`})}
    </div>`).join('');
    return `
      <div class="ins-detail-top">
        <button type="button" class="ins-back-btn" data-action="back-detail" data-act="back-detail" aria-label="返回">${icon('back')}</button>
        <div class="ins-d-author">${avatarHtml(post.blogger)}<span class="ins-d-name">${esc(post.blogger)}</span></div>
        <button type="button" class="ins-follow-btn" data-on="${following ? 1 : 0}" data-act="follow">${following ? '已关注' : '关注'}</button>
      </div>
      <div class="ins-detail-body" data-keep-scroll="ins-detail-body">
        <div class="ins-carousel-wrap">
          <div class="ins-carousel" data-carousel="${esc(post.id)}" data-keep-scroll="ins-carousel">${imagesHtml}</div>
          ${post.images.length > 1 ? `<span class="ins-page-idx" data-page-idx>${curIdx + 1}/${post.images.length}</span>` : `<span class="ins-page-idx" data-page-idx>1/${post.images.length}</span>`}
        </div>
        <div class="ins-engage">
          <div class="ins-engage-btns">
            <button type="button" class="ins-e-btn" data-on="${liked ? 1 : 0}" data-act="toggle-like" data-id="${esc(post.id)}">${icon('heart', liked)}<span>${fmtCount(likedN)}</span></button>
            <button type="button" class="ins-e-btn" data-on="${starred ? 1 : 0}" data-act="toggle-star" data-id="${esc(post.id)}">${icon('star', starred)}<span>${starred ? '已收藏' : '收藏'}</span></button>
          </div>
          <button type="button" class="ins-e-btn" data-act="img-to-wardrobe" data-id="${esc(post.id)}" data-idx="${curIdx}" style="color:var(--ins-blue)!important">${icon('hanger')}<span style="font-size:12.5px">放这件</span></button>
        </div>
        <div class="ins-note">
          <h3 class="ins-note-title">${esc(post.title)}</h3>
          ${post.desc && post.desc !== post.title ? `<p class="ins-note-desc">${esc(post.desc)}</p>` : ''}
          ${post.tags?.length ? `<div class="ins-note-tags">${post.tags.map(t => `<button type="button" class="ins-n-tag" data-act="search-tag" data-tag="${esc(t)}">#${esc(t)}</button>`).join('')}</div>` : ''}
          <div class="ins-note-meta">
            <span>${esc(post.platform)} · ${agoText(post.at)}</span>
            ${post.pageUrl ? `<button type="button" class="ins-copy-link" data-act="copy-link" data-url="${esc(post.pageUrl)}">复制原帖链接</button>` : ''}
          </div>
        </div>
        <div class="ins-cta">
          <div class="ins-cta-txt"><strong>看中这套穿搭了？</strong><span>直接放进衣柜，可自动识图并归好分类</span></div>
          <button type="button" class="ins-primary-btn" data-act="open-wardrobe" data-id="${esc(post.id)}">${icon('add') || ''}加进衣柜</button>
        </div>
        <div class="ins-comments">
          <div class="ins-c-head">
            <span>评论 · 共 ${totalCommentCount(comments)} 条</span>
            <button type="button" class="ins-ai-btn" data-act="ai-comments" data-id="${esc(post.id)}" ${busy ? 'disabled' : ''}>${spark('icon')}${busy ? '正在写评论…' : aiOn ? 'AI 换一批讨论' : '让 AI 写讨论'}</button>
          </div>
          <div class="ins-c-notice">
            <span>穿搭交流讨论区（非原帖评论，参考图来自公开穿搭帖）</span>
            ${post.pageUrl ? `<a class="ins-orig-link" href="${esc(post.pageUrl)}" target="_blank" rel="noopener noreferrer">去原帖看真评论 ›</a>` : ''}
          </div>
          ${comments.map(c => commentHtml(c, post)).join('')}
        </div>
      </div>
      <form class="ins-composer" data-ins-comment-form>
        <input type="text" placeholder="说点什么…" data-ins-comment="1" enterkeyhint="send" aria-label="发表评论">
        <button type="submit" class="ins-send-btn" aria-label="发送评论">${icon('up')}</button>
      </form>`;
  }

  function render() {
    if (disposed) return;
    if (openPostId) {
      const p = findPost(openPostId);
      if (p) {
        v.draw(`<div class="ins-wrap">${detailHtml(p)}</div>`, root => {
          const car = root.querySelector('[data-carousel]');
          if (car) {
            const idx = commentCursors[p.id] || 0;
            if (idx > 0 && car.clientWidth) car.scrollLeft = car.clientWidth * idx;
          }
        });
        return;
      }
      openPostId = '';
    }
    const body = mainTab === 'liked' ? likedBodyHtml() : mainTab === 'saved' ? savedBodyHtml() : `<div class="ins-body-inner">${homeBodyHtml()}</div>`;
    v.draw(`<div class="ins-wrap">${topHtml()}<div class="ins-body" data-keep-scroll="ins-feed-body">${body}</div>${tabbarHtml()}</div>`);
  }

  // ---------- 衣柜联动：放进衣柜弹窗 ----------
  function wardrobeMeta() {
    const extraCats = (() => { try { return JSON.parse(localStorage.getItem(EXTRA_CATS_KEY) || '[]').filter(x => typeof x === 'string' && x.trim()); } catch { return []; } })();
    let customOrder = [];
    try { customOrder = JSON.parse(localStorage.getItem(CAT_ORDER_KEY) || '[]') || []; } catch { customOrder = []; }
    return {extraCats, customOrder};
  }

  async function openWardrobeSheet(target, {focusIdx = 0, post = null, onSaved = null} = {}) {
    // target: {title, desc, tags, images}
    const images = (target.images || []).filter(im => im && (im.thumb || im.full));
    if (!images.length) { ctx.notify('这组图是空的，换一张试试', {error: true}); return; }
    const picked = new Set([Math.min(Math.max(0, focusIdx), images.length - 1)]);
    const defaultPin = guessWardrobePin(`${target.title} ${target.desc || ''}`, [...WD_STYLE_ORDER, ...wardrobeMeta().extraCats], WD_STYLE_ORDER);
    const pin = {cat: defaultPin.cat, isStyle: defaultPin.isStyle, sub: ''};
    let wantShared = true, ownerVal = SHARED_OWNER, autoRec = true, busyAdd = false, loadedCats = null;

    let preWardrobe = {items: []};
    try { preWardrobe = await api.wardrobe(); } catch { preWardrobe = {items: []}; }
    const {extraCats, customOrder} = wardrobeMeta();

    const poolFor = key => preWardrobe.items.filter(x => x.owner === key || x.shared || x.owner === SHARED_OWNER);
    const catKeys = () => wdOrderedCatKeys(poolFor(ownerVal).length ? poolFor(ownerVal) : preWardrobe.items, extraCats, customOrder);

    const contacts = (() => { try { return api.chatContacts?.() || []; } catch { return []; } })();
    const roleOptions = contacts.filter(c => c?.name).map(c => ({key: `role:${c.name}`, name: c.name}));
    const userLabel = (() => { try { return api.userName?.() || '我'; } catch { return '我'; } })();

    const initialGuess = guessWardrobePin(`${target.title} ${target.desc || ''}`, catKeys(), WD_STYLE_ORDER);
    if (catKeys().includes(initialGuess.cat)) { pin.cat = initialGuess.cat; pin.isStyle = isWardrobeStyleCat(pin.cat, preWardrobe.items, extraCats); }

    const pinFields = () => {
      if (!pin.cat) return {category: '', collections: []};
      if (pin.isStyle) return {collections: [pin.cat], category: pin.sub || ''};
      return {category: pin.cat, collections: []};
    };

    const d = ctx.dialog('放进衣柜', `<div class="ins-add-sheet" data-sheet-root>${sheetHtml()}</div>`, {over: true});

    function sheetHtml() {
      const keys = catKeys();
      if (!keys.includes(pin.cat) && keys.length) { pin.cat = keys[0]; pin.isStyle = isWardrobeStyleCat(pin.cat, preWardrobe.items, extraCats); }
      const selCount = picked.size;
      return `
        <div class="ins-pick-head"><span>选图放进衣柜（点缩略图可多选）</span><button type="button" class="ins-pick-all" data-pa="all">${selCount === images.length ? '只选当前图' : `全选 ${images.length} 张`}</button></div>
        <div class="ins-pick-strip">${images.map((im, i) => `<button type="button" class="ins-pick-item" data-sel="${picked.has(i) ? 1 : 0}" data-pi="${i}" aria-label="选择第 ${i + 1} 张图">
          <img src="${esc(imgUrl(im.thumb || im.full))}" referrerpolicy="no-referrer" alt="">
          <span class="ins-pick-check">${picked.has(i) ? icon('check') : ''}</span>
        </button>`).join('')}</div>

        <div class="ins-sec-label">放进分类<span data-cat-count>已选 ${selCount} 张图，将存为 ${selCount} 件衣服</span></div>
        <div class="ins-cat-grid">${keys.map(k => `<button type="button" class="ins-cat-chip" data-on="${k === pin.cat ? 1 : 0}" data-pcat="${esc(k)}">${esc(k)}</button>`).join('')}</div>
        <div data-sub-wrap>${pin.isStyle ? `<div class="ins-sub-row"><button type="button" class="ins-sub-chip" data-on="${!pin.sub ? 1 : 0}" data-psub="">细分自动识别</button>${WD_SUB_SUGGESTIONS.map(s => `<button type="button" class="ins-sub-chip" data-on="${pin.sub === s ? 1 : 0}" data-psub="${esc(s)}">${esc(s)}</button>`).join('')}</div>` : ''}</div>

        <div class="ins-sec-label">给谁穿</div>
        <select class="ins-owner-sel" data-p-owner aria-label="给谁穿">
          <option value="shared" ${ownerVal === 'shared' ? 'selected' : ''}>通用衣柜（大家都能穿，推荐）</option>
          <option value="me" ${ownerVal === 'me' ? 'selected' : ''}>${esc(userLabel)}（专属衣柜）</option>
          ${roleOptions.map(r => `<option value="${esc(r.key)}" ${ownerVal === r.key ? 'selected' : ''}>${esc(r.name)}（专属衣柜）</option>`).join('')}
        </select>

        <div class="ins-sec-label">名字（可选）</div>
        <input type="text" class="ins-add-name" data-p-name maxlength="40" placeholder="留空则由 AI 识图自动起名" aria-label="衣服名字">

        <label class="ins-rec-box">
          <div class="ins-rec-txt"><strong>自动识别这件衣服</strong><span>自动写外观描述、英文名和出图标签；会保持在你选的大类里</span></div>
          <input type="checkbox" class="switch" data-p-rec ${autoRec ? 'checked' : ''}>
        </label>

        <div class="ins-add-foot">
          <button type="button" class="ins-add-main" data-p-submit>${icon('hanger')}<span data-p-submit-txt>加进衣柜${selCount > 1 ? `（${selCount} 件）` : ''}</span></button>
          <button type="button" class="ins-add-sub" data-p-close>先不加，返回</button>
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
      const idxs = [...picked].sort((a, b) => a - b);
      if (!idxs.length) { ctx.notify('先点缩略图勾选至少一张图', {error: true}); return; }
      busyAdd = true;
      const mainBtn = root.querySelector('[data-p-submit]'), mainTxt = root.querySelector('[data-p-submit-txt]');
      mainBtn.disabled = true;
      const setStep = text => { if (mainTxt) mainTxt.textContent = text; };

      const forOwner = ownerVal === SHARED_OWNER ? SHARED_OWNER : ownerVal;
      const wantSharedNow = forOwner === SHARED_OWNER;
      const fields = pinFields();
      const ids = [], newSaved = [];
      let downloadedFail = 0;
      try {
        for (let i = 0; i < idxs.length; i++) {
          const im = images[idxs[i]];
          setStep(`正在下载图片 ${i + 1}/${idxs.length}…`);
          let blob;
          try {
            blob = await normalizeBlob(await fetchImageBlob(im));
          } catch (err) { downloadedFail++; lastErrMsg = err.message; continue; }
          setStep(`正在放进衣柜 ${i + 1}/${idxs.length}…`);
          const ext = extOf(blob);
          const photo = await api.addPhoto({name: `灵感-${fileSafe(nameInput || target.title)}-${Date.now()}${i ? '-' + i : ''}.${ext}`, blob});
          const item = await api.saveWardrobeItem({owner: forOwner, photoId: photo.id, ...fields, shared: wantSharedNow, ...(nameInput ? {name: nameInput} : {})});
          ids.push(item.id);
          newSaved.push({
            itemId: item.id, postId: post?.id || '', title: nameInput || String(target.title || '灵感穿搭').slice(0, 24),
            thumb: im.thumb, full: im.full, cat: pin.cat || '衣柜',
            owner: forOwner, ownerLabel: forOwner === SHARED_OWNER ? '通用衣柜' : forOwner === 'me' ? userLabel : String(forOwner).replace(/^role:/, ''),
            at: Date.now(),
          });
        }
        if (!ids.length) throw Error(lastErrMsg || '图片下载失败，请换一张或检查伴侣后端连接');

        let recCount = 0, recErr = '';
        if (autoRec) {
          let batchSize = 1;
          try { batchSize = Math.min(4, Math.max(1, Number(localStorage.getItem(REC_BATCH_KEY)) || 1)); } catch { batchSize = 1; }
          if (batchSize > 1 && ids.length > 1 && !api.wardrobeRecognizeBatch) batchSize = 1;
          for (let i = 0; i < ids.length; i += batchSize) {
            const group = ids.slice(i, i + batchSize);
            setStep(`正在识图 ${Math.min(ids.length, i + group.length)}/${ids.length}…`);
            try {
              if (group.length > 1 && api.wardrobeRecognizeBatch) { await api.wardrobeRecognizeBatch(group); recCount += group.length; }
              else { await api.wardrobeRecognize(group[0], {onlyEmpty: !nameInput}); recCount++; }
            } catch (e) { recErr = e.message || '识图未完成'; }
          }
          // 保证仍落在用户选定的分类里（与衣柜 recognizeAll 一致）
          try {
            const latest = (await api.wardrobe()).items;
            for (const id of ids) {
              const item = latest.find(x => x.id === id);
              if (!item) continue;
              const next = {...fields};
              if (pin.isStyle && !pin.sub && item.category) next.category = item.category;
              const changed = item.category !== (next.category || item.category) || JSON.stringify(item.collections || []) !== JSON.stringify(next.collections) || (nameInput && item.name !== nameInput);
              if (changed) {
                await api.saveWardrobeItem({...item, category: next.category || item.category, collections: next.collections, ...(nameInput ? {name: nameInput} : {}), keepNaiTags: true});
              }
            }
          } catch { /* 保留识图写入的分类 */ }
          const updated = (await api.wardrobe()).items;
          for (const rec of newSaved) {
            const cur = updated.find(x => x.id === rec.itemId);
            if (cur?.name) rec.title = cur.name;
          }
        }

        savedItems = [...newSaved.reverse(), ...savedItems].slice(0, 200);
        saveArr(LS.saved, savedItems);
        if (disposed) { d.close(); return; }
        d.close();
        try { onSaved?.(); } catch { /* ignore */ }
        render();
        const doneText = `已放进衣柜 ${ids.length} 件衣服（${pin.cat || '衣柜'}${wantSharedNow ? ' · 通用' : ''}）。`
          + (autoRec ? (recCount === ids.length ? '自动识图也完成了，名字和描述都写好了。' : `自动识图完成 ${recCount}/${ids.length} 件，没识别上的可在衣柜里点「⋯」补描述。`) : '可去衣柜里查看。');
        const doneDlg = ctx.dialog('已加进衣柜 ✅', `<p style="font-size:13.5px;line-height:1.65;margin:0 0 14px;color:var(--ink)">${esc(doneText)}</p>
          <div style="display:flex;gap:8px;justify-content:flex-end">
            <button type="button" class="ins-mini-btn" data-d-close style="height:34px!important;padding:0 14px!important">继续刷灵感</button>
            <button type="button" class="ins-primary-btn" data-d-go style="height:34px!important;font-size:12.5px!important">去衣柜穿</button>
          </div>`, {over: true});
        doneDlg.body.querySelector('[data-d-close]')?.addEventListener('click', () => doneDlg.close());
        doneDlg.body.querySelector('[data-d-go]')?.addEventListener('click', () => { doneDlg.close(); ctx.open('wardrobe'); });
      } catch (e) {
        busyAdd = false;
        mainBtn.disabled = false;
        setStep(`加进衣柜${idxs.length > 1 ? `（${idxs.length} 件）` : ''}`);
        ctx.notify(e.message || '放进衣柜失败，请重试', {error: true});
      }
    }

    let lastErrMsg = '';

    d.body.addEventListener('click', e => {
      const pi = e.target.closest('[data-pi]');
      if (pi) {
        const idx = Number(pi.dataset.pi);
        if (picked.has(idx)) { if (picked.size > 1) picked.delete(idx); else { ctx.notify('至少保留选一张图'); return; } }
        else picked.add(idx);
        refreshSheetDom();
        return;
      }
      if (e.target.closest('[data-pa="all"]')) {
        if (picked.size === images.length) { picked.clear(); picked.add(Math.min(focusIdx, images.length - 1)); }
        else images.forEach((_, i) => picked.add(i));
        refreshSheetDom();
        return;
      }
      const pc = e.target.closest('[data-pcat]');
      if (pc) {
        pin.cat = pc.dataset.pcat;
        pin.isStyle = isWardrobeStyleCat(pin.cat, preWardrobe.items, extraCats);
        pin.sub = '';
        refreshSheetDom();
        return;
      }
      const ps = e.target.closest('[data-psub]');
      if (ps) { pin.sub = ps.dataset.psub || ''; refreshSheetDom(); return; }
      if (e.target.closest('[data-p-close]')) { if (!busyAdd) d.close(); return; }
      if (e.target.closest('[data-p-submit]')) { submitAdd(); }
    });
    d.body.addEventListener('change', e => {
      if (e.target.matches('[data-p-owner]')) ownerVal = e.target.value;
      if (e.target.matches('[data-p-rec]')) autoRec = e.target.checked;
    });
    return d;
  }

  // ---------- 评论区穿搭参考图：先看大图 → 再确认放进衣柜 ----------
  function openCPhotoViewer(post, comment, startIdx = 0) {
    const photos = (comment?.photos || []).filter(im => im && (im.thumb || im.full));
    if (!photos.length) { ctx.notify('这张图暂时没有大图地址', {error: true}); return; }
    let cur = Math.min(Math.max(0, Number(startIdx) || 0), photos.length - 1);
    let zoomed = false;

    const slideImgHtml = (im, i) => {
      const primary = imgUrl(im.full || im.thumb);
      const mid = imgUrl(im.thumb || im.full);
      const orig = String(im.thumb || im.full || '').replace(/^http:/, 'https:');
      return `<img data-v-img src="${esc(primary)}" data-full="${esc(mid)}" data-orig="${esc(orig)}" referrerpolicy="no-referrer" alt="穿搭参考大图 ${i + 1}">`;
    };

    const srcHtml = im => {
      const label = im?.sourceTitle ? `${im.platform || '公开穿搭帖'} · 《${im.sourceTitle}》` : '公开穿搭搜索参考图';
      return `<span class="ins-v-src-txt" title="${esc(label)}">图片出处：${esc(label)}</span>${im?.pageUrl ? `<a class="ins-v-src-link" href="${esc(im.pageUrl)}" target="_blank" rel="noopener noreferrer">看原帖 ›</a>` : ''}`;
    };

    const d = ctx.dialog('穿搭参考大图', `
      <div class="ins-v-root${zoomed ? ' is-zoomed' : ''}" data-v-root>
        <div class="ins-v-top">
          <button type="button" class="ins-v-close" data-v-close aria-label="关闭大图">${icon('back')}</button>
          <span class="ins-v-count" data-v-count>${cur + 1} / ${photos.length}</span>
          <button type="button" class="ins-v-zoom-btn" data-v-zoom data-on="${zoomed ? 1 : 0}">${zoomed ? '还原' : '放大'}</button>
        </div>
        <div class="ins-v-stage">
          <div class="ins-v-track" data-v-track>
            ${photos.map((im, i) => `<div class="ins-v-slide${i === cur ? ' is-cur' : ''}" data-v-slide="${i}"><div class="ins-v-img-scroll">${slideImgHtml(im, i)}</div></div>`).join('')}
          </div>
          ${photos.length > 1 ? `<button type="button" class="ins-v-arrow ins-v-prev" data-v-step="-1" aria-label="上一张">‹</button><button type="button" class="ins-v-arrow ins-v-next" data-v-step="1" aria-label="下一张">›</button>` : ''}
          <div class="ins-v-hint">${photos.length > 1 ? '左右滑动切换 · ' : ''}点大图可放大看布料细节</div>
        </div>
        <div class="ins-v-card">
          <div class="ins-v-user">
            ${avatarHtml(comment.name, 'ins-c-ava')}
            <div class="ins-v-uinfo"><strong>${esc(comment.name)}</strong><span>分享的穿搭参考图</span></div>
          </div>
          <p class="ins-v-ctext">${esc(comment.text)}</p>
          <div class="ins-v-src" data-v-src>${srcHtml(photos[cur])}</div>
          <div class="ins-v-btns">
            <button type="button" class="ins-v-wd" data-v-wardrobe>${icon('hanger')}<span>放进衣柜</span></button>
            <button type="button" class="ins-v-backc" data-v-close2>返回评论</button>
          </div>
        </div>
      </div>`, {over: true});

    d.overlay.classList.add('ins-v-overlay');
    const root = d.body.querySelector('[data-v-root]');
    const track = d.body.querySelector('[data-v-track]');

    function syncCur(next, {scroll = false} = {}) {
      cur = Math.min(Math.max(0, next), photos.length - 1);
      zoomed = false;
      root.classList.remove('is-zoomed');
      d.body.querySelector('[data-v-zoom]')?.setAttribute('data-on', '0');
      const zBtn = d.body.querySelector('[data-v-zoom]');
      if (zBtn) zBtn.textContent = '放大';
      d.body.querySelectorAll('[data-v-slide]').forEach((s, i) => s.classList.toggle('is-cur', i === cur));
      const cnt = d.body.querySelector('[data-v-count]');
      if (cnt) cnt.textContent = `${cur + 1} / ${photos.length}`;
      const src = d.body.querySelector('[data-v-src]');
      if (src) src.innerHTML = srcHtml(photos[cur]);
      if (scroll && track?.clientWidth) track.scrollTo({left: track.clientWidth * cur, behavior: 'smooth'});
    }

    function toggleZoom() {
      zoomed = !zoomed;
      root.classList.toggle('is-zoomed', zoomed);
      const zBtn = d.body.querySelector('[data-v-zoom]');
      if (zBtn) { zBtn.setAttribute('data-on', zoomed ? '1' : '0'); zBtn.textContent = zoomed ? '还原' : '放大'; }
    }

    // 初始定位到点的那张图（等一帧确保布局宽度已算出）
    requestAnimationFrame(() => {
      if (d.live && track?.clientWidth) track.scrollLeft = track.clientWidth * cur;
    });
    d.body.querySelectorAll('.ins-v-slide.is-cur').forEach(s => s.classList.add('is-cur'));
    syncCur(cur);

    // 弹窗在 v.root 外：图片防盗链失败回退自己监听（高清原图 → 缩略图代理 → 原站直链）
    d.overlay.addEventListener('error', e => {
      const img = e.target;
      if (!img || img.tagName !== 'IMG' || !img.hasAttribute('data-v-img')) return;
      if (img.dataset.fbStep === '2') return;
      if (!img.dataset.fbStep && img.dataset.full && img.getAttribute('src') !== img.dataset.full) {
        img.dataset.fbStep = '1';
        img.src = img.dataset.full;
        return;
      }
      if (img.dataset.orig && img.getAttribute('src') !== img.dataset.orig) {
        img.dataset.fbStep = '2';
        img.src = img.dataset.orig;
      }
    }, true);

    track?.addEventListener('scroll', () => {
      if (!track.clientWidth) return;
      const idx = Math.round(track.scrollLeft / track.clientWidth);
      if (idx >= 0 && idx < photos.length && idx !== cur) syncCur(idx);
    }, {passive: true});

    d.body.addEventListener('click', e => {
      if (e.target.closest('a')) return; // 让「看原帖 ›」正常打开新页面
      if (e.target.closest('[data-v-close], [data-v-close2]')) { d.close(); return; }
      if (e.target.closest('[data-v-zoom]')) { toggleZoom(); return; }
      const stepBtn = e.target.closest('[data-v-step]');
      if (stepBtn) {
        const delta = Number(stepBtn.dataset.vStep) || 0;
        syncCur((cur + delta + photos.length) % photos.length, {scroll: true});
        return;
      }
      if (e.target.closest('[data-v-img]')) { toggleZoom(); return; }
      const wdBtn = e.target.closest('[data-v-wardrobe]');
      if (wdBtn) {
        if (wdBtn.disabled) return;
        wdBtn.disabled = true;
        const im = photos[cur];
        openWardrobeSheet(
          {title: im.sourceTitle || `${post.title}（参考图）`, desc: comment.text, tags: post.tags, images: photos},
          {focusIdx: cur, post, onSaved: () => { if (d.live) d.close(); }},
        ).finally(() => { if (wdBtn.isConnected) wdBtn.disabled = false; });
      }
    });
  }

  // ---------- 事件 ----------
  function openPost(id) {
    const p = findPost(id);
    if (!p) return;
    openPostId = id;
    commentCursors[id] = 0;
    render();
  }

  v.on('click', '[data-act]', async el => {
    const act = el.dataset.act;
    if (act === 'open-post') { openPost(el.dataset.id); return; }
    if (act === 'back-detail') { openPostId = ''; render(); return; }
    if (act === 'go-home') {
      openPostId = ''; mainTab = 'home';
      if (tagId !== 'all' || customQuery) switchTag('all');
      else render();
      return;
    }
    if (act === 'switch-board') {
      if (!boards.some(b => b.id === el.dataset.board)) return;
      boardId = el.dataset.board; mainTab = 'home'; openPostId = '';
      if (!restoreCachedFeed()) fetchBatch({reset: true}); else render();
      return;
    }
    if (act === 'switch-tab') {
      mainTab = el.dataset.tab || 'home'; openPostId = '';
      render();
      if (mainTab === 'home' && !posts.length && !loading) fetchBatch({reset: true});
      return;
    }
    if (act === 'switch-tag') { switchTag(el.dataset.tag || 'all'); return; }
    if (act === 'liked-filter') { likedFilter = el.dataset.f || 'liked'; render(); return; }
    if (act === 'clear-search') {
      searchDraft = '';
      if (customQuery) switchTag('all'); else render();
      return;
    }
    if (act === 'search-tag') {
      const t = el.dataset.tag || '';
      switchTag('all', t);
      return;
    }
    if (act === 'refresh') { await fetchBatch({reset: true}); return; }
    if (act === 'load-more') { if (!loadingMore && !loading) await fetchBatch({more: true}); return; }
    if (act === 'toggle-like') {
      const id = el.dataset.id;
      if (likedIds.has(id)) likedIds.delete(id); else likedIds.add(id);
      saveArr(LS.liked, [...likedIds]);
      render();
      return;
    }
    if (act === 'toggle-star') {
      const id = el.dataset.id;
      if (starIds.has(id)) starIds.delete(id); else starIds.add(id);
      saveArr(LS.star, [...starIds]);
      ctx.notify(starIds.has(id) ? '已收藏到「喜欢 → 收藏过的」' : '已取消收藏');
      render();
      return;
    }
    if (act === 'follow') {
      const p = findPost(openPostId);
      if (!p) return;
      if (followNames.has(p.blogger)) followNames.delete(p.blogger); else followNames.add(p.blogger);
      saveArr(LS.follow, [...followNames]);
      ctx.notify(followNames.has(p.blogger) ? `已关注「${p.blogger}」` : '已取消关注');
      render();
      return;
    }
    if (act === 'copy-link') {
      const url = el.dataset.url || '';
      try { await navigator.clipboard.writeText(url); ctx.notify('已复制原帖链接'); } catch { ctx.notify(url); }
      return;
    }
    if (act === 'ai-comments') {
      const p = findPost(el.dataset.id);
      if (p) await generateAiComments(p);
      return;
    }
    if (act === 'like-comment') {
      const k = el.dataset.key;
      if (likedIds.has(k)) likedIds.delete(k); else likedIds.add(k);
      saveArr(LS.liked, [...likedIds]);
      render();
      return;
    }
    if (act === 'del-comment') {
      const pid = el.dataset.id, cid = el.dataset.cid;
      if (!await ctx.confirm('删除这条评论？', '只删除你刚发的这条评论。')) return;
      myComments[pid] = (myComments[pid] || []).filter(c => c.id !== cid);
      saveObj(LS.myComments, myComments);
      render();
      return;
    }
    if (act === 'reply-c') {
      const input = v.root.querySelector('[data-ins-comment]');
      if (input) { input.value = `回复 @${el.dataset.name} `; input.focus(); }
      return;
    }
    if (act === 'toggle-sub') {
      const k = el.dataset.key || '';
      if (expandedSubs.has(k)) expandedSubs.delete(k); else expandedSubs.add(k);
      render();
      return;
    }
    if (act === 'open-cphoto') {
      const p = findPost(el.dataset.post);
      if (!p) return;
      const cs = commentsOf(p), c = cs.find(x => x.id === el.dataset.cid);
      if (!c?.photos?.length) return;
      openCPhotoViewer(p, c, Number(el.dataset.idx) || 0);
      return;
    }
    if (act === 'open-wardrobe' || act === 'img-to-wardrobe') {
      const p = findPost(el.dataset.id || openPostId);
      if (!p) return;
      const idx = act === 'open-wardrobe' ? (commentCursors[p.id] || 0) : Number(el.dataset.idx || 0);
      await openWardrobeSheet(p, {focusIdx: idx, post: p});
      return;
    }
    if (act === 'go-wardrobe') { ctx.open('wardrobe'); return; }
    if (act === 'add-again') {
      const rec = savedItems.find(s => s.itemId === el.dataset.item);
      if (rec) await openWardrobeSheet({title: rec.title, desc: '', tags: [], images: [{thumb: rec.thumb, full: rec.full || rec.thumb}]}, {focusIdx: 0, post: findPost(rec.postId)});
      return;
    }
    if (act === 'companion-settings') {
      const {openCompanionSheet} = await import('./companion-settings.js');
      openCompanionSheet(ctx, {over: true, onChanged: () => { ensureProxy().then(() => { render(); if (!posts.length) fetchBatch({reset: true}); }); }});
      return;
    }
    if (act === 'top-menu') {
      const k = await menu(ctx, '灵感 · 穿搭板块', [
        {key: 'fresh', icon: 'refresh', label: '换一批穿搭图', note: '重新拉一批新的穿搭图'},
        {key: 'companion', icon: 'compass', label: '伴侣后端连接', note: proxyReady ? '当前已连接，图片加速开启' : '未连接（刷网络图需要它）'},
        {key: 'wardrobe', icon: 'hanger', label: '打开衣柜', note: '看看刚放进去的衣服'},
        {key: 'help', icon: 'search', label: '玩法说明'},
      ], {over: true});
      if (!k) return;
      if (k === 'fresh') await fetchBatch({reset: true});
      else if (k === 'companion') {
        const {openCompanionSheet} = await import('./companion-settings.js');
        openCompanionSheet(ctx, {over: true, onChanged: () => { ensureProxy().then(() => { render(); if (!posts.length) fetchBatch({reset: true}); }); }});
      } else if (k === 'wardrobe') ctx.open('wardrobe');
      else if (k === 'help') ctx.help('「灵感」怎么玩：\n1. 首页就是穿搭板块，上面能选风格标签（韩系、小香风、通勤等），也能直接搜想要的穿搭。点开卡片看大图、简介和评论。\n2. 点开笔记里的图片，或点「加进衣柜」按钮，就能把这张图放进衣柜：可勾选多张、挑衣柜里原有的 18 个大类、选通用或给谁穿、自动识图。\n3. 评论区里分享的穿搭参考小图，先点一下看全屏大图（可滑动切换、点图放大看布料细节），看清楚后再点底部「放进衣柜」确认入柜，不会一点就入柜。\n4. 小红书原帖评论有登录与防盗限制，评论区为「穿搭交流讨论区」（非原帖评论，页面已明确标注）：参考图来自公开穿搭帖并展示真实出处；点「去原帖看真评论 ›」可打开原帖查看真实评论。点「让 AI 写讨论」会用你的文字模型换一批更贴穿搭的讨论（需你主动点按，不自动消耗模型额度）。');
      return;
    }
  });

  // 表单提交（搜索 / 评论）与输入同步
  v.root.addEventListener('submit', e => {
    e.preventDefault();
    if (e.target.closest('[data-ins-search-form]')) {
      const q = searchDraft.trim();
      if (!q) { if (customQuery) switchTag('all'); return; }
      switchTag('all', q);
      v.root.querySelector('[data-ins-search]')?.blur();
    }
    if (e.target.closest('[data-ins-comment-form]')) {
      const input = e.target.querySelector('[data-ins-comment]');
      const text = String(input?.value || '').trim();
      if (!text) return;
      const pid = openPostId;
      if (!pid) return;
      const mineName = (() => { try { return api.userName?.() || '我'; } catch { return '我'; } })();
      myComments[pid] = [{id: `my_${Date.now().toString(36)}`, name: mineName, text: text.slice(0, 200), likes: 0, photos: [], at: Date.now()}, ...(myComments[pid] || [])];
      saveObj(LS.myComments, myComments);
      render();
      // 重新聚焦输入框方便连续聊
      v.root.querySelector('[data-ins-comment]')?.focus({preventScroll: true});
    }
  }, {signal: ac.signal});

  v.root.addEventListener('input', e => {
    if (e.target.matches?.('[data-ins-search]')) {
      searchDraft = e.target.value;
      // 只切换清空小叉按钮，不整页重绘避免丢焦点
      const box = e.target.closest('.ins-search');
      let clearBtn = box?.querySelector('.ins-search-clear');
      if (searchDraft && !clearBtn) {
        box.insertAdjacentHTML('beforeend', `<button type="button" class="ins-search-clear" data-act="clear-search" aria-label="清空搜索">${icon('close')}</button>`);
      } else if (!searchDraft && clearBtn) clearBtn.remove();
    }
  }, {signal: ac.signal});

  // 图片加载失败回退：高清原图代理 → 百度缓存直链
  v.root.addEventListener('error', e => {
    const img = e.target;
    if (!(img instanceof ctx.win.HTMLImageElement)) return;
    if (img.dataset.fbStep === '2') return;
    if (!img.dataset.fbStep && img.dataset.full && img.getAttribute('src') !== img.dataset.full) {
      img.dataset.fbStep = '1';
      img.src = img.dataset.full;
      return;
    }
    if (img.dataset.orig) {
      img.dataset.fbStep = '2';
      img.src = img.dataset.orig;
    }
  }, true);

  // 轮播页码更新 + 瀑布流滚到底自动加载下一页
  v.root.addEventListener('scroll', e => {
    const t = e.target;
    if (t?.matches?.('[data-carousel]')) {
      const id = t.dataset.carousel;
      const n = findPost(id)?.images?.length || 1;
      const idx = t.clientWidth ? Math.min(n - 1, Math.round(t.scrollLeft / t.clientWidth)) : 0;
      commentCursors[id] = idx;
      const label = v.root.querySelector('[data-page-idx]');
      if (label && label.textContent !== `${idx + 1}/${n}`) label.textContent = `${idx + 1}/${n}`;
      return;
    }
    if (t?.classList?.contains('ins-body') && mainTab === 'home' && !openPostId) {
      if (loadingMore || loading || feedError || customQuery) return;
      const nearBottom = t.scrollHeight - t.scrollTop - t.clientHeight < 220;
      if (nearBottom && Date.now() - lastAutoLoadAt > 1500) {
        lastAutoLoadAt = Date.now();
        fetchBatch({more: true}).catch(() => {});
      }
    }
  }, {capture: true, signal: ac.signal});

  v.back = () => {
    if (openPostId) { openPostId = ''; render(); return true; }
    if (mainTab !== 'home') { mainTab = 'home'; render(); return true; }
    return false;
  };
  v.refresh = () => fetchBatch({reset: true});
  v.leave = () => {};
  v.dispose = () => { disposed = true; ac.abort(); };

  // 启动：先检查伴侣代理 → 有缓存立即展示，无缓存立刻拉一批
  render();
  ensureProxy().then(() => {
    if (disposed) return;
    if (!restoreCachedFeed()) fetchBatch({reset: true});
    else render();
  }).catch(() => { if (!disposed) fetchBatch({reset: true}); });

  return v;
}
