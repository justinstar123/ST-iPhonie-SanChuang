// 悬浮球状态集成（二创）：一级在悬浮球上用两个小圆点显示状态，二级点圆点或长按球弹出小卡片。
//   · 故事神谕：小圆点上的数字 = 当前第几拍；绿点 = 自动推进中，灰点 = 暂停或整段序列跑完（跑完显示 ✓ 灰点）。
//   · 生图：柏宝绘队列挂件在忙（读它渲染出来的状态条）或小手机自带生图队列有任务时，显示蓝紫旋转小点。
// 不碰神谕自己的计时器和元数据写法：开关自动推进直接点神谕自己的按钮（或改同一个布尔设置），元数据只读。

const SEQ_KEY = 'storyOracle_seq';
const SO_SETTINGS = 'storyOracle';
const TRACK_KEY = 'sttts-launcher-seq-track';
const FOLD_ONCE = 'sttts-so-fold-once';
const MERGE_STYLE_ID = 'sttts-so-dot-merge';
const GREEN = '#2fbf71', GREY = '#9aa3ad';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** 读 sessionStorage 里各聊天「曾经有过序列」的小本子，页面刷新后跑完的灰点也还在。 */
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

/** 找神谕「自动推进」开关按钮：优先浮窗头部那颗（点它走的是神谕自己的处理函数）。 */
function clickSoAuto(doc, getCtx) {
  const btn = doc.getElementById('so-plan-float-auto');
  if (btn) { btn.click(); return true; }
  // 浮窗还没建出来时，退到找小手机里的勾选框
  try {
    const frame = doc.querySelector('#sttts-panel iframe');
    const cb = frame?.contentDocument?.getElementById('so-seq-auto');
    if (cb) { cb.click(); return true; }
  } catch { /* 跨域忽略 */ }
  // 神谕脚本还没加载（比如刚刷新还没预热）：直接改它的布尔设置，神谕下次读就是新值
  try {
    const ctx = getCtx?.();
    if (!ctx?.extensionSettings) return false;
    const s = ctx.extensionSettings[SO_SETTINGS] || (ctx.extensionSettings[SO_SETTINGS] = {});
    s.planAutoAdvance = !(s.planAutoAdvance !== false);
    ctx.saveSettingsDebounced?.();
    return true;
  } catch { return false; }
}

