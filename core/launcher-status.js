// 悬浮窗三灯状态集成（二创 v4.9.11 起）：
//   一级：屏幕上只保留三颗一样大的指示灯（9×9 圆点合一窄胶囊，原小手机悬浮球/小竖条已撤掉）：
//         上 = 故事神谕推进（绿=自动推进中，灰=暂停或已全部结束，暗=未开启；第几拍看悬停提示与二级卡片）
//         中 = 探针正文生成状态（空闲绿 / 生成中黄 / 完成蓝 / 失败红；绘图与 tag 任务已拆走，不抢这盏灯）
//         下 = 生图状态（忙时蓝紫呼吸，空闲暗灰）
//   二级：点任意一颗指示灯弹出小卡片：
//         · 神谕区：看第几拍进度、开/关自动、打开神谕 App（神谕原生 #so-plan-float 悬浮窗已按用户要求彻底隐藏）
//         · 探针区：走探针自己的开关打开/收起 #diag-console-win 原生小窗
//         · 生图区：独立可拖动的 #sttts-draw-win 小窗
// 不碰神谕计时器与元数据写入；自动推进开关仍直接点神谕自己的按钮（display:none 不影响程序 click）。

import { createDrawFloat } from './draw-float.js?v=4.9.13';

const SEQ_KEY = 'storyOracle_seq';
const SO_SETTINGS = 'storyOracle';
const TRACK_KEY = 'sttts-launcher-seq-track';
const GREEN = '#2fbf71', GREY = '#9aa3ad';
const GEN_COLORS = { idle: '#3fb950', active: '#e3b341', done: '#58a6ff', fail: '#f85149' };
// 探针里的「附属任务」（柏宝绘 tag / 绘图 / 后台 AI）日志前缀：解析正文生成状态时必须跳过它们
const AUX_RE = /正在绘图|绘图完成|绘图失败|正在生成 tag|已生成 tag|生成 tag 失败|正在后台AI处理|后台AI处理完成|后台AI处理失败/;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function loadTrack() {
  try { return JSON.parse(sessionStorage.getItem(TRACK_KEY) || '{}') || {}; } catch { return {}; }
}
function saveTrack(map) {
  try {
    const keys = Object.keys(map);
    if (keys.length > 30) for (const k of keys.slice(0, keys.length - 30)) delete map[k];
    sessionStorage.setItem(TRACK_KEY, JSON.stringify(map));
  } catch { /* 无痕模式存不了就算了 */ }
}

function clickSoAuto(doc, getCtx) {
  const btn = doc.getElementById('so-plan-float-auto');
  if (btn) { btn.click(); return true; }
  try {
    const frame = doc.querySelector('#sttts-panel iframe');
    const cb = frame?.contentDocument?.getElementById('so-seq-auto');
    if (cb) { cb.click(); return true; }
  } catch { /* 跨域忽略 */ }
  try {
    const ctx = getCtx?.();
    if (!ctx?.extensionSettings) return false;
    const s = ctx.extensionSettings[SO_SETTINGS] || (ctx.extensionSettings[SO_SETTINGS] = {});
    s.planAutoAdvance = !(s.planAutoAdvance !== false);
    ctx.saveSettingsDebounced?.();
    return true;
  } catch { return false; }
}

/** 把探针日志里的 HH:MM:SS 转成今天的时间戳（解析不了返回 0）。 */
function entryTs(e) {
  const m = /(\d{1,2}):(\d{2}):(\d{2})/.exec(String(e?.t || ''));
  if (!m) return 0;
  const d = new Date();
  d.setHours(Number(m[1]), Number(m[2]), Number(m[3]), 0);
  return d.getTime();
}

