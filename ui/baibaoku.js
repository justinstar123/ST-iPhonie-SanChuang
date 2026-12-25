// 柏宝书数据链路（二创）：小手机（嵌在酒馆页面里的同源 iframe）读柏宝书的只读接口。
// 柏宝书在酒馆主页面挂了 window.STBaiBaiBook（快照 / 压缩历史 / 某楼上下文 / 订阅变更）。
// 柏宝书没装、没开或还没就绪时，这里的函数都安静返回空值。
const topWin = () => { try { return window.parent && window.parent !== window ? window.parent : window; } catch { return window; } };

/** 柏宝书的只读接口对象（没有就是 null）。 */
export function bookApi() {
  try { return window.STBaiBaiBook || topWin().STBaiBaiBook || null; } catch { return null; }
}
export function bookAvailable() { return typeof bookApi()?.getSnapshot === 'function'; }
export function bookVersion() { try { return String(bookApi()?.pluginVersion || ''); } catch { return ''; } }
/** 当前快照（时间地点 / 主角 / 人物 / 物品 / 计划 / 生活档案 / 变量）。 */
export function bookSnapshot(opts) { try { return bookApi()?.getSnapshot?.(opts) ?? null; } catch { return null; } }
/** 压缩后的前情（relative=true 带「昨天 / 三天前」）。 */
export function bookHistory(relative = true) { try { const h = bookApi()?.getHistory?.(); return String((relative ? h?.relativeText : h?.text) || ''); } catch { return ''; } }
/** 和柏宝书正常注入同口径的历史正文。 */
export function bookInjectedHistory() { try { return String(bookApi()?.getInjectedHistory?.()?.relativeText || ''); } catch { return ''; } }
