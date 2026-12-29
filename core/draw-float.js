// 独立生图小浮窗（二创）：把生图状态从二级卡片里拆出来，单独一张可拖动的小浮窗。
// 只读状态与队列明细：不提供生成/扣费按钮；「取消任务」也不在这里放，避免误点，要看原生取消可进柏宝绘。

const POS_KEY = 'sttts-draw-win-pos';
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function loadPos() {
  try { return JSON.parse(sessionStorage.getItem(POS_KEY) || 'null'); } catch { return null; }
}
function savePos(p) {
  try { sessionStorage.setItem(POS_KEY, JSON.stringify(p)); } catch { /* 存不了就算了 */ }
}

/** 安全触发柏宝绘原生队列挂件展开/收起（它的触发器认 pointerdown+pointerup 而不是 click）。 */
function toggleNativeDrawer(doc) {
  try {
    const host = doc.getElementById('bbi-app-host') || doc.querySelector('iframe')?.contentDocument?.getElementById('bbi-app-host');
    const sr = host?.shadowRoot;
    const trig = sr?.querySelector('.bbi-qbar-trigger') || host?.querySelector?.('.bbi-qbar-trigger');
    if (!trig) return false;
    const oc = trig.setPointerCapture, or = trig.releasePointerCapture;
    trig.setPointerCapture = () => {};
    trig.releasePointerCapture = () => {};
    try {
      const r = trig.getBoundingClientRect();
      const base = { bubbles: true, cancelable: true, pointerId: 918, clientX: r.left + Math.max(4, r.width / 2), clientY: r.top + Math.max(2, r.height / 2), button: 0, pointerType: 'mouse' };
      trig.dispatchEvent(new PointerEvent('pointerdown', { ...base, buttons: 1 }));
      trig.dispatchEvent(new PointerEvent('pointerup', { ...base, buttons: 0 }));
    } finally {
      trig.setPointerCapture = oc;
      trig.releasePointerCapture = or;
    }
    return true;
  } catch { return false; }
}

/** 读柏宝绘原生抽屉里已经渲染出来的在途明细（display:none 时 textContent 照样能读）。 */
function readDrawerItems(doc) {
  const out = [];
  try {
    const host = doc.getElementById('bbi-app-host');
    const sr = host?.shadowRoot;
    const drawer = sr?.querySelector('.bbi-qbar-drawer');
    if (!drawer) return out;
    for (const li of drawer.querySelectorAll('.bbi-qbar-item')) {
      const name = (li.querySelector('.bbi-qbar-item-name')?.textContent || li.children[0]?.textContent || '').trim();
      const sub = (li.querySelector('.bbi-qbar-item-sub')?.textContent || li.querySelector('.bbi-qbar-item-meta span:nth-child(2)')?.textContent || '').trim();
      if (name) out.push({ label: name, sub });
    }
  } catch { /* 忽略 */ }
  return out;
}

