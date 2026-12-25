// 柏宝书数据链路（二创新增）：柏宝书（ST-BaiBai-Book）记着当前这段聊天最全的剧情 / 人物档案——
// 时间地点、主角档案、在场人物、计划悬念、物品、生活小档案、压缩后的历史剧情。
// 它在酒馆页面挂了一个只读接口 globalThis.STBaiBaiBook（见其 PUBLIC_API.md，API v1）。
// 这里把它整理成小手机各功能（生成器、内置插件）能直接用的快照 / 文本摘要。
// 柏宝书没装、没开、或它的 API 还没准备好时，这里的函数都安静返回空值，不影响其它功能。

const api = () => { try { return globalThis.STBaiBaiBook || null; } catch { return null; } };

/** 柏宝书接口在不在（插件装了且 API 已就绪）。 */
export function baibookAvailable() {
  const a = api();
  return typeof a?.getSnapshot === 'function';
}

/** 柏宝书接口版本 / 插件版本（读不到返回空串）。 */
export function baibookVersion() {
  const a = api();
  return {api: a?.apiVersion ?? null, plugin: String(a?.pluginVersion || '')};
}

/** 当前快照 DTO（柏宝书每次给的都是新副本，外面随便改不影响它）。没装/出错返回 null。 */
export function baibookSnapshot(opts) {
  const a = api();
  if (typeof a?.getSnapshot !== 'function') return null;
  try { return a.getSnapshot(opts); } catch { return null; }
}

/** 压缩后的历史剧情正文。relative=true 带「昨天 / 三天前」这类相对时间。 */
export function baibookHistory({relative = true, before} = {}) {
  const a = api();
  if (typeof a?.getHistory !== 'function') return '';
  try { const h = a.getHistory(before === undefined ? undefined : {before}); return String((relative ? h?.relativeText : h?.text) || ''); } catch { return ''; }
}

/** 与柏宝书正常记忆注入同一套规则的历史正文（跳过还在窗口里的楼层）。 */
export function baibookInjectedHistory() {
  const a = api();
  if (typeof a?.getInjectedHistory !== 'function') return '';
  try { const h = a.getInjectedHistory(); return String(h?.relativeText || h?.text || ''); } catch { return ''; }
}

/** 某层楼的完整上下文（快照前后 + 此前历史 + 本楼摘要）。 */
export function baibookContextAtFloor(floor) {
  const a = api();
  if (typeof a?.getContextAtFloor !== 'function') return null;
  try { return a.getContextAtFloor({floor}); } catch { return null; }
}

/** 订阅柏宝书数据变更（返回取消订阅的函数；没装则是空操作）。 */
export function baibookSubscribe(fn) {
  const a = api();
  if (typeof a?.subscribe !== 'function' || typeof fn !== 'function') return () => {};
  try { const off = a.subscribe(fn); return typeof off === 'function' ? off : () => {}; } catch { return () => {}; }
}

const cut = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const INNER = {'-2': '强烈反感', '-1': '不喜欢', '0': '无明显好恶', '1': '有好感', '2': '感情深厚'};
const OUTER = {'-2': '明显敌对', '-1': '冷淡疏远', '0': '不明显亲近或排斥', '1': '友善亲近', '2': '明显亲近'};
const join = (parts, sep = '；') => parts.filter(Boolean).join(sep);

/** 一个人物写成一行字（只写有内容的字段）。 */
function npcLine(npc) {
  if (!npc?.name) return '';
  const head = [npc.gender, npc.age, npc.title].filter(Boolean).join('，');
  const bits = [
    npc.relation && `关系：${cut(npc.relation, 60)}`,
    npc.personality && `性格：${cut(npc.personality, 80)}`,
    npc.desc && `外貌：${cut(npc.desc, 100)}`,
    npc.outfit && `衣着：${cut(npc.outfit, 80)}`,
    npc.condition && `状态：${cut(npc.condition, 60)}`,
    npc.ties && `人际：${cut(npc.ties, 80)}`,
  ].filter(Boolean);
  const aff = [];
  if (npc.affinityInner !== null && npc.affinityInner !== undefined) aff.push(`内心${INNER[String(npc.affinityInner)] || npc.affinityInner}`);
  if (npc.affinityOuter !== null && npc.affinityOuter !== undefined) aff.push(`外在${OUTER[String(npc.affinityOuter)] || npc.affinityOuter}`);
  if (npc.affinityNote) aff.push(`（${cut(npc.affinityNote, 60)}）`);
  if (aff.length) bits.push('好感：' + aff.join(' '));
  return `- ${cut(npc.name, 30)}${head ? `（${head}）` : ''}${bits.length ? '：' + bits.join('；') : ''}`;
}

