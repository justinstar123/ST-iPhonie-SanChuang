// 车库数据层（v4.9.69）：按用户口径精选 + 补全——经济款留大众热销代表；豪华、超跑、超豪华尽量齐全（只要当代在售，不收古董车）；
// 两轮电动车只留 18 款颜值款；另加概念车。纯本地数据，不联网、不抓网站，绝不拖卡服务器。
// 价格与政策为参考估算（2026-2027 年新能源购置税减半、每辆减税上限 1.5 万），实际以当地门店与交管部门为准。

export const GARAGE_POWER = Object.freeze([
  {id: 'all', name: '全部'},
  {id: 'fuel', name: '燃油车'},
  {id: 'hybrid', name: '混动车'},
  {id: 'ev', name: '纯电车'},
  {id: 'ebike', name: '电动自行车'},
  {id: 'emoto', name: '电动摩托车'},
]);

export const GARAGE_BODY = Object.freeze([
  {id: 'all', name: '全部'},
  {id: '轿车', name: '轿车'},
  {id: 'SUV', name: 'SUV'},
  {id: 'MPV', name: 'MPV'},
  {id: '跑车', name: '跑车'},
  {id: '两轮车', name: '两轮车'},
  {id: '概念车', name: '概念车'},
]);

export const GARAGE_PRICE = Object.freeze([
  {id: 'all', name: '全部价位'},
  {id: '0-5', name: '5万以内'},
  {id: '5-15', name: '5~15万'},
  {id: '15-30', name: '15~30万'},
  {id: '30-60', name: '30~60万'},
  {id: '60+', name: '60万以上'},
]);

export const GARAGE_LIMITS = Object.freeze({name: 48, text: 600, note: 300, cars: 400});

/** 侧边品牌栏：按豪华程度从高到低排（越豪华越靠上），分组小标题和衣柜侧边栏同款。 */
export const GARAGE_BRAND_GROUPS = Object.freeze([
  {name: '超豪 · 超跑', brands: ['布加迪', '科尼赛克', '帕加尼', '劳斯莱斯', '宾利', '迈巴赫', '法拉利', '兰博基尼', '阿斯顿·马丁', '迈凯伦']},
  {name: '豪华品牌', brands: ['保时捷', '玛莎拉蒂', '路特斯', '奔驰', '宝马', '奥迪', '路虎', '雷克萨斯', '捷豹', '沃尔沃', '凯迪拉克', '林肯', '红旗', '仰望']},
  {name: '高端新能源', brands: ['蔚来', '理想', '问界', '极氪', '腾势', '岚图']},
  {name: '大众主流', brands: ['丰田', '大众', '本田', '日产', '别克', '福特', '比亚迪', '吉利', '长安', '哈弗', '坦克', '欧拉', '五菱']},
  {name: '两轮电动车', brands: ['九号', '小牛', '五羊-本田', '雅迪', '爱玛', '台铃', '绿源']},
]);

const clip = (v, n) => String(v ?? '').trim().slice(0, n);
const isTwo = p => p === 'ebike' || p === 'emoto';
export const garageIsTwoWheeler = car => isTwo(car?.power);
// 只有纯电和「插电混动/增程」才享新能源购置税减半与绿牌；不插电油电混动按燃油车算。
export const garageIsNewEnergy = car => car?.power === 'ev' || (car?.power === 'hybrid'
  && /插混|增程|纯电续航/.test((car.specs || []).join(' ') + ' ' + (car.summary || '')));
export const garageIsConcept = car => car?.body === '概念车';

/** 价签：把 11.59~15.09 万写成中文习惯的区间。 */
export const wanText = v => Number.isFinite(v) ? (Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/0$/, '')) : '';
export function priceRange(min, max) {
  if (!Number.isFinite(min) || min <= 0) return '价格面议';
  return Number.isFinite(max) && max > min ? `${wanText(min)}~${wanText(max)}万` : `${wanText(min)}万起`;
}

const money = v => Math.round(v).toLocaleString('zh-CN');

/** 落地价、首付、月供、购置税参考估算（纯算数，不联网）。 */
export function garageMoneyOf(car) {
  if (garageIsConcept(car)) {
    return {landing: '概念车尚未量产上市，暂无售价', down: '', monthly: '', tax: ''};
  }
  const min = Number(car?.priceMin) || 0, max = Number(car?.priceMax) || min;
  if (!min) return {landing: '价格面议', down: '', monthly: '', tax: ''};
  const two = isTwo(car?.power), green = garageIsNewEnergy(car);
  if (two) {
    const hi = max + 0.03;
    return {
      landing: `约 ${wanText(min)}~${wanText(hi)}万（含上牌保险，视当地）`,
      down: '一般可全款，部分门店支持分期',
      monthly: '',
      tax: '两轮车免征车辆购置税',
    };
  }
  // 燃油车购置税 = 不含税价 × 10%；2026-2027 新能源减半（每辆减税上限 1.5 万）
  const taxOf = p => {
    const base = p / 1.13 * 0.1;
    if (!green) return base;
    return Math.max(0, base - Math.min(base, 1.5));
  };
  const landOf = p => p + taxOf(p) + 0.45 + 0.05; // 保险约 4500 + 上牌约 500
  const lo = landOf(min), hi = landOf(max);
  const payLo = min * 0.7 * 0.0295 * 10000, payHi = max * 0.7 * 0.0295 * 10000;
  const taxLo = taxOf(min), taxHi = taxOf(max);
  return {
    landing: `约 ${wanText(Math.round(lo * 10) / 10)}~${wanText(Math.round(hi * 10) / 10)}万（含购置税、保险、上牌）`,
    down: `首付三成约 ${wanText(Math.round(min * 3) / 10)}~${wanText(Math.round(max * 3) / 10)}万`,
    monthly: `贷款七成 36 期月供约 ${money(payLo)}~${money(payHi)} 元（视利率与优惠）`,
    tax: green
      ? `2026~2027 年购置税减半，约 ${wanText(Math.round(taxLo * 100) / 100)}~${wanText(Math.round(taxHi * 100) / 100)}万（每辆减税上限 1.5 万）`
      : `购置税 10%，约 ${wanText(Math.round(taxLo * 100) / 100)}~${wanText(Math.round(taxHi * 100) / 100)}万`,
  };
}

/** 买车条件：按动力类型给全国通用口径，具体城市政策以当地为准。 */
export function garageConditionOf(car) {
  if (garageIsConcept(car)) {
    return {
      landing: '概念车尚未量产上市，暂无售价', down: '', monthly: '', tax: '',
      subsidy: '概念展示阶段，暂不可购买',
      plate: '未上市，暂无上牌信息',
      license: '若未来量产上市，按届时车型与当地规定执行',
      limit: '概念车仅供展示',
      extra: '量产版本、配置与售价以品牌官方发布为准',
    };
  }
  const m = garageMoneyOf(car);
  const two = isTwo(car?.power);
  if (car?.power === 'ebike') {
    return {
      ...m,
      subsidy: '部分城市有以旧换新补贴，额度以当地商务部门为准',
      plate: '非机动车，绿牌（符合新国标），当地车管所或门店代办上牌',
      license: '不需要驾照；年满 16 周岁可骑行',
      limit: '限速 25km/h，需戴头盔；禁止进楼充电',
      extra: '注意看是否符合新国标（有 3C 认证、脚踏骑行能力）',
    };
  }
  if (car?.power === 'emoto') {
    return {
      ...m,
      subsidy: '部分城市有以旧换新补贴，额度以当地商务部门为准',
      plate: '机动车，电动轻便摩托上蓝牌 / 电动摩托上黄牌，需交强险',
      license: '电动轻便摩托需 F 证及以上；电动摩托需 E 证（或 D 证）',
      limit: '按当地禁限摩规定行驶；必须戴头盔，禁止进楼充电',
      extra: '买前先确认所在城市是否允许上牌、是否限行',
    };
  }
  const green = garageIsNewEnergy(car);
  return {
    ...m,
    subsidy: green
      ? '可关注以旧换新 / 地方新能源购车补贴（各地额度不同，以门店政策为准）'
      : '可关注以旧换新 / 门店置换补贴（各地额度不同，以门店政策为准）',
    plate: green ? '绿牌（新能源专用号牌），免摇号的城市可直接上牌' : '蓝牌，限牌城市需摇号或竞价（如北京、广州、深圳等）',
    license: 'C1（手动/自动小型汽车）或 C2（自动挡）驾照',
    limit: green ? '多数城市不受尾号限行，具体以当地交管通告为准' : '部分城市按尾号限行，外地车另看当地限行政策',
    extra: car?.power === 'hybrid' ? '插电混动可上绿牌并享购置税减半；油电混动（不插电）按燃油车算' : '',
  };
}

