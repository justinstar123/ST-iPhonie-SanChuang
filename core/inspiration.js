// 灵感 App 的核心数据逻辑（纯函数，无 DOM 依赖，方便单测）。
// 图片来源：百度图片公开接口（聚合小红书 / 得物等平台的真实穿搭图、多图套图、原标题与来源），
// 通过伴侣后端 /proxy/forward 拉取列表、/proxy/image 拉取防盗链图片，无需改动服务器插件。

export const BAIDU_ACJSON = 'https://image.baidu.com/search/acjson';
export const BAIDU_REFERER = 'https://image.baidu.com/';
export const XHS_REFERER = 'https://www.xiaohongshu.com/';
export const DEWU_REFERER = 'https://www.dewu.com/';
export const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

// 板块配置：后续要加新板块（比如美甲、头像壁纸、美食…），往这个数组里加一项并实现对应数据源即可。
export const INSPIRATION_BOARDS = Object.freeze([
  {
    id: 'outfit',
    name: '穿搭',
    icon: 'hanger',
    placeholder: '搜穿搭：小香风、风衣、韩系…',
    // 未指定具体风格标签时，轮流用小红书与得物的热门穿搭关键词，保证两边博主都有
    poolQueries: Object.freeze([
      '小红书 穿搭 博主',
      '得物 穿搭 分享',
      '小红书 ootd 每日穿搭',
      '得物 女生穿搭 搭配',
      '小红书 一周穿搭不重样',
      '得物 秋冬穿搭 博主',
    ]),
    tags: Object.freeze([
      {id: 'all', name: '推荐', query: ''},
      {id: '韩系', name: '韩系', query: '韩系穿搭'},
      {id: '通勤', name: '通勤', query: '通勤穿搭'},
      {id: '小香风', name: '小香风', query: '小香风穿搭'},
      {id: '甜系', name: '甜系少女', query: '甜系少女穿搭'},
      {id: '日系', name: '日系', query: '日系穿搭'},
      {id: '复古', name: '美式复古', query: '美式复古穿搭'},
      {id: '国风', name: '新中式国风', query: '新中式国风穿搭'},
      {id: '洛丽塔', name: '洛丽塔', query: '洛丽塔 lolita 穿搭'},
      {id: '纯欲', name: '纯欲辣妹', query: '纯欲辣妹穿搭'},
      {id: '简约', name: '简约高级', query: '简约高级感穿搭'},
      {id: '运动', name: '运动休闲', query: '运动休闲穿搭'},
      {id: '小个子', name: '小个子', query: '小个子穿搭'},
      {id: '微胖', name: '微胖显瘦', query: '微胖显瘦穿搭'},
    ]),
  },
]);

export const outfitBoard = () => INSPIRATION_BOARDS[0];

export function boardTag(boardId, tagId) {
  const b = INSPIRATION_BOARDS.find(x => x.id === boardId) || outfitBoard();
  return b.tags.find(t => t.id === tagId) || b.tags[0];
}

/** 当前板块/标签/页码/换一批盐值对应的搜索词。 */
export function queryFor(boardId, tagId, page = 0, salt = 0, custom = '') {
  const b = INSPIRATION_BOARDS.find(x => x.id === boardId) || outfitBoard();
  if (custom && String(custom).trim()) return `${String(custom).trim().slice(0, 40)} 穿搭`;
  const tag = boardTag(boardId, tagId);
  if (tag.query) {
    // 风格标签也混合小红书与得物来源，让两个平台都能刷到
    const site = (page + salt) % 3 === 2 ? '得物' : '小红书';
    return `${site} ${tag.query}`;
  }
  const idx = Math.abs((page * 3 + salt * 5)) % b.poolQueries.length;
  return b.poolQueries[idx];
}

export function baiduAcjsonUrl(query, pn = 0, rn = 30) {
  const q = String(query || '穿搭').trim().slice(0, 60) || '穿搭';
  const params = new URLSearchParams({
    tn: 'resultjson_com', ipn: 'rj', ct: '201326592', fp: 'result', ie: 'utf-8', oe: 'utf-8',
    word: q, queryWord: q, cl: '2', lm: '-1', pn: String(Math.max(0, pn)), rn: String(rn),
  });
  return `${BAIDU_ACJSON}?${params.toString()}`;
}