export function createLauncherStatus(floating, opts = {}) {
  const doc = document;
  const getCtx = opts.context || (() => globalThis.SillyTavern?.getContext?.());
  const track = loadTrack();
  let disposed = false, cardOpen = false, timer = 0, unsubBackend = 0, hlTimer = 0;

  // 彻底隐藏神谕原生悬浮窗（展开卡片与折叠小罗盘圆点同属 #so-plan-float，一并不再出现）：
  // 用 !important 压住神谕 placePlanBar() 每次写的 inline display:flex；不删 DOM、不改神谕状态，避免影响序列逻辑。
  doc.body?.classList.remove('st-iphonie-so-merge');
  doc.getElementById('sttts-so-dot-merge')?.remove();
  const SO_FLOAT_OFF_ID = 'sttts-so-float-off';
  const soFloatOffStyles = [];
  const docsToHideSo = [doc];
  try { if (window.top && window.top.document && window.top.document !== doc) docsToHideSo.push(window.top.document); } catch { /* 跨域忽略 */ }
  for (const d of docsToHideSo) {
    let st = d.getElementById(SO_FLOAT_OFF_ID);
    if (!st && d.head) {
      st = d.createElement('style');
      st.id = SO_FLOAT_OFF_ID;
      st.textContent = '#so-plan-float{display:none!important}';
      d.head.appendChild(st);
      soFloatOffStyles.push(st);
    }
  }

  // 二级小卡片
  const card = doc.createElement('div');
  card.className = 'sttts-fpop';
  card.id = 'sttts-float-pop';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', '小手机状态与浮窗入口');
  card.hidden = true;
  card.innerHTML = `
    <div class="fp-head"><span class="fp-title">小手机 · 状态与浮窗</span><button type="button" class="fp-x" data-act="close" aria-label="收起">×</button></div>
    <button type="button" class="fp-open" data-act="open-phone"><span class="fp-open-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" style="display:block"><rect x="6.5" y="2.5" width="11" height="19" rx="2.8"/><path d="M10.5 18.5h3"/></svg></span><span>打开小手机</span></button>
    <div class="fp-sec" data-sec="so">
      <div class="fp-row"><span class="fp-dot" data-so-dot></span><span class="fp-text" data-so-text></span></div>
      <div class="fp-beats" data-so-beats></div>
      <div class="fp-btns" data-so-btns>
        <button type="button" data-act="so-auto"></button>
        <button type="button" class="fp-btn-soft" data-act="so-open">神谕 App</button>
      </div>
    </div>
    <div class="fp-sec" data-sec="gen">
      <div class="fp-row"><span class="fp-dot" data-gen-dot></span><span class="fp-text" data-gen-text></span></div>
      <div class="fp-btns" data-gen-btns>
        <button type="button" data-act="gen-float" data-gen-float-btn>打开探针小窗</button>
        <button type="button" class="fp-btn-soft" data-act="gen-open">手机内日志</button>
      </div>
    </div>
    <div class="fp-sec" data-sec="draw">
      <div class="fp-row"><span class="fp-dot fp-dot-draw" data-draw-dot></span><span class="fp-text" data-draw-text></span></div>
      <div class="fp-btns" data-draw-btns>
        <button type="button" data-act="draw-float" data-draw-float-btn>打开生图小浮窗</button>
        <button type="button" class="fp-btn-soft" data-act="draw-open">柏宝绘</button>
      </div>
    </div>`;
  doc.body?.append(card);

  const drawFloat = createDrawFloat({ doc, openPhone: app => opts.openPhone?.(app) });

  const dotsWrap = floating.dots || null;
  const beatEl = dotsWrap?.querySelector('[data-fdot="beat"]') || null;
  const genEl = dotsWrap?.querySelector('[data-fdot="gen"]') || null;
  const drawEl = dotsWrap?.querySelector('[data-fdot="draw"]') || null;

  function readSo() {
    const ctx = (() => { try { return getCtx(); } catch { return null; } })();
    let chatKey = 'default';
    try { chatKey = String(ctx?.getCurrentChatId?.() ?? ctx?.chatId ?? 'default'); } catch { /* 默认 */ }
    const md = ctx?.chatMetadata || null;
    const seq = md?.[SEQ_KEY];
    const s = ctx?.extensionSettings?.[SO_SETTINGS] || {};
    const autoOn = s.planAutoAdvance !== false;

    if (seq && Array.isArray(seq.beats) && seq.beats.length) {
      const b = seq.beats[seq.cursor];
      const active = b && b.status === 'active' ? b : null;
      const total = seq.beats.length;
      const num = Number(seq.cursor) + 1 || 1;
      track[chatKey] = { had: true, total };
      saveTrack(track);
      if (!active) return { mode: 'done', total, num: 0, title: '故事神谕：序列引导已全部结束', beats: seq.beats, cursor: num - 1 };
      const paused = !autoOn || !!b.hold;
      const pulse = !!(seq.pulseHint && seq.pulseHint.beatId === b.id);
      const beats = seq.beats.map(x => x?.status || 'pending');
      const mode = paused ? 'paused' : 'running';
      const label = paused ? (b.hold ? '本拍已停住' : '自动已关') : (pulse ? '即将进入下一拍' : '自动推进中');
      return { mode, num, total, pulse, label, beats, cursor: num - 1, title: `故事神谕：第 ${num} / ${total} 拍 · ${label}` };
    }
    const t = track[chatKey];
    if (t?.had) return { mode: 'done', total: t.total || 0, num: 0, title: '故事神谕：序列引导已全部结束', beats: null, cursor: -1 };
    return { mode: 'none', num: 0, title: '故事神谕：未开启序列引导', beats: null, cursor: -1 };
  }

  function mesStopVisible() {
    try { const s = doc.getElementById('mes_stop'); return !!(s && s.offsetParent !== null); } catch { return false; }
  }

  function probeWinEl() {
    const w = doc.getElementById('diag-console-win');
    if (!w || !w.isConnected) return null;
    if (w.tagName === 'DIALOG' && !w.open) return null;
    return w;
  }

  /** 探针正文生成状态（只看正文，绘图/tag 附属任务已拆走，不混进这盏灯）。 */
  function readGen() {
    const winEl = probeWinEl();
    const hasOrb = !!doc.getElementById('diag-orb');
    let logLen = 0;
    try { logLen = (localStorage.getItem('diag_probe_log') || '').length; } catch { /* 忽略 */ }
    const installed = hasOrb || logLen > 20 || !!getCtx()?.extensionSettings?.['diag-probe'];

    // 1) 原生小窗开着时，直接用探针自己的实时文案和状态色（若它正被绘图/tag 附属任务占用，跳过走下面正文推算）
    if (winEl) {
      const stEl = winEl.querySelector('.dc-stage-text');
      const txt = (stEl?.textContent || '').trim();
      if (txt && !AUX_RE.test(txt)) {
        const dotBg = (winEl.querySelector('.dc-drag-dot')?.style?.background || '').toLowerCase();
        let phase = 'active', color = GEN_COLORS.active;
        if (txt.startsWith('空闲')) { phase = 'idle'; color = GEN_COLORS.idle; }
        else if (txt.startsWith('完成')) { phase = 'done'; color = GEN_COLORS.done; }
        else if (txt.startsWith('失败')) { phase = 'fail'; color = GEN_COLORS.fail; }
        if (dotBg.includes('63, 185, 80') || dotBg.includes('#3fb950')) { phase = 'idle'; color = GEN_COLORS.idle; }
        else if (dotBg.includes('88, 166, 255') || dotBg.includes('#58a6ff')) { phase = 'done'; color = GEN_COLORS.done; }
        else if (dotBg.includes('248, 81, 73') || dotBg.includes('#f85149')) { phase = 'fail'; color = GEN_COLORS.fail; }
        else if (dotBg.includes('227, 179, 65') || dotBg.includes('#e3b341')) { phase = 'active'; color = GEN_COLORS.active; }
        return { phase, color, text: txt, winOpen: true, installed };
      }
    }

    const stopVis = mesStopVisible();
    const now = Date.now();
    let list = [];
    try { list = JSON.parse(localStorage.getItem('diag_probe_log') || '[]') || []; } catch { list = []; }

    let found = null;
    const start = Math.max(0, list.length - 450);
    for (let i = list.length - 1; i >= start; i--) {
      const e = list[i];
      if (!e) continue;
      const note = String(e.note || '');
      if (e.kind === 'stats') continue;
      if (e.kind === 'stage' && AUX_RE.test(note)) continue; // 绘图 / tag 附属任务：不算正文生成
      const ts = entryTs(e);
      let age = ts ? now - ts : 0;
      if (age < -60000) age += 86400000; // 跨零点容忍
      if (age < 0) age = 0;
      if (e.kind === 'fail') { found = { type: 'fail', age, sm: e.sm }; break; }
      if (e.kind === 'stage' && note.startsWith('上游返回错误')) {
        if (age < 60000 || !age) found = { type: 'active', age, label: '上游重试中' };
        break;
      }
      if (e.kind === 'stage' && (/正文首字/.test(note) || /上游已响应/.test(note))) {
        found = { type: 'active', age, label: '输出中', since: ts }; break;
      }
      if (e.kind === 'stage' && /已请求上游/.test(note)) { found = { type: 'active', age, label: '等上游', since: ts }; break; }
      if (e.kind === 'event' && e.event === 'GENERATION_ENDED' && (e.bark === true || e.note === 'AI任务后台已完成')) { found = { type: 'done', age }; break; }
      if (e.kind === 'event' && (e.event === 'GENERATION_STARTED' || e.event === 'MESSAGE_SENT')) {
        found = { type: 'active', age, label: '准备中', bare: true }; break;
      }
    }

    if (stopVis && (!found || found.type !== 'fail')) {
      return { phase: 'active', color: GEN_COLORS.active, text: '正文生成中', winOpen: false, installed };
    }
    if (found) {
      if (found.type === 'done' && (found.age < 300000 || !found.age)) return { phase: 'done', color: GEN_COLORS.done, text: '正文已完成', winOpen: false, installed };
      if (found.type === 'fail' && (found.age < 300000 || !found.age)) return { phase: 'fail', color: GEN_COLORS.fail, text: '正文失败' + (found.sm ? ' ' + found.sm : ''), winOpen: false, installed };
      if (found.type === 'active' && (found.bare ? found.age < 90000 : (found.age < 600000 || !found.age))) {
        const sec = found.since && now > found.since ? Math.max(0, Math.round((now - found.since) / 1000)) : 0;
        return { phase: 'active', color: GEN_COLORS.active, text: found.label + (sec && sec > 1 ? ` ${sec}s` : ''), winOpen: false, installed };
      }
    }
    return { phase: 'idle', color: GEN_COLORS.idle, text: '空闲', winOpen: false, installed };
  }

  function r3Parts() {
    let sr = null;
    try { sr = doc.getElementById('bbi-app-host')?.shadowRoot || null; } catch { /* 忽略 */ }
    try {
      if (!sr && window.top !== window) sr = window.top.document.getElementById('bbi-app-host')?.shadowRoot || null;
    } catch { /* 忽略 */ }
    if (!sr) return { sr: null, wrap: null, trig: null };
    return { sr, wrap: sr.querySelector('.bbi-qbar-wrap'), trig: sr.querySelector('.bbi-qbar-trigger') };
  }

  function readDraw() {
    const { wrap, trig } = r3Parts();
    let r3Busy = false, stateLabel = '', breakdown = '', progress = '';
    if (trig) {
      const title = String(trig.getAttribute('title') || '');
      const clean = title.split('（')[0].trim();
      const parts = clean.split(' · ').map(s => s.trim()).filter(Boolean);
      stateLabel = parts[0] || '';
      breakdown = parts.slice(1).join(' · ');
      const busyAttr = wrap?.getAttribute('data-busy');
      r3Busy = busyAttr !== null ? busyAttr === '1' : (!!title && !title.startsWith('已完成'));
      if (busyAttr === '1') r3Busy = true;
      const m = /(\d+\s*\/\s*\d+)/.exec(trig.innerText || '');
      if (m) progress = m[1].replace(/\s+/g, '');
    }

    let phoneJobs = [];
    try { phoneJobs = (opts.backend?.()?.drawQueue?.list?.() || []).slice(0, 20); } catch { /* 忽略 */ }
    const phoneCount = phoneJobs.length;
    const busy = r3Busy || phoneCount > 0;

    let text = '生图空闲';
    if (busy) {
      if (r3Busy && phoneCount > 0) text = `${stateLabel || '柏宝绘生图中'} · ${breakdown ? breakdown + ' · ' : ''}手机队列 ${phoneCount}`;
      else if (r3Busy) text = breakdown ? `${stateLabel} · ${breakdown}` : (stateLabel || '柏宝绘出图中');
      else text = `小手机生图中 · 队列 ${phoneCount} 张`;
    }
    return { busy, text, stateLabel: busy ? (r3Busy ? stateLabel || '绘图中' : '手机生图') : '空闲', breakdown, progress, hasTrigger: !!trig, r3Busy, phoneCount, phoneJobs };
  }

  let lastCardSig = '', lastPosKey = '';
  function positionCard() {
    if (!cardOpen || card.hidden) return;
    const anchor = floating.dots || floating.box || floating.root;
    const r = anchor.getBoundingClientRect();
    const cw = card.offsetWidth || 248, ch = card.offsetHeight || 340;
    const vw = doc.documentElement.clientWidth || window.innerWidth;
    const vh = window.visualViewport?.height || window.innerHeight;
    const side = floating.side || (r.left + r.width / 2 < vw / 2 ? 'left' : 'right');
    let left = side === 'right' ? r.left - cw - 10 : r.right + 10;
    left = clamp(left, 8, Math.max(8, vw - cw - 8));
    let top = clamp(r.top + r.height / 2 - ch / 2, 10, Math.max(10, vh - ch - 10));
    // 避让已经打开的独立生图小浮窗：优先放到它下方，放不下则放它左侧/上方，绝不叠在一起挡按钮
    try {
      const dw = doc.getElementById('sttts-draw-win');
      if (dw && !dw.hidden) {
        const dr = dw.getBoundingClientRect();
        const overlap = (l, t) => l < dr.right && l + cw > dr.left && t < dr.bottom && t + ch > dr.top;
        if (overlap(left, top)) {
          const cands = [
            [left, dr.bottom + 8],
            [dr.left - cw - 8, dr.top],
            [dr.right + 8, dr.top],
            [left, dr.top - ch - 8],
          ].map(([l, t]) => [clamp(l, 8, Math.max(8, vw - cw - 8)), clamp(t, 8, Math.max(8, vh - ch - 8))]);
          for (const [l, t] of cands) { if (!overlap(l, t)) { left = l; top = t; break; } }
        }
      }
    } catch { /* 忽略 */ }
    const L = Math.round(left), T = Math.round(top);
    const key = `${L},${T}`;
    if (key === lastPosKey) return;
    lastPosKey = key;
    card.style.left = L + 'px';
    card.style.top = T + 'px';
  }

  function paint(so, gen, draw) {
    if (beatEl) {
      const st = so.mode === 'running' ? 'running' : (so.mode === 'none' ? 'none' : 'grey');
      if (beatEl.dataset.state !== st) beatEl.dataset.state = st;
      const txt = so.mode === 'done' ? '✓' : so.mode === 'none' ? '·' : String(so.num || 1);
      const nEl = beatEl.querySelector('.fn');
      if (nEl && nEl.textContent !== txt) nEl.textContent = txt;
      beatEl.classList.toggle('is-pulse', !!so.pulse && so.mode === 'running');
      beatEl.title = `${so.title}（点我看神谕状态）`;
    }
    if (genEl) {
      genEl.dataset.state = gen.phase;
      genEl.classList.toggle('is-busy', gen.phase === 'active');
      genEl.style.background = gen.color;
      genEl.style.boxShadow = `0 0 4px ${gen.color}66`;
      genEl.title = `探针 · 正文生成：${gen.text}（点我看探针小窗）`;
    }
    if (drawEl) {
      const b = draw.busy ? '1' : '0';
      if (drawEl.dataset.busy !== b) drawEl.dataset.busy = b;
      drawEl.title = `${draw.text}（点我看生图小浮窗）`;
    }
    dotsWrap?.setAttribute('data-empty', 'false');

    card.dataset.theme = floating.box?.dataset.theme || 'light';
    drawFloat.update(draw);

    if (!cardOpen) { lastPosKey = ''; return; }
    if (opts.panelOpen?.() || floating.dead) { closeCard(); return; }

    const beatKey = so.beats ? so.beats.join(',') + '@' + so.cursor : 'none';
    const cardSig = [so.mode, so.num, so.total, so.label || '', beatKey, gen.phase, gen.text, gen.winOpen, draw.busy, draw.text, drawFloat.isOpen].join('|');
    if (cardSig !== lastCardSig) {
      lastCardSig = cardSig;
      const soDot = card.querySelector('[data-so-dot]');
      const soText = card.querySelector('[data-so-text]');
      const soBeats = card.querySelector('[data-so-beats]');
      const soAutoBtn = card.querySelector('[data-act="so-auto"]');
      if (soDot) { soDot.style.background = so.mode === 'running' ? GREEN : GREY; soDot.classList.toggle('is-pulse', so.mode === 'running'); }
      if (soText) soText.textContent = so.mode === 'none' ? '故事神谕 · 未开启序列' : (so.mode === 'done' ? '故事神谕 · 全部拍已结束' : `第 ${so.num} / ${so.total} 拍 · ${so.label}`);
      if (soAutoBtn) {
        soAutoBtn.hidden = !(so.mode === 'running' || so.mode === 'paused');
        soAutoBtn.textContent = so.mode === 'running' ? '关自动' : '开自动';
      }
      if (soBeats) {
        if (so.beats && so.beats.length <= 24 && so.mode !== 'done' && so.mode !== 'none') {
          if (soBeats.dataset.key !== beatKey) {
            soBeats.dataset.key = beatKey;
            soBeats.innerHTML = so.beats.map((st, i) => `<i class="fp-b fp-b-${st === 'done' || st === 'skipped' ? 'done' : i === so.cursor ? 'cur' : 'wait'}${so.mode === 'paused' && i === so.cursor ? ' hold' : ''}" title="第 ${i + 1} 拍"></i>`).join('');
          }
          soBeats.style.display = '';
        } else soBeats.style.display = 'none';
      }

      const gDot = card.querySelector('[data-gen-dot]');
      const gText = card.querySelector('[data-gen-text]');
      const gBtn = card.querySelector('[data-gen-float-btn]');
      if (gDot) { gDot.style.background = gen.color; gDot.classList.toggle('is-busy', gen.phase === 'active'); }
      if (gText) gText.textContent = gen.installed ? `探针正文 · ${gen.text}` : '探针 · 扩展未在页面运行';
      if (gBtn) {
        gBtn.textContent = gen.winOpen ? '收起探针小窗' : '打开探针小窗';
        gBtn.disabled = !gen.installed;
      }

      const dDot = card.querySelector('[data-draw-dot]');
      const dText = card.querySelector('[data-draw-text]');
      const dBtn = card.querySelector('[data-draw-float-btn]');
      if (dDot) dDot.classList.toggle('on', !!draw.busy);
      if (dText) dText.textContent = draw.busy ? draw.text : '生图 · 空闲（无进行中任务）';
      if (dBtn) dBtn.textContent = drawFloat.isOpen ? '收起生图小浮窗' : '打开生图小浮窗';
    }
    positionCard();
  }

  function tick() {
    if (disposed || doc.visibilityState === 'hidden') return;
    try { floating.place?.(); } catch { /* 忽略 */ }
    try { paint(readSo(), readGen(), readDraw()); } catch { /* 单次读取失败不影响下一轮 */ }
  }

  function openCard(focusSec) {
    if (disposed) return;
    if (!cardOpen) {
      if (opts.panelOpen?.()) return;
      cardOpen = true;
      card.hidden = false;
      lastCardSig = '';
      lastPosKey = '';
    }
    tick();
    positionCard();
    if (focusSec) {
      const sec = card.querySelector(`[data-sec="${focusSec}"]`);
      if (sec) {
        card.querySelectorAll('.fp-sec.is-hl').forEach(s => s.classList.remove('is-hl'));
        sec.classList.add('is-hl');
        clearTimeout(hlTimer);
        hlTimer = setTimeout(() => sec.classList.remove('is-hl'), 1400);
      }
    }
  }
  function closeCard() {
    if (!cardOpen) return;
    cardOpen = false;
    card.hidden = true;
  }
  function toggleCard(focusSec) {
    if (cardOpen) closeCard(); else openCard(focusSec);
  }

  // 点三灯：开二级卡片（点到哪盏灯就顺手高亮哪一段），不触发开手机
  const onDotsPointer = e => { e.stopPropagation(); };
  const onDotsClick = e => {
    e.preventDefault();
    e.stopPropagation();
    if (floating.swallowClick) { floating.swallowClick = false; return; } // 只吞拖动松手那一次 click
    const fd = e.target.closest?.('[data-fdot]');
    if (!fd && !e.target.closest?.('.float-dots')) return;
    const map = { beat: 'so', gen: 'gen', draw: 'draw' };
    if (cardOpen) { closeCard(); return; }
    openCard(map[fd?.dataset?.fdot] || '');
  };
  dotsWrap?.addEventListener('pointerdown', onDotsPointer);
  dotsWrap?.addEventListener('click', onDotsClick);

  // 卡片内按钮
  const onCardClick = e => {
    const btn = e.target.closest?.('[data-act]');
    if (!btn || btn.disabled) return;
    e.preventDefault();
    e.stopPropagation();
    const act = btn.dataset.act;
    if (act === 'close') closeCard();
    else if (act === 'open-phone') { closeCard(); opts.openPhone?.(); }
    else if (act === 'so-open') { closeCard(); opts.openPhone?.('oracle'); }
    else if (act === 'so-auto') { clickSoAuto(doc, getCtx); setTimeout(tick, 0); setTimeout(tick, 160); }
    else if (act === 'gen-open') { closeCard(); opts.openPhone?.('probe'); }
    else if (act === 'gen-float') {
      const orb = doc.getElementById('diag-orb');
      closeCard();
      if (orb) { orb.click(); setTimeout(tick, 120); setTimeout(tick, 420); }
      else opts.openPhone?.('probe');
    } else if (act === 'draw-open') { closeCard(); opts.openPhone?.('baibai'); }
    else if (act === 'draw-float') {
      const r = card.getBoundingClientRect();
      closeCard();
      drawFloat.toggle({ x: r.left, y: r.top });
      tick();
    }
  };
  card.addEventListener('click', onCardClick);

  // 点卡片外 / Esc 收起二级卡片（点生图独立小浮窗不算点外部）
  const onDocPointer = e => {
    if (!cardOpen) return;
    if (card.contains(e.target) || floating.root.contains(e.target)) return;
    if (e.target?.closest?.('#sttts-draw-win')) return;
    closeCard();
  };
  const onKey = e => { if (e.key === 'Escape') closeCard(); };
  doc.addEventListener('pointerdown', onDocPointer, true);
  doc.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', positionCard);

  // 酒馆事件钩子：正文生成开始/停止/收到回复时马上刷新一次中灯（不等 800ms 轮询）
  const esOffs = [];
  try {
    const ctx = getCtx();
    const es = ctx?.eventSource, ev = ctx?.event_types || ctx?.eventTypes || {};
    if (es?.on && es?.removeListener) {
      for (const name of ['GENERATION_STARTED', 'GENERATION_STOPPED', 'MESSAGE_RECEIVED', 'GENERATION_ENDED']) {
        const key = ev[name] || name;
        const fn = () => setTimeout(tick, 30);
        es.on(key, fn);
        esOffs.push([es, key, fn]);
      }
    }
  } catch { /* 忽略 */ }

  try {
    const b = opts.backend?.();
    const off = b?.subscribe?.(ev => { if (ev?.type === 'draw' || ev?.type === 'library') setTimeout(tick, 0); });
    if (typeof off === 'function') unsubBackend = off;
  } catch { /* 忽略 */ }

  timer = setInterval(tick, 800);
  tick();

  return {
    toggleCard, closeCard, positionCard,
    dispose() {
      if (disposed) return;
      disposed = true;
      clearInterval(timer);
      clearTimeout(hlTimer);
      for (const [es, k, fn] of esOffs) { try { es.removeListener(k, fn); } catch { /* 忽略 */ } }
      try { unsubBackend?.(); } catch { /* 忽略 */ }
      try { drawFloat.dispose(); } catch { /* 忽略 */ }
      dotsWrap?.removeEventListener('pointerdown', onDotsPointer);
      dotsWrap?.removeEventListener('click', onDotsClick);
      card.removeEventListener('click', onCardClick);
      doc.removeEventListener('pointerdown', onDocPointer, true);
      doc.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', positionCard);
      for (const st of soFloatOffStyles) { try { st.remove(); } catch { /* 忽略 */ } }
      card.remove();
    },
  };
}