export function createLauncherStatus(floating, opts = {}) {
  const doc = document;
  const getCtx = opts.context || (() => globalThis.SillyTavern?.getContext?.());
  const track = loadTrack();
  let disposed = false, cardOpen = false, timer = 0, unsubBackend = 0;
  let lastDotSig = '', lastCardSig = '', lastBeatKey = '', lastPosKey = '';

  // 把神谕自带的「折叠小圆点」藏起来（避免屏幕上两个小绿点各走各的），它的 DOM 和逻辑原样保留
  const body = doc.body;
  body?.classList.add('st-iphonie-so-merge');
  let mergeStyle = doc.getElementById(MERGE_STYLE_ID);
  if (!mergeStyle) {
    mergeStyle = doc.createElement('style');
    mergeStyle.id = MERGE_STYLE_ID;
    mergeStyle.textContent = 'body.st-iphonie-so-merge #so-plan-float.so-collapsed{opacity:0!important;visibility:hidden!important;pointer-events:none!important}';
    doc.head.append(mergeStyle);
  }

  // 二级小卡片（挂 body，独立于悬浮球的缩放/位移变换，永远清清爽爽不变形）
  const card = doc.createElement('div');
  card.className = 'sttts-fpop';
  card.id = 'sttts-float-pop';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', '小手机状态与入口');
  card.hidden = true;
  card.innerHTML = `
    <div class="fp-head"><span class="fp-title">小手机 · 状态</span><button type="button" class="fp-x" data-act="close" aria-label="收起">×</button></div>
    <button type="button" class="fp-open" data-act="open-phone"><span class="fp-open-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" style="display:block"><rect x="6.5" y="2.5" width="11" height="19" rx="2.8"/><path d="M10.5 18.5h3"/></svg></span><span>打开小手机</span></button>
    <div class="fp-sec">
      <div class="fp-row"><span class="fp-dot" data-so-dot></span><span class="fp-text" data-so-text></span></div>
      <div class="fp-beats" data-so-beats></div>
      <div class="fp-btns" data-so-btns>
        <button type="button" data-act="so-auto"></button>
        <button type="button" class="fp-btn-soft" data-act="so-open">打开神谕</button>
      </div>
    </div>
    <div class="fp-sec">
      <div class="fp-row"><span class="fp-dot fp-dot-draw" data-draw-dot></span><span class="fp-text" data-draw-text></span></div>
      <div class="fp-btns" data-draw-btns></div>
    </div>`;
  body?.append(card);

  const dotsWrap = floating.dots || null;
  const beatEl = dotsWrap?.querySelector('[data-fdot="beat"]') || null;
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
      if (!active) {
        return { mode: 'done', total, num: 0, title: '故事神谕：序列引导已结束', beats: seq.beats, cursor: num - 1 };
      }
      const paused = !autoOn || !!b.hold;
      const pulse = !!(seq.pulseHint && seq.pulseHint.beatId === b.id);
      const beats = seq.beats.map(x => x?.status || 'pending');
      const mode = paused ? 'paused' : 'running';
      const label = paused ? (b.hold ? '本拍已停住' : '自动已关') : (pulse ? '即将进入下一拍' : '自动推进中');
      return {
        mode, num, total, pulse, label, beats, cursor: num - 1,
        title: `故事神谕：第 ${num} / ${total} 拍 · ${label}`,
      };
    }
    const t = track[chatKey];
    if (t?.had) return { mode: 'done', total: t.total || 0, num: 0, title: '故事神谕：序列引导已结束', beats: null, cursor: -1 };
    return { mode: 'none', title: '故事神谕：未开启序列引导', beats: null, cursor: -1 };
  }

  function readDraw() {
    // 1) 柏宝绘队列挂件（渲染在 #bbi-app-host 的 shadowRoot 里；忙时 trigger 的 title 是「状态 · 摘要（点击…）」）
    let r3Busy = false, r3Text = '', hasTrigger = false;
    try {
      const host = doc.getElementById('bbi-app-host');
      const root = host?.shadowRoot || null;
      const trigger = root?.querySelector('.bbi-qbar-trigger') || doc.querySelector('.bbi-qbar-trigger');
      if (trigger) {
        hasTrigger = true;
        const title = String(trigger.getAttribute('title') || '');
        if (title && !title.startsWith('已完成')) {
          r3Busy = true;
          r3Text = title.split('（')[0].trim();
        }
      }
    } catch { /* 忽略 */ }
    // 2) 小手机自带生图队列
    let phoneCount = 0;
    try { phoneCount = (opts.backend?.()?.drawQueue?.list?.() || []).length; } catch { /* 忽略 */ }

    const busy = r3Busy || phoneCount > 0;
    let text = '生图空闲';
    if (busy) {
      if (r3Busy && phoneCount > 0) text = `${r3Text} · 手机队列 ${phoneCount}`;
      else if (r3Busy) text = r3Text || '柏宝绘出图中';
      else text = `小手机生图中 · 队列 ${phoneCount} 张`;
    }
    return { busy, text, hasTrigger, r3Busy, phoneCount };
  }

  function positionCardWhenClosedReset() { lastPosKey = ''; }

  function positionCard() {
    if (!cardOpen || card.hidden) return;
    const r = floating.orb.getBoundingClientRect();
    const cw = card.offsetWidth || 232, ch = card.offsetHeight || 210;
    const vw = doc.documentElement.clientWidth || window.innerWidth;
    const vh = window.visualViewport?.height || window.innerHeight;
    const side = floating.side || 'right';
    let left = side === 'right' ? r.left - cw - 10 : r.right + 10;
    left = clamp(left, 8, Math.max(8, vw - cw - 8));
    const top = clamp(r.top + r.height / 2 - ch / 2, 10, Math.max(10, vh - ch - 10));
    const L = Math.round(left), T = Math.round(top);
    const key = `${L},${T}`;
    if (key === lastPosKey) return;
    lastPosKey = key;
    card.style.left = L + 'px';
    card.style.top = T + 'px';
  }

  function paint(so, draw) {
    const dotSig = [so.mode, so.num, so.pulse ? 1 : 0, draw.busy ? 1 : 0].join('|');
    if (dotSig !== lastDotSig && beatEl && drawEl) {
      lastDotSig = dotSig;
      beatEl.hidden = so.mode === 'none';
      beatEl.dataset.state = so.mode === 'running' ? 'running' : 'grey';
      beatEl.classList.toggle('is-pulse', !!so.pulse && so.mode === 'running');
      const nEl = beatEl.querySelector('.fn');
      if (nEl) nEl.textContent = so.mode === 'done' ? '✓' : (so.num ? String(so.num) : '');
      beatEl.classList.toggle('is-check', so.mode === 'done');
      beatEl.title = `${so.title}（点我看详情）`;
      drawEl.hidden = !draw.busy;
      drawEl.title = `${draw.text}（点我看详情）`;
      dotsWrap?.setAttribute('data-empty', beatEl.hidden && drawEl.hidden ? 'true' : 'false');
    }

    card.dataset.theme = floating.box?.dataset.theme || 'light';
    if (!cardOpen) { positionCardWhenClosedReset(); return; }
    if (opts.panelOpen?.() || floating.dead) { closeCard(); return; }

    const beatKey = so.beats ? so.beats.join(',') + '@' + so.cursor : 'none';
    const cardSig = [so.mode, so.num, so.total, so.label || '', beatKey, draw.busy, draw.text, draw.hasTrigger].join('|');
    if (cardSig === lastCardSig) { positionCard(); return; }
    lastCardSig = cardSig;

    const soDot = card.querySelector('[data-so-dot]');
    const soText = card.querySelector('[data-so-text]');
    const soBeats = card.querySelector('[data-so-beats]');
    const soAutoBtn = card.querySelector('[data-act="so-auto"]');
    if (soDot) soDot.style.background = so.mode === 'running' ? GREEN : GREY;
    if (soDot) soDot.classList.toggle('is-pulse', so.mode === 'running');
    if (soText) soText.textContent = so.mode === 'none' ? '故事神谕 · 未开启序列' : (so.mode === 'done' ? '故事神谕 · 全部拍已结束' : `第 ${so.num} / ${so.total} 拍 · ${so.label}`);
    if (soAutoBtn) {
      soAutoBtn.style.display = (so.mode === 'running' || so.mode === 'paused') ? '' : 'none';
      soAutoBtn.textContent = so.mode === 'running' ? '关闭自动推进' : '开启自动推进';
    }
    if (soBeats) {
      if (so.beats && so.beats.length <= 24 && so.mode !== 'done' && so.mode !== 'none') {
        if (soBeats.dataset.key !== beatKey) {
          soBeats.dataset.key = beatKey;
          soBeats.innerHTML = so.beats.map((st, i) => `<i class="fp-b fp-b-${st === 'done' || st === 'skipped' ? 'done' : i === so.cursor ? 'cur' : 'wait'}${so.mode === 'paused' && i === so.cursor ? ' hold' : ''}" title="第 ${i + 1} 拍"></i>`).join('');
        }
        soBeats.style.display = '';
      } else {
        soBeats.style.display = 'none';
      }
    }

    const dDot = card.querySelector('[data-draw-dot]');
    const dText = card.querySelector('[data-draw-text]');
    if (dDot) dDot.classList.toggle('on', !!draw.busy);
    if (dText) dText.textContent = draw.busy ? draw.text : '生图 · 空闲（无进行中任务）';
    const dBtns = card.querySelector('[data-draw-btns]');
    if (dBtns) {
      dBtns.innerHTML = draw.hasTrigger && draw.r3Busy
        ? '<button type="button" data-act="draw-detail">展开队列详情</button><button type="button" class="fp-btn-soft" data-act="draw-open">柏宝绘</button>'
        : '<button type="button" class="fp-btn-soft" data-act="draw-open">打开柏宝绘</button>';
    }
    positionCard();
  }

  function tick() {
    if (disposed || doc.visibilityState === 'hidden') return;
    // 神谕默认折叠按钮关着时浮窗是张卡片：每个标签页首次遇到时帮用户收成小点，随后由我们的悬浮球接管状态
    try {
      const pf = doc.getElementById('so-plan-float');
      if (pf && !pf.classList.contains('so-collapsed') && pf.style.display !== 'none' && !sessionStorage.getItem(FOLD_ONCE)) {
        sessionStorage.setItem(FOLD_ONCE, '1');
        pf.querySelector('#so-plan-float-collapse')?.click();
      }
    } catch { /* 忽略 */ }
    try { paint(readSo(), readDraw()); } catch { /* 单次读取失败不影响下一轮 */ }
  }

  function openCard() {
    if (cardOpen || disposed) return;
    if (opts.panelOpen?.()) return;
    cardOpen = true;
    card.hidden = false;
    lastCardSig = '';
    lastPosKey = '';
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

  // 小圆点点击：阻止冒泡（不触发球体本身的「打开小手机」）
  const onDotsPointer = e => { e.stopPropagation(); };
  const onDotsClick = e => {
    e.preventDefault();
    e.stopPropagation();
    if (e.target.closest?.('[data-fdot]')) toggleCard();
  };
  dotsWrap?.addEventListener('pointerdown', onDotsPointer);
  dotsWrap?.addEventListener('click', onDotsClick);

  // 卡片内按钮
  const onCardClick = e => {
    const btn = e.target.closest?.('[data-act]');
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    const act = btn.dataset.act;
    if (act === 'close') closeCard();
    else if (act === 'open-phone') { closeCard(); opts.openPhone?.(); }
    else if (act === 'so-open') { closeCard(); opts.openPhone?.('oracle'); }
    else if (act === 'so-auto') {
      clickSoAuto(doc, getCtx);
      setTimeout(tick, 0);
      setTimeout(tick, 160);
    } else if (act === 'draw-open') { closeCard(); opts.openPhone?.('baibai'); }
    else if (act === 'draw-detail') {
      try {
        const host = doc.getElementById('bbi-app-host');
        const trig = host?.shadowRoot?.querySelector('.bbi-qbar-trigger') || doc.querySelector('.bbi-qbar-trigger');
        closeCard();
        trig?.click();
      } catch { opts.openPhone?.('baibai'); }
    }
  };
  card.addEventListener('click', onCardClick);

  // 点卡片外 / Esc 收起二级卡片
  const onDocPointer = e => {
    if (!cardOpen) return;
    if (card.contains(e.target) || floating.root.contains(e.target)) return;
    closeCard();
  };
  const onKey = e => { if (e.key === 'Escape') closeCard(); };
  doc.addEventListener('pointerdown', onDocPointer, true);
  doc.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', positionCard);

  // 生图事件到了立刻刷一次（不等下一轮轮询）
  try {
    const b = opts.backend?.();
    const off = b?.subscribe?.(ev => { if (ev?.type === 'draw' || ev?.type === 'library') setTimeout(tick, 0); });
    if (typeof off === 'function') unsubBackend = off;
  } catch { /* 忽略 */ }

  timer = setInterval(tick, 800);
  tick();

  return {
    toggleCard, closeCard,
    dispose() {
      if (disposed) return;
      disposed = true;
      clearInterval(timer);
      try { unsubBackend?.(); } catch { /* 忽略 */ }
      doc.body?.classList.remove('st-iphonie-so-merge');
      dotsWrap?.removeEventListener('pointerdown', onDotsPointer);
      dotsWrap?.removeEventListener('click', onDotsClick);
      card.removeEventListener('click', onCardClick);
      doc.removeEventListener('pointerdown', onDocPointer, true);
      doc.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', positionCard);
      card.remove();
    },
  };
}
