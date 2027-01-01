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

// ---------- 讨论区：地道小红书版式与语感 + 同风格参考穿搭图（诚实标注，非冒充原帖评论） ----------

export const PHOTO_COMMENTS = Object.freeze([
  '给姐妹递个参考，类似的版型这样搭也好看',
  '突然想到这种配色也能配浅色系单品，放个参考图',
  '分享一套我存的同风格搭配，氛围感差不多',
  '借楼放个搭配思路参考，下半身换成这种也很顺',
  '找到一套色系很像的参考图，姐妹们可以对比着看',
  '同风格换种单品的感觉，这样搭会更日常一点',
  '翻收藏夹找到张类似的，给犹豫的姐妹做个参考',
  '这个色系还可以走这种路线，参考一下搭配比例',
  '刷到过一套差不多的配色，发出来给姐妹多点思路',
  '搭浅口鞋还是靴子纠结中，放个偏日常的参考图',
  '梨形姐妹可以参考下这个比例，视觉上更顺',
  '存了好久的一张搭配参考，跟这套风格挺搭',
]);

export const LOCAL_COMMENT_TEXTS = Object.freeze([
  '姐妹这套配色好舒服，看着就很贵气',
  '已收藏，等降温了就照着这套穿出门',
  '158小个子能抄作业吗，怕压身高',
  '腰线拉得好高，比例一下就出来了',
  '看起来软软糯糯的，好温柔',
  '微胖梨形身材可以参考吗？',
  '这就是我一直想找的那种松弛感',
  '普通身材穿也好看才是真本事',
  '刚刷到就被种草了，钱包捂不住了',
  '这套通勤穿完全不夸张，明天就试试',
  '简简单单就很好看，收藏了慢慢学',
  '有种很贵但其实很平价的感觉哈哈哈',
  '天气冷了正愁怎么搭，刷到这条刚好',
  '这个配色对黄皮友好吗，蹲个真实反馈',
  '码住！先瘦两斤再安排上哈哈',
  '氛围感拉满，拍照肯定很出片',
  '喜欢这种不费力的好看，不用硬凹',
  '早八人狂喜，随便抓两件就能出门',
]);

const NET_NAMES = Object.freeze([
  '一只桃桃', '今天早睡了吗', 'Momo', '不吃香菜的猫', '芝士就是力量', '碳水脑袋圆圆',
  '奶芙芙', '半岛小奶盖', '睡不醒的阿团', '小饼干儿', '橘子海漫步', '一颗牛油果呀',
  '咸蛋黄爱好者', '晚风邮差', '小鹿茸', '半糖去冰', '是栗子呀', '冬阴功不加辣',
  '桃桃气泡水', '奶盖三分甜', '小满即安', '人间清醒桃', '布丁不加糖', '早八特困生',
  '奶油泡芙卷', '柠檬养乐多', '软软糯糯团', '小陈不沉', '一只绵羊卷', '星星泡饭',
  '焦糖拿铁不加糖', '月亮邮递员', '草莓大福子', '小梨涡涡', '糖炒栗子酱', '深海鳕鱼堡',
  '元气桃桃酱', '不熬夜冠军', '奶油橘子', '银河投递员', '西瓜中间那块', '乌龙茶冻',
  '脆桃党在此', '糯米小团子', '今日宜摸鱼', '奶盐芝士棒', '杏子熟了', '海盐小面包',
  '小熊软糖酱', '南风知我意', '甜甜圈本圈', '小火炉暖暖', '橘子气泡美式', '松松软软包',
]);

const IP_PLACES = Object.freeze([
  '广东', '浙江', '江苏', '上海', '北京', '四川', '湖北', '湖南', '山东', '福建',
  '河南', '陕西', '重庆', '安徽', '辽宁', '河北', '天津', '江西', '广西', '云南', '山西', '贵州',
]);

const CLOTHING_WORDS = Object.freeze([
  '小香风', '马面裙', '新中式', '洛丽塔', '百褶裙', '连衣裙', '半身裙', '阔腿裤', '牛仔裤',
  '西装外套', '西装', '风衣', '大衣', '羽绒服', '羊羔毛', '针织开衫', '毛衣', '针织衫', '卫衣',
  '衬衫', '开衫', '外套', '夹克', '皮衣', '羽绒服', '吊带裙', '短裙', '工装裤', '鲨鱼裤',
  '包包', '托特包', '腋下包', '靴子', '长靴', '短靴', '鞋子', '乐福鞋', '玛丽珍', '帽子',
  '贝雷帽', '围巾', '丝巾', '腰带', '发夹', '发饰', '韩系', '法式', '通勤', '甜系', '纯欲',
]);

const SUB_REPLY_TEXTS = Object.freeze([
  '同蹲一个链接！', '谢谢姐妹提醒！', '我也想知道这个', '姐妹眼光一样哈哈',
  '我160穿S码参考一下', '同问材质，怕显廉价', '先码住慢慢挑', '+1 黄皮蹲反馈',
  '这个颜色确实不挑人', '看了下评论区确实有平替思路',
]);

export function extractClothingWords(post) {
  const s = `${post?.title || ''} ${post?.desc || ''} ${(post?.tags || []).join(' ')}`;
  const found = [];
  for (const w of CLOTHING_WORDS) if (s.includes(w) && !found.includes(w)) found.push(w);
  return found.slice(0, 5);
}

function keywordComment(kw, rnd) {
  const list = [
    `求一个${kw}的链接，颜色看着好正`,
    `想问问这件${kw}是哪家店的呀`,
    `${kw}会不会显壮呀，肩宽星人纠结`,
    `有平替的${kw}推荐吗姐妹们`,
    `${kw}小个子能驾驭吗，155举手`,
    `蹲一个${kw}的材质反馈，怕起球`,
  ];
  return list[Math.floor(rnd() * list.length)];
}

