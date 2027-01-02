// 衣柜 v4.9.52 — 「衣柜库 + 每人独立衣柜」：全部衣服存在衣柜库；「我」和每个角色各有一个衣柜（默认空），
// 从衣柜库挑选加入，或让 AI 按角色设定从库里每种风格挑 5–10 件；正文写到谁穿什么，优先从 TA 的衣柜里出。
// 极简衣橱格 + 右下角「正在穿」圆形悬浮球 + 可自定义排序的大类栏；双向正文同步。
// 分类与服装店用同一套逻辑：风格 11 类存 collections，部位（普通 5 类 / 功能性 7 类）存 category，季节按名字/描述自动认；单品配饰 10 类存 category。
// 顶部「衣柜｜购物」与服装店合并成同一个入口（见 wardrobe-shell.js）；老分类名读取时自动换算，旧衣服不用批量改。
import {createView, esc, field, input, select, textArea, avatar, menu} from './common.js';
import {icon} from './icons.js';
import {thumbBlob, previewBlob} from './thumbs.js';
import {pickReplacement} from './replacement-album.js';
import {openImageViewer} from '../image-viewer.js';
import {genderOf} from '../core/draw.js';
import {SHARED_OWNER, WARDROBE_RECOGNITION_BATCH, WARDROBE_RECOGNITION_MAX, WARDROBE_PHOTO_MAX, WARDROBE_LIMITS, ownerKey, ownerName, wardrobePhotos, validClothingTags} from '../core/wardrobe.js';
import {sharedWardrobeMenu} from './wardrobe-manage.js';
import {STORE_SEASONS, STORE_STYLES, STORE_PARTS, STORE_FUNCTIONAL_PARTS, storeItemTierMeta, currentSeasonId, guessAccessorySub, guessWardrobePin} from '../core/inspiration.js?v=4.9.68';

// 和服装店同一套分类（core/inspiration.js）：风格 11 类、部位（普通 5 类 / 功能性专属 7 类）、季节 4 档。
export const WD_STYLE_ORDER = Object.freeze(STORE_STYLES.filter(x => x.id !== 'all').map(x => x.name));
export const WD_PART_ORDER = Object.freeze(STORE_PARTS.filter(x => x.id !== 'all').map(x => x.name));
export const WD_FUNCTIONAL_PARTS = Object.freeze(STORE_FUNCTIONAL_PARTS.map(x => x.name));
export const WD_FUNCTIONAL_STYLE = '功能性';
export const WD_SEASONS = Object.freeze(STORE_SEASONS.filter(x => x.id !== 'all').map(x => ({id: x.id, name: x.name})));
// 单品配饰（不按风格分，按品类进「单品配饰」一组；内衣归到「功能性」风格的部位「内衣」）。
export const WD_ACCESSORY_ORDER = Object.freeze(['发型', '妆容', '美甲', '饰品', '眼镜', '帽子', '鞋', '包包', '毛绒玩具', '其他单品']);
/** 单品的细分（二层）：每个大类固定一排，最后一个是「其他 ××」兜底（没选细分 / 旧衣服都算这里）。 */
export const WD_ACCESSORY_SUBS = Object.freeze({
  发型: Object.freeze(['长直发', '长卷发', '短发', '单马尾', '双马尾', '盘发', '编发', '其他发型']),
  妆容: Object.freeze(['日常淡妆', '甜系少女妆', '纯欲水光妆', '御姐浓妆', '通勤妆', '古风妆', '复古港风妆', '特殊妆', '其他妆容']),
  美甲: Object.freeze(['短款', '中长款', '长款', '超长款', '其他美甲']),
  饰品: Object.freeze(['项链', '耳饰', '戒指', '手链/手镯', '发饰', '胸针/领针', '皇冠/头纱', '其他饰品']),
  眼镜: Object.freeze(['墨镜', '平光镜', '圆框', '椭圆框', '方框', '粗框', '半框', '无框', '眼镜链', '其他眼镜']),
  帽子: Object.freeze(['贝雷帽', '棒球帽/鸭舌帽', '渔夫帽', '毛线帽/针织帽', '草帽/遮阳帽', '礼帽/爵士帽', '其他帽子']),
  鞋: Object.freeze(['高跟鞋', '平底单鞋', '靴子', '运动鞋/板鞋/帆布鞋', '乐福鞋/小皮鞋/玛丽珍', '凉鞋/拖鞋', '其他鞋']),
  包包: Object.freeze(['斜挎包/单肩包', '手提包/托特包', '腋下包', '双肩包', '手拿包/晚宴包', '其他包包']),
  毛绒玩具: Object.freeze(['毛绒玩偶', '毛绒挂件', '钥匙扣', '抱枕/靠垫', '其他玩具']),
  其他单品: Object.freeze(['香水', '围巾/丝巾', '披肩', '手套', '雨伞', '其他']),
});
export const wdIsAccessoryCat = key => Object.prototype.hasOwnProperty.call(WD_ACCESSORY_SUBS, key);

// ---------- 自定义二级标签（v4.9.60）----------
// 每个大类自己的一排二级标签：风格大类 → 部位（上衣/裙子…），单品大类 → 细分（项链/耳饰…）。
// 在「管理分类与排序」里可加、可删、可拖动排序；改过的存 localStorage（只存改过的那些大类），没改过的用上面的默认表。
const SUBS_KEY = 'sttts-wardrobe-subs-v2';
const ACC_ORDER_KEY = 'sttts-wardrobe-acc-order';
let subsCustom = null;
function loadSubsCustom() {
  if (subsCustom) return subsCustom;
  try {
    const raw = JSON.parse(localStorage.getItem(SUBS_KEY) || '{}');
    subsCustom = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  } catch { subsCustom = {}; }
  return subsCustom;
}
/** 某个大类当前的二级标签列表（自定义优先，否则用默认）。 */
export function subOptionsFor(top) {
  const custom = loadSubsCustom()[top];
  if (Array.isArray(custom) && custom.length) return custom.filter(x => typeof x === 'string' && x);
  if (wdIsAccessoryCat(top)) return [...WD_ACCESSORY_SUBS[top]];
  return wdPartOptionsFor(top);
}
/** 覆盖某个大类的二级标签列表；传空数组 / null = 恢复默认。 */
export function setSubOverride(top, list) {
  const map = {...loadSubsCustom()};
  const clean = Array.isArray(list) ? [...new Set(list.map(x => String(x || '').trim()).filter(Boolean))] : [];
  if (clean.length) map[top] = clean; else delete map[top];
  subsCustom = map;
  try { localStorage.setItem(SUBS_KEY, JSON.stringify(map)); } catch { /* ignore */ }
}
export function hasSubOverride(top) { const v = loadSubsCustom()[top]; return Array.isArray(v) && v.length > 0; }
export function renameSubOverrideKey(oldTop, newTop) {
  const map = {...loadSubsCustom()};
  if (!map[oldTop] || oldTop === newTop) return;
  map[newTop] = map[oldTop]; delete map[oldTop];
  subsCustom = map;
  try { localStorage.setItem(SUBS_KEY, JSON.stringify(map)); } catch { /* ignore */ }
}
export function dropSubOverrideKey(top) {
  const map = {...loadSubsCustom()};
  if (!(top in map)) return;
  delete map[top]; subsCustom = map;
  try { localStorage.setItem(SUBS_KEY, JSON.stringify(map)); } catch { /* ignore */ }
}
const isCustomPartName = name => {
  if (!name) return false;
  const map = loadSubsCustom();
  for (const k of Object.keys(map)) {
    if (wdIsAccessoryCat(k)) continue;
    if (Array.isArray(map[k]) && map[k].includes(name)) return true;
  }
  return false;
};
/** 单品配饰大类的显示顺序（拖过就按拖的顺序，没拖过按默认）。 */
export function orderedAccKeys(present = null) {
  let saved = [];
  try { saved = JSON.parse(localStorage.getItem(ACC_ORDER_KEY) || '[]'); } catch { saved = []; }
  const out = [];
  if (Array.isArray(saved)) for (const k of saved) if (WD_ACCESSORY_ORDER.includes(k) && !out.includes(k)) out.push(k);
  for (const k of WD_ACCESSORY_ORDER) if (!out.includes(k)) out.push(k);
  return present ? out.filter(present) : out;
}
export function saveAccOrder(keys) {
  const clean = [...new Set((keys || []).filter(k => WD_ACCESSORY_ORDER.includes(k)))];
  try { localStorage.setItem(ACC_ORDER_KEY, JSON.stringify(clean)); } catch { /* ignore */ }
}

/** 某个单品大类的「其他 ××」兜底名。 */
export const wdAccFallback = top => { if (!wdIsAccessoryCat(top)) return ''; const list = subOptionsFor(top); return list ? list[list.length - 1] : ''; };
/** 把存的细分类名对到该大类的合法选项；为空或认不出都算「其他 ××」。 */
export const wdSubResolve = (top, raw) => {
  if (!wdIsAccessoryCat(top)) return '';
  const list = subOptionsFor(top);
  if (!list.length) return '';
  const s = String(raw ?? '').trim(); return list.includes(s) ? s : list[list.length - 1];
};
/** 一件单品的细分（不是单品返回空串）：没填细分的旧衣服算「其他 ××」。 */
export const wdAccessorySubOf = item => {
  const top = wdTopKeys(item).find(k => wdIsAccessoryCat(k));
  return top ? wdSubResolve(top, item?.subCategory) : '';
};
export const WD_SUIT_CATEGORIES = new Set(['套装', '泳装', '情趣内衣', '睡衣家居', 'Cos服']);
export const WD_SUB_SUGGESTIONS = Object.freeze([...WD_PART_ORDER]);

/** 顶部「角色衣柜 / 衣柜库」切换条（v4.9.50）：左上角两页平级切换，衣柜库和角色衣柜同一种呈现形式。 */
export function wdScopeSwitchHtml(scope = 'wardrobe') {
  const btn = (id, label) => `<button type="button" role="tab" class="wd-mode-btn" data-wd-scope="${id}" aria-selected="${scope === id}">${label}</button>`;
  return `<div class="wd-mode" role="tablist" aria-label="衣柜库与角色衣柜">${btn('library', '衣柜库')}${btn('wardrobe', '角色衣柜')}</div>`;
}
/** 顶部右侧「购物」按钮（v4.9.50）：放在原来衣柜库按钮的位置，点击进购物页。 */
export function wdStoreBtnHtml(active = false) {
  return `<button type="button" class="wd-lib-btn wd-store-btn" data-wd-tab="store" aria-pressed="${active}">${icon('shop')}<span>购物</span></button>`;
}
/** 旧的「衣柜 / 购物」切换条（保留给别处兼容用）。 */
export function wdModeSwitchHtml(active = 'wardrobe') {
  const btn = (id, label) => `<button type="button" role="tab" class="wd-mode-btn" data-wd-tab="${id}" aria-selected="${active === id}">${label}</button>`;
  return `<div class="wd-mode" role="tablist" aria-label="衣柜与购物">${btn('wardrobe', '衣柜')}${btn('store', '购物')}</div>`;
}
/** 某个风格大类下部位选项：功能性单列（泳装/情趣内衣/睡衣家居/内衣/袜子/塑身衣/Cos服），其余是 上衣/裙子/长裤/短裤/套装。 */
export const wdPartOptionsFor = style => style === WD_FUNCTIONAL_STYLE ? WD_FUNCTIONAL_PARTS : WD_PART_ORDER;
/** 老衣柜/老识别/上一版服装店里的分类名 → 现在的新分类（读取时换算，旧数据不用动）。 */
export const WD_ALIASES = Object.freeze({
  // 风格：老衣柜 10 类 + 上一版服装店 8 类 → 现在 11 类
  轻奢: '温柔', 甜系: '甜系', 简约: '简约', 通勤: '通勤', 学院风: '甜系', 亚系: '辣妹', 纯欲: '纯欲', 国风: '古风', 洛丽塔: '甜系', 功能款: '功能性',
  辣妹: '辣妹', 甜酷: '辣妹', 复古: '温柔', 韩系: '简约', 极简: '简约', 新中式: '新中式', 运动休闲: '运动', 运动: '运动',
  辣妹纯欲: '纯欲', 甜系少女: '甜系', 甜酷复古: '辣妹', 千金小香: '温柔', 韩系简约: '简约', 通勤轻熟: '通勤', 国风新中式: '新中式', 功能: '功能性',
  // 部位：老名字 / 上一版 9 类 → 现在 5 类（或功能性 6 类）；模糊的（裤装、下装）不写死，交给自动识别判断长短裤
  上衣: '上衣', T恤: '上衣', t恤: '上衣', 短袖: '上衣', 打底衫: '上衣', 衬衫: '上衣', 衬衣: '上衣', 上衣T恤: '上衣',
  毛衣: '上衣', 针织: '上衣', 针织衫: '上衣', 毛衣针织: '上衣', 开衫: '上衣', 卫衣: '上衣', 外套: '上衣', 外套大衣: '上衣', 大衣: '上衣', 风衣: '上衣', 羽绒服: '上衣',
  裙子: '裙子', 连衣裙: '裙子', 半身裙: '裙子', 半裙: '裙子', 百褶裙: '裙子', 短裙: '裙子', 礼服: '裙子', '礼服·婚纱': '裙子', 婚纱: '裙子', 裙装: '裙子',
  长裤: '长裤', 短裤: '短裤', 热裤: '短裤', 套装: '套装', 整套: '套装', 两件套: '套装', 运动服: '套装',
  泳装: '泳装', 泳衣: '泳装', 比基尼: '泳装', 情趣内衣: '情趣内衣', '睡衣·家居': '睡衣家居', 睡衣: '睡衣家居', 家居服: '睡衣家居',
  内衣: '内衣', 文胸: '内衣', 胸罩: '内衣', 袜子: '袜子', 丝袜: '袜子', 塑身衣: '塑身衣',
  Cos服: 'Cos服', cos服: 'Cos服', Cos: 'Cos服', cos: 'Cos服', Cosplay: 'Cos服', cosplay: 'Cos服', 二次元: 'Cos服', 角色扮演: 'Cos服', 女仆装: 'Cos服', 兔女郎: 'Cos服',
  // 单品配饰：各种常见写法都归到同一类（鞋子/高跟鞋→鞋，墨镜→眼镜，玩偶→毛绒玩具…）
  鞋子: '鞋', 高跟鞋: '鞋', 靴子: '鞋', 长靴: '鞋', 短靴: '鞋', 马丁靴: '鞋', 运动鞋: '鞋', 小皮鞋: '鞋', 乐福鞋: '鞋', 玛丽珍: '鞋',
  玛丽珍鞋: '鞋', 凉鞋: '鞋', 拖鞋: '鞋', 帆布鞋: '鞋', 板鞋: '鞋', 雪地靴: '鞋', 雨靴: '鞋', 单鞋: '鞋', 靴: '鞋',
  眼镜: '眼镜', 墨镜: '眼镜', 太阳镜: '眼镜', 平光镜: '眼镜', 眼镜链: '眼镜', 镜框: '眼镜',
  玩偶: '毛绒玩具', 公仔: '毛绒玩具', 毛绒: '毛绒玩具', 毛绒挂件: '毛绒玩具', 玩具: '毛绒玩具', 挂件: '毛绒玩具', 娃娃: '毛绒玩具',
  口红: '妆容', 唇釉: '妆容', 眼影: '妆容', 腮红: '妆容', 粉底: '妆容', 美瞳: '妆容', 底妆: '妆容',
  卷发: '发型', 编发: '发型', 盘发: '发型', 马尾: '发型', 发色: '发型',
  发箍: '饰品', 耳钉: '饰品', 发链: '饰品',
  香水: '其他单品', 丝巾: '其他单品', 围巾: '其他单品', 手套: '其他单品', 雨伞: '其他单品', 披肩: '其他单品', 其他配饰: '其他单品',
  头饰: '饰品', 首饰: '饰品', 项链: '饰品', 耳环: '饰品', 耳饰: '饰品', 戒指: '饰品', 手链: '饰品', 手镯: '饰品', 发夹: '饰品', 发饰: '饰品', 胸针: '饰品',
  配饰: '饰品',
});
export const wdAliasOf = name => { const s = String(name ?? '').trim(); return WD_ALIASES[s] || s; };
const UNSORTED = '未分类';
const STYLE_SET = new Set(WD_STYLE_ORDER);
const PART_NAMES = new Set([...WD_PART_ORDER, ...WD_FUNCTIONAL_PARTS]);
const ACCESSORY_SET = new Set(WD_ACCESSORY_ORDER);
const FUNCTIONAL_PART_SET = new Set(WD_FUNCTIONAL_PARTS);
const PART_NAME_BY_ID = Object.fromEntries([...STORE_PARTS, ...STORE_FUNCTIONAL_PARTS].filter(p => p.id !== 'all').map(p => [p.id, p.name]));
const STYLE_NAME_BY_ID = Object.fromEntries(STORE_STYLES.filter(s => s.id !== 'all').map(s => [s.id, s.name]));
const DRESS_NAME_RE = /连衣裙|连身裙|吊带裙|抹胸裙|背心裙|公主裙|茶歇裙|针织裙|毛衣裙|卫衣裙|衬衫裙|旗袍|礼服|婚纱|长裙/;
const SKIRT_ONLY_RE = /半身裙|半裙|百褶裙|短裙|伞裙|a字裙|包臀裙|鱼尾裙|牛仔裙|裙裤|开叉半裙/i;

/** 一件衣服的风格标签（统一成新分类名，去重）；部位属于功能性专属（泳装/情趣/睡衣/内衣/袜/塑身/Cos服）的自动归到「功能性」；
 *  既没风格标签又不属功能性的说明是配饰/单品（发型、鞋、包包…），返回空数组。 */
export const wdStyleNames = item => {
  const cols = [...new Set((Array.isArray(item?.collections) ? item.collections : []).filter(Boolean).map(wdAliasOf))];
  if (FUNCTIONAL_PART_SET.has(wdPartHint(item))) return cols.includes(WD_FUNCTIONAL_STYLE) ? cols : [...cols, WD_FUNCTIONAL_STYLE];
  if (cols.length) return cols;
  // 早年只填了品类、没风格标签的旧衣服（比如只写了「半身裙」「裤装」）：按名字+描述认一个风格，别让它变成一级大类
  const raw = wdAliasOf(String(item?.category || '').trim());
  if (!raw || ACCESSORY_SET.has(raw)) return [];
  if (PART_NAMES.has(wdPartHint(item)) || isCustomPartName(wdPartHint(item))) {
    const ids = wdTierMeta(item)?.styles;
    for (const id of Array.isArray(ids) ? ids : []) { const name = STYLE_NAME_BY_ID[id]; if (name) return [name]; }
  }
  return [];
};
export const wdIsStyleItem = item => wdStyleNames(item).length > 0;

/** 一件衣服归属的一级大类：有风格标签用风格，否则用它的品类名（发型、饰品等）。 */
export const wdTopKeys = item => {
  const cols = wdStyleNames(item);
  return cols.length ? cols : [wdAliasOf(item?.category || '') || UNSORTED];
};