export function createDrawFloat({ doc, openPhone, anchorRect }) {
  const win = doc.defaultView || window;
  let open = false, disposed = false, reading = false, weOpenedDrawer = false, lastReadAt = 0, posTimer = 0;
  let r3Items = [];
  let lastDraw = { busy: false, text: '生图空闲' };

  const el = doc.createElement('div');
  el.id = 'sttts-draw-win';
  el.hidden = true;
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', '生图状态小浮窗');
  el.innerHTML = `
    <div class="dw-head" data-dw-drag>
      <span class="dw-hdot" data-dw-hdot></span><span class="dw-title">生图状态</span>
      <span class="dw-badge" data-dw-badge>空闲</span>
      <button type="button" class="dw-x" data-dw-act="close" aria-label="关闭生图小浮窗">×</button>
    </div>
    <div class="dw-body">
      <div class="dw-summary" data-dw-summary>暂无进行中的生图任务</div>
      <div class="dw-bar" data-dw-bar hidden><i data-dw-bar-i></i></div>
      <div class="dw-subhead" data-dw-subhead>在途明细</div>
      <ul class="dw-list" data-dw-list></ul>
    </div>
    <div class="dw-foot">
      <button type="button" class="dw-btn dw-btn-soft" data-dw-act="refresh">刷新明细</button>
      <button type="button" class="dw-btn" data-dw-act="open-bbi">打开柏宝绘</button>
    </div>`;
  (doc.documentElement || doc.body)?.append(el);

  // 原生队列浮条在我们小窗打开时先隐去，避免同一份队列在屏幕上出现两遍；关掉我们小窗就恢复
  let hideStyle = null;
  function applyNativeHide(on) {
    try {
      const host = doc.getElementById('bbi-app-host');
      const sr = host?.shadowRoot;
      if (!sr) return;
      hideStyle = sr.querySelector('#sttts-dw-hide-native');
      if (on && !hideStyle) {
        hideStyle = doc.createElement('style');
        hideStyle.id = 'sttts-dw-hide-native';
        hideStyle.textContent = '.bbi-qbar-wrap{display:none!important}';
        sr.append(hideStyle);
      } else if (!on && hideStyle) {
        hideStyle.remove();
        hideStyle = null;
      }
    } catch { /* 忽略 */ }
  }

  function placeDefault() {
    const vw = doc.documentElement.clientWidth || win.innerWidth;
    const vh = win.visualViewport?.height || win.innerHeight;
    const saved = loadPos();
    let x, y;
    const ax = anchorRect ? (Number.isFinite(anchorRect.x) ? anchorRect.x : anchorRect.left) : null;
    const ay = anchorRect ? (Number.isFinite(anchorRect.y) ? anchorRect.y : anchorRect.top) : null;
    if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) { x = saved.x; y = saved.y; }
    else if (ax != null && ay != null) { x = ax; y = ay; }
    else { x = vw - 282; y = 80; }
    x = clamp(x, 8, Math.max(8, vw - 258));
    y = clamp(y, 8, Math.max(8, vh - 120));
    el.style.left = Math.round(x) + 'px';
    el.style.top = Math.round(y) + 'px';
  }

  // 标题栏拖动（不碰按钮）
  const drag = { active: false, id: 0, sx: 0, sy: 0, lx: 0, ly: 0 };
  const head = el.querySelector('[data-dw-drag]');
  const onHeadDown = e => {
    if (e.target.closest('[data-dw-act]')) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const r = el.getBoundingClientRect();
    Object.assign(drag, { active: true, id: e.pointerId, sx: e.clientX, sy: e.clientY, lx: r.left, ly: r.top });
    try { head.setPointerCapture(e.pointerId); } catch { /* 忽略 */ }
    e.preventDefault();
  };
  const onHeadMove = e => {
    if (!drag.active || e.pointerId !== drag.id) return;
    const vw = doc.documentElement.clientWidth || win.innerWidth;
    const vh = win.visualViewport?.height || win.innerHeight;
    const nx = clamp(drag.lx + (e.clientX - drag.sx), 4, Math.max(4, vw - el.offsetWidth - 4));
    const ny = clamp(drag.ly + (e.clientY - drag.sy), 4, Math.max(4, vh - 60));
    el.style.left = Math.round(nx) + 'px';
    el.style.top = Math.round(ny) + 'px';
  };
  const onHeadUp = e => {
    if (!drag.active || e.pointerId !== drag.id) return;
    drag.active = false;
    try { head.releasePointerCapture(e.pointerId); } catch { /* 忽略 */ }
    savePos({ x: parseFloat(el.style.left) || 0, y: parseFloat(el.style.top) || 0 });
  };
  head.addEventListener('pointerdown', onHeadDown);
  head.addEventListener('pointermove', onHeadMove);
  head.addEventListener('pointerup', onHeadUp);
  head.addEventListener('pointercancel', onHeadUp);

  /** 刷新明细：如果原生抽屉已经开着直接读；否则短暂展开→读取→收回去（不让用户在屏幕上看到抽屉闪现太久）。 */
  function refreshItems(draw, force = false) {
    if (reading || disposed) return;
    const host = doc.getElementById('bbi-app-host');
    const sr = host?.shadowRoot;
    const drawerOpen = !!sr?.querySelector('.bbi-qbar-drawer');
    if (drawerOpen) {
      r3Items = readDrawerItems(doc);
      weOpenedDrawer = false;
      lastReadAt = Date.now();
      renderList(lastDraw);
      return;
    }
    if (!draw?.r3Busy && !force) { r3Items = []; renderList(lastDraw); return; }
    if (!draw?.hasTrigger) return;
    if (!force && Date.now() - lastReadAt < 2200) return;
    reading = true;
    lastReadAt = Date.now();
    const ok = toggleNativeDrawer(doc);
    if (!ok) { reading = false; return; }
    setTimeout(() => {
      if (disposed) return;
      r3Items = readDrawerItems(doc);
      const nowOpen = !!sr?.querySelector('.bbi-qbar-drawer');
      if (nowOpen) {
        weOpenedDrawer = true;
        // 再收回去，屏幕上只留我们自己的干净生图小浮窗
        toggleNativeDrawer(doc);
        setTimeout(() => { weOpenedDrawer = false; reading = false; }, 90);
      } else {
        reading = false;
      }
      renderList(lastDraw);
    }, 170);
  }

  const STATE_CN = { waiting: '排队中', spacing: '间隔等待', remote: '云端排队', busy: '限流重试', running: '绘制中' };

  function renderList(draw) {
    const listEl = el.querySelector('[data-dw-list]');
    const subhead = el.querySelector('[data-dw-subhead]');
    if (!listEl) return;
    const rows = [];
    for (const j of (draw?.phoneJobs || [])) rows.push({ label: j.label || '小手机生图任务', sub: (STATE_CN[j.state] || j.state || '排队中') + (j.attempt > 1 ? ` ${j.attempt}` : '') });
    for (const it of r3Items) rows.push(it);
    if (!rows.length) {
      subhead.textContent = draw?.busy ? '状态明细' : '在途明细';
      if (draw?.busy && draw.breakdown && draw.breakdown !== draw.text) {
        listEl.innerHTML = draw.breakdown.split(' · ').filter(Boolean).map(b => `<li class="dw-item"><span class="dw-i-label">${esc(b)}</span><span class="dw-i-sub">进行中</span></li>`).join('');
      } else {
        listEl.innerHTML = `<li class="dw-empty">${draw?.busy ? '任务正在推进，点「刷新明细」看在途列表' : '当前没有排队或绘制中的任务'}</li>`;
      }
      return;
    }
    subhead.textContent = `在途明细（${rows.length}）`;
    listEl.innerHTML = rows.slice(0, 20).map(it => `<li class="dw-item"><span class="dw-i-label">${esc(it.label)}</span><span class="dw-i-sub">${esc(it.sub)}</span></li>`).join('');
  }

  function esc(s) { return String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

  function update(draw) {
    if (disposed) return;
    lastDraw = draw || lastDraw;
    if (!open) return;
    el.dataset.theme = doc.querySelector('#sttts-float-pop')?.dataset.theme || el.dataset.theme || 'light';
    const badge = el.querySelector('[data-dw-badge]');
    const hdot = el.querySelector('[data-dw-hdot]');
    const sum = el.querySelector('[data-dw-summary]');
    if (badge) { badge.textContent = draw.stateLabel || (draw.busy ? '进行中' : '空闲'); badge.classList.toggle('on', !!draw.busy); }
    if (hdot) hdot.classList.toggle('on', !!draw.busy);
    if (sum) sum.textContent = draw.busy ? (draw.breakdown || draw.text || '生图进行中') : '生图空闲 · 没有排队的任务';
    const bar = el.querySelector('[data-dw-bar]');
    const barI = el.querySelector('[data-dw-bar-i]');
    if (bar && barI) {
      bar.hidden = !draw.busy;
      if (draw.busy) {
        const m = /^(\d+)\s*\/\s*(\d+)$/.exec(String(draw.progress || '').trim());
        const pct = m ? Math.max(8, Math.round(Number(m[1]) / Math.max(1, Number(m[2])) * 100)) : null;
        bar.classList.toggle('indet', pct === null);
        barI.style.width = pct !== null ? pct + '%' : '40%';
      }
    }
    renderList(draw);
    refreshItems(draw);
  }

  const onClick = e => {
    const b = e.target.closest('[data-dw-act]');
    if (!b) return;
    e.preventDefault();
    e.stopPropagation();
    const a = b.dataset.dwAct;
    if (a === 'close') close();
    else if (a === 'open-bbi') { close(); openPhone?.('baibai'); }
    else if (a === 'refresh') { lastReadAt = 0; refreshItems(lastDraw, true); }
  };
  el.addEventListener('click', onClick);

  function show(anchor) {
    if (disposed) return false;
    open = true;
    el.hidden = false;
    el.dataset.theme = doc.querySelector('#sttts-float-pop')?.dataset.theme || 'light';
    anchorRect = anchor || anchorRect;
    placeDefault();
    applyNativeHide(true);
    lastReadAt = 0;
    update(lastDraw);
    clearInterval(posTimer);
    posTimer = setInterval(() => { if (!reading && !weOpenedDrawer) refreshItems(lastDraw); }, 1800);
    return true;
  }
  function close() {
    if (!open) return;
    open = false;
    el.hidden = true;
    clearInterval(posTimer);
    posTimer = 0;
    // 如果还有抽屉是我们打开且还开着的，顺手收干净
    if (weOpenedDrawer) {
      try {
        const sr = doc.getElementById('bbi-app-host')?.shadowRoot;
        if (sr?.querySelector('.bbi-qbar-drawer')) toggleNativeDrawer(doc);
      } catch { /* 忽略 */ }
      weOpenedDrawer = false;
    }
    applyNativeHide(false);
  }
  function toggle(anchor) { if (open) { close(); return false; } return show(anchor); }

  return {
    get isOpen() { return open; },
    show, close, toggle, update,
    dispose() {
      close();
      disposed = true;
      clearInterval(posTimer);
      head.removeEventListener('pointerdown', onHeadDown);
      head.removeEventListener('pointermove', onHeadMove);
      head.removeEventListener('pointerup', onHeadUp);
      head.removeEventListener('pointercancel', onHeadUp);
      el.removeEventListener('click', onClick);
      el.remove();
    },
  };
}