export function guessSimilarImages(post, pool = []) {
  const seen = new Set(post.images.map(x => x.full));
  const out = [];
  const pTags = post.tags || [];
  const kws = extractClothingWords(post);
  const scored = [];
  for (const p of pool) {
    if (!p || p.id === post.id) continue;
    const sharedTag = pTags.some(t => (p.tags || []).includes(t));
    const kwHits = kws.filter(k => `${p.title || ''}${(p.tags || []).join('')}`.includes(k)).length;
    scored.push({p, score: (sharedTag ? 2 : 0) + kwHits});
  }
  scored.sort((a, b) => b.score - a.score);
  for (const {p} of scored) {
    for (const im of (p.images || []).slice(0, 1)) {
      if (!im?.thumb || seen.has(im.full)) continue;
      seen.add(im.full);
      out.push({
        thumb: im.thumb, full: im.full || im.thumb, w: im.w || 600, h: im.h || 800,
        sourceTitle: String(p.title || '').slice(0, 60), pageUrl: p.pageUrl || '', platform: p.platform || '小红书',
      });
    }
  }
  return out;
}

export function ipForName(name) {
  return IP_PLACES[hash32(String(name || '网友')) % IP_PLACES.length];
}

function recentCommentTime(rnd, index, total) {
  // 热门前排评论时间跨度更自然：最近几小时到 28 天内，不显示清一色「N 年前」
  const now = Date.now();
  const dayMs = 86400000;
  const maxDays = index < 2 ? 3 : index < 6 ? 10 : 26;
  const hoursAgo = Math.floor(rnd() * maxDays * 24 * (0.5 + 0.5 * (index / Math.max(1, total))));
  return now - Math.max(3, hoursAgo) * 3600000 - Math.floor(rnd() * 50) * 60000;
}

function makeSubReplies(rnd, count, now) {
  const used = new Set(), out = [];
  for (let i = 0; i < count; i++) {
    const t = SUB_REPLY_TEXTS[Math.floor(rnd() * SUB_REPLY_TEXTS.length)];
    if (used.has(t)) continue;
    used.add(t);
    const n = NET_NAMES[Math.floor(rnd() * NET_NAMES.length)];
    out.push({id: `s_${Math.floor(rnd() * 1e9).toString(36)}_${i}`, name: n, text: t, likes: Math.floor(rnd() * 18), ip: ipForName(n), at: now - Math.floor(rnd() * 72) * 3600000});
  }
  return out;
}

export function localCommentsFor(post, pool = [], {count = 9, salt = 0} = {}) {
  const rnd = seededRandom(hash32(`${post.id}:local2:${salt}`));
  const usedText = new Set(), usedName = new Set();
  const comments = [];
  const imgPool = guessSimilarImages(post, pool);
  const kws = extractClothingWords(post);
  const photoCount = count >= 6 && imgPool.length ? (rnd() > 0.35 ? 3 : 2) : (imgPool.length ? 1 : 0);
  const photoSlots = new Set();
  let guard = 0;
  while (photoSlots.size < photoCount && guard++ < 40) {
    // 带图评论错落分布在中间位置，不扎堆在第一屏
    photoSlots.add(1 + Math.floor(rnd() * Math.max(1, count - 2)));
  }
  const textCandidates = [];
  for (const kw of kws.slice(0, 3)) textCandidates.push(keywordComment(kw, rnd));
  for (let i = 0; i < LOCAL_COMMENT_TEXTS.length; i++) textCandidates.push(LOCAL_COMMENT_TEXTS[Math.floor(rnd() * LOCAL_COMMENT_TEXTS.length)]);

  let imgCursor = Math.floor(rnd() * Math.max(1, imgPool.length));
  for (let i = 0; i < count; i++) {
    const isPhoto = photoSlots.has(i);
    const text = isPhoto
      ? PHOTO_COMMENTS[Math.floor(rnd() * PHOTO_COMMENTS.length)]
      : (textCandidates.find(t => !usedText.has(t)) || LOCAL_COMMENT_TEXTS[i % LOCAL_COMMENT_TEXTS.length]);
    usedText.add(text);

    let name = '';
    for (let k = 0; k < NET_NAMES.length * 2 && !name; k++) {
      const n = NET_NAMES[Math.floor(rnd() * NET_NAMES.length)];
      if (!usedName.has(n)) name = n;
    }
    usedName.add(name || `热心网友${i + 1}`);
    name = name || `热心网友${i + 1}`;

    const hasPhoto = isPhoto && imgPool.length > 0;
    const photos = [];
    if (hasPhoto) {
      photos.push(imgPool[imgCursor++ % imgPool.length]);
      if (imgPool.length > 4 && rnd() > 0.72) photos.push(imgPool[imgCursor++ % imgPool.length]);
    }
    // 小红书热评排序：前排点赞较高，靠后大部分 0~40，固定有 1~2 条 0 赞（0 时不显示数字）
    const likes = i === 0 ? 260 + Math.floor(rnd() * 900)
      : i < 3 ? 45 + Math.floor(rnd() * 220)
      : (i === 4 || i === 7 || rnd() < 0.22) ? 0 : Math.floor(rnd() * rnd() * 95);
    const replies = (i < 4 && rnd() > 0.42) ? makeSubReplies(rnd, 1 + Math.floor(rnd() * 2), Date.now()) : [];
    comments.push({
      id: `c${salt}_${i}_${hash32(name + text).toString(36)}`,
      name, text, likes, photos, replies,
      ip: ipForName(name),
      at: recentCommentTime(rnd, i, count),
    });
  }
  return comments;
}