// 季节 / 部位自动识别：跟服装店同一套关键词规则（core/inspiration.js storeItemTierMeta），按衣服名 + 外观描述判断。
const _wdTierMemo = new WeakMap();
function wdTierMeta(item) {
  const sig = `${item?.updatedAt || 0}|${item?.name || ''}|${item?.description || ''}`;
  const hit = _wdTierMemo.get(item);
  if (hit && hit.sig === sig) return hit.val;
  const val = storeItemTierMeta({title: item?.name || '', desc: item?.description || '', cats: []});
  _wdTierMemo.set(item, {sig, val});
  return val;
}
/** 自动认部位：返回服装店 9 个部位名之一，认不出给「其他」。 */
export function wdAutoPart(item) {
  const parts = wdTierMeta(item)?.parts;
  for (const id of Array.isArray(parts) ? parts : []) {
    const name = PART_NAME_BY_ID[id];
    if (name && name !== '全部') return name;
  }
  return '其他';
}
/** 自动认季节：返回 ['spring' | 'summer' | 'autumn' | 'winter']。 */
export const wdSeasonsOf = item => {
  const s = wdTierMeta(item)?.seasons;
  return Array.isArray(s) ? s : [];
};

/** 只看填的分类 / 名字+描述估一个部位名（不依赖风格标签，wdStyleNames 也要用它）。 */
function wdPartHint(item) {
  const raw = String(item?.category || '').trim();
  if (raw) {
    const name = wdAliasOf(raw);
    if (name === '其他') return '其他';   // 明确写了「其他」就认「其他」，不再按名字自动猜（删二级标签后落到这里）
    if (PART_NAMES.has(name) || isCustomPartName(name)) return name;
  }
  return wdAutoPart(item);
}

/** 二级部位：只有挂在风格大类下的衣服才有；没写或写了老名字认不出的，按名字/描述自动认。 */
export const wdPartOf = item => wdIsStyleItem(item) ? wdPartHint(item) : '';
export const wdSubKey = wdPartOf;
export const isWardrobeStyleCat = (key, items = [], extraCats = []) =>
  STYLE_SET.has(key) || extraCats.includes(key) || items.some(x => wdStyleNames(x).includes(key));

/** 左侧大类分组（顺序贴合用户习惯：风格 → 单品配饰 → 其他/自建），数量为 0 的自建大类也保留。 */
export function wdCategoryGroups(items = [], extraCats = []) {
  const counts = new Map();
  for (const x of items) for (const top of new Set(wdTopKeys(x))) counts.set(top, (counts.get(top) || 0) + 1);
  for (const k of extraCats) if (k && !counts.has(k)) counts.set(k, 0);
  const styles = WD_STYLE_ORDER.filter(k => counts.has(k));
  const customStyles = extraCats.filter(k => k && !WD_STYLE_ORDER.includes(k) && !WD_ACCESSORY_ORDER.includes(k) && counts.has(k) && isWardrobeStyleCat(k, items, extraCats));
  const moreStyles = [...counts.keys()].filter(k => !styles.includes(k) && !customStyles.includes(k) && !WD_ACCESSORY_ORDER.includes(k) && isWardrobeStyleCat(k, items, extraCats));
  const accessories = WD_ACCESSORY_ORDER.filter(k => counts.has(k));
  const other = [...counts.keys()].filter(k => !styles.includes(k) && !customStyles.includes(k) && !moreStyles.includes(k) && !accessories.includes(k)).sort((a, b) => a.localeCompare(b, 'zh-CN'));
  const groups = [];
  const s = [...styles, ...customStyles, ...moreStyles];
  if (s.length) groups.push({label: '风格', keys: s.map(key => ({key, count: counts.get(key)}))});
  if (accessories.length) groups.push({label: '单品配饰', keys: accessories.map(key => ({key, count: counts.get(key)}))});
  if (other.length) groups.push({label: '其他', keys: other.map(key => ({key, count: counts.get(key)}))});
  return groups;
}

/** 左侧大类顺序：默认按风格→单品配饰排；用户在「管理分类」里排过序后，按用户顺序排（新增大类自动排末尾）。 */
export function wdOrderedCatKeys(items = [], extraCats = [], customOrder = []) {
  const base = wdCategoryGroups(items, extraCats).flatMap(g => g.keys.map(x => x.key));
  if (!Array.isArray(customOrder) || !customOrder.length) return base;
  const seen = new Set(), out = [];
  for (const k of customOrder) if (base.includes(k) && !seen.has(k)) { seen.add(k); out.push(k); }
  for (const k of base) if (!seen.has(k)) out.push(k);
  return out;
}

/** 某风格大类下的部位计数（普通部位按 上衣→裙子→长裤→短裤→套装 排，功能性部位随后，老名字排后面，「其他」垫底）。 */
export function wdSubCounts(items = [], top = '') {
  const m = new Map();
  if (!top) return m;
  for (const x of items) {
    if (!wdTopKeys(x).includes(top)) continue;
    const s = wdPartOf(x);
    if (s) m.set(s, (m.get(s) || 0) + 1);
  }
  const opts = subOptionsFor(top);
  const order = s => {
    const oi = opts.indexOf(s);
    if (oi >= 0) return oi;
    if (top === WD_FUNCTIONAL_STYLE) { const i = WD_FUNCTIONAL_PARTS.indexOf(s); if (i >= 0) return i; }
    const i = WD_PART_ORDER.indexOf(s);
    if (i >= 0) return i;
    const f = WD_FUNCTIONAL_PARTS.indexOf(s);
    return f >= 0 ? 20 + f : (s === '其他' ? 900 : 500);
  };
  return new Map([...m.entries()].sort((a, b) => order(a[0]) - order(b[0]) || a[0].localeCompare(b[0], 'zh-CN')));
}

/** 穿衣位置：同位置新衣换旧衣；整套（套装/泳装/情趣内衣/睡衣/Cos服）替换上衣+下装；饰品包包等可叠穿。（按新部位归类） */
export function wdSlotOf(item) {
  const cat = wdPartOf(item) || wdAliasOf(item?.category || '');
  const text = `${item?.name || ''} ${item?.description || ''}`;
  // 裙子分两种：连衣裙/旗袍/礼服这类一件包全身（穿它要换掉上衣和裤裙），半身裙只占下装
  if (cat === '裙子' && (DRESS_NAME_RE.test(text) || (/裙/.test(text) && !SKIRT_ONLY_RE.test(text)))) return 'suit';
  if (WD_SUIT_CATEGORIES.has(cat)) return 'suit';
  if (cat === '上衣') return 'top';
  if (['裙子', '长裤', '短裤'].includes(cat)) return 'bottom';
  if (cat === '鞋') return 'shoes';
  if (cat === '发型') return 'hair';
  if (cat === '妆容') return 'makeup';
  if (cat === '美甲') return 'nail';
  if (cat === '眼镜') return 'glasses';
  if (cat === '内衣') return 'underwear';
  return 'multi:' + (cat || 'other');
}
export function wdNextIdsOnWear(items, currentIds, target) {
  const byId = new Map(items.map(x => [x.id, x]));
  const slot = wdSlotOf(target);
  const keep = [...new Set(currentIds)].filter(id => {
    const other = byId.get(id);
    if (!other || id === target.id) return false;
    const os = wdSlotOf(other);
    if (slot === 'suit') return !['suit', 'top', 'bottom'].includes(os);
    if (slot === 'top') return os !== 'top' && os !== 'suit';
    if (slot === 'bottom') return os !== 'bottom' && os !== 'suit';
    if (slot.startsWith('multi:')) return true;
    return os !== slot;
  });
  return [...keep, target.id];
}

/** 把多件衣服的描述合成一段不超过 limit 的自然文字（每件都在，不在半句截断）。 */
export function composeWearText(pieces, limit = 580) {
  const list = (pieces || []).filter(p => p?.description);
  if (!list.length) return '';
  if (list.length === 1) return list[0].description.slice(0, limit);
  const sep = '；';
  const budget = Math.max(36, Math.floor((limit - sep.length * (list.length - 1)) / list.length));
  const parts = list.map(p => {
    const d = String(p.description).replace(/\s+/g, ' ').trim();
    if (d.length <= budget) return d;
    const head = d.slice(0, budget);
    const cut = Math.max(head.lastIndexOf('。'), head.lastIndexOf('；'), head.lastIndexOf('，'));
    return (cut >= budget * 0.5 ? head.slice(0, cut + 1) : head) || d.slice(0, 24);
  });
  return parts.join(sep).slice(0, limit);
}

export function wardrobeItemWorn(wear, itemId) {
  if (!wear || !itemId) return false;
  return !!((Array.isArray(wear.items) && wear.items.includes(itemId)) || (Array.isArray(wear.pieces) && wear.pieces.some(p => p.itemId === itemId)));
}