// ---------- 内置车型目录 ----------
// 字段：id, name, brand, body, power, min, max, specs[2~4], summary, shape, color
// shape: sedan / suv / mpv / sport / ebike / emoto（用于生成干净的矢量车型卡，零联网、不裂图）
const RAW = [
  // ===== 一、经济款：只留大众品牌热销代表 =====
  ['vw-lavida', '大众朗逸', '大众', '轿车', 'fuel', 11.59, 15.09, ['1.5T / 6AT · 160 马力', '油耗约 5.9L/100km', '5座 · 4678×1806×1474mm'], '家用通勤常青树，空间油耗均衡', 'sedan', '#4f7bff'],
  ['vw-sagitar', '大众速腾', '大众', '轿车', 'fuel', 12.79, 17.29, ['1.5T / 7DCT · 160 马力', '油耗约 5.8L/100km', '5座 · 4791×1801×1465mm'], 'A+ 级家用轿车，后排放倒更实用', 'sedan', '#3f5fbf'],
  ['nissan-sylphy', '日产轩逸', '日产', '轿车', 'fuel', 10.86, 14.99, ['1.6L / CVT · 135 马力', '油耗约 5.2L/100km', '5座 · 4652×1815×1450mm'], '省油平顺，座椅舒服，买菜代步省心', 'sedan', '#5b8cff'],
  ['toyota-corolla', '丰田卡罗拉', '丰田', '轿车', 'fuel', 11.68, 15.58, ['1.2T / CVT · 116 马力', '油耗约 5.5L/100km', '5座 · 4635×1780×1435mm'], '全球销量王，保值省心', 'sedan', '#d94a4a'],
  ['toyota-camry', '丰田凯美瑞', '丰田', '轿车', 'fuel', 17.18, 25.98, ['2.0L / CVT · 173 马力', '油耗约 5.8L/100km', '5座 · 4915×1840×1450mm'], '中级车均衡之选，可靠性高', 'sedan', '#d94a4a'],
  ['honda-civic', '本田思域', '本田', '轿车', 'fuel', 12.99, 18.79, ['1.5T / CVT · 182 马力', '油耗约 6.0L/100km', '5座 · 4674×1802×1415mm'], '动力响应轻快，年轻人爱改', 'sedan', '#c94343'],
  ['honda-accord', '本田雅阁', '本田', '轿车', 'fuel', 17.98, 22.88, ['1.5T / CVT · 192 马力', '油耗约 6.2L/100km', '5座 · 4980×1862×1449mm'], '空间大、动力足，B 级运动派', 'sedan', '#c94343'],
  ['geely-starray', '吉利星瑞', '吉利', '轿车', 'fuel', 11.37, 15.67, ['2.0T / 7DCT · 190 马力', '油耗约 6.7L/100km', '5座 · 4785×1869×1469mm'], '十万级给 2.0T，配置拉满', 'sedan', '#3b6fd8'],
  ['byd-qin-dmi', '比亚迪秦 PLUS DM-i', '比亚迪', '轿车', 'hybrid', 7.98, 12.58, ['1.5L 插混 / E-CVT', '纯电续航约 55~120km', '综合油耗约 3.8L/100km · 5座'], '十万级省油王，可油可电', 'sedan', '#3b6fd8'],
  ['byd-qin-l', '比亚迪秦 L DM-i', '比亚迪', '轿车', 'hybrid', 9.98, 13.98, ['第五代 DM 插混', '纯电续航约 80~120km', '综合续航约 2000km · 5座'], '油耗极低，续航超长', 'sedan', '#3b6fd8'],
  ['haval-h6', '哈弗 H6', '哈弗', 'SUV', 'fuel', 9.89, 14.69, ['1.5T / 7DCT · 169 马力', '油耗约 7.1L/100km', '5座 · 4645×1860×1720mm'], '国民家用 SUV，保有量大', 'suv', '#4f7bff'],
  ['toyota-rav4', '丰田 RAV4 荣放', '丰田', 'SUV', 'fuel', 16.98, 23.88, ['2.0L / CVT · 171 马力', '油耗约 6.4L/100km', '5座 · 4600×1855×1685mm'], '结实耐造，保值率高', 'suv', '#d94a4a'],
  ['honda-crv', '本田 CR-V', '本田', 'SUV', 'fuel', 18.59, 24.99, ['1.5T / CVT · 193 马力', '油耗约 6.6L/100km', '5座 · 4703×1866×1680mm'], '空间魔术师，家用口碑稳', 'suv', '#c94343'],
  ['vw-tiguan', '大众途观 L', '大众', 'SUV', 'fuel', 18.68, 26.68, ['2.0T / 7DCT · 186 马力', '油耗约 7.4L/100km', '5/7座 · 4733×1839×1673mm'], '大空间德系 SUV，行驶质感好', 'suv', '#3f5fbf'],
  ['geely-starx', '吉利星越 L', '吉利', 'SUV', 'fuel', 13.72, 18.52, ['2.0T / 8AT · 218 马力', '油耗约 7.5L/100km', '5座 · 4770×1895×1689mm'], '越级配置，内饰质感同级领先', 'suv', '#3b6fd8'],
  ['byd-song-dmi', '比亚迪宋 PLUS DM-i', '比亚迪', 'SUV', 'hybrid', 12.98, 16.98, ['1.5L 插混 / E-CVT', '纯电续航约 71~160km', '综合油耗约 4.4L/100km · 5座'], '家用 SUV 爆款，绿牌省油', 'suv', '#3b6fd8'],
  ['changan-cs75plus', '长安 CS75 PLUS', '长安', 'SUV', 'fuel', 11.79, 15.49, ['1.5T / 2.0T · 188~233 马力', '油耗约 7.0L/100km', '5座 · 4700×1865×1710mm'], '国民紧凑 SUV，销量高', 'suv', '#3b6fd8'],
  ['tank-300', '坦克 300', '坦克', 'SUV', 'fuel', 19.98, 24.98, ['2.0T / 8AT · 227 马力', '油耗约 9.3L/100km', '非承载式车身 + 分时四驱'], '硬派越野热销款，回头率高', 'suv', '#4a6f8f'],
  ['wuling-cortez', '五菱凯捷', '五菱', 'MPV', 'fuel', 8.58, 13.48, ['1.5T / CVT · 177 马力', '油耗约 7.3L/100km', '6座 · 4875×1880×1700mm'], '大四座布局，家用亲民', 'mpv', '#4f7bff'],
  ['wuling-miniev', '五菱宏光 MINIEV', '五菱', '轿车', 'ev', 3.28, 9.99, ['后置后驱 · 低速代步', 'CLTC 续航约 120~300km', '2/4座 · 2917~3256mm'], '买菜接娃神器，便宜好停', 'sedan', '#5b8cff'],
  ['byd-seagull', '比亚迪海鸥', '比亚迪', '轿车', 'ev', 6.98, 8.58, ['前置前驱 · 75~101 马力', 'CLTC 续航约 305~405km', '4座两厢 · 3780×1715×1540mm'], '代步小车爆款，好停省心', 'sedan', '#5b8cff'],
  ['byd-dolphin', '比亚迪海豚', '比亚迪', '轿车', 'ev', 9.98, 12.98, ['前置前驱 · 130~177 马力', 'CLTC 续航约 401~520km', '5座 · 4280×1770×1570mm'], '小巧好停车，城市通勤神器', 'sedan', '#5b8cff'],
  ['ora-goodcat', '欧拉好猫', '欧拉', '轿车', 'ev', 10.58, 14.38, ['前置前驱 · 143~171 马力', 'CLTC 续航约 401~501km', '5座复古两厢'], '复古造型，女生喜欢', 'sedan', '#5b8cff'],

  // ===== 二、豪华款：在售主力尽量齐全 =====
  ['bmw-3', '宝马 3 系', '宝马', '轿车', 'fuel', 29.99, 39.99, ['2.0T / 8AT · 184 马力', '油耗约 6.9L/100km', '5座 · 4720×1828×1446mm'], '操控标杆，后驱乐趣足', 'sedan', '#3b6fd8'],
  ['bmw-5', '宝马 5 系', '宝马', '轿车', 'fuel', 43.99, 52.59, ['2.0T / 8AT · 190~258 马力', '油耗约 7.1L/100km', '5座 · 5175×1900×1520mm'], '行政运动兼顾，操控稳', 'sedan', '#3b6fd8'],
  ['bmw-x3', '宝马 X3', '宝马', 'SUV', 'fuel', 39.96, 48.69, ['2.0T / 8AT · 184 马力', '油耗约 8.0L/100km', '5座 · 4737×1890×1689mm'], '豪华中型 SUV，操控依然在线', 'suv', '#3b6fd8'],
  ['bmw-x5', '宝马 X5', '宝马', 'SUV', 'fuel', 61.99, 74.99, ['2.0T / 3.0T · 245~381 马力', '油耗约 8.8L/100km', '5座 · 5060×2004×1776mm', '国产加长版'], '豪华中大型 SUV 标杆', 'suv', '#3b6fd8'],
  ['bmw-i3', '宝马 i3', '宝马', '轿车', 'ev', 35.39, 41.39, ['后置后驱 · 286 马力', 'CLTC 续航约 526~592km', '5座 · 4872×1846×1481mm'], '3 系纯电版，操控依旧', 'sedan', '#3b6fd8'],
  ['bmw-ix', '宝马 iX', '宝马', 'SUV', 'ev', 74.69, 100.99, ['双电机四驱 · 516~619 马力', 'CLTC 续航约 440~665km', '5座 · 4955×1967×1698mm'], '旗舰纯电 SUV，科技感足', 'suv', '#3b6fd8'],
  ['benz-c', '奔驰 C 级', '奔驰', '轿车', 'fuel', 33.48, 38.41, ['1.5T / 9AT · 204 马力', '油耗约 6.8L/100km', '5座 · 4882×1820×1461mm'], '内饰豪华感强，女生喜欢', 'sedan', '#4f7bff'],
  ['benz-e', '奔驰 E 级', '奔驰', '轿车', 'fuel', 44.72, 59.98, ['2.0T / 9AT · 204~258 马力', '油耗约 7.3L/100km', '5座 · 5079×1854×1477mm'], '行政豪华标杆，气场足', 'sedan', '#4f7bff'],
  ['benz-s', '奔驰 S 级', '奔驰', '轿车', 'fuel', 96.26, 204.26, ['2.5T / 3.0T · 313~367 马力', '油耗约 8.3L/100km', '5座 · 5290×1921×1503mm'], '豪华轿车天花板，后排享受', 'sedan', '#3d5a6c'],
  ['benz-glc', '奔驰 GLC', '奔驰', 'SUV', 'fuel', 42.78, 53.13, ['2.0T / 9AT · 204 马力', '油耗约 8.2L/100km', '5座 · 4826×1890×1714mm'], '豪华舒适，家用面子担当', 'suv', '#4f7bff'],
  ['benz-gle', '奔驰 GLE', '奔驰', 'SUV', 'fuel', 69.98, 88.98, ['2.0T / 2.5T · 258~367 马力', '油耗约 9.0L/100km', '5座 · 4927×2018×1797mm'], '中大型豪华 SUV，气场稳', 'suv', '#4f7bff'],
  ['benz-g', '奔驰 G 级', '奔驰', 'SUV', 'fuel', 142.48, 254.00, ['2.0T / 4.0T V8 · 258~585 马力', '油耗约 11.5~14.0L/100km', '方盒子 · 三把差速锁'], '大 G 图腾，越野与身份感拉满', 'suv', '#3d5a6c'],
  ['benz-v', '奔驰 V 级', '奔驰', 'MPV', 'fuel', 47.88, 64.68, ['2.0T / 9AT · 211 马力', '油耗约 9.2L/100km', '7座 · 5140×1928×1880mm'], '商务接待有排面', 'mpv', '#4f7bff'],
  ['benz-eqe', '奔驰 EQE', '奔驰', '轿车', 'ev', 47.80, 62.70, ['后驱 / 四驱 · 288~476 马力', 'CLTC 续航约 681~752km', '5座 · 4969×1906×1512mm'], '豪华纯电轿车，续航长', 'sedan', '#4f7bff'],
  ['benz-eqs', '奔驰 EQS', '奔驰', '轿车', 'ev', 84.50, 131.50, ['后驱 / 四驱 · 333~517 马力', 'CLTC 续航约 720~849km', '5座 · 5223×1926×1512mm'], '纯电旗舰，曲面屏与空气动力学', 'sedan', '#3d5a6c'],
  ['audi-a4l', '奥迪 A4L', '奥迪', '轿车', 'fuel', 32.18, 40.08, ['2.0T / 7DCT · 190 马力', '油耗约 6.9L/100km', '5座 · 4858×1847×1439mm'], '均衡科技感，终端优惠可观', 'sedan', '#4f7bff'],
  ['audi-a6l', '奥迪 A6L', '奥迪', '轿车', 'fuel', 42.79, 65.68, ['2.0T / 3.0T · 190~340 马力', '油耗约 7.4L/100km', '5座 · 5050×1886×1475mm'], '官车气场，科技配置足', 'sedan', '#4f7bff'],
  ['audi-q5l', '奥迪 Q5L', '奥迪', 'SUV', 'fuel', 39.88, 48.88, ['2.0T / 7DCT · 190 马力', '油耗约 7.8L/100km', '5座 · 4770×1893×1667mm'], '空间宽裕，quattro 四驱稳', 'suv', '#4f7bff'],
  ['audi-q7', '奥迪 Q7', '奥迪', 'SUV', 'fuel', 60.98, 80.98, ['2.0T / 3.0T · 265~340 马力', '油耗约 8.8L/100km', '5/7座 · 5067×1970×1740mm'], '大七座豪华 SUV，稳重', 'suv', '#4f7bff'],
  ['audi-q8', '奥迪 Q8', '奥迪', 'SUV', 'fuel', 78.68, 108.98, ['2.0T / 3.0T · 265~340 马力', '油耗约 9.0L/100km', '5座轿跑 · 4986×1995×1702mm'], '旗舰轿跑 SUV，造型霸气', 'suv', '#3d5a6c'],
  ['audi-q4etron', '奥迪 Q4 e-tron', '奥迪', 'SUV', 'ev', 28.99, 37.71, ['后驱 / 四驱 · 204~299 马力', 'CLTC 续航约 543~605km', '5座 · 4588×1865×1626mm'], '紧凑豪华纯电 SUV', 'suv', '#4f7bff'],
  ['porsche-cayenne', '保时捷卡宴', '保时捷', 'SUV', 'fuel', 91.80, 190.80, ['3.0T / 4.0T · 340~640 马力', '油耗约 9.8~13.0L/100km', '5座 · 4918×1983×1696mm'], '豪华性能 SUV 标杆', 'suv', '#4f7bff'],
  ['porsche-macan', '保时捷 Macan', '保时捷', 'SUV', 'fuel', 57.80, 85.80, ['2.0T / 2.9T · 265~440 马力', '油耗约 8.8L/100km', '5座 · 4726×1927×1621mm'], '小巧灵活，保时捷入门 SUV', 'suv', '#4f7bff'],
  ['volvo-s60', '沃尔沃 S60', '沃尔沃', '轿车', 'fuel', 30.69, 38.49, ['2.0T / 8AT · 163~250 马力', '油耗约 6.9L/100km', '5座 · 4778×1850×1437mm'], '安全配置满，北欧简约', 'sedan', '#3d5a6c'],
  ['volvo-s90', '沃尔沃 S90', '沃尔沃', '轿车', 'fuel', 40.69, 50.59, ['2.0T / 8AT · 250 马力', '油耗约 7.5L/100km', '5座 · 5090×1879×1444mm'], '行政级豪华，环保内饰', 'sedan', '#3d5a6c'],
  ['volvo-xc60', '沃尔沃 XC60', '沃尔沃', 'SUV', 'fuel', 39.19, 47.49, ['2.0T / 8AT · 250 马力', '油耗约 7.9L/100km', '5座 · 4708×1902×1658mm'], '安全满分，北欧范', 'suv', '#3d5a6c'],
  ['volvo-xc90', '沃尔沃 XC90', '沃尔沃', 'SUV', 'fuel', 63.89, 78.19, ['2.0T / 8AT · 250~299 马力', '油耗约 8.5L/100km', '7座 · 4953×1958×1776mm'], '旗舰七座，优雅大气', 'suv', '#3d5a6c'],
  ['volvo-ex30', '沃尔沃 EX30', '沃尔沃', 'SUV', 'ev', 20.08, 25.58, ['后驱 / 四驱 · 272~428 马力', 'CLTC 续航约 410~590km', '5座小型 · 4233×1836×1555mm'], '小而精，北欧安全范', 'suv', '#3d5a6c'],
  ['volvo-ex90', '沃尔沃 EX90', '沃尔沃', 'SUV', 'ev', 49.90, 60.00, ['双电机四驱 · 517 马力', 'CLTC 续航约 650km', '7座 · 激光雷达 + 纯电旗舰'], '安全旗舰纯电 SUV', 'suv', '#3d5a6c'],
  ['cadillac-ct5', '凯迪拉克 CT5', '凯迪拉克', '轿车', 'fuel', 28.97, 36.17, ['2.0T / 10AT · 237 马力', '油耗约 7.6L/100km', '5座后驱 · 4924×1883×1453mm'], '后驱操控，优惠大', 'sedan', '#3d5a6c'],
  ['cadillac-ct6', '凯迪拉克 CT6', '凯迪拉克', '轿车', 'fuel', 35.97, 46.97, ['2.0T / 10AT · 237 马力', '油耗约 7.9L/100km', '5座 · 5223×1879×1492mm'], '大车身高配置，行政气场', 'sedan', '#3d5a6c'],
  ['cadillac-xt5', '凯迪拉克 XT5', '凯迪拉克', 'SUV', 'fuel', 35.27, 45.27, ['2.0T / 8AT · 237 马力', '油耗约 8.2L/100km', '5座 · 4813×1903×1682mm'], '豪华舒适，终端优惠大', 'suv', '#3d5a6c'],
  ['cadillac-xt6', '凯迪拉克 XT6', '凯迪拉克', 'SUV', 'fuel', 41.27, 55.27, ['2.0T / 9AT · 237 马力', '油耗约 8.8L/100km', '6/7座 · 5056×1964×1780mm'], '大六座，全家出行体面', 'suv', '#3d5a6c'],
  ['cadillac-lyriq', '凯迪拉克 LYRIQ 锐歌', '凯迪拉克', 'SUV', 'ev', 29.77, 41.97, ['后驱 / 四驱 · 347~460 马力', 'CLTC 续航约 500~653km', '5座 · 5003×1977×1637mm'], '美式豪华纯电，屏幕大', 'suv', '#3d5a6c'],
  ['lexus-es', '雷克萨斯 ES', '雷克萨斯', '轿车', 'fuel', 29.69, 48.89, ['2.0L / 2.5L 混动', '油耗约 5.7~6.3L/100km', '5座 · 4975×1866×1447mm'], '安静舒服，品质稳定', 'sedan', '#3d5a6c'],
  ['lexus-is', '雷克萨斯 IS', '雷克萨斯', '轿车', 'fuel', 29.49, 41.49, ['2.0T / 3.5L · 245~311 马力', '油耗约 7.6L/100km', '5座后驱 · 4710×1840×1435mm'], '运动豪华，操控细腻', 'sedan', '#3d5a6c'],
  ['lexus-nx', '雷克萨斯 NX', '雷克萨斯', 'SUV', 'fuel', 31.88, 54.88, ['2.0L / 2.5L 混动 / 插混', '油耗约 5.8~7.6L/100km', '5座 · 4660×1865×1660mm'], '精致豪华，省心耐用', 'suv', '#3d5a6c'],
  ['lexus-rx', '雷克萨斯 RX', '雷克萨斯', 'SUV', 'fuel', 40.50, 61.90, ['2.0T / 2.5L 混动 / 插混', '油耗约 6.2~8.5L/100km', '5座 · 4890×1920×1700mm'], '静谧舒适，品质稳', 'suv', '#3d5a6c'],
  ['lexus-lx', '雷克萨斯 LX', '雷克萨斯', 'SUV', 'hybrid', 125.00, 155.00, ['3.5T V6 混动 · 409 马力', '油耗约 10.2L/100km', '7座 · 全尺寸硬派豪华'], '旗舰越野豪华，气场强', 'suv', '#3d5a6c'],
  ['lexus-lm', '雷克萨斯 LM', '雷克萨斯', 'MPV', 'hybrid', 119.00, 138.00, ['2.5L 混动 / 2.4T', '4座/7座 · 隔音旗舰', '5165×1990×1950mm'], '顶级豪华 MPV，后排如客厅', 'mpv', '#3d5a6c'],
  ['jaguar-xel', '捷豹 XEL', '捷豹', '轿车', 'fuel', 29.98, 38.08, ['2.0T / 8AT · 200~250 马力', '油耗约 7.4L/100km', '5座后驱 · 4778×1850×1429mm'], '英伦运动范，优惠可观', 'sedan', '#3d5a6c'],
  ['jaguar-fpace', '捷豹 F-PACE', '捷豹', 'SUV', 'fuel', 47.80, 66.80, ['2.0T / 3.0T · 250~400 马力', '油耗约 8.6L/100km', '5座 · 4747×2071×1624mm'], '英伦轿跑 SUV，姿态优雅', 'suv', '#3d5a6c'],
  ['landrover-defender', '路虎卫士 110', '路虎', 'SUV', 'fuel', 68.80, 102.80, ['3.0T / 8AT · 400 马力', '油耗约 10.5L/100km', '5座 · 5018×2008×1967mm'], '豪华硬派越野，气场拉满', 'suv', '#3d5a6c'],
  ['landrover-range', '路虎揽胜', '路虎', 'SUV', 'fuel', 141.20, 221.80, ['3.0T / 4.4T V8 · 360~615 马力', '油耗约 10.0~13.0L/100km', '5座 · 5052×2047×1870mm'], '豪华 SUV 天花板，霸气', 'suv', '#3d5a6c'],
  ['landrover-sport', '路虎揽胜运动版', '路虎', 'SUV', 'fuel', 96.80, 135.00, ['3.0T / 4.4T V8 · 360~627 马力', '油耗约 9.8L/100km', '5座 · 4946×2047×1820mm'], '运动化揽胜，操控更活', 'suv', '#3d5a6c'],
  ['landrover-discovery', '路虎发现', '路虎', 'SUV', 'fuel', 65.88, 89.88, ['2.0T / 3.0T · 300~400 马力', '油耗约 9.5L/100km', '7座 · 全地形反馈'], '大七座全能越野，实用', 'suv', '#3d5a6c'],
  ['lincoln-adventurer', '林肯冒险家', '林肯', 'SUV', 'fuel', 24.58, 34.58, ['2.0T / 8AT · 245 马力', '油耗约 8.0L/100km', '5座 · 4615×1887×1630mm'], '美式豪华入门，配置足', 'suv', '#3d5a6c'],
  ['lincoln-nautilus', '林肯航海家', '林肯', 'SUV', 'fuel', 32.88, 41.88, ['2.0T / 2.7T · 261~325 马力', '油耗约 8.5L/100km', '5座 · 4849×1934×1692mm'], '安静舒适，美式豪华', 'suv', '#3d5a6c'],
  ['lincoln-aviator', '林肯飞行家', '林肯', 'SUV', 'fuel', 50.98, 70.98, ['3.0T V6 / 插混 · 355~476 马力', '油耗约 9.8L/100km', '6座 · 5080×2022×1759mm'], '大六座 V6，气派舒适', 'suv', '#3d5a6c'],
  ['hongqi-h5', '红旗 H5', '红旗', '轿车', 'fuel', 15.98, 22.58, ['2.0T / 8AT · 224 马力', '油耗约 7.2L/100km', '5座 · 4988×1875×1470mm'], '气场足、有面子，国产 B 级旗舰', 'sedan', '#d23b3b'],
  ['hongqi-h9', '红旗 H9', '红旗', '轿车', 'fuel', 30.98, 53.98, ['2.0T / 3.0T · 252~337 马力', '油耗约 8.0L/100km', '5座 · 5137×1904×1493mm'], '国产豪华旗舰，气场强', 'sedan', '#d23b3b'],
  ['hongqi-hs5', '红旗 HS5', '红旗', 'SUV', 'fuel', 18.38, 24.98, ['2.0T / 8AT · 224 马力', '油耗约 8.2L/100km', '5座 · 4760×1907×1700mm'], '国产中型 SUV，气场足', 'suv', '#d23b3b'],
  ['hongqi-hs7', '红旗 HS7', '红旗', 'SUV', 'fuel', 25.58, 33.58, ['2.0T / 3.0T · 252~337 马力', '油耗约 9.0L/100km', '5/7座 · 5035×1989×1778mm'], '旗舰大空间，庄重', 'suv', '#d23b3b'],
  ['hongqi-hq9', '红旗 HQ9', '红旗', 'MPV', 'fuel', 35.88, 53.88, ['2.0T / 8AT · 252 马力', '油耗约 9.3L/100km', '7座 · 5222×2005×1935mm'], '国产豪华 MPV，气场强', 'mpv', '#d23b3b'],
  ['maserati-ghibli', '玛莎拉蒂 Ghibli', '玛莎拉蒂', '轿车', 'fuel', 86.98, 106.98, ['2.0T / 3.0T · 330~430 马力', '油耗约 9.5L/100km', '5座 · 4971×1945×1455mm'], '意式豪华运动轿车，声浪迷人', 'sedan', '#3d5a6c'],
  ['maserati-levante', '玛莎拉蒂 Levante', '玛莎拉蒂', 'SUV', 'fuel', 89.98, 118.98, ['2.0T / 3.0T · 330~550 马力', '油耗约 10.0L/100km', '5座 · 5005×1968×1698mm'], '意式豪华 SUV，姿态优雅', 'suv', '#3d5a6c'],
  ['buick-gl8', '别克 GL8', '别克', 'MPV', 'fuel', 23.29, 47.39, ['2.0T / 9AT · 237 马力', '油耗约 8.1L/100km', '7座 · 5238×1878×1800mm'], '商务接待老大哥，第二排舒服', 'mpv', '#4f7bff'],
  ['aito-m9', '问界 M9', '问界', 'SUV', 'hybrid', 46.98, 56.98, ['1.5T 增程 / 纯电可选', '纯电续航约 225~275km', '5/6座 · 5230×1999×1800mm'], '旗舰豪华 SUV，科技拉满', 'suv', '#3b6fd8'],
  ['li-l9', '理想 L9', '理想', 'SUV', 'hybrid', 42.98, 45.98, ['1.5T 增程 / 双电机四驱', '纯电续航约 215km', '6座 · 5218×1998×1800mm'], '全尺寸旗舰，配置顶满', 'suv', '#4f7bff'],
  ['nio-et9', '蔚来 ET9', '蔚来', '轿车', 'ev', 78.80, 81.80, ['双电机四驱 · 520 千瓦', 'CLTC 续航约 650km+', '线控转向 + 主动悬架'], '国产纯电行政旗舰', 'sedan', '#3d5a6c'],
  ['yangwang-u8', '仰望 U8', '仰望', 'SUV', 'hybrid', 109.80, 109.80, ['2.0T 增程 / 四电机', '纯电续航约 180km', '原地掉头 · 应急浮水'], '国产百万级硬派旗舰', 'suv', '#3d5a6c'],
  ['denza-d9', '腾势 D9 DM-i', '腾势', 'MPV', 'hybrid', 33.98, 44.98, ['1.5T 插混 / E-CVT', '纯电续航约 100~190km', '7座 · 5250×1960×1920mm'], '新能源 MPV 销冠，商务家用都行', 'mpv', '#4f7bff'],
  ['zeekr-009', '极氪 009', '极氪', 'MPV', 'ev', 43.90, 51.90, ['双电机四驱 · 822 马力', 'CLTC 续航约 702~740km', '7座 · 5209×2024×1856mm'], '纯电豪华 MPV，二排顶级', 'mpv', '#4f7bff'],
  ['voyah-dreamer', '岚图梦想家', '岚图', 'MPV', 'hybrid', 33.99, 63.99, ['1.5T 插混 / 纯电可选', '纯电续航约 180~236km', '7座 · 5315×1998×1820mm'], '豪华新能源 MPV，底盘好', 'mpv', '#3d5a6c'],

  // ===== 三、超跑与超豪华：当代在售尽量齐全，不收古董车 =====
  ['porsche-718', '保时捷 718', '保时捷', '跑车', 'fuel', 56.50, 98.60, ['2.0T / 4.0L 水平对置 · 300~500 马力', '0-100km/h 约 3.5~5.1 秒', '2座中置 · 后驱/四驱'], '入门保时捷，轻巧好玩', 'sport', '#4f7bff'],
  ['porsche-911', '保时捷 911', '保时捷', '跑车', 'fuel', 99.80, 300.00, ['3.0T / 3.8T 水平对置 · 385~640 马力', '0-100km/h 约 2.7~4.2 秒', '2+2座 · 后驱/四驱'], '跑车图腾，选装清单是快乐也是坑', 'sport', '#4f7bff'],
  ['porsche-panamera', '保时捷 Panamera', '保时捷', '跑车', 'fuel', 99.80, 247.60, ['2.9T / 4.0T · 330~680 马力', '0-100km/h 约 3.2~5.3 秒', '4座轿跑 · 5049×1937×1422mm'], '四门豪华 GT，兼顾家用', 'sport', '#4f7bff'],
  ['porsche-taycan', '保时捷 Taycan', '保时捷', '跑车', 'ev', 91.80, 183.80, ['双电机 / 三电机 · 800V 快充', '0-100km/h 约 2.4~5.4 秒', 'CLTC 续航约 525~678km'], '纯电轿跑，加速与操控兼具', 'sport', '#4f7bff'],
  ['ferrari-roma', '法拉利 Roma', '法拉利', '跑车', 'fuel', 241.80, 276.00, ['3.8T V8 · 620 马力', '0-100km/h 约 3.4 秒', '2+2座 · 优雅 GT'], '意式优雅 GT，日常也能开', 'sport', '#d94a4a'],
  ['ferrari-296gtb', '法拉利 296 GTB', '法拉利', '跑车', 'fuel', 298.80, 345.00, ['3.0T V6 插混 · 830 马力', '0-100km/h 约 2.9 秒', '纯电续航约 25km · 2座'], 'V6 混动超跑，轻巧犀利', 'sport', '#d94a4a'],
  ['ferrari-sf90', '法拉利 SF90 Stradale', '法拉利', '跑车', 'fuel', 399.80, 438.00, ['4.0T V8 插混 · 1000 马力', '0-100km/h 约 2.5 秒', '三电机四驱 · 2座'], '千匹插混旗舰超跑', 'sport', '#d94a4a'],
  ['ferrari-12cilindri', '法拉利 12Cilindri', '法拉利', '跑车', 'fuel', 398.00, 460.00, ['6.5L V12 自然吸气 · 830 马力', '0-100km/h 约 2.9 秒', '2座前置 V12 GT'], '自吸 V12 的当代绝唱', 'sport', '#d94a4a'],
  ['ferrari-purosangue', '法拉利 Purosangue', '法拉利', 'SUV', 'fuel', 498.80, 558.00, ['6.5L V12 · 725 马力', '0-100km/h 约 3.3 秒', '4座 · 对开门超豪华 SUV'], '法拉利首款四门 SUV', 'suv', '#d94a4a'],
  ['lamborghini-revuelto', '兰博基尼 Revuelto', '兰博基尼', '跑车', 'fuel', 629.99, 629.99, ['6.5L V12 插混 · 1015 马力', '0-100km/h 约 2.5 秒', '三电机四驱 · 2座'], 'V12 混动旗舰，气场炸裂', 'sport', '#4f7bff'],
  ['lamborghini-huracan', '兰博基尼 Huracán Tecnica', '兰博基尼', '跑车', 'fuel', 254.00, 390.00, ['5.2L V10 自吸 · 640 马力', '0-100km/h 约 3.2 秒', '2座后驱 · 赛道化调校'], 'V10 末代纯粹驾驶乐趣', 'sport', '#4f7bff'],
  ['lamborghini-urus', '兰博基尼 Urus SE', '兰博基尼', 'SUV', 'fuel', 298.00, 330.00, ['4.0T V8 插混 · 800 马力', '0-100km/h 约 3.4 秒', '5座 · 纯电续航约 60km'], '插混超豪华 SUV，又猛又快', 'suv', '#4f7bff'],
  ['mclaren-artura', '迈凯伦 Artura', '迈凯伦', '跑车', 'fuel', 238.00, 278.00, ['3.0T V6 混动 · 680 马力', '0-100km/h 约 3.0 秒', '2座中置后驱 · 轻量化'], '轻量化混动超跑', 'sport', '#4f7bff'],
  ['mclaren-750s', '迈凯伦 750S', '迈凯伦', '跑车', 'fuel', 328.00, 368.00, ['4.0T V8 · 750 马力', '0-100km/h 约 2.8 秒', '2座后驱 · 敞篷可选'], '纯粹赛道血统，轻量凶猛', 'sport', '#4f7bff'],
  ['mclaren-gts', '迈凯伦 GTS', '迈凯伦', '跑车', 'fuel', 196.00, 236.00, ['4.0T V8 · 612 马力', '0-100km/h 约 3.2 秒', '2+2座 · 日常友好 GT'], '优雅与性能平衡的入门迈凯伦', 'sport', '#4f7bff'],
  ['aston-vantage', '阿斯顿·马丁 Vantage', '阿斯顿·马丁', '跑车', 'fuel', 188.80, 218.80, ['4.0T V8 · 665 马力', '0-100km/h 约 3.5 秒', '2座双门 GT'], '英伦绅士跑车，姿态优雅', 'sport', '#3d5a6c'],
  ['aston-db12', '阿斯顿·马丁 DB12', '阿斯顿·马丁', '跑车', 'fuel', 251.80, 298.00, ['4.0T V8 · 680 马力', '0-100km/h 约 3.6 秒', '2+2座豪华 GT'], '豪华旅行车标杆，声浪迷人', 'sport', '#3d5a6c'],
  ['aston-dbx', '阿斯顿·马丁 DBX', '阿斯顿·马丁', 'SUV', 'fuel', 238.80, 289.80, ['4.0T V8 / 3.0T 直六 · 435~727 马力', '0-100km/h 约 3.3~5.4 秒', '5座 · 豪华运动 SUV'], '优雅又不失力量的超豪华 SUV', 'suv', '#3d5a6c'],
  ['maserati-mc20', '玛莎拉蒂 MC20', '玛莎拉蒂', '跑车', 'fuel', 236.00, 298.00, ['3.0T V6 双涡轮 · 630 马力', '0-100km/h 约 2.9 秒', '2座中置后驱 · 蝴蝶门'], '三叉戟中置超跑，颜值高', 'sport', '#3d5a6c'],
  ['maserati-granturismo', '玛莎拉蒂 GranTurismo', '玛莎拉蒂', '跑车', 'fuel', 219.00, 288.00, ['3.0T V6 / 纯电 Folgore', '0-100km/h 约 2.7~3.5 秒', '2+2座豪华轿跑'], '复活经典 GT，纯电版也有', 'sport', '#3d5a6c'],
  ['lotus-emira', '路特斯 Emira', '路特斯', '跑车', 'fuel', 85.80, 110.80, ['2.0T / 3.5T 机械增压 · 400 马力', '0-100km/h 约 4.3 秒', '2座中置后驱 · 手动可选'], '纯粹驾驶机器，轻盈灵动', 'sport', '#4f7bff'],
  ['lotus-eletre', '路特斯 Eletre R', '路特斯', 'SUV', 'ev', 72.80, 95.80, ['双电机四驱 · 905 马力', '0-100km/h 约 2.95 秒', 'CLTC 续航约 560~650km'], '纯电性能 SUV，空气动力学强', 'suv', '#4f7bff'],
  ['benz-amggt', '奔驰 AMG GT', '奔驰', '跑车', 'fuel', 99.28, 134.48, ['4.0T V8 双涡轮 · 585 马力', '0-100km/h 约 3.2 秒', '2座双门 · 前中置后驱'], '声浪与颜值都在线', 'sport', '#4f7bff'],
  ['benz-sl', '奔驰 SL 级', '奔驰', '跑车', 'fuel', 96.26, 134.48, ['2.0T / 3.0T · 258~435 马力', '0-100km/h 约 4.1~5.8 秒', '2座软顶敞篷'], '经典敞篷豪华 GT', 'sport', '#4f7bff'],
  ['bmw-m4', '宝马 M4', '宝马', '跑车', 'fuel', 89.39, 105.39, ['3.0T 直六双涡轮 · 510~550 马力', '0-100km/h 约 3.4~3.9 秒', '4座双门 · 后驱/四驱'], '性能钢炮，赛道日常两用', 'sport', '#3b6fd8'],
  ['audi-rsetrongt', '奥迪 RS e-tron GT', '奥迪', '跑车', 'ev', 124.80, 148.00, ['双电机四驱 · 637 马力', '0-100km/h 约 3.3 秒', 'CLTC 续航约 480~560km'], '纯电性能轿跑，科技感强', 'sport', '#4f7bff'],
  ['ford-mustang', '福特 Mustang', '福特', '跑车', 'fuel', 38.98, 43.98, ['2.3T / 5.0L V8 · 299~466 马力', '0-100km/h 约 4.6~5.6 秒', '4座 · 4794×1916×1391mm'], '美式肌肉车，声浪够味', 'sport', '#d94a4a'],
  ['toyota-gr86', '丰田 GR86', '丰田', '跑车', 'fuel', 33.86, 35.86, ['2.4L 水平对置 · 234 马力', '0-100km/h 约 6.3 秒', '2+2座后驱 · 手动可选'], '纯粹后驱乐趣，价格亲民', 'sport', '#d94a4a'],
  ['toyota-supra', '丰田 Supra', '丰田', '跑车', 'fuel', 49.90, 62.90, ['2.0T / 3.0T · 197~340 马力', '0-100km/h 约 4.1~6.5 秒', '2座后驱 · 与宝马 Z4 同源'], '日系经典跑车当代版', 'sport', '#d94a4a'],
  ['rolls-phantom', '劳斯莱斯幻影', '劳斯莱斯', '轿车', 'fuel', 847.00, 1180.00, ['6.75T V12 · 571 马力', '0-100km/h 约 5.3 秒', '4/5座 · 手工定制'], '超豪华轿车天花板', 'sedan', '#3d5a6c'],
  ['rolls-ghost', '劳斯莱斯古思特', '劳斯莱斯', '轿车', 'fuel', 503.00, 660.00, ['6.75T V12 · 571~600 马力', '0-100km/h 约 4.8 秒', '5座 · 星空顶'], '更年轻好开的劳斯莱斯', 'sedan', '#3d5a6c'],
  ['rolls-cullinan', '劳斯莱斯库里南', '劳斯莱斯', 'SUV', 'fuel', 691.00, 880.00, ['6.75T V12 · 571 马力', '0-100km/h 约 5.5 秒', '4/5座 · 对开门可选'], '顶级豪华 SUV，气场无出其右', 'suv', '#3d5a6c'],
  ['rolls-spectre', '劳斯莱斯闪灵 Spectre', '劳斯莱斯', '跑车', 'ev', 575.00, 620.00, ['双电机四驱 · 577 马力', '0-100km/h 约 4.5 秒', 'CLTC 续航约 500~585km'], '劳斯莱斯首款纯电轿跑', 'sport', '#3d5a6c'],
  ['bentley-continental', '宾利欧陆 GT', '宾利', '跑车', 'fuel', 292.50, 414.00, ['4.0T V8 / 6.0T W12 · 549~635 马力', '0-100km/h 约 3.7~4.1 秒', '2+2座 · 豪华轿跑'], '豪华与性能兼得', 'sport', '#3d5a6c'],
  ['bentley-flyingspur', '宾利飞驰', '宾利', '轿车', 'fuel', 279.30, 377.40, ['4.0T V8 / 6.0T W12 · 549~635 马力', '0-100km/h 约 3.8~4.1 秒', '5座 · 四门豪华旗舰'], '行政兼自驾的英伦豪华轿车', 'sedan', '#3d5a6c'],
  ['bentley-bentayga', '宾利添越', '宾利', 'SUV', 'fuel', 269.90, 330.00, ['4.0T V8 · 550 马力', '0-100km/h 约 4.5 秒', '5座 · 手工内饰'], '顶级豪华 SUV，手工质感', 'suv', '#3d5a6c'],
  ['maybach-s', '迈巴赫 S 级', '迈巴赫', '轿车', 'fuel', 146.80, 364.30, ['3.0T / 4.0T V8 / 6.0T V12', '0-100km/h 约 4.5~6.0 秒', '4座 · 后排头等舱'], '后排老板座，身份感拉满', 'sedan', '#3d5a6c'],
  ['maybach-gls', '迈巴赫 GLS', '迈巴赫', 'SUV', 'fuel', 183.30, 298.00, ['3.0T / 4.0T V8 · 381~558 马力', '0-100km/h 约 4.9~6.4 秒', '4/5座 · 电吸门'], '超豪华大 SUV，气派稳重', 'suv', '#3d5a6c'],
  ['bugatti-chiron', '布加迪 Chiron Super Sport', '布加迪', '跑车', 'fuel', 2800.00, 3200.00, ['8.0T W16 · 1600 马力', '极速约 440km/h', '限量手工打造'], '量产极速之王，顶级收藏', 'sport', '#3d5a6c'],
  ['koenigsegg-jesko', '科尼赛克 Jesko', '科尼赛克', '跑车', 'fuel', 2200.00, 2600.00, ['5.0T V8 · 1280~1600 马力', '9 速光速变速箱', '极速理论超 480km/h'], '瑞典极速怪兽，限量手工', 'sport', '#4f7bff'],
  ['pagani-utopia', '帕加尼 Utopia', '帕加尼', '跑车', 'fuel', 2200.00, 2500.00, ['6.0T V12 · 864 马力', '0-100km/h 约 2.8 秒', '限量 99 台 · 手工碳纤维'], '艺术品级超跑，极致稀缺', 'sport', '#3d5a6c'],

  // ===== 四、两轮电动车：只留 18 款颜值高的 =====
  ['ninebot-f90', '九号 F90', '九号', '两轮车', 'ebike', 3.29, 4.49, ['新国标电动自行车', '续航约 60~80km', '智能解锁 · APP 定位'], '智能化体验好，设计干净', 'ebike', '#4f7bff'],
  ['ninebot-q90', '九号 Q90', '九号', '两轮车', 'ebike', 3.39, 4.39, ['新国标电动自行车', '续航约 65~90km', '颜值款 · 智能功能全'], '设计讨喜，年轻人喜欢', 'ebike', '#5b8cff'],
  ['niu-uqi', '小牛 UQi+', '小牛', '两轮车', 'ebike', 3.99, 5.49, ['新国标电动自行车', '续航约 60~90km', '可换多样外观件'], '设计感强，改装件丰富', 'ebike', '#3b6fd8'],
  ['niu-u3', '小牛 U3', '小牛', '两轮车', 'ebike', 3.99, 5.49, ['新国标电动自行车', '续航约 70~100km', '智能中控 + 大屏'], '高配智能电自，线条利落', 'ebike', '#3b6fd8'],
  ['aima-a7', '爱玛 A7', '爱玛', '两轮车', 'ebike', 2.79, 3.99, ['新国标电动自行车', '续航约 60~90km', '外观小巧'], '颜值高、车身轻，好推好停', 'ebike', '#5b8cff'],
  ['aima-luna', '爱玛露娜', '爱玛', '两轮车', 'ebike', 2.59, 3.49, ['新国标电动自行车', '续航约 60~85km', '复古圆灯'], '复古颜值，逛街好看', 'ebike', '#5b8cff'],
  ['yadea-t60', '雅迪冠能 T60', '雅迪', '两轮车', 'ebike', 2.99, 4.29, ['新国标电动自行车', '续航约 60~100km', 'TTFAR 增程系统'], '长续航通勤款，造型利落', 'ebike', '#3b6fd8'],
  ['wuyang-v1', '五羊-本田净原 V1', '五羊-本田', '两轮车', 'ebike', 2.99, 3.99, ['新国标电动自行车', '续航约 55~80km', '合资品质'], '品质稳，做工细', 'ebike', '#3b6fd8'],
  ['ninebot-n90c', '九号 N90C', '九号', '两轮车', 'emoto', 5.49, 6.99, ['电动轻便摩托车（蓝牌）', '续航约 80~110km', '需 F 证及以上'], '智能电摩，动力与颜值均衡', 'emoto', '#4f7bff'],
  ['ninebot-m95c', '九号 M95C', '九号', '两轮车', 'emoto', 6.49, 7.99, ['电动摩托车（黄牌）', '续航约 120~150km', '需 E 证 · 大电池'], '机甲风长续航电摩', 'emoto', '#3b6fd8'],
  ['ninebot-e200p', '九号 E200P', '九号', '两轮车', 'emoto', 12.99, 16.99, ['电动摩托车（黄牌）', '双电机 · 极速 100km/h+', '需 E 证 · 高性能'], '性能电摩玩家款，姿态帅', 'emoto', '#3b6fd8'],
  ['niu-nxt', '小牛 NXT', '小牛', '两轮车', 'emoto', 6.99, 9.99, ['电动摩托车（黄牌）', '续航约 90~130km', '需 E 证 · 双碟刹'], '颜值与性能兼具，玩家向', 'emoto', '#3b6fd8'],
  ['niu-fxt', '小牛 FXT', '小牛', '两轮车', 'emoto', 8.99, 12.99, ['电动摩托车（黄牌）', '续航约 120~160km', '需 E 证 · 双碟刹'], '高配长续航，机甲外观', 'emoto', '#4f7bff'],
  ['yadea-s9', '雅迪冠能 S9', '雅迪', '两轮车', 'emoto', 4.29, 6.29, ['电动摩托车（黄牌）', '续航约 100~150km', '需 E 证 · 大踏板'], '长途通勤、外卖骑手常选', 'emoto', '#4f7bff'],
  ['tailg-cangqiong', '台铃苍穹', '台铃', '两轮车', 'emoto', 4.19, 5.99, ['电动摩托车（黄牌）', '续航约 120km+', '需 E 证 · 大电池'], '机甲造型，主打超长续航', 'emoto', '#3b6fd8'],
  ['greenway-muso', '绿源 MUSO', '绿源', '两轮车', 'emoto', 4.99, 6.99, ['电动摩托车（黄牌）', '续航约 110~140km', '需 E 证 · 复古造型'], '复古电摩，颜值特别', 'emoto', '#3b6fd8'],
  ['aima-zhihuiguan', '爱玛指挥官', '爱玛', '两轮车', 'emoto', 4.49, 6.49, ['电动摩托车（黄牌）', '续航约 100~130km', '需 E 证 · 舒适坐姿'], '骑行舒适，载物空间足', 'emoto', '#5b8cff'],
  ['wuyang-t1', '五羊-本田净原 T1', '五羊-本田', '两轮车', 'emoto', 6.99, 9.99, ['电动摩托车（黄牌）', '续航约 110~140km', '需 E 证 · 大踏板'], '合资大踏板电摩，质感好', 'emoto', '#3b6fd8'],

  // ===== 五、概念车：未量产，仅供欣赏 =====
  ['concept-eqxx', '奔驰 Vision EQXX', '奔驰', '概念车', 'ev', 0, 0, ['纯电概念轿车', 'CLTC 等效续航超 1000km', '风阻系数约 0.17'], '超低风阻效率神话', 'sedan', '#4f7bff'],
  ['concept-neueklasse', '宝马 Vision Neue Klasse', '宝马', '概念车', 'ev', 0, 0, ['新世代纯电概念轿车', '第六代 eDrive 电池', '全景视域桥 HUD'], '宝马下一代设计语言', 'sedan', '#3b6fd8'],
  ['concept-activesphere', '奥迪 Activesphere', '奥迪', '概念车', 'ev', 0, 0, ['跨界纯电概念车', '可变车身形态', '增强现实抬头显示'], '能变皮卡的跨界概念', 'suv', '#4f7bff'],
  ['concept-missionx', '保时捷 Mission X', '保时捷', '概念车', 'ev', 0, 0, ['纯电超跑概念', '900V 高压架构', '致敬 917 的座舱姿态'], '保时捷纯电超跑预告', 'sport', '#4f7bff'],
  ['concept-lanzador', '兰博基尼 Lanzador', '兰博基尼', '概念车', 'ev', 0, 0, ['纯电 2+2 GT 概念', '双电机四驱', '计划 2028 年前后量产'], '蛮牛首款纯电 GT 雏形', 'sport', '#4f7bff'],
  ['concept-lfzc', '雷克萨斯 LF-ZC', '雷克萨斯', '概念车', 'ev', 0, 0, ['纯电概念轿车', '下一代刀片电池', '计划 2026 年后量产'], '东方极简纯电旗舰雏形', 'sedan', '#3d5a6c'],
  ['concept-ftse', '丰田 FT-Se', '丰田', '概念车', 'ev', 0, 0, ['纯电跑车概念', '双电机四驱', '可拆方向盘赛道模式'], '丰田纯电小跑车概念', 'sport', '#d94a4a'],
  ['concept-honda0', '本田 0 Saloon', '本田', '概念车', 'ev', 0, 0, ['纯电概念轿车', '新世代纯电平台', '极简贯穿灯组'], '本田纯电新时代宣言', 'sedan', '#c94343'],
  ['concept-hyperforce', '日产 Hyper Force', '日产', '概念车', 'ev', 0, 0, ['纯电性能概念', '全固态电池构想', '赛道级四驱'], '日产纯电性能愿景', 'sport', '#5b8cff'],
  ['concept-recharge', '沃尔沃 Concept Recharge', '沃尔沃', '概念车', 'ev', 0, 0, ['纯电 SUV 概念', '约 800km 续航目标', '极简北欧座舱'], '沃尔沃下一代纯电设计', 'suv', '#3d5a6c'],
  ['concept-103ex', '劳斯莱斯 103EX', '劳斯莱斯', '概念车', 'ev', 0, 0, ['自动驾驶纯电概念', '定制车标与迎宾地毯', '对开车门'], '百年未来豪华想象', 'sedan', '#3d5a6c'],
  ['concept-exp100gt', '宾利 EXP 100 GT', '宾利', '概念车', 'ev', 0, 0, ['纯电豪华 GT 概念', '0-100km/h 约 2.5 秒', '可持续材质内饰'], '宾利百年电动 GT 愿景', 'sport', '#3d5a6c'],
  ['concept-idlife', '大众 ID. Life', '大众', '概念车', 'ev', 0, 0, ['小型纯电跨界概念', '对开门 + 可拆座椅', '面向城市年轻家庭'], '大众平价纯电小车构想', 'suv', '#4f7bff'],
];