/** 交给伴侣后端 /proxy/forward 的请求体（带 Referer，百度图片接口才返回 JSON 列表）。 */
export function baiduForwardBody(query, pn = 0, rn = 30) {
  return {
    url: baiduAcjsonUrl(query, pn, rn),
    method: 'GET',
    timeoutMs: 15000,
    headers: { Referer: BAIDU_REFERER, 'User-Agent': BROWSER_UA, Accept: 'application/json,text/plain,*/*' },
  };
}

export function httpsify(url) {
  const s = String(url || '').trim();
  if (!s) return '';
  if (s.startsWith('//')) return 'https:' + s;
  if (/^http:\/\//i.test(s)) return 'https://' + s.slice(7);
  return s;
}

const BMAP = {w: 'a', k: 'b', v: 'c', '1': 'd', j: 'e', u: 'f', '2': 'g', i: 'h', t: 'i', '3': 'j', h: 'k', s: 'l', '4': 'm', g: 'n', '5': 'o', r: 'p', q: 'q', '6': 'r', f: 's', p: 't', '7': 'u', e: 'v', o: 'w', '8': 'x', d: 'y', n: 'z', '9': '0'};

/** 百度 fromURL/objURL 的加密串解码（只接受解出来像网址的结果，解不像就返回空）。 */
export function decodeBaiduLink(raw) {
  const s = String(raw || '');
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return httpsify(s);
  // 百度图片代理原图地址：gimg2.baidu.com/image_search/src=<urlencoded original>&refer=...
  const srcMatch = /[?&]src=([^&]+)/.exec(s) || /image_search\/src=([^&?]+)/.exec(s);
  if (srcMatch) {
    try {
      const inner = decodeURIComponent(srcMatch[1]);
      if (/^https?:\/\//i.test(inner)) return httpsify(inner);
    } catch { /* ignore */ }
  }
  if (!/(_z2C\$q|ippr|AzdH3F)/.test(s)) return '';
  try {
    const decoded = s.replace(/_z2C\$q/g, ':').replace(/_z&e3B/g, '.').replace(/AzdH3F/g, '/')
      .split('').map(c => BMAP[c] || c).join('');
    if (/^https?:\/\/[\w.-]+\.[a-z]{2,}(\/[\w./?=&%:#+-]*)?$/i.test(decoded) && !decoded.includes(' ')) return httpsify(decoded);
  } catch { /* ignore */ }
  return '';
}

export function cleanTitle(raw) {
  let s = String(raw || '')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/\r/g, '').trim();
  // 去掉搜索页附加的「- 平台名 / 网站名」尾巴
  s = s.replace(/\s*[-_|｜]\s*(小红书|得物|抖音|微博|百家号|搜狐|网易|什么值得买|知乎|淘宝网?)\s*$/i, '');
  return s.replace(/\n{3,}/g, '\n\n').trim();
}

const TAG_RE = /#([^#\s\[]{1,16})(?=\[话题\]|#|\s|$|[，。！？,!?])/g;

/** 把原标题里的 #话题 抽出来，拆成 {title, desc, tags}。 */
export function splitTitleAndDesc(fullTitle, fallbackTitle = '') {
  const full = cleanTitle(fullTitle);
  const tags = [];
  const body = full
    .replace(/\[话题\]/g, ' ')
    .replace(TAG_RE, (m, t) => { const tag = t.trim(); if (tag && !tags.includes(tag)) tags.push(tag); return ' '; })
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/^\s*[|\-–—:：]\s*/, '')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
  const lines = body.split('\n').map(x => x.trim()).filter(Boolean);
  let title = (lines[0] || fallbackTitle || '今日穿搭分享').replace(/\s+/g, ' ').slice(0, 60);
  let desc = body || full || title;
  // 标题本身已经是长简介时，避免简介把标题原封不动重复一遍第一行
  if (lines.length > 1 && title.length >= 4 && desc.startsWith(lines[0])) {
    const rest = lines.slice(1).join('\n').trim();
    desc = rest || body || title;
  }
  if (!tags.length) {
    const fb = String(fallbackTitle || '').match(/[\u4e00-\u9fa5]{2,6}穿搭/g) || [];
    for (const t of fb.slice(0, 3)) if (!tags.includes(t)) tags.push(t);
  }
  return {title, desc, tags: tags.slice(0, 6)};
}

export function hash32(str) {
  let h = 2166136261 >>> 0;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function seededRandom(seed) {
  let a = seed >>> 0 || 1;
  return () => {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

export const BLOGGER_NAMES = Object.freeze([
  '一颗奶桃', '阿梨的衣橱', '158穿搭日记', 'Kiki不困', '晚风慢慢吹', 'momo酱呀', '黄油可颂',
  '穿搭bot小圆', '栗子味冬天', '桃桃乌龙不加糖', '梨形身材小李', '奶盖盖不住', '小鹿乱撞呀',
  '陈哈哈哈', '是苏苏呀', '山茶花开时', '橘子海落日', '糯米团子穿搭', '小个子阿葵', '今天穿什么bot',
  '泡芙小姐日常', '十七的试衣间', '一只桃桃熊', '软糖不加冰', '北辰穿搭笔记', '鹿鹿爱搭配',
]);

export function fmtCount(n) {
  const v = Math.max(0, Number(n) || 0);
  if (v >= 10000) return (v / 10000).toFixed(v >= 100000 ? 0 : 1).replace(/\.0$/, '') + '万';
  return String(Math.round(v));
}

function httpsThumb(s, fallback) {
  return httpsify(s?.thumbURL || s?.middleURL || s?.hoverURL || fallback?.thumbURL || fallback?.middleURL || '');
}

function bestFullImage(s, fallback) {
  const cand = [s?.objURL, s?.replaceUrl?.[0]?.ObjUrl, s?.replaceUrl?.[0]?.ObjURL, fallback?.objURL, s?.middleURL, s?.hoverURL, s?.thumbURL];
  for (const c of cand) {
    if (!c) continue;
    const clean = decodeBaiduLink(c);
    if (clean && !/gimg2\.baidu\.com/i.test(clean)) return clean;
  }
  return httpsThumb(s, fallback);
}

function detectPlatform(hostText, imgUrl, pageUrl, keyword) {
  const h = `${hostText || ''} ${pageUrl || ''}`.toLowerCase();
  const img = String(imgUrl || '').toLowerCase();
  if (/xiaohongshu|xhscdn|xhslink/.test(h) || /xiaohongshu|xhscdn/.test(img)) return '小红书';
  if (/dewu|poizon/.test(h) || /dewu|poizon/.test(img)) return '得物';
  if (/douyin/.test(h)) return '抖音';
  if (/weibo/.test(h)) return '微博';
  if (String(keyword || '').includes('得物')) return '得物';
  return '小红书';
}

export function platformClass(platform) {
  return platform === '小红书' ? 'xhs' : platform === '得物' ? 'dewu' : 'other';
}

/** 解析百度图搜返回，生成「灵感」穿搭帖子列表。 */
export function parseBaiduOutfitRows(json, {keyword = '', board = 'outfit', now = Date.now()} = {}) {
  const rows = Array.isArray(json?.data) ? json.data : [];
  const out = [], seen = new Set();
  for (const d of rows) {
    if (!d || !d.thumbURL) continue;
    if (d.adType !== undefined && d.adType !== '' && d.adType !== '0' && d.adType !== 0) continue;
    const rawSet = Array.isArray(d.setList) && d.setList.length ? d.setList : [d];
    const images = [], imgSeen = new Set();
    for (const s of rawSet.slice(0, 9)) {
      const thumb = httpsThumb(s, d);
      const full = bestFullImage(s, d);
      const key = full || thumb;
      if (!thumb || imgSeen.has(key)) continue;
      imgSeen.add(key);
      const w0 = Number(s.width || d.width) || 750;
      const h0 = Number(s.height || d.height) || 1000;
      // 瀑布流外框比例限制在 3:4 ~ 4:5 附近不夸张的区间（极长拼接图裁切显示，防撑破版面）
      const ratio = Math.min(1.45, Math.max(0.68, h0 / Math.max(1, w0)));
      images.push({thumb, full: full || thumb, w: w0, h: h0, boxRatio: Number((1 / ratio).toFixed(3))});
    }
    if (!images.length) continue;
    const cover = images[0];
    const firstUrl = decodeBaiduLink(rawSet[0]?.fromURL || d.fromURL) || httpsify(d.fromJumpUrl || '');
    const cleanPage = firstUrl && !firstUrl.includes('baidu.com/link') ? firstUrl : '';
    const rawTitle = d.fromPageTitleEnc || d.fromPageTitle || '';
    const splitRes = splitTitleAndDesc(rawTitle, `${keyword || '日常'}穿搭分享`);
    let title = splitRes.title;
    const {desc, tags} = splitRes;
    const hostText = String(d.fromURLHost || '');
    // 跳过明显非穿搭的硬广/软件下载页标题与面料批发规格贴
    if (/app下载|软件下载|官方下载|注册送|棋牌|博彩|casino|\d{3}克|牛奶丝|厂家直销|批发价|复合棉/i.test(title)) continue;
    // 修掉百度截断标题末尾的半截话/逗号
    title = title.replace(/[，,、：:；;\s]+$/, '').replace(/(就能够|就可以|都能|可以)$/,'').trim() || title;
    const platform = detectPlatform(hostText, cover.full || cover.thumb, cleanPage, keyword);
    const keyBase = cleanPage || cover.full || cover.thumb;
    if (seen.has(keyBase)) continue;
    seen.add(keyBase);
    const seed = hash32(keyBase);
    const rnd = seededRandom(seed);
    const id = 'insp:' + seed.toString(36) + '-' + (String(title).length % 97).toString(36);
    const blogger = BLOGGER_NAMES[Math.floor(rnd() * BLOGGER_NAMES.length)];
    const hotRoll = rnd();
    const likes = hotRoll > 0.86 ? Math.round(12000 + rnd() * 42000) : hotRoll > 0.5 ? Math.round(900 + rnd() * 9000) : Math.round(68 + rnd() * 820);
    const ageHours = Math.floor(rnd() * 160) + 1;
    out.push({
      id, board, kind: 'outfit',
      title, desc, tags, images,
      platform, platformKind: platformClass(platform),
      hostLabel: hostText.replace(/^www\.|^m\./, '').slice(0, 30),
      pageUrl: cleanPage,
      blogger,
      likes,
      at: now - ageHours * 3600 * 1000,
      keyword: String(keyword || '').slice(0, 40),
      fetchedAt: now,
    });
  }
  return out;
}

/** 平台优先级排序：小红书、得物的真实来源排在前面，其他平台混入但不霸屏。 */
export function rankBySource(posts, prefer = 'all') {
  const weight = p => {
    if (prefer === '小红书') return p.platform === '小红书' ? 0 : 1;
    if (prefer === '得物') return p.platform === '得物' ? 0 : 1;
    return p.platform === '小红书' ? 0 : p.platform === '得物' ? 0.5 : 1;
  };
  return [...posts].map((p, i) => [weight(p), i, p]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[2]);
}

export function mergePosts(oldList = [], newList = [], max = 180) {
  const map = new Map();
  for (const p of oldList) if (p?.id) map.set(p.id, p);
  for (const p of newList) if (p?.id) map.set(p.id, {...(map.get(p.id) || {}), ...p, images: p.images?.length ? p.images : map.get(p.id)?.images});
  return [...map.values()].sort((a, b) => (b.fetchedAt || b.at || 0) - (a.fetchedAt || a.at || 0)).slice(0, max);
}

// ---------- 评论区：AI 生成 + 本地真实感兜底，带「晒穿搭图」评论 ----------

export const PHOTO_COMMENTS = Object.freeze([
  '我前阵子也入了类似款，给你们看下上身效果',
  '交作业！照着博主搭了一套，真的太显瘦了',
  '我158小个子穿也是这个比例，附一张实拍',
  '买了平替回来，质感居然还可以，晒一下',
  '搭了一双小白鞋感觉更日常了，看图👇',
  '周末出门就穿的这套，朋友都问链接哈哈',
  '梨形身材亲测能穿！附上我的上身图',
  '加了个贝雷帽，氛围感直接拉满，姐妹们看效果',
  '回购第二套了，质量没翻车，实拍为证',
  '翻出去年的外套搭了下，好像也蛮搭的',
]);

export const LOCAL_COMMENT_TEXTS = Object.freeze([
  '姐妹这套也太绝了吧！！求个外套链接🥺',
  '好会搭！！这个配色看着好舒服',
  '已收藏，明天就照着这套穿出门',
  '蹲一个链接，尤其是包包！！',
  '158小个子能抄作业吗，怕压身高',
  '求问外套是什么材质的呀，会不会起球',
  '这就是我一直想找的那种松弛感！',
  '腰线拉得好高，显得腿好长',
  '看起来软软糯糯的，好温柔',
  '微胖梨形身材可以参考吗？',
  '这也太适合约会了吧，存了存了',
  '求内搭链接！颜色好特别',
  '普通身材穿也好看才是真本事',
  '刚刷到就被种草了，钱包捂不住了',
  '求鞋子链接，搭得刚刚好',
  '这套通勤穿完全不夸张，明天试试',
  '博主审美在线，每套都在我的点上',
  '问下尺码，平时穿M码这件买什么码合适',
  '颜色好显白！黄皮星人狂喜',
  '简简单单就很好看，收藏了慢慢学',
  '这一套拍得好有杂志感',
  '蹲蹲整套链接，一次买齐省事',
  '帽子是点睛之笔，加上感觉都不一样了',
  '好看！比那些花里胡哨的穿搭实用多了',
  '有种很贵但其实很平价的感觉哈哈哈',
  '求围巾链接！氛围感全靠它了',
  '天气冷了正愁怎么搭，刷到这条刚好',
  '这比例真的绝了，腿长两米即视感',
]);

export function guessSimilarImages(post, pool = []) {
  const seen = new Set(post.images.map(x => x.full));
  const out = [];
  for (const p of pool) {
    if (!p || p.id === post.id) continue;
    const sharedTag = (post.tags || []).some(t => (p.tags || []).includes(t));
    const imgs = sharedTag ? p.images : (p.images || []).slice(0, 1);
    for (const im of imgs.slice(0, sharedTag ? 2 : 1)) {
      if (!im?.thumb || seen.has(im.full)) continue;
      seen.add(im.full);
      out.push({thumb: im.thumb, full: im.full || im.thumb, w: im.w || 600, h: im.h || 800});
    }
  }
  return out;
}

export function localCommentsFor(post, pool = [], {count = 9, salt = 0} = {}) {
  const rnd = seededRandom(hash32(`${post.id}:local:${salt}`));
  const usedText = new Set(), usedName = new Set();
  const comments = [];
  const photoCount = count >= 6 ? (rnd() > 0.35 ? 3 : 2) : 1;
  const photoSlots = new Set();
  while (photoSlots.size < photoCount) photoSlots.add(1 + Math.floor(rnd() * (count - 1)));
  const imgPool = guessSimilarImages(post, pool);
  let imgCursor = Math.floor(rnd() * Math.max(1, imgPool.length));
  for (let i = 0; i < count; i++) {
    let text = '';
    if (photoSlots.has(i)) {
      for (let k = 0; k < PHOTO_COMMENTS.length && !text; k++) {
        const c = PHOTO_COMMENTS[Math.floor(rnd() * PHOTO_COMMENTS.length)];
        if (!usedText.has(c)) text = c;
      }
    } else {
      for (let k = 0; k < LOCAL_COMMENT_TEXTS.length && !text; k++) {
        const c = LOCAL_COMMENT_TEXTS[Math.floor(rnd() * LOCAL_COMMENT_TEXTS.length)];
        if (!usedText.has(c)) text = c;
      }
    }
    if (!text) text = LOCAL_COMMENT_TEXTS[i % LOCAL_COMMENT_TEXTS.length];
    usedText.add(text);
    let name = '';
    for (let k = 0; k < BLOGGER_NAMES.length * 2 && !name; k++) {
      const n = BLOGGER_NAMES[Math.floor(rnd() * BLOGGER_NAMES.length)] + (rnd() > 0.6 ? Math.floor(10 + rnd() * 89) : '');
      if (!usedName.has(n)) name = n;
    }
    usedName.add(name);
    const hasPhoto = photoSlots.has(i) && imgPool.length > 0;
    const photos = hasPhoto ? [imgPool[imgCursor++ % imgPool.length]] : [];
    if (hasPhoto && imgPool.length > 3 && rnd() > 0.6) photos.push(imgPool[imgCursor++ % imgPool.length]);
    comments.push({
      id: `c${salt}_${i}_${hash32(name + text).toString(36)}`,
      name: name || `网友${i + 1}`, text, likes: Math.floor(rnd() * rnd() * 680), photos,
      at: (post.at || Date.now()) + Math.floor(rnd() * 72) * 3600 * 1000,
    });
  }
  return comments;
}

export function buildCommentPrompt(post) {
  const system = '你是小红书/得物的真实用户评论区。只输出一个 JSON 数组，不要任何解释或 markdown 代码块。评论要口语化、真实、有梗，像真人随手写的，不要整齐划一的夸。';
  const prompt = [
    `这是一篇「${post.platform || '小红书'}」平台的穿搭笔记。`,
    `标题：${post.title}`,
    `简介：${String(post.desc || '').slice(0, 180)}`,
    `标签：${(post.tags || []).join('、')}`,
    '请写 10 条评论，格式为 JSON 数组，每项 {"name":"网友昵称（4~10字，各不相同）","text":"评论内容（8~36字，可用1个emoji）","likes":整数,"photo":布尔值}。',
    '要求：恰好 2 条 photo 设为 true，且这两条的 text 必须是「晒自己买了/穿了类似款的上身效果图」的口吻（比如我158穿效果、交作业上身图等）；其余 8 条围绕求链接、问尺码材质、夸配色、小个子微胖能不能穿、收藏打卡等自然话题。likes 在 0~600 之间，大多数不超过 50。',
  ].join('\n');
  return {system, prompt};
}

export function parseAiComments(raw, post, pool = [], salt = 0) {
  const text = String(raw || '').trim();
  if (!text) return null;
  const start = text.indexOf('['), end = text.lastIndexOf(']');
  if (start < 0 || end <= start) return null;
  let arr = null;
  try { arr = JSON.parse(text.slice(start, end + 1)); } catch { return null; }
  if (!Array.isArray(arr)) return null;
  const clean = [];
  for (const item of arr.slice(0, 14)) {
    const body = String(item?.text || '').replace(/\s+/g, ' ').trim().slice(0, 90);
    if (!body) continue;
    const name = String(item?.name || '热心网友').trim().slice(0, 14) || '热心网友';
    clean.push({id: `ai${salt}_${clean.length}`, name, text: body, likes: Math.max(0, Math.min(9999, Math.round(Number(item?.likes) || 0))), wantPhoto: item?.photo === true, photos: []});
  }
  if (clean.length < 4) return null;
  const imgPool = guessSimilarImages(post, pool);
  let cursor = hash32(post.id) % Math.max(1, imgPool.length);
  for (const c of clean) {
    if (c.wantPhoto && imgPool.length) c.photos = [imgPool[cursor++ % imgPool.length]];
    delete c.wantPhoto;
  }
  return clean;
}

/** 智能预选衣柜大类：返回 {cat, isStyle} 与衣柜 pinFields 对齐。 */
export function guessWardrobePin(text, catKeys = [], styleOrder = []) {
  const s = String(text || '');
  const has = (...words) => words.some(w => s.includes(w));
  const styleMatch =
    has('洛丽塔', 'lolita', 'Lolita') ? '洛丽塔' :
    has('国风', '新中式', '汉服', '马面裙', '旗袍') ? '国风' :
    has('辣妹', '纯欲', '紧身', '吊带') ? '纯欲' :
    has('学院', 'JK', 'jk制服', '百褶裙', '校园') ? '学院风' :
    has('亚文化', '朋克', '哥特', 'Y2K', 'y2k', '暗黑') ? '亚系' :
    has('通勤', '上班', '职场', '西装', '职业') ? '通勤' :
    has('小香风', '轻奢', '高级', '贵妇', '千金') ? '轻奢' :
    has('甜', '少女', '软妹', '粉粉嫩嫩', '可爱') ? '甜系' :
    has('简约', '极简', '基础款') ? '简约' : '';
  const accessory =
    has('包包', '斜挎包', '手提包', '托特包', '腋下包', '双肩包') ? '包包' :
    has('鞋子', '高跟鞋', '靴子', '长靴', '短靴', '运动鞋', '小皮鞋', '玛丽珍', '乐福鞋') ? '鞋' :
    has('帽子', '贝雷帽', '棒球帽', '毛线帽', '渔夫帽') ? '帽子' :
    has('项链', '耳环', '耳饰', '首饰', '手链', '戒指', '发夹', '配饰') ? '饰品' :
    has('发型', '卷发', '发色', '编发') ? '发型' :
    has('妆容', '口红', '眼影') ? '妆容' : '';
  if (accessory && catKeys.includes(accessory)) return {cat: accessory, isStyle: false};
  if (styleMatch && catKeys.includes(styleMatch)) return {cat: styleMatch, isStyle: true};
  const firstStyle = catKeys.find(k => styleOrder.includes(k)) || catKeys[0] || '轻奢';
  return {cat: firstStyle, isStyle: true};
}