const PHOTO_TYPES = 'image/png,image/jpeg,image/webp';
const AT_ONCE = 30;
const PAGE_SIZE = 45;
const BATCH_KEY = 'sttts-wardrobe-recognition-batch';
const LAST_OWNER_KEY = 'sttts-wardrobe-last-owner';
const EXTRA_CATS_KEY = 'sttts-wardrobe-custom-cats';
const CAT_ORDER_KEY = 'sttts-wardrobe-cat-order';
const extOf = blob => /png/.test(blob?.type || '') ? 'png' : /webp/.test(blob?.type || '') ? 'webp' : 'jpg';
const fileSafe = name => String(name || '').replace(/[\\/:*?"<>|\s]+/g, '').slice(0, 20) || '我';
const HELP_TEXT = '衣柜按「衣柜库 + 每人衣柜」使用：\n1. 左上角「衣柜库 / 角色衣柜」两个页签切换，默认进来就是衣柜库：衣柜库是全部衣服的总仓库，点开就能像看某个人的衣柜一样看全部衣服、按分类筛选、搜索、添加或编辑；「我」和每个角色各有自己的衣柜，默认是空的，从衣柜库里挑衣服放进来。\n2. 「角色衣柜」页上面一排头像选人，选了谁就显示谁的衣柜；头像下方写着「名字 · 几件」，旁边两个按钮：「从衣柜库」切到衣柜库页勾选加入；「AI 配衣」会读这个角色的设定，从衣柜库每种风格里挑 5–10 件合适的，先给你过目再放进 TA 的衣柜。在衣柜库页点衣服是「选中」，底部多选栏会出现：全选本页 / 清空 / 改标签（一键把这批衣服换成某个风格或某个单品，并可选二级标签）/ 放进 XX 的衣柜 / 删除（批量从衣柜库删掉，不能恢复）；衣柜库里的衣服一律满格显示、不标「已在」也不变淡（同一件已经是 TA 衣柜里的，点了会提示已在、不会重复加，照样能选给别的角色）。\n3. 左侧是风格大类（11 类：纯欲、性感、辣妹、甜系、温柔、简约、通勤、古风、新中式、运动、功能性）；单品收在下面的「▸ 单品」按钮里（10 类，每类还有细分）。上面是「季节」「部位」筛选。\n4. 点一下衣服图片就穿上，再点一下脱下：同一部位自动换新（换了连衣裙会换掉上衣裤子，保留外套、鞋和饰品）。点右上角「⋯」看大图、改描述、改分类、画图或删除。长按图片也能打开编辑。\n5. 换好后点「代入正文」（换上/脱下也会自动设为下一次正文带入）。生成正文时会把在场角色衣柜里的衣服告诉模型，写到谁穿什么会优先从 TA 的衣柜里挑；正文里新写的、衣柜里没有的衣服会在顶部提示，点一下就能放进 TA 的衣柜。\n6. 右上角「购物」进购物页（原服装店），逛到喜欢的点「放进衣柜」就进衣柜库，还可以顺手放进某人的衣柜。\n7. 左侧「管理分类」可以新建大类、改名、移除；按住左边的 ⋮⋮ 拖动就能排序（一级大类、二级标签都能拖）。点大类右边的「标签」展开二级标签：风格大类下面是部位（上衣 / 裙子…），单品大类下面是细分（项链 / 耳饰…），都能加、删、拖顺序。多选时「移出」是把衣服拿出这个人的衣柜（衣服还在衣柜库）；要彻底删除，在衣服详情里点「从衣柜库删除」，或在衣柜库多选后点「删除」。'

export function wardrobeApp(ctx, hooks = {}) {
  const {api, win} = ctx, v = createView(ctx, 'wardrobe');
  v.root.classList.add('wd-root');
  v.root.style.padding = '0';

  let owner = 'me';
  try { const saved = win.localStorage.getItem(LAST_OWNER_KEY); if (saved) owner = saved; } catch { /* ignore */ }
  let all = {items: [], sets: [], wears: [], categories: [], candidates: [], members: []};
  let cat = '', sub = '', season = 'all', query = '', multi = false, picked = new Set(), limit = PAGE_SIZE, turn = 0, soon = 0;
  let scope = 'library';   // 'wardrobe' = 当前角色的衣柜；'library' = 衣柜库（全部衣服，同一种网格呈现）；v4.9.59 起默认进衣柜库
  let loadedOnce = false;
  let accOpen = false, accSub = '';   // 单品的「收纳按钮」是否展开、当前选中的单品细分
  const extraCats = (() => {
    try {
      const raw = JSON.parse(win.localStorage.getItem(EXTRA_CATS_KEY) || '[]').filter(x => typeof x === 'string' && x.trim()).map(wdAliasOf);
      return [...new Set(raw)].filter(k => k && !STYLE_SET.has(k) && !WD_ACCESSORY_ORDER.includes(k));
    } catch { return []; }
  })();
  const saveExtraCats = () => { try { win.localStorage.setItem(EXTRA_CATS_KEY, JSON.stringify(extraCats)); } catch { /* ignore */ } };
  let catOrder = (() => { try { const a = JSON.parse(win.localStorage.getItem(CAT_ORDER_KEY) || '[]'); return Array.isArray(a) ? [...new Set(a.filter(x => typeof x === 'string').map(wdAliasOf))] : []; } catch { return []; } })();
  const saveCatOrder = () => { try { win.localStorage.setItem(CAT_ORDER_KEY, JSON.stringify(catOrder)); } catch { /* ignore */ } };
  let wearSheetDlg = null;

  // ---------- 缩略图加载（限并发 + LRU 缓存，滚出视野释放） ----------
  const photoUrls = new Map(), loadingThumbs = new Set(), thumbQueue = [];
  let thumbTimer = 0, activeLoads = 0;
  const PHOTO_URL_MAX = 320, MAX_PARALLEL = 6;
  function dropThumbUrl(id) {
    const url = photoUrls.get(id);
    if (!url) return;
    photoUrls.delete(id);
    try { win.URL.revokeObjectURL(url); } catch { /* ignore */ }
  }
  function trimThumbs() {
    if (photoUrls.size <= PHOTO_URL_MAX) return;
    const used = new Set([...v.root.querySelectorAll('img[data-photo][src]')].map(img => img.dataset.photo));
    for (const id of [...photoUrls.keys()]) {
      if (photoUrls.size <= PHOTO_URL_MAX) break;
      if (!used.has(id)) dropThumbUrl(id);
    }
  }
  function pumpThumbs() {
    while (activeLoads < MAX_PARALLEL && thumbQueue.length) {
      const {id, done} = thumbQueue.shift();
      if (loadingThumbs.has(id)) continue;
      loadingThumbs.add(id);
      activeLoads++;
      const ask = typeof api.photoThumb === 'function' ? api.photoThumb(id) : thumbBlob(api, {id});
      Promise.resolve(ask).then(blob => {
        if (!blob || v.disposed) return;
        const url = photoUrls.get(id) || win.URL.createObjectURL(blob);
        photoUrls.delete(id); photoUrls.set(id, url);
        done(url);
      }).catch(() => {}).finally(() => {
        loadingThumbs.delete(id);
        activeLoads--;
        pumpThumbs();
      });
    }
  }
  function syncThumbs() {
    if (v.disposed || !v.root.isConnected) return;
    const box = v.root.getBoundingClientRect();
    if (!box.height) return;
    const near = r => r.bottom > box.top - 360 && r.top < box.bottom + 360;
    for (const img of v.root.querySelectorAll('img[data-photo]')) {
      const r = img.getBoundingClientRect();
      if (near(r)) {
        if (img.getAttribute('src')) continue;
        const id = img.dataset.photo, cached = photoUrls.get(id);
        if (cached) {
          photoUrls.delete(id); photoUrls.set(id, cached);
          img.src = cached;
        } else if (!loadingThumbs.has(id) && !thumbQueue.some(x => x.id === id)) {
          thumbQueue.push({id, done: url => {
            if (!v.root.isConnected) return;
            for (const target of v.root.querySelectorAll('img[data-photo]')) {
              if (target.dataset.photo === id && !target.getAttribute('src') && near(target.getBoundingClientRect())) target.src = url;
            }
          }});
          pumpThumbs();
        }
      } else if (img.getAttribute('src')) img.removeAttribute('src');
    }
    trimThumbs();
  }
  function scheduleThumbs() {
    if (thumbTimer || v.disposed) return;
    thumbTimer = win.setTimeout(() => { thumbTimer = 0; syncThumbs(); checkMore(); }, 90);
  }
  v.root.addEventListener('scroll', e => {
    if (e.target?.classList?.contains('wd-grid-scroll') || e.target === v.root) scheduleThumbs();
  }, {capture: true, passive: true});

  // ---------- 数据查询 ----------
  const me = () => { try { return api.userName?.() || '我'; } catch { return '我'; } };
  const who = (key = owner) => ownerName(key, me());
  const currentWear = (key = owner) => all.wears.find(w => w.owner === key);
  const isWorn = (id, key = owner) => wardrobeItemWorn(currentWear(key), id);
  const memberRefs = (key = owner) => {
    const doc = (all.members || []).find(m => m.owner === key);
    return doc && Array.isArray(doc.refs) ? doc.refs : [];
  };
  /** 某个人衣柜里的衣服（只从 TA 的衣柜成员表里取，不再混入别人的或通用的）。 */
  const wardrobePool = (key = owner) => {
    const ids = new Set(memberRefs(key));
    return all.items.filter(x => ids.has(x.id));
  };
  const writeMembers = async (key, ids) => {
    const out = await api.setWardrobeMembers(key, [...new Set(ids)]);
    const doc = out && out.id ? out : null;
    if (doc) all.members = [...(all.members || []).filter(m => m.owner !== key), doc];
  };
  const inLib = () => scope === 'library';
  /** 当前页面展示的衣服池：角色衣柜 = TA 衣柜里的；衣柜库 = 全部衣服。 */
  const poolFor = () => inLib() ? all.items : wardrobePool(owner);
  const inOwnerWardrobe = id => memberRefs(owner).includes(id);
  const setScope = next => {
    next = next === 'library' ? 'library' : 'wardrobe';
    if (next === scope) return;
    scope = next;
    cat = ''; sub = ''; season = 'all'; accSub = ''; query = ''; limit = PAGE_SIZE;
    multi = false; picked.clear();
    if (inLib()) accOpen = false;
    hooks.onScope?.(scope);
    if (loadedOnce) render();
  };
  const isStyleCat = key => isWardrobeStyleCat(key, all.items, extraCats);

  function owners() {
    const list = [{key: 'me', name: me(), engine: 'none', pic: 'me'}];
    const add = (name, engine = 'none', pic = name) => {
      name = String(name || '').trim();
      if (!name || name === me()) return;
      const key = ownerKey(name);
      if (!list.some(o => o.key === key)) list.push({key, name, engine, pic});
    };
    // v4.9.61：角色名单只认「当前这张角色卡 / 当前聊天」里的角色（chatContacts 已按分区过滤）。
    // 以前还会把 wears / members 里所有旧角色（旧卡留下的）挂上来，换了卡旧角色一直不走、还被默认选中。
    // 旧角色的衣柜数据不动，切回旧卡时还能看到。
    let contacts = null;
    try { contacts = api.chatContacts ? (api.chatContacts() || []) : null; } catch { contacts = null; }
    if (contacts) {
      for (const c of contacts) if (c.source === 'role' || c.role) add(c.name, c.engine || 'none', c.name);
    } else {
      // 老后端没有 chatContacts 时退回「角色」App 的全部角色
      try { for (const r of (api.rolesHere?.() || [])) if (r?.name) add(r.name, r.engine || 'none', r.name); } catch { /* ignore */ }
    }
    return list;
  }

  /** 上次选的人不在了（换了角色卡 / 人设）时的默认：优先看当前聊天的角色，没有才看「我」。 */
  function fallbackOwner(list = owners()) {
    const role = list.find(o => o.key !== 'me');
    return role ? role.key : 'me';
  }

  function filteredItems() {
    const q = query.trim().toLowerCase();
    let list = poolFor();
    if (cat) list = list.filter(x => wdTopKeys(x).includes(cat));
    if (season !== 'all') list = list.filter(x => wdIsStyleItem(x) && wdSeasonsOf(x).includes(season));
    if (sub) list = list.filter(x => wdPartOf(x) === sub);
    if (cat && accSub && wdIsAccessoryCat(cat)) list = list.filter(x => wdAccessorySubOf(x) === accSub);
    if (q) list = list.filter(x => `${x.name} ${x.description} ${x.category}`.toLowerCase().includes(q));
    // 固定按加入时间倒序：刚加进来的排最前面（老数据没有 at 时退回 updatedAt）
    return list.sort((a, b) => (b.at || b.updatedAt || 0) - (a.at || a.updatedAt || 0));
  }

  // ---------- HTML 片段 ----------
  function peopleHtml(list = owners()) {
    if (!list.some(o => o.key === owner)) owner = fallbackOwner(list);
    const people = list.map(o => {
      const w = all.wears.find(x => x.owner === o.key);
      return `<button type="button" class="wd-person" data-owner="${esc(o.key)}" aria-pressed="${o.key === owner}" aria-label="给 ${esc(o.name)} 搭配">
        <span class="wd-avatar-wrap">${avatar(o.name, o.engine, 46, o.pic)}${w ? '<i class="wd-dressed-dot" aria-label="正在穿衣服"></i>' : ''}</span>
        <span class="wd-person-name">${esc(o.name)}</span>
      </button>`;
    }).join('');
    return `<div class="wd-people" data-keep-scroll="wd-people" role="group" aria-label="选择角色">${people}</div>`;
  }

  function wearCount(key = owner) {
    const w = currentWear(key);
    if (!w || (!w.text && !(w.items || []).length)) return 0;
    return w.items?.length || w.pieces?.length || 1;
  }

  function wearFabHtml() {
    const n = wearCount(), on = n > 0;
    return `<button type="button" class="wd-fab" data-action="open-wear-fab" data-on="${on ? 1 : 0}" aria-label="${esc(who() + (on ? `已穿 ${n} 件，点击查看` : '还没穿衣服，点击查看'))}">
      <span class="wd-fab-ic">${icon('hanger')}</span>
      <span class="wd-fab-badge"${on ? '' : ' hidden'}>${n || 0}</span>
    </button>`;
  }

  // 「正在穿」弹窗图片卡片（v4.9.49）：缩略图自己缓存 object URL，弹窗关了统一释放；
  // 不从主界面 photoUrls 借 URL，免得主界面滚动清理缓存时把弹窗里的图弄失效。
  let wsUrls = new Map(), wsAsking = new Set(), wsUrlSet = new Set();
  function wsReset() {
    for (const u of wsUrlSet) { try { win.URL.revokeObjectURL(u); } catch { /* ignore */ } }
    wsUrls = new Map(); wsAsking = new Set(); wsUrlSet = new Set();
  }

  /** 把当前穿着整理成一行一张卡的数据：优先 pieces，老数据只有 items 时用 items 兜底；没挂 itemId 的也按描述/名字找同款图。 */
  function wearDisplayEntries(w = currentWear()) {
    if (!w) return [];
    const hasPieces = Array.isArray(w.pieces) && w.pieces.length > 0;
    const raw = hasPieces ? w.pieces : (Array.isArray(w.items) ? w.items.map(id => ({itemId: id})) : []);
    return raw.map((p, idx) => {
      const pid = p.itemId || (w.items?.length === raw.length ? w.items[idx] : '') || '';
      const byId = pid ? all.items.find(x => x.id === pid) : null;
      const byDesc = !byId && p.description ? all.items.find(x => x.description === p.description) : null;
      const byName = !byId && !byDesc && p.name
        ? (wardrobePool(owner).find(x => x.name === p.name) || all.items.find(x => x.name === p.name && p.category && x.category === wdAliasOf(p.category)))
        : null;
      const found = byId || byDesc || byName || null;
      const top0 = found ? wdTopKeys(found)[0] : wdAliasOf(p.category || '');
      const partOrSub = found ? (wdPartOf(found) || (wdIsAccessoryCat(top0) ? wdAccessorySubOf(found) : '')) : '';
      const top = found ? wdTopKeys(found)[0] : '', c = wdAliasOf(p.category || '');
      const badge = found && wdPartOf(found) ? wdPartOf(found)
        : top && !STYLE_SET.has(top) ? top
          : c && !STYLE_SET.has(c) ? c
            : top || '衣物';
      return {
        idx, rawIdx: hasPieces ? idx : -1, rid: byId ? pid : '', found,
        photoId: found ? (found.photoId || wardrobePhotos(found)[0] || '') : '',
        name: String(p.name || found?.name || '衣物').trim() || '衣物',
        badge: String(badge || '衣物'),
        rawCategory: String(p.category || ''),
        subLabel: found ? [top0, partOrSub].filter(Boolean).join(' · ') : (p.category || '衣物'),
        description: String(p.description || found?.description || ''),
      };
    });
  }

  function wearSheetBodyHtml({descOpen = false} = {}) {
    const w = currentWear(), name = who();
    if (!w || (!w.text && !(w.items || []).length)) {
      return `<div class="wd-sheet wd-wear-sheet" data-wear-sheet-owner="${esc(owner)}">
        <div class="wd-wear-empty-box">「${esc(name)}」现在还没穿衣服。<br>关掉这个窗口，点下面的衣服就能直接穿上。</div>
        <div class="wd-sheet-main-acts"><button type="button" class="primary" data-action="close-wear-sheet">去挑衣服</button></div>
      </div>`;
    }
    const status = w.pending ? '<span class="wd-pill" data-kind="pending">待代入正文</span>'
      : w.from === 'story' ? '<span class="wd-pill" data-kind="story">正文换装同步</span>'
        : '<span class="wd-pill" data-kind="done">已带入正文</span>';
    const entries = wearDisplayEntries(w);
    const cards = entries.map(e => {
      const cached = e.photoId ? wsUrls.get(e.photoId) : '';
      const pic = e.photoId
        ? `<img data-ws-photo="${esc(e.photoId)}" alt="${esc(e.name)}" loading="lazy" decoding="async"${cached ? ` src="${esc(cached)}"` : ''}>`
        : `<span class="wd-no-photo">${icon('hanger')}<small>${esc((e.description || e.name).slice(0, 28))}</small></span>`;
      return `<div class="wd-ws-card" data-ws-card="${e.idx}">
        <button type="button" class="wd-ws-main" data-ws-open="${e.idx}" aria-label="${esc('查看 ' + e.name)}">
          <span class="wd-ws-photo${e.photoId ? '' : ' is-nopic'}">${pic}<span class="wd-ws-badge">${esc(e.badge)}</span></span>
          <span class="wd-ws-name">${esc(e.name)}</span>
        </button>
        <button type="button" class="wd-ws-rm" data-ws-rm="${e.idx}" aria-label="${esc('脱下 ' + e.name)}">${icon('close')}</button>
      </div>`;
    }).join('');
    const textBlock = !w.text ? '' : entries.length
      ? `<details class="wd-wear-desc" data-ws-desc${descOpen ? ' open' : ''}><summary><span>完整穿着描述</span><small>给正文看的那段文字</small></summary><p class="wd-wear-fulltext">${esc(w.text)}</p></details>`
      : `<p class="wd-wear-fulltext">${esc(w.text)}</p>`;
    const stateLine = w.pending ? '下次正文自动代入' : w.from === 'story' ? '正文换装已同步' : '已告诉正文这身穿着';
    return `<div class="wd-sheet wd-wear-sheet" data-wear-sheet-owner="${esc(owner)}">
      <div class="wd-wear-sheet-head">${status}
        <span class="wd-wear-tools"><button type="button" class="wd-link-btn" data-action="edit-wear">手改描述</button><button type="button" class="wd-link-btn wd-muted" data-action="clear-wear">全脱</button></span>
      </div>
      ${entries.length ? `<p class="wd-ws-tip">点图片看详情/大图，点右上角 × 脱下</p><div class="wd-ws-grid">${cards}</div>` : ''}
      ${textBlock}
      <div class="wd-ws-foot">
        <div class="wd-ws-foot-meta"><strong>${entries.length ? `身上 ${entries.length} 件` : '当前穿着'}</strong><small>${stateLine}</small></div>
        <button type="button" class="wd-ws-apply" data-action="apply-story">${icon('check')}${w.pending ? '代入正文' : '重新代入正文'}</button>
      </div>
    </div>`;
  }

  function loadWsThumbs(d) {
    if (!d?.live) return;
    for (const img of d.body.querySelectorAll('img[data-ws-photo]')) {
      if (img.getAttribute('src')) continue;
      const id = img.dataset.wsPhoto;
      if (!id) continue;
      if (wsUrls.has(id)) { img.src = wsUrls.get(id); continue; }
      if (wsAsking.has(id)) continue;
      wsAsking.add(id);
      const ask = typeof api.photoThumb === 'function' ? api.photoThumb(id) : thumbBlob(api, {id});
      Promise.resolve(ask).then(blob => {
        wsAsking.delete(id);
        if (!blob || !d.live) return;
        const url = win.URL.createObjectURL(blob);
        wsUrls.set(id, url); wsUrlSet.add(url);
        if (d.live) for (const el of d.body.querySelectorAll('img[data-ws-photo]')) if (el.dataset.wsPhoto === id && !el.getAttribute('src')) el.src = url;
      }).catch(() => { wsAsking.delete(id); });
    }
  }

  function renderWearSheetBody(d) {
    if (!d?.live) return;
    const descOpen = !!d.body.querySelector('[data-ws-desc][open]');
    d.body.innerHTML = wearSheetBodyHtml({descOpen});
    loadWsThumbs(d);
  }

  /** 脱下「正在穿」里的第 idx 张卡：按位置脱，正文写的纯文字单品（没有 itemId）也能单独脱。 */
  function removeWearEntry(idx) {
    return runWearOp(async () => {
      const w = currentWear();
      if (!w) return;
      const entries = wearDisplayEntries(w);
      if (!Number.isInteger(idx) || idx < 0 || idx >= entries.length) return;
      const target = entries[idx];
      const hasPieces = Array.isArray(w.pieces) && w.pieces.length > 0;
      const raw = hasPieces ? w.pieces : [];
      const restRaw = raw.filter((_, i) => i !== target.rawIdx);
      const restIds = restRaw.map(p => p?.itemId).filter(Boolean);
      const fallbackIds = hasPieces ? [] : entries.filter((_, i) => i !== idx).map(e => e.rid).filter(Boolean);
      if (!restRaw.length && !fallbackIds.length) {
        await api.clearWardrobeWear(owner);
        await loadWears();
        ctx.notify('这件已脱下');
        return;
      }
      let text = restRaw.map(p => p?.description).filter(Boolean).join('；');
      if (!text) {
        const cleaned = String(w.text || '').split('；').map(s => s.trim()).filter(s => s && (!target.description || s !== target.description)).join('；');
        text = cleaned || String(w.text || target.name).slice(0, WARDROBE_LIMITS.wear);
      }
      const pieces = restRaw.filter(p => p?.description);
      await api.setWardrobeWear({owner, text: text.slice(0, WARDROBE_LIMITS.wear), items: [...new Set([...restIds, ...fallbackIds])], pieces, from: 'phone'});
      await loadWears();
      ctx.notify(`脱下了「${target.name}」`);
    });
  }

  /** 没挂 itemId 的正文单品详情：看完整描述、收进衣柜库，或单独脱下。 */
  function wearPieceTextSheet(e, wearDlg) {
    const d = ctx.dialog(e.name, `<div class="wd-sheet">
      <p class="wd-sheet-hint">${esc(e.subLabel)} · 正文里写的单品${e.found ? '（衣柜库里有同款图）' : '（还没收进衣柜库，暂无图片）'}</p>
      <p class="wd-wear-fulltext">${esc(e.description || e.name)}</p>
      <div class="wd-sheet-main-acts">
        <button type="button" class="primary" data-ws-adopt="1">${icon('add')}收进衣柜库并放进「${esc(who())}」的衣柜</button>
      </div>
      <div class="wd-sheet-sub-acts">
        ${e.found ? `<button type="button" class="wd-link-btn" data-ws-open-found="1">打开衣柜里的同款详情</button>` : ''}
        <button type="button" class="wd-link-btn wd-danger" data-ws-drop="1">脱下这件</button>
      </div>
    </div>`, {over: true});
    d.body.addEventListener('click', async ev => {
      if (ev.target.closest('[data-ws-drop]')) { d.close(); await removeWearEntry(e.idx); return; }
      if (ev.target.closest('[data-ws-open-found]') && e.found) {
        d.close();
        itemSheet(e.found.id, {over: true, onChanged: () => renderWearSheetBody(wearDlg)});
        return;
      }
      const ab = ev.target.closest('[data-ws-adopt]');
      if (!ab || ab.disabled) return;
      ab.disabled = true;
      try {
        const text = `${e.name} ${e.rawCategory} ${e.description}`;
        const pin = guessWardrobePin(text, [...WD_STYLE_ORDER, ...WD_ACCESSORY_ORDER], WD_STYLE_ORDER);
        const item = await api.saveWardrobeItem({owner: SHARED_OWNER, shared: true, name: e.name, description: e.description || e.name, ...pinFields(pin)});
        await writeMembers(owner, [...memberRefs(owner), item.id]);
        await load();
        d.close();
        renderWearSheetBody(wearDlg);
        ctx.notify(`已把「${item.name}」放进${who()}的衣柜`);
      } catch (err) {
        ctx.notify(err.message || '保存失败，请再试一次', {error: true});
        if (d.live) ab.disabled = false;
      }
    });
  }

  function openWearEntry(idx, wearDlg) {
    const e = wearDisplayEntries().find(x => x.idx === idx);
    if (!e) return;
    if (e.rid) itemSheet(e.rid, {over: true, onChanged: () => renderWearSheetBody(wearDlg)});
    else wearPieceTextSheet(e, wearDlg);
  }

  function openWearSheet() {
    wearSheetDlg?.close();
    wsReset();
    const d = ctx.dialog(`正在穿 · ${who()}`, wearSheetBodyHtml(), {over: true});
    wearSheetDlg = d;
    d.onClose(() => { if (wearSheetDlg === d) { wearSheetDlg = null; wsReset(); } });
    loadWsThumbs(d);
    d.body.addEventListener('scroll', () => loadWsThumbs(d), {passive: true});
    d.body.addEventListener('click', async e => {
      const btn = t => e.target.closest(t);
      if (btn('[data-action="close-wear-sheet"]')) { d.close(); return; }
      if (btn('[data-action="edit-wear"]')) { editWearText(); return; }
      if (btn('[data-action="clear-wear"]')) {
        if (!currentWear()) return;
        try { await api.clearWardrobeWear(owner); await loadWears(); ctx.notify('已全部脱下'); } catch (err) { ctx.notify(err.message, {error: true}); }
        return;
      }
      if (btn('[data-action="apply-story"]')) { await v.busy(btn('[data-action="apply-story"]'), applyToStory); return; }
      const rm = btn('[data-ws-rm]');
      if (rm) { await removeWearEntry(Number(rm.dataset.wsRm)); return; }
      const openPiece = btn('[data-ws-open]');
      if (openPiece) { openWearEntry(Number(openPiece.dataset.wsOpen), d); }
    });
  }

  function catsRailHtml() {
    const pool = poolFor(), groups = wdCategoryGroups(pool, extraCats), counts = new Map();
    for (const g of groups) for (const {key, count} of g.keys) counts.set(key, count);
    const item = (key, label, count, extraClass = '') => {
      const on = cat === key;
      return `<button type="button" class="wd-cat-btn${extraClass ? ' ' + extraClass : ''}" data-cat-key="${esc(key)}" aria-pressed="${on}"><span class="wd-cat-name">${esc(label)}</span><span class="wd-cat-count">${count}</span></button>`;
    };
    const keys = wdOrderedCatKeys(pool, extraCats, catOrder);
    const rest = keys.filter(k => !WD_ACCESSORY_ORDER.includes(k));
    const accKeys = orderedAccKeys(k => counts.get(k));
    const accTotal = accKeys.reduce((n, k) => n + (counts.get(k) || 0), 0);
    const accBtn = accTotal
      ? `<button type="button" class="wd-cat-btn wd-cat-acc" data-acc-toggle="1" aria-expanded="${accOpen}"><span class="wd-cat-name"><span class="wd-acc-arrow" aria-hidden="true">▸</span>单品</span><span class="wd-cat-count">${accTotal}</span></button>`
        + (accOpen ? accKeys.map(k => item(k, k, counts.get(k) || 0, 'wd-cat-child')).join('') : '')
      : '';
    return item('', '全部', pool.length) + rest.map(k => item(k, k, counts.get(k) || 0)).join('') + accBtn
      + `<button type="button" class="wd-cat-manage" data-action="manage-cats">${icon('sliders')}<span>管理分类</span></button>`;
  }

  // 上方两排筛选（跟服装店同一套维度）：季节 → 部位。季节/部位都没写进衣服的，按名字 + 描述自动认。
  function seasonRowHtml() {
    const pool = poolFor().filter(x => !cat || wdTopKeys(x).includes(cat));
    const stylePool = pool.filter(wdIsStyleItem);
    if (!stylePool.length) return '';
    const cur = currentSeasonId();
    const countOf = id => id === 'all' ? pool.length : stylePool.filter(x => wdSeasonsOf(x).includes(id)).length;
    const chip = (id, label) => `<button type="button" class="wd-sub-chip wd-season-chip" data-season-key="${esc(id)}" aria-pressed="${season === id}">${esc(label)}<small>${countOf(id)}</small></button>`;
    return `<div class="wd-tier-row"><span class="wd-tier-label">季节</span><div class="wd-tier-scroll">${chip('all', '全部')}${WD_SEASONS.map(s => chip(s.id, s.id === cur ? s.name + '·当季' : s.name)).join('')}</div></div>`;
  }

  function partRowHtml() {
    const base = poolFor().filter(x => (!cat || wdTopKeys(x).includes(cat)) && (season === 'all' || wdSeasonsOf(x).includes(season))).filter(wdIsStyleItem);
    if (!base.length) return '';
    const subs = new Map();
    for (const x of base) { const p = wdPartOf(x); if (p) subs.set(p, (subs.get(p) || 0) + 1); }
    if (!subs.size) return '';
    const partList = subOptionsFor(cat);
    const extra = [...subs.keys()].filter(k => !partList.includes(k) && k !== '其他').sort((a, b) => a.localeCompare(b, 'zh-CN'));
    const keys = [...partList.filter(k => subs.has(k)), ...extra, ...(subs.has('其他') ? ['其他'] : [])];
    const chip = (key, label) => `<button type="button" class="wd-sub-chip wd-part-chip" data-sub-key="${esc(key)}" aria-pressed="${sub === key}">${esc(label)}${key ? `<small>${subs.get(key)}</small>` : ''}</button>`;
    return `<div class="wd-tier-row"><span class="wd-tier-label">部位</span><div class="wd-tier-scroll">${chip('', '全部')}${keys.map(k => chip(k, k)).join('')}</div></div>`;
  }

  // 单品的细分行（选中某个单品大类后出现）：发型 → 长直发、长卷发、短发、单马尾…
  function accSubRowHtml(top) {
    if (!wdIsAccessoryCat(top)) return '';
    const list = subOptionsFor(top);
    if (!list.length) return '';
    const pool = poolFor().filter(x => wdTopKeys(x).includes(top));
    if (!pool.length) return '';
    const counts = new Map();
    for (const x of pool) { const s = wdAccessorySubOf(x); counts.set(s, (counts.get(s) || 0) + 1); }
    const chip = (key, label, count) => `<button type="button" class="wd-sub-chip wd-acc-chip" data-acc-sub="${esc(key)}" aria-pressed="${accSub === key}">${esc(label)}${count != null ? `<small>${count}</small>` : ''}</button>`;
    return `<div class="wd-tier-row"><span class="wd-tier-label">细分</span><div class="wd-tier-scroll">${chip('', '全部', pool.length)}${list.filter(k => counts.has(k)).map(k => chip(k, k, counts.get(k))).join('')}</div></div>`;
  }

  function subHtml() {
    return cat && wdIsAccessoryCat(cat) ? accSubRowHtml(cat) : seasonRowHtml() + partRowHtml();
  }

  function cardHtml(x) {
    const lib = inLib();
    // v4.9.59：衣柜库页不再标「已在」也不变淡（同一件已经是当前角色衣柜里的照样满格子显示，方便看清后挑给别人）
    const worn = !lib && isWorn(x.id), on = picked.has(x.id);
    const busy = x.photoId && !x.description, id = esc(x.id);
    const pic = x.photoId
      ? `<img loading="lazy" decoding="async" draggable="false" data-photo="${esc(x.photoId)}" alt=""${photoUrls.get(x.photoId) ? ` src="${esc(photoUrls.get(x.photoId))}"` : ''}>`
      : `<span class="wd-no-photo">${icon('hanger')}<small>${esc((x.description || '文字衣物').slice(0, 42))}</small></span>`;
    const pressed = lib ? on : (multi ? on : worn);
    const label = lib ? (on ? '取消 ' : '选择 ') + x.name : (multi ? '选择 ' : worn ? '脱下 ' : '穿上 ') + x.name;
    return `<div class="wd-card" data-item="${id}" data-worn="${worn}" data-in="false" data-picked="${on}">
      <button type="button" class="wd-card-main" data-action="wear-item" data-id="${id}" aria-pressed="${pressed}" aria-label="${esc(label)}">
        <span class="wd-photo">${pic}<span class="wd-worn-pill"${worn ? '' : ' hidden'}>已穿</span><span class="wd-pick-ring">${icon('check')}</span>${busy ? '<span class="wd-busy-tag">识图中</span>' : ''}</span>
        <span class="wd-name">${esc(x.name)}</span>
      </button>
      <button type="button" class="wd-more" data-action="edit-item" data-id="${id}" aria-label="${esc(x.name)} 详情与编辑">${icon('more')}</button>
    </div>`;
  }

  function gridHtml() {
    const list = filteredItems(), slice = list.slice(0, limit), rest = list.length - slice.length;
    if (!list.length) {
      const scopeText = [cat, sub, season !== 'all' ? (WD_SEASONS.find(s => s.id === season)?.name || '') : ''].filter(Boolean).join(' · ');
      if (inLib()) return `<div class="wd-grid-empty">${icon('hanger')}<p>${query ? `没有找到「${esc(query)}」相关的衣服` : scopeText ? `「${esc(scopeText)}」这一格衣柜库里还没有衣服` : '衣柜库还是空的，点下面按钮添加衣服'}</p>
        <button type="button" class="wd-btn" data-action="add">${icon('add')}添加新衣服</button></div>`;
      return `<div class="wd-grid-empty">${icon('hanger')}<p>${query ? `没有找到「${esc(query)}」相关的衣服` : scopeText ? `「${esc(scopeText)}」这一格还没有衣服` : `${esc(who())}的衣柜里还没有这一类的衣服`}</p>
        <button type="button" class="wd-btn" data-action="library-add">${icon('add')}从衣柜库挑几件</button></div>`;
    }
    return `<div class="wd-grid">${slice.map(cardHtml).join('')}</div>`
      + (rest > 0 ? `<button type="button" class="wd-more-btn" data-action="load-more">再显示 ${Math.min(PAGE_SIZE, rest)} 件（还有 ${rest} 件）</button>` : '');
  }

  function selectBarHtml() {
    if (!multi && !picked.size) return '';
    return `<div class="wd-select-bar" role="toolbar" aria-label="批量操作">
      <span class="wd-select-count">已选 ${picked.size} 件</span>
      <button type="button" class="wd-btn wd-btn-primary" data-action="pick-wear" ${picked.size ? '' : 'disabled'}>穿上</button>
      <button type="button" class="wd-link-btn wd-danger" data-action="pick-remove" ${picked.size ? '' : 'disabled'}>移出${esc(who())}的衣柜</button>
      <button type="button" class="wd-link-btn" data-action="pick-cancel">取消</button>
    </div>`;
  }

  /** 批量改一批衣服：最多 5 个并发保存，改完一件算一件（失败不打断其余的）。 */
  async function runPatch(list, patchOf) {
    let i = 0, fail = 0;
    const worker = async () => {
      while (i < list.length) {
        const x = list[i++];
        try { await api.saveWardrobeItem({...x, ...patchOf(x), keepNaiTags: true}); } catch { fail++; }
      }
    };
    await Promise.all(Array.from({length: Math.min(5, list.length)}, worker));
    return fail;
  }

  /** 衣柜库页面底部的多选操作条（v4.9.60 起两行：上排已选/全选/清空，下排改标签 / 放进某人的衣柜 / 删除）。 */
  function libraryBarHtml() {
    if (!picked.size) return '';
    const list = filteredItems();
    const allOn = list.length > 0 && list.every(x => picked.has(x.id));
    return `<div class="wd-select-bar wd-libbar" role="toolbar" aria-label="批量操作">
      <div class="wd-libbar-top">
        <span class="wd-select-count">已选 ${picked.size} 件</span>
        <button type="button" class="wd-link-btn" data-action="lib-select-all">${allOn ? '取消全选' : `全选本页（${list.length}）`}</button>
        <button type="button" class="wd-link-btn" data-action="lib-clear-pick">清空</button>
      </div>
      <div class="wd-libbar-btns">
        <button type="button" class="wd-btn wd-lib-act" data-action="lib-bulk-tag">改标签</button>
        <button type="button" class="wd-btn wd-btn-primary wd-lib-act" data-action="lib-add-to-wardrobe">放进${esc(who())}的衣柜</button>
        <button type="button" class="wd-btn wd-lib-act wd-lib-del" data-action="lib-bulk-del">删除</button>
      </div>
    </div>`;
  }

  function checkMore() {
    if (v.disposed || !v.root.isConnected) return;
    const sc = v.root.querySelector('.wd-grid-scroll');
    if (!sc || !sc.clientHeight || sc.scrollTop + sc.clientHeight < sc.scrollHeight - 260) return;
    const list = filteredItems();
    if (list.length > limit) { limit += PAGE_SIZE; refreshGrid(false); }
  }

  // ---------- 局部刷新（不重画图片，不丢输入框焦点） ----------
  function refreshGrid(resetScroll = false) {
    const slot = v.root.querySelector('[data-grid-slot]');
    if (!slot) return render();
    slot.innerHTML = gridHtml();
    const subSlot = v.root.querySelector('[data-sub-slot]');
    if (subSlot) {
      const lefts = [...subSlot.querySelectorAll('.wd-tier-scroll')].map(x => x.scrollLeft);
      subSlot.innerHTML = subHtml();
      subSlot.hidden = !subSlot.innerHTML;
      [...subSlot.querySelectorAll('.wd-tier-scroll')].forEach((x, i) => { if (lefts[i]) x.scrollLeft = lefts[i]; });
    }
    const countEl = v.root.querySelector('[data-count-text]');
    if (countEl) countEl.textContent = `${filteredItems().length} 件`;
    if (resetScroll) { const sc = v.root.querySelector('.wd-grid-scroll'); if (sc) sc.scrollTop = 0; }
    scheduleThumbs();
  }
  function syncCardMarks() {
    const lib = inLib();
    for (const card of v.root.querySelectorAll('.wd-card')) {
      const id = card.dataset.item, worn = !lib && isWorn(id), sel = picked.has(id);
      card.dataset.worn = String(worn);
      card.dataset.in = 'false';
      card.dataset.picked = String(sel);
      const main = card.querySelector('.wd-card-main'), wornPill = card.querySelector('.wd-worn-pill');
      if (main) main.setAttribute('aria-pressed', String(lib ? sel : (multi ? sel : worn)));
      if (wornPill) wornPill.hidden = !worn;
    }
    for (const btnEl of v.root.querySelectorAll('.wd-person')) {
      const key = btnEl.dataset.owner, wrap = btnEl.querySelector('.wd-avatar-wrap'), has = all.wears.some(w => w.owner === key);
      btnEl.setAttribute('aria-pressed', String(key === owner));
      if (wrap && !wrap.querySelector('.wd-dressed-dot') && has) wrap.insertAdjacentHTML('beforeend', '<i class="wd-dressed-dot" aria-label="正在穿衣服"></i>');
      else if (wrap && wrap.querySelector('.wd-dressed-dot') && !has) wrap.querySelector('.wd-dressed-dot').remove();
    }
  }
  function refreshWearFab() {
    const cur = v.root.querySelector('.wd-fab');
    if (!cur) return;
    const n = wearCount(), on = n > 0;
    cur.dataset.on = on ? '1' : '0';
    cur.setAttribute('aria-label', `${who()}${on ? `已穿 ${n} 件，点击查看` : '还没穿衣服，点击查看'}`);
    const badge = cur.querySelector('.wd-fab-badge');
    if (badge) { badge.textContent = String(n || 0); badge.hidden = !on; }
  }
  function refreshWearUI() {
    refreshWearFab();
    if (wearSheetDlg?.live) renderWearSheetBody(wearSheetDlg);
    syncCardMarks();
  }
  function refreshCatsRail() {
    const rail = v.root.querySelector('.wd-cats');
    if (!rail) return;
    const top = rail.scrollTop;
    rail.innerHTML = catsRailHtml();
    rail.scrollTop = top;
  }
  function refreshMultiUI() {
    syncCardMarks();
    v.root.classList.toggle('wd-multi-on', !inLib() && !!(multi || picked.size));
    v.root.classList.toggle('wd-lib-picking', inLib() && !!picked.size);
    const bar = v.root.querySelector('[data-bar-slot]');
    if (bar) bar.innerHTML = inLib() ? libraryBarHtml() : selectBarHtml();
    const mt = v.root.querySelector('[data-action="toggle-multi"]');
    if (mt) mt.setAttribute('aria-pressed', String(multi));
  }

  // ---------- 角色衣柜：空状态 / 正文新衣 / 衣柜库（整页网格）/ AI 配衣 ----------
  function emptyStateHtml() {
    const name = esc(who());
    return `<div class="wd-empty">
      <div class="wd-empty-ic">${icon('hanger')}</div>
      <strong>「${name}」的衣柜还是空的</strong>
      <p>从衣柜库挑衣服放进来，或者让 AI 读${name}的设定，从衣柜库每种风格里挑几件合适的。</p>
      <div class="wd-empty-acts">
        <button type="button" class="wd-btn wd-btn-primary" data-action="library-add">${icon('add')}从衣柜库添加</button>
        <button type="button" class="wd-btn wd-empty-ai" data-action="ai-pick">AI 配衣</button>
      </div>
    </div>`;
  }

  /** 正文里新写的、衣柜里没有的衣服（穿着记录里没对上任何衣柜库衣服的单品）。 */
  function unhousedList() {
    const w = currentWear();
    if (!w || !Array.isArray(w.pieces)) return [];
    const pool = wardrobePool(owner);
    return w.pieces.filter(p => {
      if (!p?.description) return false;
      if (p.itemId && all.items.some(x => x.id === p.itemId)) return false;
      const name = String(p.name || '').trim();
      return !pool.some(x => x.description === p.description || (name && x.name === name));
    });
  }
  function unhousedHtml() {
    const list = unhousedList();
    if (!list.length) return '';
    const names = list.map(p => p.name || '衣物').slice(0, 3).join('、');
    return `<div class="wd-unhoused"><span>正文新写了 ${list.length} 件衣柜里没有的衣服：<strong>${esc(names)}${list.length > 3 ? ' 等' : ''}</strong></span>
      <button type="button" class="wd-role-btn" data-action="adopt-pieces">放进${esc(who())}的衣柜</button></div>`;
  }
  async function adoptPieces() {
    const list = unhousedList();
    if (!list.length) return;
    const pool = wardrobePool(owner), ids = new Set(memberRefs(owner)), added = [];
    try {
      for (const p of list) {
        const pname = String(p.name || '').trim();
        const findExisting = list2 => list2.find(x => x.description === p.description || (pname && x.name === pname));
        let item = p.itemId ? all.items.find(x => x.id === p.itemId) : null;
        item ||= findExisting(pool) || findExisting(all.items);
        if (!item) {
          const text = `${p.name || ''} ${p.category || ''} ${p.description || ''}`;
          const pin = guessWardrobePin(text, [...WD_STYLE_ORDER, ...WD_ACCESSORY_ORDER], WD_STYLE_ORDER);
          item = await api.saveWardrobeItem({owner: SHARED_OWNER, shared: true, name: p.name || '', description: p.description, ...pinFields(pin)});
        }
        if (item && !ids.has(item.id)) { ids.add(item.id); added.push(item.id); }
      }
      if (added.length) await writeMembers(owner, [...ids]);
      await loadWears();
      await load();
      ctx.notify(added.length ? `已把 ${added.length} 件放进${who()}的衣柜，同时存进衣柜库` : '这些衣服已经在衣柜里了');
    } catch (error) { ctx.notify(error.message, {error: true}); }
  }

  // ---------- AI 配衣（从衣柜库每种风格挑 5–10 件，先预览再入库） ----------
  let picking = false;
  async function aiPickFlow() {
    if (picking) return;
    if (typeof api.wardrobePick !== 'function') { ctx.notify('当前插件版本还没有 AI 配衣接口，请刷新酒馆页面（Ctrl+F5）后再试', {error: true}); return; }
    if (!all.items.length) { ctx.notify('衣柜库还是空的，先去添加或从「购物」放进衣服', {error: true}); return; }
    const targetOwner = owner, name = who(targetOwner);
    const catalog = WD_STYLE_ORDER.map(style => ({
      style,
      items: all.items.filter(x => wdTopKeys(x).includes(style))
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 24)
        .map(x => ({id: x.id, name: x.name, part: wdPartOf(x) || '', desc: String(x.description || '').replace(/\s+/g, ' ').slice(0, 20)})),
    })).filter(g => g.items.length);
    if (!catalog.length) { ctx.notify('衣柜库里还没有能按风格分类的衣服，先去衣柜库添加几件', {error: true}); return; }
    if (!await ctx.confirm(`给「${name}」AI 配衣？`, `会读${name}的设定，从衣柜库每种风格里挑 5–10 件合适的；挑完先给你过目，确认后才放进 TA 的衣柜（已经在里面的不会重复加）。`, {over: true})) return;
    picking = true;
    const wait = ctx.dialog('AI 配衣', `<div class="wd-sheet wd-ai-wait"><p class="wd-sheet-hint">正在读「${esc(name)}」的设定，从衣柜库里每种风格挑 5–10 件合适的衣服……</p><p class="wd-sheet-hint" style="margin-top:6px;opacity:.8">用的是你的文字模型，一般几秒到十几秒，请稍等。</p></div>`, {over: true});
    try {
      const got = await api.wardrobePick({owner: targetOwner, wearer: name, catalog});
      if (wait.live) wait.close();
      showPickPreview(got?.picks || [], targetOwner, name);
    } catch (error) {
      if (wait.live) wait.close();
      const rawMsg = String(error?.message || '').trim();
      ctx.notify(/[㐀-鿿]/.test(rawMsg) ? rawMsg : `AI 配衣没成功：${rawMsg || '未知错误，再试一次'}`, {error: true});
    } finally { picking = false; }
  }
  function showPickPreview(picks, targetOwner = owner, targetName = who(targetOwner)) {
    const byId = new Map(all.items.map(x => [x.id, x]));
    const groups = (picks || []).map(g => ({style: g.style, items: (g.ids || []).map(id => byId.get(id)).filter(Boolean)})).filter(g => g.items.length);
    if (!groups.length) { ctx.notify('AI 这次没挑出合适的衣服，请再点一次试试', {error: true}); return; }
    const already = new Set(memberRefs(targetOwner));
    const selected = new Set();
    for (const g of groups) for (const x of g.items) if (!already.has(x.id)) selected.add(x.id);
    const total = groups.reduce((n, g) => n + g.items.length, 0);
    const d = ctx.dialog(`AI 给「${targetName}」挑了 ${total} 件`, `<div class="wd-ai-view" data-ai-root></div>`, {over: true});
    const urls = new Map(), asking = new Set();

    const cardHtml = x => {
      const owned = already.has(x.id), on = selected.has(x.id);
      const pic = x.photoId
        ? `<img data-ai-photo="${esc(x.photoId)}" alt="" loading="lazy" decoding="async"${urls.has(x.photoId) ? ` src="${esc(urls.get(x.photoId))}"` : ''}>`
        : `<span class="wd-no-photo">${icon('hanger')}<small>${esc(String(x.description || x.name || '').slice(0, 24))}</small></span>`;
      return `<div class="wd-ai-card" data-ai-card="${esc(x.id)}" data-on="${on}" data-owned="${owned}">
        <button type="button" class="wd-ai-pick" data-ai-pick="${esc(x.id)}" aria-pressed="${on}" ${owned ? 'disabled' : ''} aria-label="${esc((on ? '取消 ' : '选择 ') + x.name)}">
          <span class="wd-ai-photo">${pic}<span class="wd-ai-ring">${icon('check')}</span><span class="wd-ai-owned">已在</span></span>
          <span class="wd-ai-name">${esc(x.name)}</span>
        </button>
      </div>`;
    };

    d.body.innerHTML = `<div class="wd-ai-view" data-ai-root>
      <div class="wd-ai-top">
        <p class="wd-ai-hint">点图片勾选或取消${already.size ? `（标「已在」的 ${already.size} 件已在 TA 衣柜里，会自动跳过）` : ''}。</p>
        <span class="wd-ai-quick"><button type="button" data-ai-all="1">全选</button><button type="button" data-ai-all="0">全不选</button></span>
      </div>
      <div class="wd-ai-groups">${groups.map((g, gi) => {
        const ids = g.items.filter(x => !already.has(x.id)).map(x => x.id);
        const onCount = ids.filter(id => selected.has(id)).length;
        const allOn = ids.length > 0 && onCount === ids.length;
        return `<div class="wd-ai-group" data-ai-group-box="${gi}">
          <div class="wd-ai-group-head">
            <strong>${esc(g.style)}</strong>
            <span class="wd-ai-g-side"><small data-g-count="${gi}">已选 ${onCount}/${ids.length}</small><button type="button" class="wd-ai-g-all" data-ai-group="${gi}" data-act-mode="${allOn ? 'off' : 'on'}" ${ids.length ? '' : 'disabled'}>${allOn ? '全不选' : '全选'}</button></span>
          </div>
          <div class="wd-ai-grid">${g.items.map(cardHtml).join('')}</div>
        </div>`;
      }).join('')}</div>
      <div class="wd-ai-foot">
        <span class="wd-ai-sel" data-ai-sel></span>
        <button type="button" class="wd-ai-apply-btn" data-ai-apply>加入${esc(targetName)}的衣柜</button>
      </div>
    </div>`;

    const root = d.body.querySelector('[data-ai-root]');
    const updateUi = () => {
      if (!root) return;
      groups.forEach((g, gi) => {
        const ids = g.items.filter(x => !already.has(x.id)).map(x => x.id);
        const onCount = ids.filter(id => selected.has(id)).length;
        const allOn = ids.length > 0 && onCount === ids.length;
        const cnt = root.querySelector(`[data-g-count="${gi}"]`);
        if (cnt) cnt.textContent = `已选 ${onCount}/${ids.length}`;
        const gb = root.querySelector(`[data-ai-group="${gi}"]`);
        if (gb) { gb.dataset.actMode = allOn ? 'off' : 'on'; gb.textContent = allOn ? '全不选' : '全选'; }
      });
      const selEl = root.querySelector('[data-ai-sel]');
      if (selEl) selEl.textContent = `已选 ${selected.size} 件`;
      const applyBtn = root.querySelector('[data-ai-apply]');
      if (applyBtn) applyBtn.disabled = !selected.size;
    };

    const loadThumbs = () => {
      if (!d.live || !root) return;
      for (const img of root.querySelectorAll('img[data-ai-photo]')) {
        const id = img.dataset.aiPhoto;
        if (!id || img.getAttribute('src')) continue;
        if (urls.has(id)) { img.src = urls.get(id); continue; }
        if (asking.has(id)) continue;
        asking.add(id);
        const ask = typeof api.photoThumb === 'function' ? api.photoThumb(id) : thumbBlob(api, {id});
        Promise.resolve(ask).then(blob => {
          asking.delete(id);
          if (!blob || !d.live) return;
          const url = win.URL.createObjectURL(blob);
          urls.set(id, url);
          if (root) for (const el of root.querySelectorAll('img[data-ai-photo]')) if (el.dataset.aiPhoto === id && !el.getAttribute('src')) el.src = url;
        }).catch(() => { asking.delete(id); });
      }
    };

    d.body.addEventListener('scroll', () => loadThumbs(), {passive: true});
    root?.addEventListener('click', async e => {
      const tg = e.target.closest('[data-ai-pick]');
      if (tg) {
        const id = tg.dataset.aiPick;
        if (already.has(id)) return;
        const card = tg.closest('[data-ai-card]');
        if (selected.has(id)) { selected.delete(id); card?.setAttribute('data-on', 'false'); tg.setAttribute('aria-pressed', 'false'); }
        else { selected.add(id); card?.setAttribute('data-on', 'true'); tg.setAttribute('aria-pressed', 'true'); }
        updateUi();
        return;
      }
      const gall = e.target.closest('[data-ai-all]');
      if (gall) {
        const want = gall.dataset.aiAll === '1';
        for (const g of groups) for (const x of g.items) {
          if (already.has(x.id)) continue;
          if (want) selected.add(x.id); else selected.delete(x.id);
        }
        for (const c of root.querySelectorAll('[data-ai-card]')) {
          const id = c.dataset.aiCard, on = selected.has(id);
          c.setAttribute('data-on', String(on));
          c.querySelector('[data-ai-pick]')?.setAttribute('aria-pressed', String(on));
        }
        updateUi();
        return;
      }
      const gbtn = e.target.closest('[data-ai-group]');
      if (gbtn) {
        const gi = Number(gbtn.dataset.aiGroup), want = gbtn.dataset.actMode !== 'on' ? false : true;
        // 当前已全选（mode='off'）就点成清空，否则全选
        const targetOn = gbtn.dataset.actMode === 'off' ? false : true;
        const items = groups[gi]?.items || [];
        for (const x of items) {
          if (already.has(x.id)) continue;
          if (targetOn) selected.add(x.id); else selected.delete(x.id);
        }
        for (const x of items) {
          const c = root.querySelector(`[data-ai-card="${x.id}"]`);
          if (!c || already.has(x.id)) continue;
          const on = selected.has(x.id);
          c.setAttribute('data-on', String(on));
          c.querySelector('[data-ai-pick]')?.setAttribute('aria-pressed', String(on));
        }
        updateUi();
        return;
      }
      const apply = e.target.closest('[data-ai-apply]');
      if (apply) {
        if (apply.disabled) return;
        apply.disabled = true;
        apply.textContent = '正在加入…';
        try {
          const have = memberRefs(targetOwner), add = [...selected].filter(id => !already.has(id) && !have.includes(id));
          if (add.length) await writeMembers(targetOwner, [...have, ...add]);
          d.close(); await load();
          ctx.notify(add.length ? `已为${targetName}从衣柜库挑了 ${add.length} 件放进衣柜` : '挑的衣服已经都在衣柜里了');
        } catch (error) {
          apply.disabled = false;
          apply.textContent = `加入${targetName}的衣柜`;
          ctx.notify('放进衣柜没成功：' + (error?.message || ''), {error: true});
        }
      }
    });

    d.onClose(() => { for (const u of urls.values()) { try { win.URL.revokeObjectURL(u); } catch { /* ignore */ } } urls.clear(); });
    updateUi();
    loadThumbs();
    win.setTimeout(loadThumbs, 120);
  }

  function render() {
    if (v.disposed) return;
    const lib = inLib();
    const list = owners();
    if (!list.some(o => o.key === owner)) owner = fallbackOwner(list);
    try { win.localStorage.setItem(LAST_OWNER_KEY, owner); } catch { /* ignore */ }
    if (cat) {
      const allKeys = catsRailKeys();
      if (!allKeys.includes(cat)) { cat = ''; sub = ''; }
    }
    if (season !== 'all' && !WD_SEASONS.some(s => s.id === season)) season = 'all';
    if (cat && season !== 'all' && !isStyleCat(cat)) season = 'all';
    if (sub && !poolFor().some(x => wdPartOf(x) === sub && (!cat || wdTopKeys(x).includes(cat)))) sub = '';
    if (cat && wdIsAccessoryCat(cat)) accOpen = true;
    if (accSub && !(cat && wdIsAccessoryCat(cat) && poolFor().some(x => wdTopKeys(x).includes(cat) && wdAccessorySubOf(x) === accSub))) accSub = '';
    const subMarkup = subHtml();
    const poolCount = poolFor().length, isEmpty = poolCount === 0, showEmptyState = isEmpty && !lib;
    v.draw(`<div class="wd-top">
        <div class="wd-nav">
          ${wdScopeSwitchHtml(scope)}
          <div class="wd-nav-actions">
            ${wdStoreBtnHtml(false)}
            <button type="button" class="wd-circle-btn" data-action="menu" aria-label="衣柜设置与工具">${icon('more')}</button>
          </div>
        </div>
        ${lib ? `<div class="wd-rolebar">
          <span class="wd-role-title">衣柜库 <i>·</i> ${poolCount} 件</span>
          <span class="wd-role-acts">
            <button type="button" class="wd-role-btn wd-role-ai" data-action="add">${icon('add')}添加新衣服</button>
          </span>
        </div>` : `${peopleHtml(list)}
        <div class="wd-rolebar">
          <span class="wd-role-title">${esc(who())} <i>·</i> ${poolCount} 件</span>
          <span class="wd-role-acts">
            <button type="button" class="wd-role-btn" data-action="library-add">${icon('add')}从衣柜库</button>
            <button type="button" class="wd-role-btn wd-role-ai" data-action="ai-pick">AI 配衣</button>
          </span>
        </div>`}
      </div>
      <div class="wd-body${showEmptyState ? ' wd-body-empty' : ''}">
        ${isEmpty ? '' : `<aside class="wd-cats" data-keep-scroll="wd-cats" aria-label="衣服分类">${catsRailHtml()}</aside>`}
        <section class="wd-main">
          ${lib ? '' : unhousedHtml()}
          ${showEmptyState ? emptyStateHtml() : `
          <div class="wd-toolbar">
            <label class="wd-search">${icon('search')}<input type="search" data-wd-search="1" value="${esc(query)}" placeholder="搜索名字或款式" aria-label="搜索衣服" autocomplete="off">${query ? `<button type="button" data-action="clear-search" aria-label="清空搜索">${icon('close')}</button>` : ''}</label>
            ${lib ? '' : `<button type="button" class="wd-multi-btn" data-action="toggle-multi" aria-pressed="${multi}">${multi ? '完成' : '多选'}</button>`}
          </div>
          <div class="wd-subs" data-sub-slot ${subMarkup ? '' : 'hidden'}>${subMarkup}</div>
          <div class="wd-list-meta"><span data-count-text>${filteredItems().length} 件</span><span class="wd-meta-tip">${lib ? '点衣服选中，再加入某人的衣柜' : '点衣服穿上/脱下'}</span></div>
          <div class="wd-grid-scroll" data-keep-scroll="wd-grid"><div data-grid-slot>${gridHtml()}</div></div>`}
        </section>
      </div>
      <div data-bar-slot>${lib ? libraryBarHtml() : selectBarHtml()}</div>
      ${lib ? '' : wearFabHtml()}`);
    v.root.classList.toggle('wd-multi-on', !lib && !!(multi || picked.size));
    v.root.classList.toggle('wd-in-library', lib);
    v.root.classList.toggle('wd-lib-picking', lib && !!picked.size);
    scheduleThumbs();
  }
  const catsRailKeys = () => wdCategoryGroups(poolFor(), extraCats).flatMap(g => g.keys.map(x => x.key));

  async function load() {
    const ticket = ++turn, got = await api.wardrobe();
    if (v.disposed || ticket !== turn) return;
    all = {members: [], ...got};
    loadedOnce = true;
    for (const id of [...picked]) if (!all.items.some(x => x.id === id)) picked.delete(id);
    render();
  }

  /** 只换了谁穿什么：局部刷新正在穿卡片与卡片角标，不动图片网格，绝不闪烁。 */
  async function loadWears() {
    const got = await api.wardrobe();
    if (v.disposed) return;
    all = {members: [], ...got};
    refreshWearUI();
  }

  // ---------- 穿衣、脱衣、代入正文 ----------
  const piecesOf = ids => ids.flatMap(id => {
    const item = all.items.find(x => x.id === id);
    return item?.description ? [{itemId: id, name: item.name, category: item.category, description: item.description, ...(item.naiTags ? {tags: item.naiTags} : {})}] : [];
  });

  // 换装串行队列：快速连点多件时按顺序执行，避免后一次读到旧穿着把前一次覆盖掉
  let wearQueue = Promise.resolve();
  const runWearOp = fn => {
    const next = wearQueue.then(fn).catch(err => { console.warn('[wardrobe] wear failed', err); ctx.notify('换装保存失败，请再点一次', {error: true}); });
    wearQueue = next;
    return next;
  };

  function putOnItems(targets, {quiet = false} = {}) {
    return runWearOp(async () => {
      targets = targets.filter(Boolean);
      if (!targets.length) return;
      const missing = targets.find(x => !x.description);
      if (missing) {
        ctx.notify(`「${missing.name}」还没有文字描述，先补一下描述或等识图完成`, {error: true});
        itemSheet(missing.id);
        return;
      }
      const wear = currentWear();
      let ids = (Array.isArray(wear?.items) ? [...wear.items] : (wear?.pieces || []).map(p => p.itemId).filter(Boolean)).filter(id => wardrobePool(owner).some(x => x.id === id));
      for (const item of targets) ids = wdNextIdsOnWear(wardrobePool(owner), ids, item);
      const pieces = piecesOf(ids), text = composeWearText(pieces);
      if (!text) { ctx.notify('先给选中的衣服写一下描述', {error: true}); return; }
      await api.setWardrobeWear({owner, text, items: ids, pieces, from: 'phone'});
      if (multi) { multi = false; picked.clear(); refreshMultiUI(); }
      await loadWears();
      if (!quiet) ctx.notify(`${who()}穿上了 ${targets.length > 1 ? targets.length + ' 件' : `「${targets[0].name}」`}，下一次正文自动代入`);
    });
  }

  function removeItemsById(ids) {
    return runWearOp(async () => {
      ids = new Set(ids);
      const w = currentWear();
      if (!w) return;
      const left = (w.items || []).filter(id => !ids.has(id) && all.items.some(x => x.id === id));
      if (!left.length) {
        await api.clearWardrobeWear(owner);
        await loadWears();
        return;
      }
      const pieces = piecesOf(left);
      await api.setWardrobeWear({owner, text: composeWearText(pieces) || w.text, items: left, pieces, from: 'phone'});
      await loadWears();
    });
  }

  function toggleWear(id) {
    return runWearOp(async () => {
      const item = all.items.find(x => x.id === id);
      if (!item) return;
      // 队列内重新判断当前是否已穿，连点两次同一件也能正确「穿上→脱下」
      const w = currentWear();
      const wornIds = new Set(w?.items || (w?.pieces || []).map(p => p.itemId));
      if (wornIds.has(id)) {
        const left = [...wornIds].filter(x => x !== id && all.items.some(x2 => x2.id === x));
        if (!left.length) await api.clearWardrobeWear(owner);
        else {
          const pieces = piecesOf(left);
          await api.setWardrobeWear({owner, text: composeWearText(pieces) || w.text, items: left, pieces, from: 'phone'});
        }
        await loadWears();
        ctx.notify(`脱下了「${item.name}」`);
      } else {
        if (!item.description) {
          ctx.notify(`「${item.name}」还没有文字描述，先补一下描述或等识图完成`, {error: true});
          itemSheet(item.id);
          return;
        }
        let ids = [...wornIds].filter(x => wardrobePool(owner).some(it => it.id === x));
        ids = wdNextIdsOnWear(wardrobePool(owner), ids, item);
        const pieces = piecesOf(ids), text = composeWearText(pieces);
        if (!text) { ctx.notify('先给选中的衣服写一下描述', {error: true}); return; }
        await api.setWardrobeWear({owner, text, items: ids, pieces, from: 'phone'});
        if (multi) { multi = false; picked.clear(); refreshMultiUI(); }
        await loadWears();
        ctx.notify(`${who()}穿上了「${item.name}」，下一次正文自动代入`);
      }
    });
  }

  async function applyToStory() {
    const w = currentWear();
    if (!w) { ctx.notify('先给' + who() + '选几件衣服穿上吧'); return; }
    await api.setWardrobeWear({owner, text: w.text, items: w.items, setId: w.setId, tags: w.tags, pieces: w.pieces, layering: w.layering, from: 'phone'});
    await loadWears();
    ctx.notify(`已代入：下一次生成正文时，${who()}会穿这身出现`);
  }

  function editWearText() {
    const w = currentWear(), name = who();
    const d = ctx.dialog(`手改${name}的穿着`, `<div class="wd-sheet">
      <p class="wd-sheet-hint">这里写的是${name}此刻穿在身上的衣服，保存后下一次生成正文会按这段文字穿。</p>
      ${field('穿着描述', textArea('wearText', w?.text || '', `rows="5" maxlength="${WARDROBE_LIMITS.wear}" placeholder="例如：米白色针织开衫配深棕百褶裙，脚踩黑色乐福鞋……"`))}
      <div class="actions"><button type="button" class="primary" data-action="save-wear-text">保存并代入正文</button></div>
    </div>`, {over: true});
    d.body.addEventListener('click', async e => {
      if (!e.target.closest('[data-action=save-wear-text]')) return;
      const text = d.body.querySelector('[data-field=wearText]').value.trim();
      if (!text) { ctx.notify('写一下穿了什么', {error: true}); return; }
      try {
        // 微调文字时保留已挂的单品关联，角标数字与卡片「已穿」标记不丢；想清空可用「全脱」
        await api.setWardrobeWear({owner, text, items: w?.items || [], pieces: w?.pieces || [], from: 'phone'});
        d.close();
        await loadWears();
        ctx.notify('已更新，下一次正文自动代入');
      } catch (error) { ctx.notify(error.message, {error: true}); }
    });
  }

  // ---------- 添加衣服 ----------
  const pinForCurrent = () => {
    if (!cat) return null;
    const isStyle = isStyleCat(cat);
    return {cat, sub: isStyle ? sub : (wdIsAccessoryCat(cat) ? accSub : ''), isStyle};
  };

  function addSheet() {
    let stored = null;
    try { stored = win.localStorage.getItem(BATCH_KEY); } catch { /* ignore */ }
    const value = stored === null ? WARDROBE_RECOGNITION_BATCH : Number(stored);
    const initial = Number.isInteger(value) && value >= 0 && value <= WARDROBE_RECOGNITION_MAX ? value : WARDROBE_RECOGNITION_BATCH;
    const choices = [['0', '导入后先不识别'], ...Array.from({length: WARDROBE_RECOGNITION_MAX}, (_, i) => [String(i + 1), `${i + 1} 张／批`])];
    const where = cat ? `${cat}${sub ? ' · ' + sub : ''}` : '衣柜库';
    const d = ctx.dialog('添加衣服', `<div class="wd-sheet">
      <div class="wd-add-target"><span>先放进</span><strong>${esc(where)}</strong></div>
      <p class="wd-sheet-hint">新衣服会存进衣柜库，同时放进「${esc(who())}」的衣柜；之后可以再从衣柜库分给别人。</p>
      <div class="pick-list wd-add-list">
        <label class="list-row file-button">${icon('image')}<span><strong>拍照或选图片</strong><small>可多选，自动识别并归到上面的分类</small></span><input type="file" accept="${PHOTO_TYPES}" multiple data-add-files aria-label="拍照或选图片"></label>
        <button type="button" class="list-row" data-add="album">${icon('album')}<span><strong>从酒馆相册选</strong><small>直接复用相册里的图片</small></span></button>
        <button type="button" class="list-row" data-add="words">${icon('edit')}<span><strong>手动添加一件</strong><small>自己写名字、分类和外观描述</small></span></button>
      </div>
      ${field('识图批次', select('recognition-batch', initial, choices))}
    </div>`);
    const sizeBox = d.body.querySelector('[data-field=recognition-batch]');
    sizeBox.addEventListener('change', () => { try { win.localStorage.setItem(BATCH_KEY, sizeBox.value); } catch { /* ignore */ } });
    d.body.addEventListener('change', e => {
      const files = [...(e.target.closest('[data-add-files]')?.files || [])];
      if (!files.length) return;
      const batch = Number(sizeBox.value), pin = pinForCurrent();
      d.close();
      addFiles(files, batch, pin).catch(error => ctx.notify(error.message, {error: true}));
    });
    d.body.addEventListener('click', e => {
      const how = e.target.closest('[data-add]')?.dataset.add;
      if (!how) return;
      const batch = Number(sizeBox.value), pin = pinForCurrent();
      d.close();
      if (how === 'album') pickFromAlbum(batch, pin).catch(error => ctx.notify(error.message, {error: true}));
      if (how === 'words') itemSheet(null, {pin});
    });
  }

  const pinFields = pin => {
    if (!pin?.cat) return {category: '', collections: [], subCategory: ''};
    if (pin.isStyle) return {collections: [pin.cat], category: pin.sub || '', subCategory: ''};
    return {category: pin.cat, collections: [], subCategory: wdIsAccessoryCat(pin.cat) ? (pin.sub || '') : ''};
  };

  /** 新衣服存进衣柜库后，顺手放进当前角色的衣柜（成员表）。 */
  async function joinCurrentWardrobe(ids) {
    if (!ids.length) return;
    try { await writeMembers(owner, [...memberRefs(owner), ...ids]); }
    catch (error) { ctx.notify(error.message, {error: true}); }
  }

  async function addFiles(files, batchSize, pin) {
    const name = fileSafe(who()), ids = [];
    let dups = 0, err = '';
    if (files.length > AT_ONCE) ctx.notify(`一次最多放 ${AT_ONCE} 件，先放前 ${AT_ONCE} 件`);
    try {
      for (const [i, file] of files.slice(0, AT_ONCE).entries()) {
        const photo = await api.addPhoto({name: `衣柜-${name}-${Date.now()}${i ? '-' + i : ''}.${extOf(file)}`, blob: file});
        const saved = await api.saveWardrobeItem({owner: SHARED_OWNER, shared: true, photoId: photo.id, ...pinFields(pin)});
        // 防重复：同一张图衣柜里已经有了 → 跳过，删掉刚上传的多余照片
        if (saved?.deduped) { dups++; try { await api.deletePhoto?.(photo.id); } catch { /* ignore */ } continue; }
        ids.push(saved.id);
      }
    } catch (error) {
      err = error.message;
    }
    await joinCurrentWardrobe(ids);
    if (ids.length && batchSize) await recognizeAll(ids, {batchSize, pin, dups});
    else if (ids.length) { ctx.notify(`已放进衣柜库，也加入${who()}的衣柜` + (dups ? `（另有 ${dups} 张衣柜里已经有了，自动跳过）` : '')); await load(); }
    else if (dups) { await load(); ctx.notify(`这 ${dups} 张图衣柜里已经有了，没有重复添加`); }
    if (err) ctx.notify(err, {error: true});
  }

  async function pickFromAlbum(batchSize, pin) {
    const exclude = new Set(all.items.flatMap(wardrobePhotos));
    const selection = await pickReplacement(ctx, api, {title: '从相册选衣服', device: false, exclude, multiple: AT_ONCE, confirmLabel: '放进衣柜', unit: '件'});
    if (!selection?.length || v.disposed) return;
    const ids = [];
    let dups = 0, err = '';
    try {
      for (const photoId of selection) {
        const saved = await api.saveWardrobeItem({owner: SHARED_OWNER, shared: true, photoId, ...pinFields(pin)});
        // 防重复：这张图的画面已经在衣柜里了 → 跳过（相册里这张图保留不动）
        if (saved?.deduped) { dups++; continue; }
        ids.push(saved.id);
      }
    } catch (error) {
      err = error.message;
    }
    await joinCurrentWardrobe(ids);
    if (ids.length && batchSize) await recognizeAll(ids, {batchSize, pin, dups});
    else if (ids.length) { ctx.notify(`已放进衣柜库，也加入${who()}的衣柜` + (dups ? `（另有 ${dups} 张衣柜里已经有了，自动跳过）` : '')); await load(); }
    else if (dups) { await load(); ctx.notify(`这 ${dups} 张图衣柜里已经有了，没有重复添加`); }
    if (err) ctx.notify(err, {error: true});
  }

  async function recognizeAll(ids, {onlyEmpty = true, batchSize = 1, pin = null, dups = 0} = {}) {
    if (batchSize > 1 && ids.length > 1 && !api.wardrobeRecognizeBatch) {
      ctx.notify('当前版本不支持批量识图，已先放入衣柜');
      batchSize = 1;
    }
    let failed = '', count = 0;
    try {
      for (let i = 0; i < ids.length; i += batchSize) {
        const group = ids.slice(i, i + batchSize);
        if (group.length > 1 && api.wardrobeRecognizeBatch) count += (await api.wardrobeRecognizeBatch(group)).length;
        else { await api.wardrobeRecognize(group[0], {onlyEmpty}); count++; }
      }
    } catch (error) { failed = error.message; }
    // 保证落在用户当前选的分类里（识图只补名字/细分/描述，不把衣服踢出用户选的大类）
    if (pin?.cat) {
      try {
        const latest = (await api.wardrobe()).items;
        for (const id of ids) {
          const item = latest.find(x => x.id === id);
          if (!item) continue;
          const next = pinFields(pin);
          if (pin.isStyle && !pin.sub && item.category) next.category = wdAliasOf(item.category);
          if (item.category !== next.category || JSON.stringify(item.collections || []) !== JSON.stringify(next.collections)) {
            await api.saveWardrobeItem({...item, category: wdAliasOf(next.category || item.category || ''), collections: next.collections, keepNaiTags: true});
          }
        }
      } catch { /* keep what recognition saved */ }
    }
    await load();
    const dupTxt = dups ? `（另有 ${dups} 张衣柜里已经有了，自动跳过）` : '';
    if (count < ids.length) ctx.notify(`已放入 ${ids.length} 件，识别完成 ${count} 件，其余可点「⋯」手动写描述。${failed ? '（' + failed + '）' : ''}${dupTxt}`, {error: !!failed});
    else ctx.notify(`已放进 ${ids.length} 件衣服并识别好了${dupTxt}`);
  }

  // ---------- 多图编辑组件 ----------
  function mountPhotoGallery(d, {initial = [], alt = '衣物照片', addLabel = '添加图片', onChange = () => {}} = {}) {
    const host = d.body.querySelector('[data-photo-gallery]');
    const entries = initial.slice(0, WARDROBE_PHOTO_MAX).map(entry => ({...entry, thumbUrl: '', fullUrl: '', loadingThumb: false}));
    const createdUrls = [];
    let active = 0, viewer = null;
    const trackUrl = blob => { const u = win.URL.createObjectURL(blob); createdUrls.push(u); return u; };
    function ensureThumb(entry) {
      if (entry.thumbUrl || entry.loadingThumb) return;
      entry.loadingThumb = true;
      const promise = entry.file
        ? Promise.resolve(entry.file)
        : previewBlob(api, entry.photoId).then(small => small || api.getPhoto(entry.photoId).then(p => p?.blob || null));
      promise.then(blob => {
        if (!blob || !d.live || !entries.includes(entry)) return;
        entry.thumbUrl = trackUrl(blob);
        paintUrls();
      }).catch(() => {}).finally(() => { entry.loadingThumb = false; });
    }
    function paintUrls() {
      const mainImg = host.querySelector('.wd-gal-main img'), current = entries[active];
      if (mainImg && current?.thumbUrl) mainImg.src = current.thumbUrl;
      for (const b of host.querySelectorAll('[data-gallery-idx]')) {
        const entry = entries[Number(b.dataset.galleryIdx)], img = b.querySelector('img');
        if (img && entry?.thumbUrl) img.src = entry.thumbUrl;
      }
    }
    function draw() {
      if (active >= entries.length) active = Math.max(0, entries.length - 1);
      for (const entry of entries) ensureThumb(entry);
      const current = entries[active], canAdd = entries.length < WARDROBE_PHOTO_MAX;
      if (!entries.length) {
        host.innerHTML = `<button type="button" class="wd-gal-empty" data-action="gallery-add">${icon('image')}<span>${esc(addLabel)}（可选）</span></button>`;
        onChange(entries.length);
        return;
      }
      const thumbs = entries.length > 1 ? `<div class="wd-gal-thumbs">${entries.map((entry, idx) =>
        `<button type="button" class="wd-gal-thumb" data-gallery-idx="${idx}" aria-pressed="${idx === active}"><img alt="">${idx === 0 ? '<i>封面</i>' : ''}</button>`).join('')}${canAdd ? `<button type="button" class="wd-gal-thumb-add" data-action="gallery-add" aria-label="补充图片">${icon('add')}</button>` : ''}</div>` : '';
      host.innerHTML = `<button type="button" class="wd-gal-main" data-action="gallery-zoom" aria-label="放大照片"><img alt="${esc(alt)}">${entries.length > 1 ? `<span class="wd-gal-num">${active + 1}/${entries.length}</span>` : ''}</button>${thumbs}
        <div class="wd-gal-actions">${entries.length === 1 && canAdd ? `<button type="button" class="wd-link-btn" data-action="gallery-add">＋ 补图</button>` : ''}${active > 0 ? '<button type="button" class="wd-link-btn" data-action="gallery-cover">设为封面</button>' : ''}<button type="button" class="wd-link-btn wd-danger" data-action="gallery-remove">移除这张图</button></div>`;
      onChange(entries.length);
    }
    function openAddDialog() {
      const left = WARDROBE_PHOTO_MAX - entries.length;
      if (left <= 0) return;
      const picker = ctx.dialog('添加配图', `<div class="pick-list wd-sheet">
        <label class="list-row file-button">${icon('image')}<span><strong>拍照或选图片</strong><small>还可添加 ${left} 张（正面/背面/细节）</small></span><input type="file" accept="${PHOTO_TYPES}" multiple data-gallery-files></label>
        <button type="button" class="list-row" data-gallery-pick="album">${icon('album')}<span><strong>从酒馆相册选</strong><small>还可添加 ${left} 张</small></span></button></div>`, {over: true});
      picker.body.addEventListener('change', e => {
        const files = [...(e.target.closest('[data-gallery-files]')?.files || [])];
        if (!files.length) return;
        picker.close();
        const space = WARDROBE_PHOTO_MAX - entries.length;
        for (const f of files.slice(0, space)) entries.push({file: f, thumbUrl: '', fullUrl: '', loadingThumb: false});
        active = entries.length - 1;
        draw();
      });
      picker.body.addEventListener('click', async e => {
        if (!e.target.closest('[data-gallery-pick=album]')) return;
        picker.close();
        try {
          const exclude = new Set(entries.map(x => x.photoId).filter(Boolean));
          const selection = await pickReplacement(ctx, api, {title: '从相册选配图', over: true, device: false, exclude, multiple: left, confirmLabel: '添加', unit: '张'});
          if (!selection?.length || !d.live) return;
          for (const pid of selection.slice(0, left)) if (!entries.some(x => x.photoId === pid)) entries.push({photoId: pid, thumbUrl: '', fullUrl: '', loadingThumb: false});
          active = entries.length - 1;
          draw();
        } catch (error) { ctx.notify(error.message, {error: true}); }
      });
    }
    async function zoom(button) {
      if (!entries.length || button.disabled) return;
      button.disabled = true;
      try {
        const items = [];
        for (const [idx, entry] of entries.entries()) {
          if (!entry.fullUrl) {
            const blob = entry.file || (await api.getPhoto(entry.photoId))?.blob;
            if (!d.live) return;
            if (!blob) throw Error('这张照片已经不在相册里了');
            entry.fullUrl = trackUrl(blob);
          }
          items.push({src: entry.fullUrl, alt: `${alt} (${idx + 1}/${entries.length})`});
        }
        viewer = openImageViewer({doc: ctx.doc, src: items[active].src, alt: items[active].alt, from: button,
          ...(items.length > 1 ? {gallery: {items, index: active, onIndex: i => { active = i; if (d.live) draw(); }}} : {})});
      } finally { button.disabled = false; }
    }
    host.addEventListener('click', async e => {
      const thumb = e.target.closest('[data-gallery-idx]');
      if (thumb) { active = Number(thumb.dataset.galleryIdx); draw(); return; }
      const action = e.target.closest('[data-action]')?.dataset.action;
      if (action === 'gallery-zoom') { try { await zoom(e.target.closest('button')); } catch (error) { ctx.notify(error.message, {error: true}); } }
      else if (action === 'gallery-add') openAddDialog();
      else if (action === 'gallery-cover' && active > 0 && entries[active]) { const [p] = entries.splice(active, 1); entries.unshift(p); active = 0; draw(); }
      else if (action === 'gallery-remove' && entries[active]) { entries.splice(active, 1); draw(); }
    });
    d.onClose(() => { viewer?.close(); for (const u of createdUrls) win.URL.revokeObjectURL(u); });
    draw();
    return {
      hasAny: () => entries.length > 0,
      async commit(prefix) {
        const out = [];
        for (const [idx, entry] of entries.entries()) {
          if (!entry.photoId && entry.file) {
            const photo = await api.addPhoto({name: `衣柜-${prefix}-${Date.now()}${idx ? '-' + idx : ''}.${extOf(entry.file)}`, blob: entry.file});
            entry.photoId = photo.id;
          }
          if (entry.photoId) out.push(entry.photoId);
        }
        return out;
      },
      inspectInput() {
        const blobs = entries.map(x => x.file).filter(Boolean), photoIds = entries.map(x => x.photoId).filter(Boolean);
        if (blobs.length === 1 && !photoIds.length) return {blob: blobs[0]};
        if (photoIds.length === 1 && !blobs.length) return {photoId: photoIds[0]};
        return {...(blobs.length ? {blobs} : {}), ...(photoIds.length ? {photoIds} : {})};
      },
    };
  }

  // ---------- 新建/编辑一件衣服（同一张干净表单） ----------
  function itemSheet(id, {pin = null, over = false, onChanged = null} = {}) {
    const old = id ? all.items.find(x => x.id === id) : null;
    if (id && !old) return;
    const inThisWardrobe = !!old && memberRefs(owner).includes(old.id);
    const initialTop = old ? wdTopKeys(old)[0] : (pin?.cat || cat || WD_STYLE_ORDER[0]);
    let top = initialTop || WD_STYLE_ORDER[0];
    let isStyle = isStyleCat(top);
    let subCat = old ? (wdPartOf(old) || '') : (pin?.sub || '');
    // 单品的细分（风格类不用）：老衣服没填就留空（显示算「其他××」），新衣服按名字猜一个
    let accSub = old ? String(old.subCategory || '') : (pin && pin.isStyle === false && !isStyle ? (pin.sub || '') : '');
    const accResolved = () => wdSubResolve(top, accSub);
    const initialPhotos = old ? wardrobePhotos(old).map(pid => ({photoId: pid})) : [];
    const recognizedDescription = old?.recognized ? old.description : null;
    const cutDefault = old?.cut || (owner !== 'me' ? ({girl: '女装', boy: '男装'}[genderOf(ctx.routeFor?.(who())?.appearance)] || '') : '');
    const topChoices = [...new Set([...WD_STYLE_ORDER, ...extraCats, ...WD_ACCESSORY_ORDER, ...catsRailKeys(), top].filter(k => k && k !== UNSORTED))];

    const topChipsHtml = () => topChoices.map(k => `<button type="button" class="wd-form-chip" data-top="${esc(k)}" aria-pressed="${k === top}">${esc(k)}</button>`).join('')
      + `<button type="button" class="wd-form-chip wd-chip-new" data-action="new-top-cat">${icon('add')}新大类</button>`;
    const subSuggestions = () => [...new Set([...subOptionsFor(top), ...wdSubCounts(all.items, top).keys(), '其他', subCat].filter(Boolean))];
    const subAreaHtml = () => isStyle
      ? `<div class="wd-sub-picks">${subSuggestions().slice(0, 14).map(s => `<button type="button" class="wd-form-chip" data-sub-pick="${esc(s)}" aria-pressed="${s === subCat}">${esc(s)}</button>`).join('')}</div>${field('部位', input('subCat', subCat, 'text', 'maxlength="20" placeholder="不填会按名字和描述自动认，也可自己写"'))}`
      : (wdIsAccessoryCat(top)
        ? `<div class="field"><span class="wd-acc-sub-cap">细分（选填，不点算「${esc(wdAccFallback(top))}」）</span><div class="wd-sub-picks">${subOptionsFor(top).map(s => `<button type="button" class="wd-form-chip" data-acc-pick="${esc(s)}" aria-pressed="${accResolved() === s}">${esc(s)}</button>`).join('')}</div></div>`
        : '');

    const canRecognize = !!(api.wardrobeInspect || old && api.wardrobeRecognize);
    const d = ctx.dialog(old ? old.name : '添加一件衣服', `<div class="wd-sheet wd-edit-sheet">
      <div class="wd-edit-gallery" data-photo-gallery></div>
      ${field('名字', input('name', old?.name || '', 'text', `maxlength="${WARDROBE_LIMITS.name}" placeholder="例如：浅粉薄纱礼服"`))}
      <div class="field"><span>所属大类</span><div class="wd-chip-wrap" data-top-wrap>${topChipsHtml()}</div></div>
      <div data-sub-wrap>${subAreaHtml()}</div>
      ${field('外观描述', textArea('description', old?.description || '', `rows="4" maxlength="${WARDROBE_LIMITS.description}" placeholder="颜色、款式、材质、细节……正文会按这段描述写"`))}
      <details class="wd-adv"><summary>更多设置（款式、出图标签）</summary>
        ${field('款式', select('cut', cutDefault, [['', '未标款式'], ['女装', '女装'], ['男装', '男装'], ['中性', '中性']]))}
        ${field('年龄段（选填）', input('age', old?.age || '', 'text', 'maxlength="24" placeholder="不限'))}
        ${field('英文绘图 tag（选填）', textArea('naiTags', old?.naiTags || '', 'rows="2" placeholder="例如：pink chiffon dress, bow"'), '填英文。穿上后正文出图会自动带上；不填就按正文描述出图。')}
      </details>
      <div class="wd-sheet-main-acts">
        <button type="button" class="primary" data-action="item-save">${old ? '保存修改' : '保存到衣柜库'}</button>
        ${canRecognize ? `<button type="button" class="secondary" data-action="item-recognize" ${initialPhotos.length ? '' : 'hidden'}>${old?.description ? '重新识图' : '识别图片'}</button>` : ''}
      </div>
      ${old ? `<div class="wd-sheet-sub-acts">
        ${inThisWardrobe ? `<button type="button" class="wd-link-btn" data-action="sheet-wear">${isWorn(old.id) ? '脱下这件' : '给' + esc(who()) + '穿上这件'}</button>` : ''}
        ${inThisWardrobe ? `<button type="button" class="wd-link-btn" data-action="item-leave">从「${esc(who())}」的衣柜移出</button>` : ''}
        ${api.wardrobeDrawItem ? `<button type="button" class="wd-link-btn" data-action="item-draw">${old.photoId ? '重画平铺图' : '画衣服图'}</button>` : ''}
        <button type="button" class="wd-link-btn wd-danger" data-action="item-delete">从衣柜库删除</button>
      </div>` : ''}
    </div>`, {over});

    const gallery = mountPhotoGallery(d, {
      initial: initialPhotos, alt: old?.name || '衣物照片', addLabel: '添加正面/背面图',
      onChange: count => { const b = d.body.querySelector('[data-action=item-recognize]'); if (b) b.hidden = count === 0; },
    });

    const repaintChips = () => {
      const wrap = d.body.querySelector('[data-top-wrap]');
      if (wrap) wrap.innerHTML = topChipsHtml();
      const sw = d.body.querySelector('[data-sub-wrap]');
      if (sw) sw.innerHTML = subAreaHtml();
    };

    d.body.addEventListener('input', e => {
      if (e.target.dataset.field === 'subCat') {
        subCat = e.target.value;
        for (const b of d.body.querySelectorAll('[data-sub-pick]')) b.setAttribute('aria-pressed', String(b.dataset.subPick === subCat.trim()));
      }
    });
    d.body.addEventListener('click', async e => {
      const topBtn = e.target.closest('[data-top]');
      if (topBtn) {
        top = topBtn.dataset.top;
        isStyle = isStyleCat(top);
        if (!isStyle) {
          subCat = '';
          const text = `${d.body.querySelector('[data-field=name]')?.value || ''} ${d.body.querySelector('[data-field=description]')?.value || ''}`;
          accSub = guessAccessorySub(text, top) || '';
        } else if (!subCat || !subOptionsFor(top).includes(subCat)) subCat = [...wdSubCounts(all.items, top).keys()][0] || '';
        repaintChips();
        return;
      }
      const accBtn = e.target.closest('[data-acc-pick]');
      if (accBtn) {
        accSub = accBtn.dataset.accPick;
        for (const b of d.body.querySelectorAll('[data-acc-pick]')) b.setAttribute('aria-pressed', String(b.dataset.accPick === accSub));
        return;
      }
      const subBtn = e.target.closest('[data-sub-pick]');
      if (subBtn) {
        subCat = subBtn.dataset.subPick;
        const inp = d.body.querySelector('[data-field=subCat]');
        if (inp) inp.value = subCat;
        for (const b of d.body.querySelectorAll('[data-sub-pick]')) b.setAttribute('aria-pressed', String(b.dataset.subPick === subCat));
        return;
      }
      const el = e.target.closest('[data-action]');
      if (!el) return;
      const action = el.dataset.action, value = k => d.body.querySelector(`[data-field=${k}]`)?.value ?? '';
      try {
        if (action === 'new-top-cat') {
          const nd = ctx.dialog('新建大类', `<div class="wd-sheet">${field('大类名称', input('newTopName', '', 'text', 'maxlength="12" required placeholder="例如：森系、复古、jk制服"'))}<p class="wd-sheet-hint">建好后会出现在左边分类栏里，新加的衣服归入这个大类。</p><div class="actions"><button type="button" class="primary" data-action="confirm-new-top">建好并用它</button></div></div>`, {over: true});
          nd.body.addEventListener('click', async ev => {
            if (!ev.target.closest('[data-action=confirm-new-top]')) return;
            const name = nd.body.querySelector('[data-field=newTopName]').value.trim().replace(/\s+/g, ' ');
            if (!name) { ctx.notify('写一下大类名字', {error: true}); return; }
            if (topChoices.includes(name)) { ctx.notify('已经有这个大类了', {error: true}); return; }
            extraCats.push(name); saveExtraCats(); topChoices.push(name);
            top = name; isStyle = true; subCat = subCat || '';
            nd.close();
            repaintChips();
          });
          return;
        }
        if (action === 'item-save') {
          if (el.disabled) return;
          el.disabled = true;
          try {
            const name = value('name').trim();
            const description = value('description').trim();
            const rawTags = value('naiTags').trim();
            if (!description && !gallery.hasAny()) throw Error('写一下这件衣服的样子，或者放一张图');
            if (rawTags && !validClothingTags(rawTags)) throw Error('绘图 tag 请填英文（不要含中文）');
            let category = '', collections = [], subName = '';
            if (isStyle) {
              collections = [top];
              const picked = wdAliasOf(value('subCat').trim() || subCat || '');
              category = picked || wdAutoPart({name, description}) || '其他';
            } else {
              category = wdAliasOf(top);
              subName = wdIsAccessoryCat(top) ? wdSubResolve(top, accSub) : '';
            }
            const photoIds = await gallery.commit(fileSafe(who()));
            const saved = await api.saveWardrobeItem({
              ...(old || {}), ...(old ? {} : {owner: SHARED_OWNER, shared: true}),
              name: name || description.slice(0, 12), category, collections, subCategory: subName, description,
              photoId: photoIds[0] || '', photoIds,
              naiTags: rawTags, keepNaiTags: true,
              cut: value('cut'), age: value('age'),
              recognized: recognizedDescription !== null && description === recognizedDescription,
            });
            // 防重复：这张图衣柜里已经有了 → 不新建，删掉刚上传的图并提示
            if (!old && saved?.deduped) {
              for (const id of photoIds) { try { await api.deletePhoto?.(id); } catch { /* ignore */ } }
              d.close(); await load();
              try { await onChanged?.(); } catch { /* ignore */ }
              ctx.notify('这张图衣柜里已经有了，没有重复添加');
              return;
            }
            if (!old && saved?.id) await writeMembers(owner, [...memberRefs(owner), saved.id]);
            d.close();
            await load();
            try { await onChanged?.(); } catch { /* ignore */ }
            ctx.notify(old ? '已保存修改' : `已存进衣柜库，也放进${who()}的衣柜`);
          } finally { if (el.isConnected) el.disabled = false; }
          return;
        }
        if (action === 'item-recognize') {
          if (el.disabled || !gallery.hasAny()) return;
          if (!api.wardrobeInspect && old) {
            if (await ctx.confirm('重新识别这件衣服？', '会用图片重新生成名字和外观描述。', {over: true})) {
              el.disabled = true;
              try { await api.wardrobeRecognize(old.id, {onlyEmpty: false}); d.close(); await load(); ctx.notify('识别好了'); }
              finally { if (d.live) el.disabled = false; }
            }
            return;
          }
          el.disabled = true;
          const label = el.textContent;
          el.textContent = '识别中…';
          try {
            const got = await api.wardrobeInspect(gallery.inspectInput());
            if (!d.live) return;
            const descBox = d.body.querySelector('[data-field=description]'), nameBox = d.body.querySelector('[data-field=name]');
            descBox.value = got.description || '';
            if (!nameBox.value.trim()) nameBox.value = got.name || '';
            if (isStyle && !subCat && got.category) { subCat = got.category; const inp = d.body.querySelector('[data-field=subCat]'); if (inp) inp.value = subCat; }
            ctx.notify('识别好了，确认一下再点保存');
          } catch (error) { ctx.notify(error.message, {error: true}); }
          finally { el.disabled = false; el.textContent = label; }
          return;
        }
        if (action === 'sheet-wear' && old) {
          d.close();
          if (isWorn(old.id)) { await removeItemsById([old.id]); ctx.notify('脱下了'); }
          else await putOnItems([old]);
          return;
        }
        if (action === 'item-draw' && old) {
          el.disabled = true; el.textContent = '正在画…';
          try {
            let allowPaid = false;
            for (;;) {
              try { await api.wardrobeDrawItem({id: old.id, allowPaid}); break; }
              catch (error) {
                if (error.code !== 'PAID' || allowPaid) throw error;
                const ask = api.paidPrompt();
                if (!await ctx.confirm(ask.title, ask.text, {over: true})) return;
                allowPaid = true;
              }
            }
            d.close(); await load();
            try { await onChanged?.(); } catch { /* ignore */ }
            ctx.notify('衣服图已画好');
          } catch (error) { ctx.notify(error.message, {error: true}); }
          finally { if (d.live) { el.disabled = false; el.textContent = old.photoId ? '重画平铺图' : '画衣服图'; } }
          return;
        }
        if (action === 'item-leave' && old) {
          await writeMembers(owner, memberRefs(owner).filter(id => id !== old.id));
          d.close(); await load();
          try { await onChanged?.(); } catch { /* ignore */ }
          ctx.notify(`已从${who()}的衣柜移出，衣服还在衣柜库`);
          return;
        }
        if (action === 'item-delete' && old) {
          d.close();
          if (await ctx.confirm(`把「${old.name}」从衣柜库删除？`, '所有角色的衣柜里都会找不到它；衣服图片仍保留在相册里。')) {
            await api.deleteWardrobe([old.id]); picked.delete(old.id); await load();
            try { await onChanged?.(); } catch { /* ignore */ }
            ctx.notify('已从衣柜库删除');
          }
        }
      } catch (error) { ctx.notify(error.message, {error: true}); }
    });
  }

  /** 老分类名（轻奢、上衣…）的衣服改名 / 移除后顺带把旧名字改成新名字，免得「改了名还留着旧组」。 */
  async function syncLegacyBucket(was, {name = '', remove = false} = {}) {
    try {
      const got = await api.wardrobe();
      for (const item of got.items) {
        const styles = wdStyleNames(item), raw = (Array.isArray(item.collections) ? item.collections : []).filter(Boolean);
        if (styles.length) {
          if (!styles.includes(was)) continue;
          if (raw.length === styles.length && raw.every((c, i) => c === styles[i])) continue; // 新名字，后端已经处理过
          if (remove) {
            const left = styles.filter(c => c !== was);
            await api.saveWardrobeItem({...item, collections: left, ...(left.length ? {} : {category: ''}), keepNaiTags: true});
          } else {
            await api.saveWardrobeItem({...item, collections: [...new Set(styles.map(c => c === was ? name : c))], keepNaiTags: true});
          }
        } else if (wdTopKeys(item)[0] === was && String(item.category || '') !== was) {
          await api.saveWardrobeItem({...item, category: remove ? '' : name, ...(remove ? {subCategory: ''} : {}), keepNaiTags: true});
        }
      }
    } catch { /* 旧名字没同步上也别挡住改名 */ }
  }

  // ---------- 衣柜库多选：批量改标签 / 批量删除（v4.9.60） ----------
  function openBulkTagDialog() {
    const ids = [...picked].filter(id => all.items.some(x => x.id === id));
    if (!ids.length) { ctx.notify('先点衣服勾选要改的'); return; }
    const topList = [...new Set([...WD_STYLE_ORDER, ...extraCats, ...WD_ACCESSORY_ORDER, ...catsRailKeys()].filter(k => k && k !== UNSORTED))];
    const d = ctx.dialog(`批量改标签（${ids.length} 件）`, `<div class="wd-sheet wd-bulk-tag">
      <p class="wd-sheet-hint">给选中的 ${ids.length} 件统一换标签：换成风格会把单品类别清掉；换成单品会把风格标签清掉；选「未分类」= 标签全部清空。</p>
      ${field('一级大类（风格 / 单品）', select('bulkTop', '', [['', '不改大类'], ...topList.map(k => [k, k]), ['__unsorted__', '未分类（清空标签）']]))}
      <div data-bulk-sub-wrap></div>
      <div class="actions"><button type="button" class="primary" data-bulk-apply>改好这 ${ids.length} 件的标签</button></div>
    </div>`, {over: true});
    const topSel = d.body.querySelector('[data-field=bulkTop]');
    const subWrap = d.body.querySelector('[data-bulk-sub-wrap]');
    const syncSub = () => {
      const top = topSel.value;
      if (!top || top === '__unsorted__') {
        subWrap.innerHTML = `<p class="wd-sheet-hint">${top === '__unsorted__' ? '会把风格和单品类别全部清掉，变成「未分类」。' : '只改大类，二级标签自动处理：风格保留原来的部位（不合适就归「其他」），单品归「其他 ××」兜底。'}</p>`;
        return;
      }
      const opts = subOptionsFor(top), acc = wdIsAccessoryCat(top);
      subWrap.innerHTML = field(acc ? '二级标签（单品细分）' : '二级标签（部位）', select('bulkSub', '', [['', acc ? `不改（归「${wdAccFallback(top)}」）` : '不改（保留原部位）'], ...opts.map(o => [o, o])]));
    };
    topSel.addEventListener('change', syncSub);
    syncSub();
    d.body.addEventListener('click', async e => {
      const btn = e.target.closest('[data-bulk-apply]');
      if (!btn || btn.disabled) return;
      const top = topSel.value;
      const sub = d.body.querySelector('[data-field=bulkSub]')?.value || '';
      if (!top) { ctx.notify('先选一下要改成哪个大类', {error: true}); return; }
      btn.disabled = true;
      const label = btn.textContent; btn.textContent = '正在改…';
      try {
        const list = ids.map(id => all.items.find(x => x.id === id)).filter(Boolean);
        const fail = await runPatch(list, x => {
          if (top === '__unsorted__') return {collections: [], category: '', subCategory: ''};
          if (wdIsAccessoryCat(top)) return {collections: [], category: top, subCategory: wdSubResolve(top, sub || '')};
          const oldPart = wdPartOf(x);
          const part = sub || (oldPart && subOptionsFor(top).includes(oldPart) ? oldPart : '其他');
          return {collections: [top], category: part, subCategory: ''};
        });
        if (d.live) d.close();
        picked.clear();
        await load();
        refreshMultiUI();
        const what = top === '__unsorted__' ? '未分类' : `${top}${sub ? ' · ' + sub : ''}`;
        ctx.notify(fail ? `已改好 ${list.length - fail} 件，有 ${fail} 件没保存成功` : `已把这 ${list.length} 件的标签改成「${what}」`, {error: fail > 0});
      } catch (error) { btn.disabled = false; btn.textContent = label; ctx.notify(error.message, {error: true}); }
    });
  }

  async function bulkDeletePicked() {
    const ids = [...picked].filter(id => all.items.some(x => x.id === id));
    if (!ids.length) return;
    const ok = await ctx.confirm(`把选中的 ${ids.length} 件从衣柜库删除？`, '所有人的衣柜里都会找不到它们，删除后不能恢复；衣服图片仍保留在相册里。', {over: true});
    if (!ok) return;
    try {
      await api.deleteWardrobe(ids);
      for (const id of ids) picked.delete(id);
      multi = false;
      await load();
      refreshMultiUI();
      ctx.notify(`已从衣柜库删除 ${ids.length} 件`);
    } catch (error) { ctx.notify(error.message, {error: true}); }
  }

  // ---------- 分类管理（v4.9.60）：一级大类 + 二级标签 的 新建 / 改名 / 删除 / 拖动排序 ----------
  function askCatsText(title, labelText, value, placeholder, hint, okText) {
    return new Promise(resolve => {
      const nd = ctx.dialog(title, `<div class="wd-sheet">${field(labelText, input('catsText', value || '', 'text', `maxlength="16" required placeholder="${esc(placeholder || '')}"`))}${hint ? `<p class="wd-sheet-hint">${hint}</p>` : ''}<div class="actions"><button type="button" class="primary" data-action="ok">${esc(okText || '确定')}</button></div></div>`, {over: true});
      let done = false;
      nd.body.addEventListener('click', ev => {
        if (!ev.target.closest('[data-action=ok]')) return;
        const v = (nd.body.querySelector('[data-field=catsText]')?.value || '').trim();
        if (!v) { ctx.notify('写一下名字', {error: true}); return; }
        done = true; nd.close(); resolve(v);
      });
      nd.onClose(() => { if (!done) resolve(null); });
    });
  }

  function manageCatsSheet() {
    const openSubs = new Set();
    if (cat) openSubs.add(cat);
    const subCountsOf = top => {
      const acc = wdIsAccessoryCat(top), m = new Map();
      for (const x of all.items) {
        if (!wdTopKeys(x).includes(top)) continue;
        const k = acc ? wdAccessorySubOf(x) : wdPartOf(x);
        if (k) m.set(k, (m.get(k) || 0) + 1);
      }
      return m;
    };
    let counts = new Map(), styleMap = new Map();
    const refreshCounts = () => {
      counts = new Map(); styleMap = new Map();
      for (const g of wdCategoryGroups(all.items, extraCats)) for (const {key, count} of g.keys) { counts.set(key, count); styleMap.set(key, g.label); }
    };
    const blockHtml = (key, kind, idx) => {
      const opts = subOptionsFor(key), sc = subCountsOf(key);
      const isOpen = openSubs.has(key);
      const autoExtras = [...sc.keys()].filter(k => !opts.includes(k));
      const subRows = [
        ...opts.map(s => `<div class="wd-sub-row" data-drag-item data-drag-scope="sub:${esc(key)}" data-sub-top="${esc(key)}" data-sub-row="${esc(s)}">
            <button type="button" class="wd-drag-handle" data-drag-handle aria-label="拖动排序 ${esc(s)}">⋮⋮</button>
            <span class="wd-sub-name">${esc(s)}</span><span class="wd-sub-count">${sc.get(s) || 0} 件</span>
            <button type="button" class="wd-sub-del" data-del-sub="${esc(s)}" data-sub-top="${esc(key)}" aria-label="删除标签 ${esc(s)}">${icon('close')}</button>
          </div>`),
        ...autoExtras.map(s => `<div class="wd-sub-row is-auto"><span class="wd-sub-blank"></span><span class="wd-sub-name">${esc(s)}</span><span class="wd-sub-count">${sc.get(s) || 0} 件</span><span class="wd-sub-auto">自动/旧标签</span></div>`),
      ].join('');
      const kindLabel = kind === 'acc' ? '单品配饰' : (styleMap.get(key) || '风格');
      return `<div class="wd-cat-block" data-block="${esc(key)}" data-drag-item data-drag-scope="cat:${kind}">
        <div class="wd-cat-row">
          <button type="button" class="wd-drag-handle" data-drag-handle aria-label="拖动排序 ${esc(key)}">⋮⋮</button>
          <span class="wd-cat-idx${kind === 'acc' ? ' wd-cat-idx-acc' : ''}">${kind === 'acc' ? '单' : idx + 1}</span>
          <div class="wd-cat-row-main"><strong>${esc(key)}</strong><small>${esc(kindLabel)} · ${counts.get(key) || 0} 件 · ${opts.length} 个标签</small></div>
          <button type="button" class="wd-link-btn" data-toggle-sub="${esc(key)}" aria-expanded="${isOpen}">标签${isOpen ? ' ▴' : ' ▾'}</button>
          <button type="button" class="wd-link-btn" data-rename-cat="${esc(key)}">改名</button>
          <button type="button" class="wd-link-btn wd-danger" data-remove-cat="${esc(key)}">移除</button>
        </div>
        <div class="wd-sub-list" data-subs-for="${esc(key)}"${isOpen ? '' : ' hidden'}>
          ${subRows || '<p class="wd-sheet-hint wd-sub-empty">还没有二级标签，点下面添加。</p>'}
          <div class="wd-sub-foot">
            <button type="button" class="wd-sub-add" data-add-sub="${esc(key)}">${icon('add')}添加二级标签</button>
            ${hasSubOverride(key) ? `<button type="button" class="wd-sub-reset" data-reset-sub="${esc(key)}">恢复默认标签</button>` : ''}
          </div>
        </div>
      </div>`;
    };
    const drawList = () => {
      refreshCounts();
      const pool = all.items;
      const styleKeys = wdOrderedCatKeys(pool, extraCats, catOrder).filter(k => !WD_ACCESSORY_ORDER.includes(k));
      const accKeys = orderedAccKeys(k => counts.get(k));
      const tree = d.body.querySelector('[data-cats-tree]');
      if (tree) {
        tree.innerHTML = `<div class="wd-manage-group" data-manage-group="style">${styleKeys.map((k, i) => blockHtml(k, 'style', i)).join('') || '<p class="wd-sheet-hint">还没有大类，点右上角「新建大类」建一个。</p>'}</div>`
          + (accKeys.length ? `<div class="wd-cat-group-label">单品配饰（点衣柜里的「单品」才展开）</div><div class="wd-manage-group" data-manage-group="acc">${accKeys.map((k, i) => blockHtml(k, 'acc', i)).join('')}</div>` : '');
      }
      const resetBtn = d.body.querySelector('[data-reset-cat-order]');
      if (resetBtn) resetBtn.disabled = !catOrder.length && !accOrderSaved();
    };
    const accOrderSaved = () => { try { return (JSON.parse(localStorage.getItem(ACC_ORDER_KEY) || '[]') || []).length > 0; } catch { return false; } };
    const drawKeepScroll = () => {
      const sc = d.body, top = sc.scrollTop;
      drawList();
      sc.scrollTop = top;
    };

    const d = ctx.dialog('管理分类与排序', `<div class="wd-sheet wd-catsheet">
      <p class="wd-sheet-hint">按住左边的 <strong>⋮⋮</strong> 拖动就能排序（一级大类、二级标签都能拖）。点大类右边的<strong>「标签 ▾」</strong>展开它的二级标签：风格大类下面是部位（上衣 / 裙子…），单品大类下面是细分（项链 / 耳饰…），都能<strong>加、删、拖</strong>。「移除」只清标签，<strong>不会删衣服</strong>。</p>
      <div class="wd-cats-list" data-cats-tree></div>
      <div class="wd-cat-order-foot"><button type="button" class="wd-btn" data-reset-cat-order>恢复默认顺序</button></div>
    </div>`, {add: '新建大类', over: true});
    const reloadAfter = async msg => { await load(); if (d.live) drawKeepScroll(); render(); ctx.notify(msg); };

    // ---------- 拖动排序（鼠标 / 触屏通用，按住 ⋮⋮ 拖动） ----------
    let drag = null;
    const scopeContainer = (scope, top) => {
      if (scope === 'cat:style') return d.body.querySelector('[data-manage-group="style"]');
      if (scope === 'cat:acc') return d.body.querySelector('[data-manage-group="acc"]');
      return [...d.body.querySelectorAll('[data-subs-for]')].find(x => x.dataset.subsFor === top) || null;
    };
    d.body.addEventListener('pointerdown', e => {
      const h = e.target.closest('[data-drag-handle]');
      if (!h) return;
      const el = h.closest('[data-drag-item]');
      if (!el) return;
      const scope = el.dataset.dragScope || '';
      const container = scopeContainer(scope, el.dataset.subTop || '');
      if (!container) return;
      e.preventDefault();
      drag = {el, scope, container, pointerId: e.pointerId};
      el.classList.add('is-dragging');
      d.body.classList.add('is-sorting');
      try { h.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    });
    d.body.addEventListener('pointermove', e => {
      if (!drag) return;
      const {el, scope, container} = drag;
      const y = e.clientY;
      const sc = d.body, r = sc.getBoundingClientRect();
      if (y < r.top + 52) sc.scrollTop -= 14; else if (y > r.bottom - 64) sc.scrollTop += 14;
      const sibs = [...container.children].filter(x => x !== el && x.dataset.dragScope === scope);
      if (!sibs.length) return;
      let ref = null;
      for (const s of sibs) { const b = s.getBoundingClientRect(); if (y < b.top + b.height / 2) { ref = s; break; } }
      if (ref) { if (el.nextElementSibling !== ref) container.insertBefore(el, ref); }
      else {
        const foot = [...container.children].find(x => x.classList.contains('wd-sub-foot')) || null;
        if (el.nextElementSibling !== foot) container.insertBefore(el, foot);
      }
    });
    const endDrag = () => {
      if (!drag) return;
      const {el, scope, container} = drag;
      drag = null;
      el.classList.remove('is-dragging');
      d.body.classList.remove('is-sorting');
      if (scope === 'cat:style') {
        const keys = [...container.children].filter(x => x.dataset.dragScope === 'cat:style').map(x => x.dataset.block);
        catOrder = keys; saveCatOrder();
        refreshCatsRail();
        ctx.notify('大类顺序已调整');
      } else if (scope === 'cat:acc') {
        saveAccOrder([...container.children].filter(x => x.dataset.dragScope === 'cat:acc').map(x => x.dataset.block));
        refreshCatsRail();
        ctx.notify('单品顺序已调整');
      } else if (scope.startsWith('sub:')) {
        const top = scope.slice(4);
        const opts = subOptionsFor(top);
        const names = [...container.children].filter(x => x.dataset.dragScope === scope).map(x => x.dataset.subRow).filter(n => opts.includes(n));
        for (const n of opts) if (!names.includes(n)) names.push(n);
        setSubOverride(top, names);
        refreshGrid(false);
        ctx.notify(`「${top}」的标签顺序已调整`);
      }
      drawKeepScroll();
    };
    d.body.addEventListener('pointerup', endDrag);
    d.body.addEventListener('pointercancel', endDrag);

    d.body.addEventListener('click', async e => {
      const tg = e.target.closest('[data-toggle-sub]');
      if (tg) {
        const key = tg.dataset.toggleSub;
        if (openSubs.has(key)) openSubs.delete(key); else openSubs.add(key);
        drawKeepScroll();
        return;
      }
      if (e.target.closest('[data-reset-cat-order]')) {
        catOrder = []; saveCatOrder(); saveAccOrder([]);
        drawKeepScroll(); refreshCatsRail(); ctx.notify('已恢复默认顺序');
        return;
      }
      const addSub = e.target.closest('[data-add-sub]');
      if (addSub) {
        const top = addSub.dataset.addSub;
        const v = await askCatsText(`给「${top}」添加二级标签`, wdIsAccessoryCat(top) ? '细分名称' : '部位名称', '', wdIsAccessoryCat(top) ? '例如：脚链、耳骨夹' : '例如：外套、连体裤', '会加在这个大类标签列表的末尾（单品大类的「其他」兜底项仍排最后）。', '添加');
        if (!v) return;
        const opts = subOptionsFor(top);
        if (opts.includes(v)) { ctx.notify(`「${v}」已经有了`, {error: true}); return; }
        const next = [...opts];
        const last = next[next.length - 1] || '';
        if (wdIsAccessoryCat(top) && last.startsWith('其他')) next.splice(next.length - 1, 0, v); else next.push(v);
        setSubOverride(top, next);
        openSubs.add(top);
        drawKeepScroll(); refreshGrid(false);
        ctx.notify(`已添加标签「${v}」，点它就能筛出来，也能在衣服详情里选`);
        return;
      }
      const delSub = e.target.closest('[data-del-sub]');
      if (delSub) {
        const top = delSub.dataset.subTop, name = delSub.dataset.delSub;
        const acc = wdIsAccessoryCat(top);
        const opts = subOptionsFor(top);
        if (opts.length <= 1) { ctx.notify('这个大类至少要留一个二级标签', {error: true}); return; }
        const cnt = subCountsOf(top).get(name) || 0;
        const ok = await ctx.confirm(`删除二级标签「${name}」？`, acc
          ? `「${top}」下用着「${name}」的 ${cnt} 件衣服不会被删，细分会自动显示成兜底那一项；以后再加回同名标签，它们会自己回来。`
          : `「${top}」下部位是「${name}」的 ${cnt} 件衣服不会被删，部位会改成「其他」，之后可以在衣服详情里再改。`, {over: true});
        if (!ok) return;
        const affected = acc ? [] : all.items.filter(x => wdTopKeys(x).includes(top) && wdPartOf(x) === name);
        setSubOverride(top, opts.filter(x => x !== name));
        if (affected.length) {
          ctx.notify(`正在把这 ${affected.length} 件衣服的部位改成「其他」…`);
          await runPatch(affected, () => ({category: '其他'}));
        }
        await load();
        if (d.live) drawKeepScroll();
        refreshGrid(false);
        ctx.notify(acc || !affected.length ? `已删除标签「${name}」` : `已删除标签「${name}」，${affected.length} 件衣服部位改成「其他」`);
        return;
      }
      const resetSub = e.target.closest('[data-reset-sub]');
      if (resetSub) {
        const top = resetSub.dataset.resetSub;
        const ok = await ctx.confirm(`恢复「${top}」的默认标签？`, '会恢复成默认那一排标签（已经改成「其他」的旧衣服不会自动改回来）。', {over: true});
        if (!ok) return;
        setSubOverride(top, []);
        drawKeepScroll(); refreshGrid(false); ctx.notify('已恢复默认标签');
        return;
      }
      const rn = e.target.closest('[data-rename-cat]')?.dataset.renameCat, rm = e.target.closest('[data-remove-cat]')?.dataset.removeCat;
      if (rn) {
        const name = await askCatsText('分类改名', '新名称', rn, '例如：森系、复古', '', '保存');
        if (!name || name === rn) return;
        try {
          await api.editWardrobeBucket({old: rn, name});
          await syncLegacyBucket(rn, {name});
          const ix = extraCats.indexOf(rn);
          if (ix >= 0) extraCats[ix] = name;
          saveExtraCats();
          if (catOrder.length) { catOrder = [...new Set(catOrder.map(k => k === rn ? name : k))]; saveCatOrder(); }
          renameSubOverrideKey(rn, name);
          if (openSubs.has(rn)) { openSubs.delete(rn); openSubs.add(name); }
          if (cat === rn) cat = name;
          await reloadAfter('分类已改名');
        } catch (error) { ctx.notify(error.message, {error: true}); }
      } else if (rm) {
        if (!await ctx.confirm(`移除「${rm}」这个分类？`, '里面的衣服不会被删掉：风格类衣服会取消这个风格标签，其他衣服会移入「未分类」。', {over: true})) return;
        try {
          await api.editWardrobeBucket({old: rm, remove: true});
          await syncLegacyBucket(rm, {remove: true});
          const ix = extraCats.indexOf(rm);
          if (ix >= 0) { extraCats.splice(ix, 1); saveExtraCats(); }
          if (catOrder.includes(rm)) { catOrder = catOrder.filter(k => k !== rm); saveCatOrder(); }
          dropSubOverrideKey(rm);
          openSubs.delete(rm);
          if (cat === rm) { cat = ''; sub = ''; accSub = ''; }
          await reloadAfter('分类已移除，衣服都还在');
        } catch (error) { ctx.notify(error.message, {error: true}); }
      }
    });
    d.overlay.querySelector('[data-sheet-add]')?.addEventListener('click', async () => {
      const name = await askCatsText('新建大类', '大类名称', '', '例如：森系、复古', '', '创建');
      if (!name) return;
      if (!extraCats.includes(name)) extraCats.push(name);
      saveExtraCats(); if (d.live) drawKeepScroll();
      refreshCatsRail(); ctx.notify(`已创建「${name}」，点它进去就能添加衣服`);
    });
    drawList();
  }

  async function wardrobeMenu() {
    const detailState = await api.wardrobeStorySettings?.().catch(() => null);
    const key = await menu(ctx, '衣柜设置与工具', [
      {key: 'cats', icon: 'sliders', label: '管理分类与排序（新建 / 改名 / 移除）'},
      {key: 'detail', icon: 'edit', label: detailState?.enabled ? '正文换装：详细单品记录（已开）' : '正文换装：详细单品记录（未开）', note: '开启后正文换装会按单品拆分记录'},
      {key: 'pack', icon: 'import', label: '导入 / 导出衣柜包'},
      {key: 'help', icon: 'book', label: '使用说明'},
    ]);
    if (key === 'cats') manageCatsSheet();
    if (key === 'detail') {
      const next = !detailState?.enabled, saved = await api.wardrobeStorySettings?.(next).catch(e => { ctx.notify(e.message, {error: true}); return null; });
      if (saved) ctx.notify(saved.enabled ? '已开启详细换装记录：正文换装会精细到每一件单品' : '已切回简洁换装记录（正文换装仍会同步「正在穿」）');
    }
    if (key === 'pack') await sharedWardrobeMenu(ctx, all.items, all.items, () => addSheet());
    if (key === 'help') ctx.help(HELP_TEXT);
  }

  // ---------- 长按与点击事件 ----------
  let held = null, suppressClickId = '', suppressUntil = 0;
  const cancelHold = () => { if (held) win.clearTimeout(held.timer); held = null; };
  v.on('pointerdown', '.wd-card-main', (el, e) => {
    if (e.button > 0) return;
    cancelHold();
    const id = el.dataset.id;
    held = {pid: e.pointerId, x: e.clientX, y: e.clientY, timer: win.setTimeout(() => {
      suppressClickId = id; suppressUntil = Date.now() + 500;
      itemSheet(id);
      if (typeof navigator !== 'undefined' && navigator.vibrate) { try { navigator.vibrate(10); } catch { /* ignore */ } }
    }, 420)};
  });
  v.root.addEventListener('pointermove', e => { if (held?.pid === e.pointerId && Math.hypot(e.clientX - held.x, e.clientY - held.y) > 9) cancelHold(); });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) v.root.addEventListener(type, e => { if (held?.pid === e.pointerId) cancelHold(); });

  v.root.addEventListener('input', e => {
    if (!e.target.matches?.('[data-wd-search]')) return;
    query = e.target.value; limit = PAGE_SIZE;
    refreshGrid(true);
    const label = e.target.closest('.wd-search');
    if (label) {
      const has = label.querySelector('[data-action=clear-search]');
      if (query && !has) label.insertAdjacentHTML('beforeend', `<button type="button" data-action="clear-search" aria-label="清空搜索">${icon('close')}</button>`);
      if (!query && has) has.remove();
    }
  });

  v.on('click', '[data-action], [data-owner], [data-cat-key], [data-sub-key], [data-season-key], [data-wd-tab], [data-wd-scope], [data-acc-toggle], [data-acc-sub]', async el => {
    const action = el.dataset.action;
    if (el.dataset.wdTab) { if (el.dataset.wdTab === 'store') hooks.switchTo?.('store'); return; }
    if (el.dataset.wdScope) { setScope(el.dataset.wdScope); return; }
    if (el.dataset.accToggle !== undefined) {
      accOpen = !accOpen;
      refreshCatsRail();
      return;
    }
    if (el.dataset.accSub !== undefined) {
      accSub = el.dataset.accSub; limit = PAGE_SIZE;
      for (const b of v.root.querySelectorAll('[data-acc-sub]')) b.setAttribute('aria-pressed', String(b.dataset.accSub === accSub));
      refreshGrid(true);
      return;
    }
    if (el.dataset.owner) {
      owner = el.dataset.owner;
      wearSheetDlg?.close();
      multi = false; picked.clear();
      accSub = '';
      if (sub && !poolFor().some(x => wdPartOf(x) === sub && (!cat || wdTopKeys(x).includes(cat)))) sub = '';
      render();
      return;
    }
    if (el.dataset.catKey !== undefined) {
      cat = el.dataset.catKey; sub = ''; accSub = ''; limit = PAGE_SIZE;
      // 单品配饰不按季节分：点到配饰类时把季节筛选松开，免得筛完看不到衣服
      if (cat && !isStyleCat(cat)) { season = 'all'; if (wdIsAccessoryCat(cat)) accOpen = true; }
      for (const b of v.root.querySelectorAll('.wd-cat-btn')) b.setAttribute('aria-pressed', String(b.dataset.catKey === cat));
      refreshGrid(true);
      return;
    }
    if (el.dataset.seasonKey !== undefined) {
      season = el.dataset.seasonKey; limit = PAGE_SIZE;
      refreshGrid(true);
      return;
    }
    if (el.dataset.subKey !== undefined) {
      sub = el.dataset.subKey; limit = PAGE_SIZE;
      refreshGrid(true);
      return;
    }
    if (!action) return;
    switch (action) {
      case 'add': addSheet(); break;
      case 'open-library': setScope('library'); break;
      case 'library-add': setScope('library'); break;
      case 'lib-add-to-wardrobe': {
        const ids = [...picked].filter(id => all.items.some(x => x.id === id) && !inOwnerWardrobe(id));
        if (!ids.length) { ctx.notify('选中的衣服都已经在这个衣柜里了'); break; }
        try {
          const name = who();
          await writeMembers(owner, [...memberRefs(owner), ...ids]);
          picked.clear();
          await load();
          ctx.notify(`已把 ${ids.length} 件放进${name}的衣柜`);
        } catch (error) { ctx.notify(error.message, {error: true}); }
        break;
      }
      case 'lib-clear-pick': picked.clear(); refreshMultiUI(); break;
      case 'lib-select-all': {
        const list = filteredItems();
        const allOn = list.length > 0 && list.every(x => picked.has(x.id));
        if (allOn) for (const x of list) picked.delete(x.id);
        else for (const x of list) picked.add(x.id);
        refreshMultiUI();
        break;
      }
      case 'lib-bulk-tag': openBulkTagDialog(); break;
      case 'lib-bulk-del': await bulkDeletePicked(); break;
      case 'ai-pick': await aiPickFlow(); break;
      case 'adopt-pieces': await v.busy(el, adoptPieces); break;
      case 'menu': await wardrobeMenu(); break;
      case 'manage-cats': manageCatsSheet(); break;
      case 'open-wear-fab': openWearSheet(); break;
      case 'clear-search': query = ''; render(); break;
      case 'toggle-multi': multi = !multi; if (!multi) picked.clear(); refreshMultiUI(); break;
      case 'pick-cancel': multi = false; picked.clear(); refreshMultiUI(); break;
      case 'pick-wear': await putOnItems(all.items.filter(x => picked.has(x.id)), {quiet: false}); break;
      case 'pick-remove': {
        const ids = [...picked];
        if (!ids.length) break;
        if (!await ctx.confirm(`把选中的 ${ids.length} 件从「${who()}」的衣柜移出？`, '衣服还在衣柜库里，没有删除；以后还能再放进 TA 的衣柜。')) break;
        try {
          await writeMembers(owner, memberRefs(owner).filter(id => !picked.has(id)));
          multi = false; picked.clear(); await load(); ctx.notify(`已从${who()}的衣柜移出 ${ids.length} 件，衣服还在衣柜库`);
        } catch (error) { ctx.notify(error.message, {error: true}); }
        break;
      }
      case 'load-more': limit += PAGE_SIZE; refreshGrid(false); break;
      case 'wear-item': {
        const id = el.dataset.id;
        if (suppressClickId === id && Date.now() < suppressUntil) { suppressClickId = ''; return; }
        if (inLib()) {
          // 衣柜库页面：点一下勾选 / 取消，攒够了一起放进当前角色的衣柜
          if (inOwnerWardrobe(id)) { ctx.notify(`这件已经在${who()}的衣柜里了`); return; }
          if (picked.has(id)) picked.delete(id); else picked.add(id);
          refreshMultiUI();
          break;
        }
        if (multi) {
          if (picked.has(id)) picked.delete(id);
          else {
            const item = all.items.find(x => x.id === id);
            if (item && wdSlotOf(item) === 'suit') {
              for (const otherId of [...picked]) { const o = all.items.find(x => x.id === otherId); if (o && wdSlotOf(o) === 'suit') picked.delete(otherId); }
            }
            picked.add(id);
          }
          refreshMultiUI();
        } else await toggleWear(id);
        break;
      }
      case 'edit-item': itemSheet(el.dataset.id); break;
      case 'remove-piece': await removeItemsById([el.dataset.id]); break;
      case 'apply-story': await v.busy(el, applyToStory); break;
      case 'edit-wear': editWearText(); break;
      case 'clear-wear':
        if (!currentWear()) break;
        await api.clearWardrobeWear(owner); await loadWears(); ctx.notify('已全部脱下');
        break;
    }
  });

  v.back = () => {
    if (multi || picked.size) { multi = false; picked.clear(); refreshMultiUI(); return true; }
    if (inLib()) { setScope('wardrobe'); return true; }
    return false;
  };
  v.setScope = next => { setScope(next); };
  v.getScope = () => scope;
  v.onWardrobe = () => { win.clearTimeout(soon); soon = win.setTimeout(() => load().catch(() => {}), 80); };
  v.refresh = () => load();
  v.leave = () => { cancelHold(); };
  const baseDispose = v.dispose;
  v.dispose = () => {
    wearSheetDlg?.close(); wsReset();
    cancelHold(); win.clearTimeout(thumbTimer); win.clearTimeout(soon);
    thumbQueue.length = 0;
    for (const url of photoUrls.values()) { try { win.URL.revokeObjectURL(url); } catch { /* ignore */ } }
    photoUrls.clear(); loadingThumbs.clear();
    baseDispose();
  };
  load().catch(error => ctx.notify(error.message, {error: true}));
  return v;
}