export const GARAGE_CATALOG = Object.freeze(RAW.map(([id, name, brand, body, power, min, max, specs, summary, shape, color]) => ({
  id: 'cat:' + id, name, brand, body, power, priceMin: min, priceMax: max,
  price: body === '概念车' ? '概念车 · 未定价' : priceRange(min, max),
  specs: Object.freeze(specs), summary, shape, color, catalog: true,
})));

const POWER_NAME = Object.fromEntries(GARAGE_POWER.map(x => [x.id, x.name]));
export const garagePowerName = power => POWER_NAME[power] || '其他';
export const garageFindCatalog = id => GARAGE_CATALOG.find(c => c.id === id) || null;

/** 价位档位匹配。 */
export function garagePriceBucket(car, bucket) {
  if (bucket === 'all') return true;
  if (garageIsConcept(car)) return false; // 概念车未定价，只在「全部价位」显示
  const min = Number(car?.priceMin) || 0, max = Number(car?.priceMax) || min;
  if (bucket === '60+') return max >= 60;
  const [lo, hi] = bucket.split('-').map(Number);
  return max >= lo && min < hi;
}

/** 车型筛选：侧边品牌 + 动力 → 车体 → 价位 + 关键词搜索。 */
export function garageMatches(car, {brand = 'all', power = 'all', body = 'all', bucket = 'all', query = ''} = {}) {
  if (brand !== 'all' && (car.brand || '其他') !== brand) return false;
  if (power !== 'all' && car.power !== power) return false;
  if (body !== 'all' && car.body !== body) return false;
  if (!garagePriceBucket(car, bucket)) return false;
  const q = String(query || '').trim().toLowerCase();
  if (q) {
    const hay = `${car.name} ${car.brand} ${car.body} ${garagePowerName(car.power)} ${car.summary} ${(car.specs || []).join(' ')}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

/** 清洗自定义车型 / 车库条目。 */
export function cleanGarageCar(doc, now = Date.now()) {
  const rawId = clip(doc?.id, 120).replace(/^cat:/, '');
  const id = rawId ? (rawId.startsWith('garage:') ? rawId : 'garage:car:' + rawId) : ('garage:car:' + now.toString(36) + Math.random().toString(36).slice(2, 7));
  const name = clip(doc?.name, GARAGE_LIMITS.name);
  if (!name) return null;
  const power = GARAGE_POWER.some(x => x.id === doc?.power) ? doc.power : 'fuel';
  const body = GARAGE_BODY.some(x => x.id === doc?.body) ? doc.body : (isTwo(power) ? '两轮车' : '轿车');
  const priceMin = Math.max(0, Number(doc?.priceMin) || 0), priceMax = Math.max(priceMin, Number(doc?.priceMax) || priceMin);
  const specs = Array.isArray(doc?.specs) ? doc.specs.map(s => clip(s, 120)).filter(Boolean).slice(0, 6) : [];
  return {
    id, kind: 'garage-car', owner: clip(doc?.owner || 'me', 60), name,
    brand: clip(doc?.brand, 30), body, power, priceMin, priceMax,
    price: clip(doc?.price, 60) || priceRange(priceMin, priceMax),
    landing: clip(doc?.landing, 160), summary: clip(doc?.summary, 160),
    specs, shape: ['sedan', 'suv', 'mpv', 'sport', 'ebike', 'emoto'].includes(doc?.shape) ? doc.shape : (isTwo(power) ? 'ebike' : 'sedan'),
    color: /^#[0-9a-fA-F]{6}$/.test(doc?.color || '') ? doc.color : '#4f7bff',
    custom: true, at: Number(doc?.at) || now, updatedAt: Number(doc?.updatedAt) || now,
  };
}

/** 清洗「正在开」状态：一次代入下一条正文。 */
export function cleanGarageDrive(doc, now = Date.now()) {
  const owner = clip(doc?.owner, 60), text = clip(doc?.text, GARAGE_LIMITS.text);
  if (!owner || !text) return null;
  const cars = Array.isArray(doc?.cars) ? [...new Set(doc.cars.map(c => clip(c, 120)).filter(Boolean))].slice(0, 8) : [];
  return {
    id: clip(doc?.id, 160) || 'garage:drive:' + owner, kind: 'garage-drive', owner, text, cars,
    from: doc?.from === 'story' ? 'story' : 'phone', pending: doc?.pending === true,
    at: Number(doc?.at) || now, updatedAt: Number(doc?.updatedAt) || now,
  };
}

/** 给正文看的一句话：谁开着什么车。 */
export function garageDriveText(drives, user = '我', nameOf = null) {
  if (!Array.isArray(drives) || !drives.length) return '';
  const who = o => nameOf ? nameOf(o) : (o === 'me' ? user : String(o).replace(/^role:/, ''));
  return drives.map(d => `${who(d.owner)}此刻开着：${d.text}`).join('\n');
}

/** 真实车型照片（本地静态图，随扩展发版，零联网）；没有照片时用矢量侧影兜底。 */
export function garagePhotoOf(car, idx = 1) {
  const id = String(car?.id || '').replace(/^cat:/, '');
  if (!car?.catalog || !/^[a-z0-9-]+$/i.test(id)) return '';
  return `ui/car-img/${id}${idx > 1 ? '-2' : ''}.webp?v=4.9.72`;
}

/** 干净的矢量车型侧影卡（照片缺失时兜底，零联网、不裂图，蓝色系为主，不用橙黄）。 */
export function garageCarArt(car, {large = false} = {}) {
  const shape = car?.shape || (isTwo(car?.power) ? 'ebike' : 'sedan');
  const tint = /^#[0-9a-fA-F]{6}$/.test(car?.color || '') ? car.color : '#4f7bff';
  const two = shape === 'ebike' || shape === 'emoto';
  const bodyPath = {
    sedan: 'M18 74 L32 58 Q42 54 58 53 L88 51 Q100 51 112 58 L134 60 Q146 62 152 70 L156 78 L152 84 L18 84 Q14 80 18 74 Z',
    suv: 'M16 70 L28 48 Q36 44 52 43 L104 42 Q118 42 126 48 L146 54 Q154 57 156 66 L156 82 L16 82 Q12 78 16 70 Z',
    mpv: 'M14 70 L22 44 Q28 40 44 39 L120 39 Q134 39 142 46 L154 56 Q158 62 158 72 L158 82 L14 82 Q10 78 14 70 Z',
    sport: 'M14 78 L30 66 Q48 58 72 56 L96 52 Q108 48 122 56 L148 66 Q156 70 158 78 L154 84 L14 84 Q10 82 14 78 Z',
    ebike: 'M40 76 Q56 76 66 62 L82 58 L104 58 L118 74 L134 74 M66 62 L58 46 L42 46 M82 58 L88 44 L104 44 M104 58 L112 48',
    emoto: 'M34 74 Q50 74 64 58 L88 54 L114 54 L132 72 L146 72 M64 58 L56 42 L38 42 M88 54 L96 38 L116 38 M114 54 L124 44',
  }[shape] || 'M18 74 L32 58 Q42 54 58 53 L88 51 Q100 51 112 58 L134 60 Q146 62 152 70 L156 78 L152 84 L18 84 Z';
  const wheels = two
    ? `<circle cx="52" cy="82" r="13" fill="#1f2b45"/><circle cx="52" cy="82" r="6" fill="#dbe7ff"/><circle cx="128" cy="82" r="13" fill="#1f2b45"/><circle cx="128" cy="82" r="6" fill="#dbe7ff"/>`
    : `<circle cx="48" cy="84" r="14" fill="#1f2b45"/><circle cx="48" cy="84" r="7" fill="#dbe7ff"/><circle cx="130" cy="84" r="14" fill="#1f2b45"/><circle cx="130" cy="84" r="7" fill="#dbe7ff"/>`;
  const glass = two ? '' : `<path d="${shape === 'suv' || shape === 'mpv' ? 'M36 50 L52 45 L80 45 L80 58 L28 58 Z M86 45 L112 45 Q120 45 126 50 L136 58 L86 58 Z' : 'M40 62 L56 54 L86 53 L86 64 L30 64 Z M92 53 L112 54 Q120 55 126 60 L134 64 L92 64 Z'}" fill="#dbe8ff" opacity=".92"/>`;
  const gid = 'ga-' + clip(car?.id || 'x', 40).replace(/[^a-zA-Z0-9]/g, '');
  return `<svg class="garage-art${large ? ' is-large' : ''}" viewBox="0 0 172 106" role="img" aria-label="${clip(car?.name || '车型', 40)} 车型示意">
    <defs><linearGradient id="${gid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#eaf1ff"/><stop offset="100%" stop-color="#d9e6ff"/></linearGradient></defs>
    <rect width="172" height="106" rx="14" fill="url(#${gid})"/>
    <ellipse cx="86" cy="98" rx="68" ry="5" fill="#9eb7e8" opacity=".35"/>
    <g fill="${two ? 'none' : tint}" stroke="${tint}" stroke-width="${two ? 4 : 2}" stroke-linejoin="round" stroke-linecap="round">${bodyPath}</g>
    ${glass}${wheels}
    <path d="M10 92h152" stroke="#b9cdf2" stroke-width="2" stroke-linecap="round"/>
  </svg>`;
}
