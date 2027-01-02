// 悬浮窗三灯状态集成（二创 v4.9.14 精简卡片版）：
//   一级：屏幕边缘贴边三颗 5×5 指示灯胶囊（上=神谕推进、中=正文生成、下=生图）；单击弹精简面板，双击胶囊直接打开小手机。
//   二级：紧凑四段小卡片——点击每段标题行进入对应 App，下方最多保留一个小按键：
//         · 故事神谕：标题进神谕 App；下方「自动模式」开关（神谕原生 #so-plan-float 悬浮窗仍彻底隐藏）
//         · 探针：标题进探针 App；只显示正文生成状态，不留按键
//         · 生图：标题进柏宝绘 App；下方「打开/收起生图小浮窗」按钮
//         · 静音保活：标题打开小手机；下方 Silence Player 后台保活开关（与小手机内开关同一单例实时同步）
import { createDrawFloat } from './draw-float.js?v=4.9.72';
import { silencePlayer } from './silence-player.js?v=20261229c';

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
  let disposed = false, cardOpen = false, timer = 0, unsubBackend = 0, unsubSilence = 0;
  const silence = silencePlayer(window);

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
    <div class="fp-head"><span class="fp-title">快捷开关</span><button type="button" class="fp-x" data-act="close" aria-label="收起">×</button></div>
    <div class="fp-sec" data-sec="so">
      <button type="button" class="fp-ttl" data-act="go-so" title="点标题打开故事神谕 App"><span class="fp-dot" data-so-dot></span><span class="fp-tt-name">故事神谕</span><span class="fp-tt-sub" data-so-text></span><span class="fp-arr">›</span></button>
      <button type="button" class="fp-sw-btn" data-act="so-auto" title="切换神谕自动推进模式"><span>自动模式</span><i class="fp-sw"></i></button>
    </div>
    <div class="fp-sec" data-sec="gen">
      <button type="button" class="fp-ttl" data-act="go-gen" title="点标题打开探针 App"><span class="fp-dot" data-gen-dot></span><span class="fp-tt-name">探针</span><span class="fp-tt-sub" data-gen-text></span><span class="fp-arr">›</span></button>
    </div>
    <div class="fp-sec" data-sec="draw">
      <button type="button" class="fp-ttl" data-act="go-draw" title="点标题打开柏宝绘 App"><span class="fp-dot fp-dot-draw" data-draw-dot></span><span class="fp-tt-name">生图</span><span class="fp-tt-sub" data-draw-text></span><span class="fp-arr">›</span></button>
      <button type="button" class="fp-mini-btn" data-act="draw-float" data-draw-float-btn>打开生图小浮窗</button>
    </div>
    <div class="fp-sec" data-sec="sil">
      <div class="fp-sil-row">
        <button type="button" class="fp-ttl fp-sil-ttl" data-act="go-sil" title="点标题打开小手机（首页 Silence Player 小组件）"><span class="fp-dot" data-sil-dot></span><span class="fp-tt-name">静音保活</span><span class="fp-arr">›</span></button>
        <button type="button" class="fp-sw-only" data-act="sil-toggle" title="开关 Silence Player 后台防休眠静音" aria-label="开关静音保活"><i class="fp-sw"></i></button>
      </div>
    </div>`;
  (doc.documentElement || doc.body)?.append(card);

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
      if (!active) return { mode: 'done', autoOn, total, num: 0, title: '故事神谕：序列引导已全部结束', beats: seq.beats, cursor: num - 1 };
      const paused = !autoOn || !!b.hold;
      const pulse = !!(seq.pulseHint && seq.pulseHint.beatId === b.id);
      const beats = seq.beats.map(x => x?.status || 'pending');
      const mode = paused ? 'paused' : 'running';
      const label = paused ? (b.hold ? '本拍已停住' : '自动已关') : (pulse ? '即将进入下一拍' : '自动推进中');
      return { mode, autoOn, num, total, pulse, label, beats, cursor: num - 1, title: `故事神谕：第 ${num} / ${total} 拍 · ${label}` };
    }
    const t = track[chatKey];
    if (t?.had) return { mode: 'done', autoOn, total: t.total || 0, num: 0, title: '故事神谕：序列引导已全部结束', beats: null, cursor: -1 };
    return { mode: 'none', autoOn, num: 0, title: '故事神谕：未开启序列引导', beats: null, cursor: -1 };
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
    return { sr, wrap: sr.querySelector('.bbi-qbar-wrap'), trig: sr.querySelector('.bbi-qbar-trigger'), sq: sr.querySelector('.bbi-sq-wrap') };
  }

  function readDraw() {
    const { sr, wrap, trig } = r3Parts();
    let qbarBusy = false, qbarLabel = '', qbarBreak = '', progress = '';
    if (trig) {
      const title = String(trig.getAttribute('title') || '');
      const clean = title.split('（')[0].trim();
      const parts = clean.split(' · ').map(s => s.trim()).filter(Boolean);
      qbarLabel = parts[0] || '';
      qbarBreak = parts.slice(1).join(' · ');
      const busyAttr = wrap?.getAttribute('data-busy');
      qbarBusy = busyAttr !== null ? busyAttr === '1' : (!!title && !title.startsWith('已完成'));
      if (busyAttr === '1') qbarBusy = true;
      const m = /(\d+\s*\/\s*\d+)/.exec(trig.innerText || '');
      if (m) progress = m[1].replace(/\s+/g, '');
    }

    // 划线生图队列（.bbi-sq-wrap，已隐藏视觉显示但保留在 DOM 中）：把它的排队/tag生成中/画图中也算进生图忙碌
    const sqItems = [];
    try {
      for (const li of sr?.querySelectorAll('.bbi-sq-wrap .bbi-sq-item') || []) {
        const cm = String(li.className || '').match(/\bis-([a-z]+)\b/);
        const stage = cm ? cm[1] : '';
        const label = (li.querySelector('.bbi-sq-label')?.textContent || li.textContent || '').replace(/\s+/g, ' ').trim();
        const title = String(li.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
        const active = ['queued', 'tagging', 'waiting', 'drawing'].includes(stage) || (!stage && !/已完成|失败/.test(label));
        sqItems.push({ stage, label: label || '划线任务', title, active });
      }
    } catch { /* 忽略 */ }
    const sqActive = sqItems.filter(it => it.active);
    const sqBusy = sqActive.length > 0;
    let nTag = 0, nDraw = 0, nQueue = 0;
    for (const it of sqActive) {
      if (it.stage === 'tagging') nTag++;
      else if (it.stage === 'drawing') nDraw++;
      else nQueue++;
    }
    const sqBits = [];
    if (nTag) sqBits.push(`${nTag} 张构思 tag`);
    if (nDraw) sqBits.push(`${nDraw} 张画图中`);
    if (nQueue) sqBits.push(`${nQueue} 张排队中`);
    const sqBreak = sqBusy ? `划线生图 ${sqActive.length} 张（${sqBits.join(' · ') || '进行中'}）` : '';

    let phoneJobs = [];
    try { phoneJobs = (opts.backend?.()?.drawQueue?.list?.() || []).slice(0, 20); } catch { /* 忽略 */ }
    const phoneCount = phoneJobs.length;
    const r3Busy = qbarBusy || sqBusy;
    const busy = r3Busy || phoneCount > 0;

    const segs = [];
    if (qbarBusy) segs.push(qbarBreak ? `${qbarLabel || '柏宝绘生图中'} · ${qbarBreak}` : (qbarLabel || '柏宝绘出图中'));
    if (sqBusy) segs.push(sqBreak);
    if (phoneCount > 0) segs.push(`小手机生图中 · 队列 ${phoneCount} 张`);
    const text = busy ? segs.join(' · ') : '生图空闲';
    const breakdown = segs.join(' · ');
    let stateLabel = '空闲';
    if (busy) {
      if (qbarBusy) stateLabel = qbarLabel || '绘图中';
      else if (sqBusy) stateLabel = nDraw ? '画图中' : (nTag ? '生成tag' : '排队中');
      else stateLabel = '手机生图';
    }
    return { busy, text, stateLabel, breakdown, progress, hasTrigger: !!trig, r3Busy, qbarBusy, sqBusy, sqCount: sqActive.length, sqItems, phoneCount, phoneJobs };
  }

  let lastCardSig = '', lastPosKey = '';
  function positionCard() {
    if (!cardOpen || card.hidden) return;
    const anchor = floating.dots || floating.box || floating.root;
    const r = anchor.getBoundingClientRect();
    const cw = card.offsetWidth || 196, ch = card.offsetHeight || 270;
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
      beatEl.title = `${so.title}（单击开面板，双击胶囊开小手机）`;
    }
    if (genEl) {
      genEl.dataset.state = gen.phase;
      genEl.classList.toggle('is-busy', gen.phase === 'active');
      genEl.style.background = gen.color;
      genEl.style.boxShadow = `0 0 4px ${gen.color}66`;
      genEl.title = `探针 · 正文生成：${gen.text}（单击开面板，双击胶囊开小手机）`;
    }
    if (drawEl) {
      const b = draw.busy ? '1' : '0';
      if (drawEl.dataset.busy !== b) drawEl.dataset.busy = b;
      drawEl.title = `${draw.text}（单击开面板，双击胶囊开小手机）`;
    }
    dotsWrap?.setAttribute('data-empty', 'false');

    card.dataset.theme = floating.box?.dataset.theme || 'light';
    drawFloat.update(draw);

    if (!cardOpen) { lastPosKey = ''; return; }
    if (opts.panelOpen?.() || floating.dead) { closeCard(); return; }

    const silOn = !!(silence && silence.isPlaying());
    const cardSig = [so.mode, so.autoOn, so.num, so.total, gen.phase, gen.text, draw.busy, draw.stateLabel, draw.breakdown, draw.progress, drawFloat.isOpen, silOn].join('|');
    if (cardSig !== lastCardSig) {
      lastCardSig = cardSig;
      const soDot = card.querySelector('[data-so-dot]');
      const soText = card.querySelector('[data-so-text]');
      const soAutoBtn = card.querySelector('[data-act="so-auto"]');
      if (soDot) { soDot.style.background = so.mode === 'running' ? GREEN : GREY; soDot.classList.toggle('is-pulse', so.mode === 'running'); }
      if (soText) soText.textContent = so.mode === 'none' ? '未开序列' : (so.mode === 'done' ? '已跑完' : `${so.num}/${so.total}拍`);
      if (soAutoBtn) { soAutoBtn.dataset.on = so.autoOn ? '1' : '0'; soAutoBtn.title = `神谕自动模式当前${so.autoOn ? '开启' : '关闭'}，点一下切换`; }

      const gDot = card.querySelector('[data-gen-dot]');
      const gText = card.querySelector('[data-gen-text]');
      if (gDot) { gDot.style.background = gen.color; gDot.classList.toggle('is-busy', gen.phase === 'active'); }
      if (gText) gText.textContent = gen.installed ? gen.text : '未运行';

      const dDot = card.querySelector('[data-draw-dot]');
      const dText = card.querySelector('[data-draw-text]');
      const dBtn = card.querySelector('[data-draw-float-btn]');
      if (dDot) dDot.classList.toggle('on', !!draw.busy);
      if (dText) dText.textContent = draw.busy ? (draw.stateLabel || '绘图中') : '空闲';
      if (dBtn) dBtn.textContent = drawFloat.isOpen ? '收起生图小浮窗' : '打开生图小浮窗';

      const silDot = card.querySelector('[data-sil-dot]');
      const silBtn = card.querySelector('[data-act="sil-toggle"]');
      if (silDot) silDot.style.background = silOn ? GREEN : GREY;
      if (silBtn) silBtn.dataset.on = silOn ? '1' : '0';
    }
    positionCard();
  }

  function tick() {
    if (disposed || doc.visibilityState === 'hidden') return;
    try { floating.place?.(); } catch { /* 忽略 */ }
    try { paint(readSo(), readGen(), readDraw()); } catch { /* 单次读取失败不影响下一轮 */ }
  }

  function openCard() {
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
  }
  function closeCard() {
    if (!cardOpen) return;
    cardOpen = false;
    card.hidden = true;
  }
  function toggleCard() {
    if (cardOpen) closeCard(); else openCard();
  }

  // 单击任意灯：只开关二级卡片；双击胶囊：直接关闭卡片并打开小手机。
  // 在 window 捕获阶段处理并核对胶囊屏幕矩形：即使同水平高度有正文组件或外部脚本拦截事件，胶囊也一定能响应，
  // 同时 stopPropagation 防止这次点击穿透/误触到正文组件的按钮上。
  const hitCapsule = e => {
    const d = dotsWrap;
    if (!d || !d.isConnected || d.offsetParent === null && getComputedStyle(d).position !== 'fixed') return false;
    if (e.target.closest?.('#sttts-float-pop')) return false;
    const r = d.getBoundingClientRect();
    const padX = 4, padY = 2;
    return e.clientX >= r.left - padX && e.clientX <= r.right + padX && e.clientY >= r.top - padY && e.clientY <= r.bottom + padY;
  };
  const doToggleCard = e => {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation?.();
    if (floating.swallowClick) { floating.swallowClick = false; return; }
    toggleCard();
  };
  const onWinClickCapture = e => {
    if (!dotsWrap || !hitCapsule(e)) return;
    doToggleCard(e);
  };
  const onWinDblClickCapture = e => {
    if (!dotsWrap || !hitCapsule(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation?.();
    closeCard();
    try { opts.openPhone?.(); } catch { /* 忽略 */ }
  };
  const onDotsPointer = e => { e.stopPropagation(); };
  dotsWrap?.addEventListener('pointerdown', onDotsPointer);
  window.addEventListener('click', onWinClickCapture, true);
  window.addEventListener('dblclick', onWinDblClickCapture, true);

  // 卡片内按钮
  const onCardClick = e => {
    const btn = e.target.closest?.('[data-act]');
    if (!btn || btn.disabled) return;
    e.preventDefault();
    e.stopPropagation();
    const act = btn.dataset.act;
    if (act === 'close') closeCard();
    else if (act === 'go-so') { closeCard(); opts.openPhone?.('oracle'); }
    else if (act === 'go-gen') { closeCard(); opts.openPhone?.('probe'); }
    else if (act === 'go-draw') { closeCard(); opts.openPhone?.('baibai'); }
    else if (act === 'go-sil') { closeCard(); opts.openPhone?.(); }
    else if (act === 'so-auto') { clickSoAuto(doc, getCtx); setTimeout(tick, 0); setTimeout(tick, 160); }
    else if (act === 'sil-toggle') {
      // 必须在真实手指/鼠标点击里同步调用 toggle（iOS 播放音频限制），与小手机内 Silence Player 开关同源同步
      try { silence?.toggle(); } catch { /* 忽略 */ }
      tick();
      setTimeout(tick, 200);
    } else if (act === 'draw-float') {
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

  try { unsubSilence = silence?.subscribe(() => { lastCardSig = ''; setTimeout(tick, 0); }) || 0; } catch { /* 忽略 */ }
  timer = setInterval(tick, 800);
  tick();

  return {
    toggleCard, closeCard, positionCard,
    dispose() {
      if (disposed) return;
      disposed = true;
      clearInterval(timer);
      try { unsubSilence?.(); } catch { /* 忽略 */ }
      for (const [es, k, fn] of esOffs) { try { es.removeListener(k, fn); } catch { /* 忽略 */ } }
      try { unsubBackend?.(); } catch { /* 忽略 */ }
      try { drawFloat.dispose(); } catch { /* 忽略 */ }
      dotsWrap?.removeEventListener('pointerdown', onDotsPointer);
      window.removeEventListener('click', onWinClickCapture, true);
      window.removeEventListener('dblclick', onWinDblClickCapture, true);
      card.removeEventListener('click', onCardClick);
      doc.removeEventListener('pointerdown', onDocPointer, true);
      doc.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', positionCard);
      for (const st of soFloatOffStyles) { try { st.remove(); } catch { /* 忽略 */ } }
      card.remove();
    },
  };
}