export function buildCommentPrompt(post) {
  const system = '你是小红书穿搭笔记评论区里的真实网友，写口语化、有生活气、长短不一的评论。只输出一个 JSON 数组，不要任何解释或 markdown 代码块。';
  const prompt = [
    `这是一篇穿搭笔记（平台：${post.platform || '小红书'}）。`,
    `标题：${post.title}`,
    `简介：${String(post.desc || '').slice(0, 180)}`,
    `标签：${(post.tags || []).join('、')}`,
    '请写 12 条评论，格式为 JSON 数组，每项：{"name":"日常网名（2~10字，像普通网友，不要都带穿搭二字）","text":"评论内容（6~38字，自然口语）","likes":整数,"photo":布尔值,"replies":["楼中楼短回复（可选）"]}。',
    '要求：1. 恰好 2 条 photo 设为 true，这 2 条 text 用「分享类似搭配参考图给姐妹们看」的口吻（如“放个同风格参考，这样配也好看”），不要谎称是自己的上身实拍；2. 其余 10 条围绕标题里的具体单品/风格提问或感叹（求链接、问尺码材质、小个子微胖、黄皮显白、搭配鞋子包包、收藏打卡等），不要重复；3. likes 大多数在 0~40（部分可为 0），个别热门在 150~800；4. 挑 3 条加上 1~2 条简短的楼中楼回复。',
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
  const rnd = seededRandom(hash32(`${post.id}:ai:${salt}`));
  const clean = [];
  for (const item of arr.slice(0, 14)) {
    const body = String(item?.text || '').replace(/\s+/g, ' ').trim().slice(0, 90);
    if (!body) continue;
    const name = String(item?.name || '热心网友').trim().slice(0, 14) || '热心网友';
    const rawSubs = Array.isArray(item?.replies) ? item.replies : [];
    const replies = [];
    rawSubs.slice(0, 3).forEach((r, ri) => {
      const rt = String(typeof r === 'string' ? r : r?.text || '').trim().slice(0, 60);
      if (!rt) return;
      const rn = String(typeof r === 'object' && r?.name ? r.name : NET_NAMES[(hash32(name + ri) + ri) % NET_NAMES.length]).slice(0, 14);
      replies.push({id: `airs_${salt}_${clean.length}_${ri}`, name: rn, text: rt, likes: Math.floor(rnd() * 12), ip: ipForName(rn), at: recentCommentTime(rnd, clean.length, 12)});
    });
    clean.push({
      id: `ai${salt}_${clean.length}`, name, text: body, replies,
      likes: Math.max(0, Math.min(9999, Math.round(Number(item?.likes) || 0))),
      ip: ipForName(name), at: recentCommentTime(rnd, clean.length, 12),
      wantPhoto: item?.photo === true, photos: [],
    });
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
    has('泳衣', '泳装', '比基尼', '情趣', '睡衣', '家居服', '内衣', '文胸', '丝袜', '袜子', '塑身', '收腹', '束腰', 'cos服', 'Cos服', 'cosplay', 'Cosplay', '二次元', '角色扮演', '女仆装', '兔女郎') ? '功能性' :
    has('古风', '古装', '汉服', '马面裙', '齐胸', '襦裙', '褙子', '仙侠') ? '古风' :
    has('新中式', '盘扣', '旗袍', '茶服', '新国风') ? '新中式' :
    has('纯欲', '清纯', '初恋', '白开水') ? '纯欲' :
    has('性感', '御姐', '深V', '深v', '低胸', '露背', '包臀', '开叉') ? '性感' :
    has('辣妹', '甜辣', '酷辣', '吊带', '紧身', '抹胸', 'Y2K', 'y2k', '亚文化', '朋克', '哥特', '暗黑') ? '辣妹' :
    has('通勤', '上班', '职场', '西装', '职业', 'ol风') ? '通勤' :
    has('温柔', '优雅', '法式', '小香', '轻奢', '千金', '名媛', '淑女', '气质') ? '温柔' :
    has('运动', '休闲', '卫衣', '冲锋衣', '瑜伽', '防晒') ? '运动' :
    has('甜', '少女', '软妹', '粉粉嫩嫩', '可爱', '洛丽塔', 'lolita', 'JK', 'jk制服', '学院') ? '甜系' :
    has('简约', '极简', '基础款', '百搭', '韩系') ? '简约' : '';
  // 单品配饰（10 类）：发型、妆容、美甲、饰品、眼镜、帽子、鞋、包包、毛绒玩具、其他单品
  const accessory =
    has('包包', '斜挎包', '手提包', '托特包', '腋下包', '双肩包', '单肩包', '手提袋') ? '包包' :
    has('鞋子', '高跟鞋', '靴子', '长靴', '短靴', '马丁靴', '运动鞋', '小皮鞋', '玛丽珍', '乐福鞋', '凉鞋', '拖鞋', '帆布鞋', '板鞋', '雪地靴', '鞋') ? '鞋' :
    has('美甲', '指甲', '穿戴甲', '甲片', '甲油') ? '美甲' :
    has('眼镜', '墨镜', '太阳镜', '平光镜', '眼镜链') ? '眼镜' :
    has('毛绒玩具', '玩偶', '公仔', '毛绒挂件', '毛绒玩偶') ? '毛绒玩具' :
    has('帽子', '贝雷帽', '棒球帽', '毛线帽', '渔夫帽', '鸭舌帽', '针织帽') ? '帽子' :
    has('项链', '耳环', '耳饰', '耳钉', '首饰', '手链', '手镯', '戒指', '发夹', '发箍', '发饰', '胸针', '头饰', '配饰') ? '饰品' :
    has('发型', '卷发', '发色', '编发', '盘发', '马尾', '波波头') ? '发型' :
    has('妆容', '口红', '眼影', '唇釉', '腮红', '粉底', '美瞳') ? '妆容' :
    has('香水', '围巾', '丝巾', '手套', '雨伞', '披肩', '钥匙扣') ? '其他单品' : '';
  if (accessory && catKeys.includes(accessory)) return {cat: accessory, isStyle: false, sub: guessAccessorySub(s, accessory)};
  if (styleMatch && catKeys.includes(styleMatch)) return {cat: styleMatch, isStyle: true};
  const firstStyle = catKeys.find(k => styleOrder.includes(k)) || catKeys[0] || '简约';
  return {cat: firstStyle, isStyle: true};
}

// 单品配饰的细分（和 ui/wardrobe.js 的 WD_ACCESSORY_SUBS 一一对应）：按名字/描述猜细分，猜不出给空串（衣柜里算「其他××」）。
const SUB_RULES = Object.freeze({
  发型: [
    [['双马尾', '双辫', '双丸子', '双麻花'], '双马尾'],
    [['高马尾', '低马尾', '马尾'], '单马尾'],
    [['丸子头', '盘发', '发髻', '盘起来'], '盘发'],
    [['麻花辫', '拳击辫', '编发', '鱼骨辫', '蜈蚣辫'], '编发'],
    [['长卷', '大波浪', '卷发', '羊毛卷', '蛋卷', '水波纹', '披肩卷'], '长卷发'],
    [['短发', '波波头', '齐耳', '齐脖', '一刀切', '超短发'], '短发'],
    [['长直发', '黑长直', '长直', '披肩发', '中长发', '直发', '长发'], '长直发'],
  ],
  妆容: [
    [['泪妆', '战损', '动物', '舞台', '小丑', '特效', '恶女', '病娇', '吸血鬼', '猫系', '狐系'], '特殊妆'],
    [['古风', '古装', '汉服', '国风', '唐风'], '古风妆'],
    [['港风', '复古', '红唇', '民国'], '复古港风妆'],
    [['通勤', '职场', '知性', 'ol', 'OL', '上班'], '通勤妆'],
    [['御姐', '浓妆', '欧美', '烟熏', '冷艳', '高冷'], '御姐浓妆'],
    [['纯欲', '水光', '清透', '初恋', '伪素颜'], '纯欲水光妆'],
    [['甜系', '少女', '蜜桃', '粉嫩', '桃气', '果汁', '元气', '可爱'], '甜系少女妆'],
    [['日常', '淡妆', '裸妆', '自然', '素颜'], '日常淡妆'],
  ],
  美甲: [
    [['超长', '加长', '超长甲'], '超长款'],
    [['长款', '长甲', '长尖', '尖形', '梯形', '延长甲', '长美甲'], '长款'],
    [['中长', '中款', '杏仁', '椭圆形甲'], '中长款'],
    [['短款', '短甲', '方圆甲', '短方圆', '可爱短'], '短款'],
  ],
  饰品: [
    [['项链', '颈链', '锁骨链', '吊坠'], '项链'],
    [['耳环', '耳钉', '耳饰', '耳夹', '耳坠'], '耳饰'],
    [['戒指', '指环'], '戒指'],
    [['手链', '手镯', '脚链'], '手链/手镯'],
    [['发夹', '发箍', '发带', '发簪', '发圈', '头绳', '发绳', '蝴蝶结'], '发饰'],
    [['胸针', '领针', '胸花'], '胸针/领针'],
    [['皇冠', '头纱', '发冠', '王冠', '头冠', '发饰冠'], '皇冠/头纱'],
  ],
  眼镜: [
    [['眼镜链', '挂链'], '眼镜链'],
    [['墨镜', '太阳镜', '遮阳镜'], '墨镜'],
    [['平光', '装饰镜'], '平光镜'],
    [['无框'], '无框'],
    [['半框'], '半框'],
    [['粗框', '黑框'], '粗框'],
    [['方框', '方形', '大方框'], '方框'],
    [['椭圆'], '椭圆框'],
    [['圆框', '圆形'], '圆框'],
  ],
  帽子: [
    [['贝雷'], '贝雷帽'],
    [['棒球帽', '鸭舌帽'], '棒球帽/鸭舌帽'],
    [['渔夫帽'], '渔夫帽'],
    [['毛线帽', '针织帽', '冷帽'], '毛线帽/针织帽'],
    [['草帽', '遮阳帽', '空顶帽'], '草帽/遮阳帽'],
    [['礼帽', '爵士帽', '绅士帽'], '礼帽/爵士帽'],
  ],
  鞋: [
    [['高跟鞋', '细跟', '粗跟', '高跟'], '高跟鞋'],
    [['靴'], '靴子'],
    [['运动鞋', '板鞋', '帆布鞋', '球鞋', '老爹鞋', '跑鞋', '椰子'], '运动鞋/板鞋/帆布鞋'],
    [['乐福', '小皮鞋', '玛丽珍', '牛津鞋', '德比鞋'], '乐福鞋/小皮鞋/玛丽珍'],
    [['凉鞋', '拖鞋', '一字拖', '洞洞鞋', '穆勒', '凉拖'], '凉鞋/拖鞋'],
    [['平底', '单鞋', '芭蕾', '船鞋', '豆豆鞋'], '平底单鞋'],
  ],
  包包: [
    [['双肩', '背包'], '双肩包'],
    [['腋下'], '腋下包'],
    [['手拿', '晚宴', '信封', '宴会', '晚礼'], '手拿包/晚宴包'],
    [['斜挎', '单肩', '链条包', '小方包', '马鞍包'], '斜挎包/单肩包'],
    [['手提', '托特', '波士顿', '水桶包', '翅膀包'], '手提包/托特包'],
  ],
  毛绒玩具: [
    [['挂件', '挂饰', '包挂', '毛绒挂'], '毛绒挂件'],
    [['钥匙扣', '钥匙链'], '钥匙扣'],
    [['抱枕', '靠垫', '靠枕', '坐垫'], '抱枕/靠垫'],
    [['玩偶', '公仔', '小熊', '兔子', '毛绒娃娃', '娃娃'], '毛绒玩偶'],
  ],
  其他单品: [
    [['香水', '淡香', '香氛'], '香水'],
    [['围巾', '丝巾'], '围巾/丝巾'],
    [['披肩'], '披肩'],
    [['手套'], '手套'],
    [['雨伞', '雨具'], '雨伞'],
  ],
});
/** 按文字猜单品细分：top 给了就只在这个大类里猜（鞋→高跟鞋/靴子/…）；猜不出返回 ''。 */
export function guessAccessorySub(text, top = '') {
  const s = String(text || '');
  const groups = top ? (SUB_RULES[top] ? [[top, SUB_RULES[top]]] : []) : Object.entries(SUB_RULES);
  for (const [, rules] of groups) {
    for (const [words, label] of rules) if (words.some(w => s.includes(w))) return label;
  }
  return '';
}

// ---------- 服装店（小红书衣服图池 + 衣柜式货架） ----------
// 左边竖排分类：keywords 是该分类向小红书补货/上新轮换使用的搜索词。
export const STORE_CATEGORIES = Object.freeze([
  {id: 'all', name: '全部', channel: 'xhs', keywords: Object.freeze(['连衣裙 穿搭', '韩系穿搭', '小香风外套', '通勤穿搭', '甜妹穿搭', '新中式穿搭'])},
  {id: 'trend', name: '当季流行', special: true, channel: 'trend', keywords: Object.freeze(['巴恩风穿搭', '费尔岛毛衣', '红色毛衣穿搭', '羽绒服穿搭', '老钱风穿搭', '新年战袍穿搭'])},
  {id: 'taobao', name: '淘宝热店', special: true, channel: 'taobao', keywords: Object.freeze(['UR女装穿搭', 'ZARA穿搭', '优衣库穿搭', 'COS穿搭', 'MO&Co穿搭', '十三余汉服', '戎美女装', '南瓜谷穿搭', '大喜自制连衣裙', 'ASM ANNA穿搭', '伊芙丽穿搭', '太平鸟女装'])},
  {id: 'dress', name: '连衣裙', channel: 'xhs', keywords: Object.freeze(['连衣裙 穿搭', '气质连衣裙', '法式连衣裙', '显瘦连衣裙'])},
  {id: 'coat', name: '外套', channel: 'xhs', keywords: Object.freeze(['外套 穿搭', '小香风外套', '风衣穿搭', '大衣穿搭'])},
  {id: 'top', name: '上衣', channel: 'xhs', keywords: Object.freeze(['上衣 穿搭', 'T恤穿搭', '显瘦上衣'])},
  {id: 'knit', name: '毛衣针织', channel: 'xhs', keywords: Object.freeze(['毛衣 穿搭', '针织开衫', '软糯毛衣'])},
  {id: 'skirt', name: '半身裙', channel: 'xhs', keywords: Object.freeze(['半身裙 穿搭', '百褶裙穿搭', '半裙穿搭'])},
  {id: 'pants', name: '裤装', channel: 'xhs', keywords: Object.freeze(['裤子 穿搭', '牛仔裤穿搭', '阔腿裤穿搭'])},
  {id: 'suit', name: '套装', channel: 'xhs', keywords: Object.freeze(['套装 穿搭', '两件套穿搭', '懒人套装'])},
  {id: 'shirt', name: '衬衫', channel: 'xhs', keywords: Object.freeze(['衬衫 穿搭', '白衬衫穿搭'])},
  {id: 'hoodie', name: '卫衣', channel: 'xhs', keywords: Object.freeze(['卫衣 穿搭', '连帽卫衣'])},
  {id: 'chinese', name: '新中式', channel: 'xhs', keywords: Object.freeze(['新中式穿搭', '马面裙穿搭', '国风穿搭'])},
  {id: 'hanfu', name: '汉服', channel: 'xhs', keywords: Object.freeze(['汉服 穿搭', '汉服日常穿搭'])},
  {id: 'lolita', name: '洛丽塔', channel: 'xhs', keywords: Object.freeze(['lolita 穿搭', '洛丽塔裙子'])},
  {id: 'jk', name: 'JK制服', channel: 'xhs', keywords: Object.freeze(['jk制服 穿搭', 'jk日常穿搭'])},
  {id: 'style_korean', name: '韩系', channel: 'xhs', keywords: Object.freeze(['韩系穿搭', '韩系简约穿搭'])},
  {id: 'style_work', name: '通勤', channel: 'xhs', keywords: Object.freeze(['通勤穿搭', '职场穿搭'])},
  {id: 'style_sweet', name: '甜系少女', channel: 'xhs', keywords: Object.freeze(['甜妹穿搭', '少女感穿搭'])},
  {id: 'style_cool', name: '辣妹酷飒', channel: 'xhs', keywords: Object.freeze(['辣妹穿搭', '酷飒穿搭'])},
  {id: 'style_simple', name: '简约高级', channel: 'xhs', keywords: Object.freeze(['简约高级感穿搭', '极简穿搭'])},
]);

/** 按月份返回当季流行趋势关键词（跟着换季自动换，不再靠手动改词）。 */
export function storeTrendKeywords(month = new Date().getMonth() + 1) {
  const m = Number(month) || 1;
  if (m === 12 || m <= 2) {
    return ['新年战袍穿搭', '巴恩风穿搭', '费尔岛毛衣', '红色毛衣穿搭', '羽绒服穿搭', '羊绒大衣穿搭', '皮草穿搭', '老钱风穿搭', '过年穿搭', '冬季叠穿', '跨年穿搭', '格雷系穿搭'];
  }
  if (m >= 3 && m <= 5) {
    return ['春季穿搭', '风衣穿搭', '针织开衫穿搭', '碎花连衣裙', '西装外套穿搭', '小香风穿搭', '牛仔外套穿搭', 'CleanFit穿搭', '芭蕾风穿搭', '新中式春装', '浅春系穿搭', '衬衫穿搭'];
  }
  if (m >= 6 && m <= 8) {
    return ['夏季连衣裙', '多巴胺穿搭', '防晒衣穿搭', '辣妹吊带穿搭', '度假风穿搭', '法式茶歇裙', '显瘦短袖穿搭', '老钱风穿搭', 'CleanFit穿搭', '半身裙夏穿搭', '小个子夏季穿搭', '通勤夏季穿搭'];
  }
  return ['美拉德穿搭', '巴恩风穿搭', '风衣穿搭', '皮衣穿搭', '卫衣穿搭', '毛衣开衫穿搭', '西装穿搭', '老钱风穿搭', '费尔岛毛衣', '通勤秋季穿搭', '针织裙穿搭', '国庆出游穿搭'];
}

export function itemChannels(it) {
  return Array.isArray(it?.channels) && it.channels.length ? it.channels : ['xhs'];
}

export function itemMatchesCat(it, cid) {
  if (!it) return false;
  if (!cid || cid === 'all') return true;
  if (cid === 'trend') return itemChannels(it).includes('trend');
  if (cid === 'taobao') return itemChannels(it).includes('taobao') || Boolean(it.shop);
  return Array.isArray(it.cats) && it.cats.includes(cid);
}

export function storeCategory(catId) {
  return STORE_CATEGORIES.find(c => c.id === catId) || STORE_CATEGORIES[0];
}

// ================= 服装店三级分类：季节 → 风格 → 部位 =================
export const STORE_SEASONS = Object.freeze([
  {id: 'all', name: '全部'},
  {id: 'spring', name: '春'},
  {id: 'summer', name: '夏'},
  {id: 'autumn', name: '秋'},
  {id: 'winter', name: '冬'},
]);

export const STORE_STYLES = Object.freeze([
  {id: 'all', name: '全部风格'},
  {id: 'pure', name: '纯欲'},
  {id: 'sexy', name: '性感'},
  {id: 'hot', name: '辣妹'},
  {id: 'sweet', name: '甜系'},
  {id: 'gentle', name: '温柔'},
  {id: 'minimal', name: '简约'},
  {id: 'work', name: '通勤'},
  {id: 'gufeng', name: '古风'},
  {id: 'chinese', name: '新中式'},
  {id: 'sport', name: '运动'},
  {id: 'functional', name: '功能性'},
]);

export const STORE_PARTS = Object.freeze([
  {id: 'all', name: '全部'},
  {id: 'top', name: '上衣'},
  {id: 'skirt', name: '裙子'},
  {id: 'pants', name: '长裤'},
  {id: 'shorts', name: '短裤'},
  {id: 'suit', name: '套装'},
]);

// 功能性风格的专属部位（选了「功能性」风格时，部位行换成这几类）
export const STORE_FUNCTIONAL_PARTS = Object.freeze([
  {id: 'swim', name: '泳装'},
  {id: 'lingerie', name: '情趣内衣'},
  {id: 'sleepwear', name: '睡衣家居'},
  {id: 'underwear', name: '内衣'},
  {id: 'socks', name: '袜子'},
  {id: 'shapewear', name: '塑身衣'},
  {id: 'cos', name: 'Cos服'},
]);

/** 某个风格对应的部位选项：功能性用专属部位，其它风格用 上衣/裙子/长裤/短裤/套装。 */
export function storePartsForStyle(styleId) {
  return styleId === 'functional' ? STORE_FUNCTIONAL_PARTS : STORE_PARTS;
}

export function currentSeasonId(month = new Date().getMonth() + 1) {
  const m = Number(month) || 1;
  if (m === 12 || m <= 2) return 'winter';
  if (m >= 3 && m <= 5) return 'spring';
  if (m >= 6 && m <= 8) return 'summer';
  return 'autumn';
}

const TIER_STYLE_RULES = Object.freeze([
  {id: 'functional', re: /泳衣|泳装|泳裤|比基尼|连体泳|分体泳|情趣|睡衣|睡裙|睡袍|旗袍睡衣|家居服|家居套装|晨袍|浴袍|内衣|文胸|胸罩|bra|聚拢|丝袜|连裤袜|长筒袜|中筒袜|短袜|船袜|袜子|袜套|光腿神器|塑身|收腹|束腰|束身|瘦身衣|塑形衣|cosplay|cos服|cos装|c服|二次元|角色扮演|女仆|兔女郎|魔法少女|巫女服/i},
  {id: 'pure', re: /纯欲|清纯|初恋|白开水|无辜|奶油风|幼态|水光|伪素颜|初恋感/},
  {id: 'sexy', re: /性感|妩媚|御姐|成熟风|深v|低胸|露背|露脐|露腰|包臀|鱼尾裙|一字肩|透纱|透视|高开叉|开叉裙|V领修身/},
  {id: 'hot', re: /辣妹|甜辣|酷辣|辣妹风|吊带|背心|抹胸|挂脖|紧身|短款|crop|露肩|露胃|热裤|超短|y2k|亚文化|朋克|哥特|暗黑/i},
  {id: 'sweet', re: /甜美|甜妹|甜系|少女|可爱|软妹|洛丽塔|lolita|蝴蝶结|蕾丝|蛋糕裙|蓬蓬|粉色|奶黄|碎花|兔耳|兔子|小熊|樱桃|jk制服|jk日常|背带裙|泡泡袖|娃娃领|芭蕾风|公主|草莓|马卡龙|多巴胺|学院|格纹|格子/i},
  {id: 'gentle', re: /温柔|淑女|气质|优雅|知性|文艺|森系|法式|小香|千金|名媛|贵气|轻奢|温婉|皮草|毛毛|毛领|斗篷|缎面|真丝|醋酸|珍珠|高级感/},
  {id: 'minimal', re: /简约|极简|基础款|百搭|纯色|性冷淡|cleanfit|冷淡风|盐系|老钱|ins风|小众设计|无印|慵懒|松弛/i},
  {id: 'work', re: /通勤|职场|上班|职业|ol风|西装|衬衣|衬衫|干练|面试|正装/i},
  {id: 'gufeng', re: /古风|古装|汉服|汉元素|马面裙|马面|唐装|宋制|明制|齐胸|襦裙|褙子|曲裾|道袍|战国袍|仙侠|古典/},
  {id: 'chinese', re: /新中式|新国风|盘扣|立领|旗袍|茶服|香云纱|禅意|中式|改良国风/},
  {id: 'sport', re: /运动|瑜伽|健身|跑步|速干|冲锋衣|棒球服|卫衣|帽衫|卫裤|运动裤|休闲裤|鲨鱼裤|户外|球服|骑行|登山|滑雪|防晒衣|防晒/},
]);

const TIER_OLD_CAT_MAP = Object.freeze({
  dress: {part: 'skirt'}, coat: {part: 'top'}, top: {part: 'top'}, knit: {part: 'top'}, skirt: {part: 'skirt'},
  pants: {part: 'pants'}, shorts: {part: 'shorts'}, suit: {part: 'suit'}, shirt: {part: 'top'}, hoodie: {part: 'top'},
  chinese: {style: 'chinese'}, hanfu: {style: 'gufeng'}, jk: {style: 'sweet'}, lolita: {style: 'sweet'},
  style_korean: {style: 'minimal'}, style_work: {style: 'work'}, style_sweet: {style: 'sweet'},
  style_cool: {style: 'hot'}, style_simple: {style: 'minimal'},
  spicy: {style: 'hot'}, sweet: {style: 'sweet'}, cool: {style: 'hot'}, chic: {style: 'gentle'}, korean: {style: 'minimal'},
});

const TIER_SHOP_HINTS = Object.freeze([
  {re: /龙牙童/, styles: ['pure', 'hot'], prefer: 'pure'},
  {re: /vock/i, styles: ['gentle', 'sweet'], prefer: 'gentle'},
  {re: /pinksavior/i, styles: ['sweet', 'hot', 'pure'], prefer: 'sweet'},
  {re: /mamc/i, styles: ['hot', 'sexy'], prefer: 'hot'},
  {re: /^ur$|ur官方旗舰店|ur\s/i, styles: ['work', 'minimal'], prefer: 'work'},
  {re: /得体社|malymoon|污污污山|三分妄想/i, styles: ['functional'], prefer: 'functional'},
  {re: /021ope|021 ope/i, styles: ['pure', 'hot'], prefer: 'pure'},
  {re: /血液供给|blood\s*supply/i, styles: ['hot'], prefer: 'hot'},
  {re: /sagidolls|少女斗志/i, styles: ['hot'], prefer: 'hot'},
  {re: /丸兔|one\s*two/i, styles: ['pure'], prefer: 'pure'},
  {re: /zhuchongyun|朱崇恽/i, styles: ['chinese'], prefer: 'chinese'},
  {re: /lefame|拉飞姆/i, styles: ['gentle'], prefer: 'gentle'},
  {re: /misscocoon|可可尼/i, styles: ['gentle'], prefer: 'gentle'},
  {re: /绫\s*(linger|丝滑)|涞觅|shirohato|白鳩|renmei\s*luziye|bololi/i, styles: ['functional'], prefer: 'functional'},
]);

// 功能性专属店铺：这些店的货不管标题写没写关键词，都归「功能性」并按店铺给对应部位
// （比如 shirohato 的内衣标题只写「吊带背心蕾丝」、Renmei 的情趣胸衣标题只写「蕾丝挂脖连体衣」，靠标题认不出）
const FUNC_SHOP_RULES = Object.freeze([
  {re: /绫\s*linger|绫\s*丝滑|涞觅/i, part: 'socks'},
  {re: /shirohato|白鳩/i, part: 'underwear'},
  {re: /renmei\s*luziye|bololi/i, part: 'lingerie'},
  {re: /得体社|malymoon|污污污山|三分妄想/i, part: 'cos'},
]);

const _tierMetaCache = new WeakMap();

export function storeItemTierMeta(it) {
  if (!it || typeof it !== 'object') return {seasons: [], styles: [], parts: []};
  const shop = String(it.shop || '');
  const sig = `${it.title || ''}|${it.desc || ''}|${shop}|${(it.cats || []).join(',')}|${(it.seasons || []).join(',')}|${(it.styles || []).join(',')}`;
  const hit = _tierMetaCache.get(it);
  if (hit && hit.sig === sig) return hit.val;

  const t = `${it.title || ''} ${it.desc || ''} ${(it.cats || []).map(c => TIER_OLD_CAT_MAP[c]?.part || '').join(' ')}`.toLowerCase();
  const cats = Array.isArray(it.cats) ? it.cats : [];
  const has = re => re.test(t);
  const funcShop = FUNC_SHOP_RULES.find(r => r.re.test(shop)) || null;

  // ---- 部位（功能性单独一套：泳装 / 情趣内衣 / 睡衣家居 / 内衣 / 袜子 / 塑身衣 / Cos服；其余走 上衣 / 裙子 / 长裤 / 短裤 / 套装）----
  const parts = [];
  const pushP = id => { if (!parts.includes(id)) parts.push(id); };
  const cosHit = has(/cosplay|cos服|cos装|cos女|c服|二次元|角色扮演|女仆|兔女郎|魔法少女|巫女服|同人/i) || /(^|[^a-z])cos([^a-z]|$)/i.test(t);
  if (cosHit) pushP('cos');
  const ling = has(/情趣/);
  if (has(/泳衣|泳装|泳裤|比基尼|连体泳|分体泳|温泉|沙滩裙|罩衫泳/)) pushP('swim');
  if (ling) pushP('lingerie');
  if (has(/睡衣|睡裙|睡袍|家居服|家居套装|晨袍|浴袍/)) pushP('sleepwear');
  if (!ling && has(/塑身|收腹|束腰|束身|瘦身衣|塑形衣|提臀|收胯/)) pushP('shapewear');
  if (!ling && has(/内衣|文胸|胸罩|bra|胸垫|聚拢/i)) pushP('underwear');
  if (!ling && has(/丝袜|连裤袜|长筒袜|中筒袜|短袜|船袜|袜子|袜套|光腿神器/)) pushP('socks');
  if (!parts.length && funcShop) pushP(funcShop.part);
  const functionalHit = parts.length > 0;

  const isSuit = has(/套装|两件套|三件套|四件套|件套/);
  const shortsHit = has(/短裤|热裤|五分裤|四分裤|三分裤|超短裤|骑行裤|沙滩裤|运动短裤/);
  const pantsHit = has(/长裤|阔腿裤|直筒裤|牛仔裤|休闲裤|运动裤|卫裤|西裤|西装裤|工装裤|鲨鱼裤|打底裤|微喇裤|喇叭裤|拖地裤|皮裤|灯笼裤|纸袋裤|铅笔裤|烟管裤|背带裤|连体裤|裤装|裤子/) || (/裤/.test(t) && !shortsHit && !/裤裙|裙裤|内裤|打底裤袜|安全裤|裤袜/.test(t));
  const skirtHit = has(/半身裙|半裙|短裙|百褶裙|a字裙|伞裙|包臀裙|鱼尾裙|纱裙|长裙|裙装|开叉裙|牛仔裙/);
  const dressHit = has(/连衣裙|连身裙|吊带裙|抹胸裙|背心裙|公主裙|茶歇裙|针织裙|毛衣裙|卫衣裙|衬衫裙|旗袍|礼服|婚纱/) || (!skirtHit && !isSuit && has(/裙子|裙子女|裙/));
  if (!functionalHit) {
    if (isSuit) pushP('suit');
    else {
      if (skirtHit || dressHit) pushP('skirt');
      if (shortsHit) pushP('shorts'); else if (pantsHit) pushP('pants');
      // 剩下的（T恤、衬衫、毛衣、卫衣、外套、吊带、背心……）都算「上衣」；已经是裙子/裤子就不要再加一件上衣
      if (!dressHit && !skirtHit && !shortsHit && !pantsHit) pushP('top');
    }
  }
  for (const c of cats) { const p = TIER_OLD_CAT_MAP[c]?.part; if (p) pushP(p); }
  if (!parts.length) pushP('top');

  // ---- 风格 ----
  const styles = [];
  const pushS = id => { if (id && !styles.includes(id)) styles.push(id); };
  if (Array.isArray(it.styles)) for (const s of it.styles) pushS(s);
  for (const r of TIER_STYLE_RULES) if (r.re.test(t)) pushS(r.id);
  for (const c of cats) { const s = TIER_OLD_CAT_MAP[c]?.style; if (s) pushS(s); }
  const shopHint = TIER_SHOP_HINTS.find(h => h.re.test(shop) || h.re.test(String(it.title || '')));
  // 吊带/V领/短款修身等常见辣妹词补充
  if (/吊带|v领|短款|修身|显瘦包臀/.test(t) && !styles.includes('hot') && shop && shopHint?.prefer === 'hot') pushS('hot');
  if (shopHint) {
    for (const s of shopHint.styles) {
      // 店铺风格作为补充，但不硬塞冲突风格
      if (!styles.length || (shopHint.prefer === 'gentle' && (s === 'gentle' || s === 'sweet'))) pushS(s);
    }
  }
  if (funcShop) pushS('functional');
  if (!styles.length) pushS(shopHint ? shopHint.prefer : 'minimal');

  // ---- 季节 ----
  const seasons = [];
  const pushSe = id => { if (!seasons.includes(id)) seasons.push(id); };
  if (Array.isArray(it.seasons)) for (const s of it.seasons) pushSe(s);
  const heavyWinter = has(/羽绒服|棉服|棉衣|派克服|皮草|貂|加绒|加厚|保暖|摇粒绒|羊羔毛|羊羔绒|夹棉|冬日|冬季|冬天|秋冬加绒/);
  const midWarm = has(/大衣|毛呢|呢子|呢外套|呢大衣|双面呢|风衣|毛衣|针织|开衫|卫衣|西装|皮衣|夹克|长袖|斗篷/);
  const summerCool = has(/短袖|吊带|抹胸|背心|无袖|露肩|一字肩|露背|挂脖|雪纺|冰丝|薄款|夏季|夏天|夏日|夏装|防晒衣|清凉|t恤/);
  const explicitSpring = has(/春季|春日|早春|初春|春装/);
  const explicitAutumn = has(/秋季|秋日|秋天|初秋|深秋|秋装|美拉德|秋冬/);
  const explicitSummer = has(/夏季|夏天|夏日|夏装/);
  if (explicitSpring) pushSe('spring');
  if (explicitAutumn) pushSe('autumn');
  if (explicitSummer) pushSe('summer');
  if (has(/冬季|冬日|冬天|冬装/)) pushSe('winter');
  if (parts.includes('swim')) pushSe('summer');
  if (parts.includes('sleepwear')) { pushSe('autumn'); pushSe('spring'); }

  if (!seasons.length || seasons.length > 1 || (seasons.length === 1 && seasons[0] === 'summer')) {
    if (heavyWinter) {
      pushSe('winter');
      if (!has(/加绒|羽绒服|棉服|派克服|皮草/)) pushSe('autumn');
    } else if (explicitSummer || (summerCool && !has(/毛衣|针织|开衫|卫衣|长袖|外套|大衣|风衣/))) {
      pushSe('summer');
      if (has(/吊带裙|连衣裙|薄款开衫/)) { pushSe('spring'); pushSe('autumn'); }
    } else if (midWarm) {
      pushSe('autumn'); pushSe('spring');
      if (has(/加厚|厚款|冬/)) pushSe('winter');
      if (has(/防晒|空调衫/)) pushSe('summer');
    } else if (dressHit || skirtHit) {
      pushSe('spring'); pushSe('summer'); pushSe('autumn');
    } else {
      pushSe('spring'); pushSe('autumn');
      if (parts.includes('pants') || parts.includes('top')) pushSe('summer');
    }
  }
  if (!seasons.length) pushSe(currentSeasonId());

  const val = {seasons, styles, parts};
  _tierMetaCache.set(it, {sig, val});
  return val;
}

export const STORE_SHOP_NONE = '__none__';

/** 商品所属店铺：淘宝/品牌店直接写 `shop`；没有的（小红书穿搭笔记）返回空串。 */
export function storeShopOf(it) {
  return String(it?.shop || '').trim();
}

/** 店铺筛选：all = 不限；STORE_SHOP_NONE = 只看没有标店铺的；其余按店铺名精确匹配。 */
export function itemMatchesShop(it, shop = 'all') {
  if (!shop || shop === 'all') return true;
  const s = storeShopOf(it);
  return shop === STORE_SHOP_NONE ? !s : s === shop;
}

export function itemMatchesTier(it, {season = 'all', style = 'all', part = 'all', shop = 'all'} = {}) {
  if (!it) return false;
  if ((shop && shop !== 'all') && !itemMatchesShop(it, shop)) return false;
  if ((season && season !== 'all') || (style && style !== 'all') || (part && part !== 'all')) {
    const m = storeItemTierMeta(it);
    if (season && season !== 'all' && !m.seasons.includes(season)) return false;
    if (style && style !== 'all' && !m.styles.includes(style)) return false;
    if (part && part !== 'all' && !m.parts.includes(part)) return false;
  }
  return true;
}

export function storeTierLabels({season = 'all', style = 'all', part = 'all', shop = 'all'} = {}) {
  const s = STORE_SEASONS.find(x => x.id === season);
  const st = STORE_STYLES.find(x => x.id === style);
  const p = [...STORE_PARTS, ...STORE_FUNCTIONAL_PARTS].find(x => x.id === part);
  return [
    shop && shop !== 'all' ? (shop === STORE_SHOP_NONE ? '未标店铺' : String(shop)) : '',
    season && season !== 'all' && s ? s.name : '',
    style && style !== 'all' && st ? st.name : '',
    part && part !== 'all' && p ? p.name : '',
  ].filter(Boolean);
}

/** 确定性洗牌：换一批时换 seed 就能重排，不影响分类内数据。 */
export function seededShuffle(list, seed = 1) {
  const arr = [...list];
  let s = (Number(seed) || 1) >>> 0;
  const rand = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