/**
 * 柏宝书数据的一份紧凑文本摘要（给模型看的「剧情与人物档案」）。
 * 只取当前这段聊天、当前进度；柏宝书没就绪时返回空串。
 * historyLimit：压缩历史最多带多少字（0 = 不带历史）。
 */
export function baibookDigest({historyLimit = 3500} = {}) {
  const snap = baibookSnapshot();
  if (!snap) return '';
  const lines = ['【柏宝书 · 剧情与人物档案】'];
  const st = snap.state || {};
  const loc = [st.location && `地点 ${cut(st.location, 80)}`, Array.isArray(st.locationPath) && st.locationPath.length ? `（${st.locationPath.map(x => cut(x, 30)).join(' › ')}）` : ''].filter(Boolean).join('');
  const focus = st.sceneFocus || null;
  lines.push('· 当前：' + join([
    st.time && `时间 ${cut(st.time, 60)}`, loc,
    focus?.situation && `局面：${cut(focus.situation, 120)}`,
    focus?.tension && `张力：${cut(focus.tension, 80)}`,
    focus?.pendingBeat && `即将发生：${cut(focus.pendingBeat, 80)}`,
  ]) || '（未知）');

  const p = snap.protagonist || {};
  const who = join([
    p.gender && `性别 ${cut(p.gender, 20)}`, p.age && `年龄 ${cut(p.age, 20)}`, p.identity && `身份 ${cut(p.identity, 60)}`,
    p.appearance && `外貌 ${cut(p.appearance, 100)}`, p.outfit && `衣着 ${cut(p.outfit, 80)}`, p.condition && `状态 ${cut(p.condition, 60)}`,
  ]);
  if (who) lines.push('· 主角：' + who);

  const npcs = Array.isArray(snap.npcs) ? snap.npcs : [];
  if (npcs.length) {
    const main = npcs.filter(n => n?.important);
    const rest = npcs.filter(n => !n?.important).slice(0, 14);
    lines.push('· 人物：');
    for (const n of main.slice(0, 12)) { const l = npcLine(n); if (l) lines.push('  ' + l); }
    if (rest.length) lines.push('  其它：' + rest.map(n => cut(n.name, 20) + (n.title ? `（${cut(n.title, 20)}）` : '')).join('、'));
    if (main.length > 12) lines.push(`  （还有 ${main.length - 12} 位主要角色没列出）`);
  }

  const items = Array.isArray(snap.items) ? snap.items : [];
  if (items.length) {
    const carried = items.filter(i => i?.carried !== false).slice(0, 16).map(i => `${cut(i.name, 20)}${i.qty > 1 ? `×${i.qty}` : ''}`);
    const stored = items.filter(i => i?.carried === false).slice(0, 10).map(i => `${cut(i.name, 20)}${i.qty > 1 ? `×${i.qty}` : ''}${i.location ? `@${cut(i.location, 20)}` : ''}`);
    lines.push('· 物品：' + join([carried.length && `随身 ${carried.join('、')}`, stored.length && `存放 ${stored.join('、')}`]) || '（无）');
  }

  const plans = Array.isArray(snap.plans) ? snap.plans : [];
  const open = plans.filter(x => x?.status === 'open');
  if (open.length) lines.push('· 计划 / 悬念：' + open.slice(0, 10).map(x => `${x.kind === 'suspense' ? '悬念' : '计划'}：${cut(x.content, 90)}`).join('；'));

  const details = Array.isArray(snap.lifeDetails) ? snap.lifeDetails : [];
  if (details.length) {
    const show = details.filter(d => d?.tier === 'pinned' || d?.tier === 'active').slice(0, 14);
    if (show.length) lines.push('· 生活小档案：' + show.map(d => `${d.subject === 'user' || !d.subject ? '主角' : cut(d.subject, 20)}——${cut(d.text, 70)}`).join('；'));
  }

  const vars = snap.vars && typeof snap.vars === 'object' ? snap.vars : null;
  if (vars && Object.keys(vars).length) {
    let text = '';
    try { text = JSON.stringify(vars); } catch { text = ''; }
    if (text && text.length > 2) lines.push('· 变量：' + cut(text, 900));
  }

  if (historyLimit > 0) {
    const hist = (baibookInjectedHistory() || baibookHistory({relative: true}) || '').trim();
    if (hist) lines.push('· 前情提要（柏宝书压缩）：' + (hist.length > historyLimit ? '…' + hist.slice(-historyLimit) : hist));
  }

  if (lines.length <= 1) return '';
  return lines.join('\n');
}
