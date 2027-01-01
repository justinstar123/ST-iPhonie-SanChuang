// 车库数据层（v4.9.67）：内置真实主流车型目录（燃油 / 混动 / 纯电 / 电动自行车 / 电动摩托车），
// 含参考指导价、落地价估算、买车条件、主要参数；纯本地数据，不联网、不抓网站，绝不拖卡服务器。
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

const clip = (v, n) => String(v ?? '').trim().slice(0, n);
const isTwo = p => p === 'ebike' || p === 'emoto';
export const garageIsTwoWheeler = car => isTwo(car?.power);
export const garageIsNewEnergy = car => car?.power === 'ev' || car?.power === 'hybrid';

/** 价签：把 11.59~15.09 万写成中文习惯的区间。 */
export const wanText = v => Number.isFinite(v) ? (Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/0$/, '')) : '';
export function priceRange(min, max) {
  if (!Number.isFinite(min)) return '价格面议';
  return Number.isFinite(max) && max > min ? `${wanText(min)}~${wanText(max)}万` : `${wanText(min)}万起`;
}

const money = v => Math.round(v).toLocaleString('zh-CN');

/** 落地价、首付、月供、购置税参考估算（纯算数，不联网）。 */
export function garageMoneyOf(car) {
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
  const payLo = min * 0.7 * 0.0295 * 10000, payHi = max * 0.7 * 0.0295 * 10000; // 首付 30%，36 期年化约 4% 的月供系数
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
// 字段：id, name, brand, body, power, min, max, specs[3~4], summary, shape, color
// shape: sedan / suv / mpv / sport / ebike / emoto（用于生成干净的矢量车型卡，零联网、不裂图）
const RAW = [
  // ===== 燃油轿车 =====
  ['vw-lavida', '大众朗逸', '大众', '轿车', 'fuel', 11.59, 15.09, ['1.5T / 6AT · 160 马力', '油耗约 5.9L/100km', '5座 · 4678×1806×1474mm'], '家用通勤常青树，空间油耗均衡', 'sedan', '#4f7bff'],
  ['vw-sagitar', '大众速腾', '大众', '轿车', 'fuel', 12.79, 17.29, ['1.5T / 7DCT · 160 马力', '油耗约 5.8L/100km', '5座 · 4791×1801×1465mm'], 'A+ 级家用轿车，后排放倒更实用', 'sedan', '#4f7bff'],
  ['vw-passat', '大众帕萨特', '大众', '轿车', 'fuel', 16.45, 23.99, ['2.0T / 7DCT · 186 马力', '油耗约 6.7L/100km', '5座 · 4948×1836×1469mm'], '商务家用两宜，底盘稳重', 'sedan', '#3f5fbf'],
  ['vw-magotan', '大众迈腾', '大众', '轿车', 'fuel', 17.49, 24.29, ['2.0T / 7DCT · 186 马力', '油耗约 6.6L/100km', '5座 · 4866×1832×1479mm'], '德系 B 级标杆，高速质感好', 'sedan', '#3f5fbf'],
  ['nissan-sylphy', '日产轩逸', '日产', '轿车', 'fuel', 10.86, 14.99, ['1.6L / CVT · 135 马力', '油耗约 5.2L/100km', '5座 · 4652×1815×1450mm'], '省油平顺，座椅舒服，买菜代步省心', 'sedan', '#5b8cff'],
  ['toyota-corolla', '丰田卡罗拉', '丰田', '轿车', 'fuel', 11.68, 15.58, ['1.2T / CVT · 116 马力', '油耗约 5.5L/100km', '5座 · 4635×1780×1435mm'], '全球销量王，保值省心', 'sedan', '#e04b4b'],
  ['toyota-camry', '丰田凯美瑞', '丰田', '轿车', 'fuel', 17.18, 25.98, ['2.0L / CVT · 173 马力', '油耗约 5.8L/100km', '5座 · 4915×1840×1450mm'], '中级车均衡之选，可靠性高', 'sedan', '#d94a4a'],
  ['honda-civic', '本田思域', '本田', '轿车', 'fuel', 12.99, 18.79, ['1.5T / CVT · 182 马力', '油耗约 6.0L/100km', '5座 · 4674×1802×1415mm'], '动力响应轻快，年轻人爱改', 'sedan', '#c94343'],
  ['honda-accord', '本田雅阁', '本田', '轿车', 'fuel', 17.98, 22.88, ['1.5T / CVT · 192 马力', '油耗约 6.2L/100km', '5座 · 4980×1862×1449mm'], '空间大、动力足，B 级运动派', 'sedan', '#c94343'],
  ['buick-regal', '别克君威', '别克', '轿车', 'fuel', 15.98, 24.98, ['1.5T / 9AT · 169 马力', '油耗约 6.5L/100km', '5座 · 4904×1863×1461mm'], '优惠幅度大，配置厚道', 'sedan', '#4f7bff'],
  ['geely-starray', '吉利星瑞', '吉利', '轿车', 'fuel', 11.37, 15.67, ['2.0T / 7DCT · 190 马力', '油耗约 6.7L/100km', '5座 · 4785×1869×1469mm'], '十万级给 2.0T，配置拉满', 'sedan', '#3b6fd8'],
  ['hongqi-h5', '红旗 H5', '红旗', '轿车', 'fuel', 15.98, 22.58, ['2.0T / 8AT · 224 马力', '油耗约 7.2L/100km', '5座 · 4988×1875×1470mm'], '气场足、有面子，国产 B 级旗舰', 'sedan', '#d23b3b'],
  ['bmw-3', '宝马 3 系', '宝马', '轿车', 'fuel', 29.99, 39.99, ['2.0T / 8AT · 184 马力', '油耗约 6.9L/100km', '5座 · 4720×1828×1446mm'], '操控标杆，后驱乐趣足', 'sedan', '#3b6fd8'],
  ['benz-c', '奔驰 C 级', '奔驰', '轿车', 'fuel', 33.48, 38.41, ['1.5T / 9AT · 204 马力', '油耗约 6.8L/100km', '5座 · 4882×1820×1461mm'], '内饰豪华感强，女生喜欢', 'sedan', '#4f7bff'],
  ['audi-a4l', '奥迪 A4L', '奥迪', '轿车', 'fuel', 32.18, 40.08, ['2.0T / 7DCT · 190 马力', '油耗约 6.9L/100km', '5座 · 4858×1847×1439mm'], '均衡科技感，终端优惠可观', 'sedan', '#4f7bff'],

  // ===== 燃油 SUV =====
  ['haval-h6', '哈弗 H6', '哈弗', 'SUV', 'fuel', 9.89, 14.69, ['1.5T / 7DCT · 169 马力', '油耗约 7.1L/100km', '5座 · 4645×1860×1720mm'], '国民家用 SUV，保有量大', 'suv', '#4f7bff'],
  ['toyota-rav4', '丰田 RAV4 荣放', '丰田', 'SUV', 'fuel', 16.98, 23.88, ['2.0L / CVT · 171 马力', '油耗约 6.4L/100km', '5座 · 4600×1855×1685mm'], '结实耐造，保值率高', 'suv', '#d94a4a'],
  ['honda-crv', '本田 CR-V', '本田', 'SUV', 'fuel', 18.59, 24.99, ['1.5T / CVT · 193 马力', '油耗约 6.6L/100km', '5座 · 4703×1866×1680mm'], '空间魔术师，家用口碑稳', 'suv', '#c94343'],
  ['vw-tiguan', '大众途观 L', '大众', 'SUV', 'fuel', 18.68, 26.68, ['2.0T / 7DCT · 186 马力', '油耗约 7.4L/100km', '5/7座 · 4733×1839×1673mm'], '大空间德系 SUV，行驶质感好', 'suv', '#3f5fbf'],
  ['geely-starx', '吉利星越 L', '吉利', 'SUV', 'fuel', 13.72, 18.52, ['2.0T / 8AT · 218 马力', '油耗约 7.5L/100km', '5座 · 4770×1895×1689mm'], '越级配置，内饰质感同级领先', 'suv', '#3b6fd8'],
  ['bmw-x3', '宝马 X3', '宝马', 'SUV', 'fuel', 39.96, 48.69, ['2.0T / 8AT · 184 马力', '油耗约 8.0L/100km', '5座 · 4737×1890×1689mm'], '豪华中型 SUV，操控依然在线', 'suv', '#3b6fd8'],
  ['benz-glc', '奔驰 GLC', '奔驰', 'SUV', 'fuel', 42.78, 53.13, ['2.0T / 9AT · 204 马力', '油耗约 8.2L/100km', '5座 · 4826×1890×1714mm'], '豪华舒适，家用面子担当', 'suv', '#4f7bff'],
  ['audi-q5l', '奥迪 Q5L', '奥迪', 'SUV', 'fuel', 39.88, 48.88, ['2.0T / 7DCT · 190 马力', '油耗约 7.8L/100km', '5座 · 4770×1893×1667mm'], '空间宽裕，quattro 四驱稳', 'suv', '#4f7bff'],
  ['tank-300', '坦克 300', '坦克', 'SUV', 'fuel', 19.98, 24.98, ['2.0T / 8AT · 227 马力', '油耗约 9.3L/100km', '5座 · 4760×1930×1903mm', '非承载式车身 + 分时四驱'], '硬派越野玩具，回头率高', 'suv', '#4a6f8f'],
  ['landrover-defender', '路虎卫士 110', '路虎', 'SUV', 'fuel', 68.80, 102.80, ['3.0T / 8AT · 400 马力', '油耗约 10.5L/100km', '5座 · 5018×2008×1967mm', '全时四驱 + 空气悬架'], '豪华硬派越野，气场拉满', 'suv', '#3d5a6c'],

  // ===== MPV =====
  ['buick-gl8', '别克 GL8', '别克', 'MPV', 'fuel', 23.29, 47.39, ['2.0T / 9AT · 237 马力', '油耗约 8.1L/100km', '7座 · 5238×1878×1800mm'], '商务接待老大哥，第二排舒服', 'mpv', '#4f7bff'],
  ['honda-odyssey', '本田奥德赛', '本田', 'MPV', 'fuel', 23.58, 32.88, ['2.0L 混动 / E-CVT', '油耗约 5.9L/100km', '7座 · 4861×1820×1712mm'], '家用 MPV，低地板好上下车', 'mpv', '#c94343'],
  ['gac-m8', '传祺 M8', '传祺', 'MPV', 'fuel', 17.98, 36.98, ['2.0T / 8AT · 252 马力', '油耗约 8.5L/100km', '7座 · 5212×1893×1823mm'], '国产豪华 MPV，配置高价格实', 'mpv', '#3b6fd8'],
  ['vw-viloran', '大众威然', '大众', 'MPV', 'fuel', 28.68, 40.28, ['2.0T / 7DCT · 186 马力', '油耗约 8.2L/100km', '7座 · 5346×1976×1781mm'], '大块头德系 MPV，行驶稳', 'mpv', '#3f5fbf'],

  // ===== 混动车（插电混动 / 增程 / 油电混动） =====
  ['byd-qin-dmi', '比亚迪秦 PLUS DM-i', '比亚迪', '轿车', 'hybrid', 7.98, 12.58, ['1.5L 插混 / E-CVT', '纯电续航约 55~120km', '综合油耗约 3.8L/100km · 5座'], '十万级省油王，可油可电', 'sedan', '#3b6fd8'],
  ['byd-song-dmi', '比亚迪宋 PLUS DM-i', '比亚迪', 'SUV', 'hybrid', 12.98, 16.98, ['1.5L 插混 / E-CVT', '纯电续航约 71~160km', '综合油耗约 4.4L/100km · 5座'], '家用 SUV 爆款，绿牌免购置税减半', 'suv', '#3b6fd8'],
  ['byd-han-dmi', '比亚迪汉 DM-i', '比亚迪', '轿车', 'hybrid', 16.58, 22.58, ['1.5T 插混 / E-CVT', '纯电续航约 125~245km', '综合油耗约 4.2L/100km · 5座'], '中大型轿车，加速快又省', 'sedan', '#3b6fd8'],
  ['toyota-camry-hev', '丰田凯美瑞双擎', '丰田', '轿车', 'hybrid', 17.98, 25.98, ['2.0L 油电混动 / E-CVT', '油耗约 4.2L/100km', '无需外接充电 · 5座'], '不插电也能省，省心耐用', 'sedan', '#d94a4a'],
  ['honda-accord-hev', '本田雅阁锐·混动', '本田', '轿车', 'hybrid', 19.98, 25.98, ['2.0L 油电混动 / E-CVT', '油耗约 4.4L/100km', '无需外接充电 · 5座'], '平顺省油，行驶质感高级', 'sedan', '#c94343'],
  ['li-l7', '理想 L7', '理想', 'SUV', 'hybrid', 30.18, 35.98, ['1.5T 增程 / 双电机四驱', '纯电续航约 210km · 综合 1100km+', '5座 · 5050×1995×1750mm'], '奶爸车天花板，冰箱彩电大沙发', 'suv', '#4f7bff'],
  ['aito-m7', '问界 M7', '问界', 'SUV', 'hybrid', 24.98, 32.98, ['1.5T 增程 / 单或双电机', '纯电续航约 200km+', '5/6座 · 5020×1945×1760mm'], '华为智驾加持，家用舒适', 'suv', '#3b6fd8'],
  ['denza-d9', '腾势 D9 DM-i', '腾势', 'MPV', 'hybrid', 33.98, 44.98, ['1.5T 插混 / E-CVT', '纯电续航约 100~190km', '7座 · 5250×1960×1920mm'], '新能源 MPV 销冠，商务家用都行', 'mpv', '#4f7bff'],

  // ===== 纯电车 =====
  ['tesla-model3', '特斯拉 Model 3', '特斯拉', '轿车', 'ev', 23.19, 33.19, ['后驱 / 长续航四驱 / 高性能版', 'CLTC 续航约 606~713km', '5座 · 4720×1848×1442mm', '超充网络覆盖广'], '极简科技感，操控直接', 'sedan', '#d94a4a'],
  ['tesla-modely', '特斯拉 Model Y', '特斯拉', 'SUV', 'ev', 24.99, 35.49, ['后驱 / 长续航四驱 / 高性能版', 'CLTC 续航约 554~688km', '5座 · 4797×1920×1624mm'], '纯电 SUV 销量王，空间实用', 'suv', '#d94a4a'],
  ['byd-seal', '比亚迪海豹', '比亚迪', '轿车', 'ev', 17.58, 23.98, ['后驱 / 四驱 · 最大 530 马力', 'CLTC 续航约 550~700km', '5座 · 4800×1875×1460mm'], '运动轿跑范，操控不错', 'sedan', '#3b6fd8'],
  ['byd-dolphin', '比亚迪海豚', '比亚迪', '轿车', 'ev', 9.98, 12.98, ['前置前驱 · 130~177 马力', 'CLTC 续航约 401~520km', '5座 · 4280×1770×1570mm'], '小巧好停车，城市通勤神器', 'sedan', '#5b8cff'],
  ['byd-yuanplus', '比亚迪元 PLUS', '比亚迪', 'SUV', 'ev', 11.98, 16.38, ['前置前驱 · 204 马力', 'CLTC 续航约 430~510km', '5座 · 4455×1875×1615mm'], '十万级纯电 SUV，空间够用', 'suv', '#3b6fd8'],
  ['xiaomi-su7', '小米 SU7', '小米', '轿车', 'ev', 21.59, 29.99, ['后驱 / Max 双电机四驱', 'CLTC 续航约 700~800km+', '5座 · 4997×1963×1440mm'], '颜值在线，加速快，人车家互联', 'sedan', '#4f7bff'],
  ['zeekr-001', '极氪 001', '极氪', '轿车', 'ev', 25.90, 32.90, ['后驱 / 双电机四驱 · 789 马力', 'CLTC 续航约 750~1032km', '5座 · 4977×1999×1533mm'], '猎装造型，续航与性能都强', 'sedan', '#4f7bff'],
  ['xpeng-p7', '小鹏 P7', '小鹏', '轿车', 'ev', 20.99, 28.99, ['后驱 / 四驱 · 智驾 XNGP', 'CLTC 续航约 550~700km', '5座 · 4888×1896×1450mm'], '轿跑造型，智能驾驶口碑好', 'sedan', '#3b6fd8'],
  ['nio-et5', '蔚来 ET5', '蔚来', '轿车', 'ev', 29.80, 35.60, ['双电机四驱 · 489 马力', 'CLTC 续航约 560~710km', '5座 · 4790×1960×1499mm', '支持换电'], '换电方便，内饰精致', 'sedan', '#4f7bff'],
  ['wuling-miniev', '五菱宏光 MINIEV', '五菱', '轿车', 'ev', 3.28, 9.99, ['后置后驱 · 低速代步', 'CLTC 续航约 120~300km', '2/4座 · 2917~3256×1493mm'], '买菜接娃神器，便宜好停', 'sedan', '#5b8cff'],
  ['vw-id4', '大众 ID.4', '大众', 'SUV', 'ev', 15.99, 24.99, ['后驱 / 四驱 · 170~313 马力', 'CLTC 续航约 420~600km', '5座 · 4612×1852×1640mm'], '德系纯电，底盘扎实', 'suv', '#3f5fbf'],
  ['aion-s', '埃安 AION S', '埃安', '轿车', 'ev', 13.98, 19.98, ['前置前驱 · 136~245 马力', 'CLTC 续航约 480~610km', '5座 · 4810×1880×1515mm'], '网约车常客，空间大能耗低', 'sedan', '#4f7bff'],
  ['arcfox-s', '极狐 阿尔法 S', '极狐', '轿车', 'ev', 18.98, 32.98, ['后驱 / 四驱 · 智驾配置高', 'CLTC 续航约 525~708km', '5座 · 4982×1963×1471mm'], '车身刚性高，乘坐安静', 'sedan', '#3b6fd8'],

  // ===== 跑车 =====
  ['porsche-911', '保时捷 911', '保时捷', '跑车', 'fuel', 99.80, 300.00, ['3.0T / 3.8T 水平对置 · 385~640 马力', '0-100km/h 约 3.4~4.2 秒', '2+2座 · 4519×1852×1300mm'], '跑车图腾，选装清单是快乐也是坑', 'sport', '#4f7bff'],
  ['bmw-z4', '宝马 Z4', '宝马', '跑车', 'fuel', 49.39, 64.09, ['2.0T / 3.0T · 197~340 马力', '0-100km/h 约 5.4~7.1 秒', '2座敞篷 · 4337×1867×1312mm'], '敞篷双门，兜风姿态满分', 'sport', '#3b6fd8'],
  ['ford-mustang', '福特 Mustang', '福特', '跑车', 'fuel', 38.98, 43.98, ['2.3T / 5.0L V8 · 299~466 马力', '0-100km/h 约 4.6~5.6 秒', '4座 · 4794×1916×1391mm'], '美式肌肉车，声浪够味', 'sport', '#d94a4a'],

  // ===== 电动自行车（新国标，绿牌，免驾照） =====
  ['yadea-t60', '雅迪冠能 T60', '雅迪', '两轮车', 'ebike', 2.99, 4.29, ['新国标电动自行车', '续航约 60~100km（视电池）', '400W 电机 · 限速 25km/h'], '长续航通勤款，门店多好修', 'ebike', '#3b6fd8'],
  ['aima-a7', '爱玛 A7', '爱玛', '两轮车', 'ebike', 2.79, 3.99, ['新国标电动自行车', '续航约 60~90km', '外观小巧 · 适合女生'], '颜值高、车身轻，好推好停', 'ebike', '#5b8cff'],
  ['tailg-biaobing', '台铃标兵', '台铃', '两轮车', 'ebike', 2.69, 3.89, ['新国标电动自行车', '续航约 70~100km', '省电电机'], '主打跑得远，性价比高', 'ebike', '#4f7bff'],
  ['ninebot-f90', '九号 F90', '九号', '两轮车', 'ebike', 3.29, 4.49, ['新国标电动自行车', '续航约 60~80km', '智能解锁 · 支持 APP 定位'], '智能化体验好，年轻人喜欢', 'ebike', '#4f7bff'],
  ['ninebot-a30c', '九号 A30C', '九号', '两轮车', 'ebike', 2.49, 3.19, ['新国标电动自行车', '续航约 45~60km', '小巧轻便'], '校园/短途代步，价格友好', 'ebike', '#5b8cff'],
  ['niu-uqi', '小牛 UQi+', '小牛', '两轮车', 'ebike', 3.99, 5.49, ['新国标电动自行车', '续航约 60~90km', '可换多样外观件'], '设计感强，改装件丰富', 'ebike', '#3b6fd8'],
  ['greenway-s70', '绿源 S70', '绿源', '两轮车', 'ebike', 2.99, 4.19, ['新国标电动自行车', '液冷电机 · 续航约 70km', '陶瓷刹车'], '电机耐用，主打省心', 'ebike', '#4f7bff'],
  ['sunra-xiaguang', '新日霞光', '新日', '两轮车', 'ebike', 2.59, 3.69, ['新国标电动自行车', '续航约 50~80km', '轻便踏板'], '入门代步，预算友好', 'ebike', '#5b8cff'],

  // ===== 电动摩托车（蓝牌/黄牌，需驾照） =====
  ['ninebot-n90c', '九号 N90C', '九号', '两轮车', 'emoto', 5.49, 6.99, ['电动轻便摩托车（蓝牌）', '续航约 80~110km', '需 F 证及以上 · 可上保险'], '智能电摩，动力与续航均衡', 'emoto', '#4f7bff'],
  ['niu-nxt', '小牛 NXT', '小牛', '两轮车', 'emoto', 6.99, 9.99, ['电动摩托车（黄牌）', '续航约 90~130km', '需 E 证 · 双碟刹'], '颜值与性能兼具，玩家向', 'emoto', '#3b6fd8'],
  ['yadea-s9', '雅迪冠能 S9', '雅迪', '两轮车', 'emoto', 4.29, 6.29, ['电动摩托车（黄牌）', '续航约 100~150km', '需 E 证 · 大踏板'], '长途通勤、外卖骑手常选', 'emoto', '#4f7bff'],
  ['tailg-cangqiong', '台铃苍穹', '台铃', '两轮车', 'emoto', 4.19, 5.99, ['电动摩托车（黄牌）', '续航约 120km+', '需 E 证 · 大电池'], '主打超长续航，跑单友好', 'emoto', '#3b6fd8'],
  ['aima-zhihuiguan', '爱玛指挥官', '爱玛', '两轮车', 'emoto', 4.49, 6.49, ['电动摩托车（黄牌）', '续航约 100~130km', '需 E 证 · 舒适坐姿'], '骑行舒适，载物空间足', 'emoto', '#5b8cff'],
];

export const GARAGE_CATALOG = Object.freeze(RAW.map(([id, name, brand, body, power, min, max, specs, summary, shape, color]) => ({
  id: 'cat:' + id, name, brand, body, power, priceMin: min, priceMax: max, price: priceRange(min, max),
  specs: Object.freeze(specs), summary, shape, color, catalog: true,
})));

const POWER_NAME = Object.fromEntries(GARAGE_POWER.map(x => [x.id, x.name]));
export const garagePowerName = power => POWER_NAME[power] || '其他';
export const garageFindCatalog = id => GARAGE_CATALOG.find(c => c.id === id) || null;

/** 价位档位匹配。 */
export function garagePriceBucket(car, bucket) {
  const min = Number(car?.priceMin) || 0, max = Number(car?.priceMax) || min;
  if (bucket === 'all') return true;
  const [lo, hi] = bucket.split('-').map(Number);
  if (bucket === '60+') return max >= 60;
  return max >= lo && min < hi;
}

/** 车型筛选：动力 → 车体 → 价位 + 关键词搜索。 */
export function garageMatches(car, {power = 'all', body = 'all', bucket = 'all', query = ''} = {}) {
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

/** 干净的矢量车型侧影卡（零联网、不裂图、不侵权，蓝色系为主，不用橙黄）。 */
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
  const glass = two
    ? ''
    : `<path d="${shape === 'suv' || shape === 'mpv' ? 'M36 50 L52 45 L80 45 L80 58 L28 58 Z M86 45 L112 45 Q120 45 126 50 L136 58 L86 58 Z' : 'M40 62 L56 54 L86 53 L86 64 L30 64 Z M92 53 L112 54 Q120 55 126 60 L134 64 L92 64 Z'}" fill="#dbe8ff" opacity=".92"/>`;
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
