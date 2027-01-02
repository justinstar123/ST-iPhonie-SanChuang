// 融合生图小浮窗（二创 v4.9.75）：
// 外壳用小手机集成体系的蓝主题可拖动小窗，内容与排版沿用三创「划线生图」小窗——
// 顶部「划线生图  N 张  ×」，每行只有「状态圆点/小转圈 + 第 N 张 · 阶段」，不显示原文/描述，不放多余按钮。
// 生图任务出现时自动弹出，完成后自动收起；右上角 × 只收起提醒（后台继续生成，不取消扣费任务）。

const POS_KEY = 'sttts-draw-win-pos';
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function loadPos() {
  try { return JSON.parse(sessionStorage.getItem(POS_KEY) || 'null'); } catch { return null; }
}
function savePos(p) {
  try { sessionStorage.setItem(POS_KEY, JSON.stringify(p)); } catch { /* 存不了就算了 */ }
}

const SQ_STAGE_CN = { queued: '准备中', tagging: 'tag生成中…', waiting: '等画图', drawing: '画图中', done: '已完成', error: '失败' };
const ACTIVE_STAGES = ['queued', 'tagging', 'waiting', 'drawing'];

/** 找到柏宝绘 R3 影子树（宿主平时在酒馆主页面，偶尔被临时借进小手机 iframe，也兜底找一下）。 */
function getR3Shadow(doc) {
  try {
    const sr = doc.getElementById('bbi-app-host')?.shadowRoot;
    if (sr) return sr;
  } catch { /* 忽略 */ }
  try {
    const topDoc = doc.defaultView?.top?.document;
    const sr = topDoc?.getElementById('bbi-app-host')?.shadowRoot;
    if (sr) return sr;
  } catch { /* 跨域忽略 */ }
  try {
    const sr = doc.querySelector('#sttts-panel iframe')?.contentDocument?.getElementById('bbi-app-host')?.shadowRoot;
    if (sr) return sr;
  } catch { /* 忽略 */ }
  return null;
}

/** 让上面那个白色三创小窗只留 DOM 不显示（Vue 照常更新里面每一行阶段，融合小窗从这里读实时阶段）。 */
function ensureSqDomOnly(sr) {
  try {
    if (!sr || sr.querySelector('style#st-iphonie-merge-sq')) return;
    const st = (sr.ownerDocument || document).createElement('style');
    st.id = 'st-iphonie-merge-sq';
    st.textContent = '.bbi-sq-wrap{display:none!important}';
    sr.append(st);
  } catch { /* 忽略 */ }
}

/** 只从 DOM 读「编号 + 阶段」，绝不读 title 属性（里面含划线原文，用户不要看）。 */
function readSqTasks(doc) {
  const out = [];
  try {
    const sr = getR3Shadow(doc);
    const wrap = sr?.querySelector('.bbi-sq-wrap');
    if (!wrap) return out;
    let idx = 0;
    for (const li of wrap.querySelectorAll('.bbi-sq-item')) {
      idx += 1;
      const cm = String(li.className || '').match(/\bis-([a-z]+)\b/);
      const stage = cm ? cm[1] : '';
      const labelRaw = (li.querySelector('.bbi-sq-label')?.textContent || li.textContent || '').trim();
      const m = /第(\d+)张/.exec(labelRaw);
      const no = m ? Number(m[1]) : idx;
      const active = ACTIVE_STAGES.includes(stage) || (!stage && !/已完成|失败/.test(labelRaw));
      const stText = SQ_STAGE_CN[stage] || (active ? '处理中' : '');
      out.push({ no, stage: stage || 'queued', text: `第${no}张 · ${stText}`, active });
    }
  } catch { /* 忽略 */ }
  return out;
}

/** 安全触发柏宝绘原生抽屉展开/收起（非划线任务且用户手动开小窗时读原生阶段用）。 */
function toggleNativeDrawer(doc, sr) {
  try {
    sr = sr || getR3Shadow(doc);
    const trig = sr?.querySelector('.bbi-qbar-trigger');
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

function readDrawerStages(doc, sr) {
  const out = [];
  try {
    const drawer = (sr || getR3Shadow(doc))?.querySelector('.bbi-qbar-drawer');
    if (!drawer) return out;
    for (const li of drawer.querySelectorAll('.bbi-qbar-item')) {
      const sub = (li.querySelector('.bbi-qbar-item-sub')?.textContent || '').replace(/排队/g, '准备').trim();
      const name = (li.querySelector('.bbi-qbar-item-name')?.textContent || '').replace(/\s+/g, ' ').trim();
      if (sub) out.push({ stage: /绘制|请求|进行/.test(sub) ? 'drawing' : 'queued', text: name ? `${name} · ${sub}` : sub });
    }
  } catch { /* 忽略 */ }
  return out;
}

export function createDrawFloat({ doc, openPhone, anchorRect }) {
  const win = doc.defaultView || window;
  let open = false, autoOpened = false, manualClosed = false, disposed = false;
  let reading = false, weOpenedDrawer = false, lastReadAt = 0, posTimer = 0;
  let r3Rows = [], lastDraw = { busy: false, text: '生图空闲' };
  let lastRowsSig = '', lastTitle = '', lastCount = '';

  const el = doc.createElement('div');
  el.id = 'sttts-draw-win';
  el.hidden = true;
  el.setAttribute('role', 'status');
  el.setAttribute('aria-label', '生图状态提醒');
  el.innerHTML = `
    <div class="dw-head" data-dw-drag>
      <span class="dw-title" data-dw-title>划线生图</span>
      <span class="dw-count" data-dw-count hidden></span>
      <button type="button" class="dw-x" data-dw-act="close" aria-label="收起提醒（后台继续生成）" title="收起提醒（后台继续生成）">×</button>
    </div>
    <ul class="dw-list" data-dw-list></ul>`;
  (doc.documentElement || doc.body)?.append(el);

  const titleEl = el.querySelector('[data-dw-title]');
  const countEl = el.querySelector('[data-dw-count]');
  const listEl = el.querySelector('[data-dw-list]');

  // 原生抽屉浮条在融合小窗打开时先隐去，避免重复；收起融合小窗就恢复
  let hideStyle = null;
  function applyNativeHide(on) {
    try {
      const sr = getR3Shadow(doc);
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

  function placeDefault(isAuto = false) {
    const vw = doc.documentElement.clientWidth || win.innerWidth;
    const vh = win.visualViewport?.height || win.innerHeight;
    const saved = loadPos();
    const w = el.offsetWidth || 176;
    let x, y;
    if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
      x = saved.x; y = saved.y;
    } else {
      // 默认放在上面那个小窗原来的位置（右上角），手动从面板点开且传了锚点时也优先放右上角附近，不挡中间正文
      x = vw - w - 14;
      y = 108;
      if (!isAuto && anchorRect && Number.isFinite(anchorRect.y) && anchorRect.y > vh * 0.5) {
        // 面板在下半屏时也不用它，统一放右上角，保持跟三创原小窗一样的位置习惯
        x = vw - w - 14; y = 108;
      }
    }
    x = clamp(x, 8, Math.max(8, vw - w - 8));
    y = clamp(y, 8, Math.max(8, vh - 60));
    el.style.left = Math.round(x) + 'px';
    el.style.top = Math.round(y) + 'px';
  }

  // 标题栏拖动（不碰 × 按钮）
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
    const ny = clamp(drag.ly + (e.clientY - drag.sy), 4, Math.max(4, vh - 50));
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

  const STATE_CN = { waiting: '准备中', spacing: '准备中', remote: '等待出图', busy: '限流重试', running: '绘制中' };

  /** 原地更新列表行：节点不重建，小转圈动画才不会每 800ms 被打断重来。 */
  function renderRows(rows) {
    while (listEl.children.length > rows.length) listEl.removeChild(listEl.lastChild);
    while (listEl.children.length < rows.length) {
      const li = doc.createElement('li');
      li.innerHTML = '<span class="dw-dot" aria-hidden="true"></span><span class="dw-i-label"></span>';
      listEl.appendChild(li);
    }
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const li = listEl.children[i];
      const cls = `dw-item is-${r.stage || 'queued'}`;
      if (li.className !== cls) li.className = cls;
      const lab = li.querySelector('.dw-i-label');
      if (lab && lab.textContent !== r.text) lab.textContent = r.text;
    }
  }

  function refreshNativeRows(force = false) {
    if (disposed || reading || sqItemsNow.length) return;
    const d = lastDraw || {};
    const sr = getR3Shadow(doc);
    const drawerOpen = !!sr?.querySelector('.bbi-qbar-drawer');
    if (drawerOpen) {
      if (!reading) { r3Rows = readDrawerStages(doc, sr); lastReadAt = Date.now(); }
      return;
    }
    if (!d?.qbarBusy && !force) { r3Rows = []; return; }
    if (!force && Date.now() - lastReadAt < 2400) return;
    reading = true;
    lastReadAt = Date.now();
    const ok = toggleNativeDrawer(doc, sr);
    if (!ok) { reading = false; return; }
    setTimeout(() => {
      if (disposed) return;
      r3Rows = readDrawerStages(doc, sr);
      const nowOpen = !!sr?.querySelector('.bbi-qbar-drawer');
      if (nowOpen) {
        weOpenedDrawer = true;
        toggleNativeDrawer(doc, sr);
        setTimeout(() => { weOpenedDrawer = false; reading = false; }, 90);
      } else {
        reading = false;
      }
    }, 170);
  }

  let sqItemsNow = [];
  function render() {
    const d = lastDraw || {};
    const rows = [];
    let title = '生图状态';
    let count = '';
    if (sqItemsNow.length) {
      title = '划线生图';
      const activeN = sqItemsNow.filter(it => it.active).length;
      count = activeN > 0 ? `${activeN} 张` : '';
      for (const it of sqItemsNow.slice(0, 20)) rows.push({ stage: it.stage, text: it.text });
    } else {
      for (const j of (d.phoneJobs || [])) rows.push({ stage: j.state === 'running' ? 'drawing' : 'queued', text: STATE_CN[j.state] || '生图中' });
      for (const it of r3Rows) rows.push(it);
      if (!rows.length) {
        if (d.busy) rows.push({ stage: 'drawing', text: d.stateLabel && d.stateLabel !== '空闲' ? d.stateLabel : '画图中' });
        else rows.push({ stage: 'idle', text: '当前没有生图任务' });
      }
    }

    if (title !== lastTitle) { titleEl.textContent = title; lastTitle = title; }
    if (count !== lastCount) {
      countEl.hidden = !count;
      countEl.textContent = count;
      lastCount = count;
    }
    const sig = rows.map(r => `${r.stage}:${r.text}`).join('|');
    if (sig !== lastRowsSig) { renderRows(rows); lastRowsSig = sig; }
  }

  function startTimer() {
    clearInterval(posTimer);
    posTimer = setInterval(() => {
      if (!open || disposed || reading || weOpenedDrawer) return;
      sqItemsNow = readSqTasks(doc);
      refreshNativeRows();
      render();
    }, 1200);
  }

  function update(draw) {
    if (disposed) return;
    lastDraw = draw || lastDraw;
    const sr = getR3Shadow(doc);
    ensureSqDomOnly(sr);
    sqItemsNow = readSqTasks(doc);
    const hasWork = sqItemsNow.length > 0 || !!lastDraw?.busy || (lastDraw?.phoneJobs?.length > 0);
    if (!hasWork) manualClosed = false;

    if (hasWork && !open && !manualClosed) {
      // 有新任务：自动弹出简单阶段提醒
      open = true;
      autoOpened = true;
      el.hidden = false;
      el.dataset.theme = doc.querySelector('#sttts-float-pop')?.dataset.theme || el.dataset.theme || 'light';
      placeDefault(true);
      applyNativeHide(true);
      lastReadAt = 0;
      render();
      startTimer();
      return;
    }
    if (!hasWork && open && autoOpened) {
      // 全部收尾完成：自动收起提醒
      closeInternal(true);
      return;
    }
    if (!open) return;
    el.dataset.theme = doc.querySelector('#sttts-float-pop')?.dataset.theme || el.dataset.theme || 'light';
    refreshNativeRows();
    render();
  }

  const onClick = e => {
    const b = e.target.closest('[data-dw-act]');
    if (!b) return;
    e.preventDefault();
    e.stopPropagation();
    if (b.dataset.dwAct === 'close') closeInternal(false);
  };
  el.addEventListener('click', onClick);

  function show(anchor) {
    if (disposed) return false;
    manualClosed = false;
    autoOpened = false;
    open = true;
    el.hidden = false;
    el.dataset.theme = doc.querySelector('#sttts-float-pop')?.dataset.theme || 'light';
    if (anchor) anchorRect = anchor;
    placeDefault(false);
    applyNativeHide(true);
    sqItemsNow = readSqTasks(doc);
    lastReadAt = 0;
    render();
    startTimer();
    return true;
  }

  function closeInternal(fromAuto) {
    if (!open) return;
    open = false;
    el.hidden = true;
    clearInterval(posTimer);
    posTimer = 0;
    if (!fromAuto) {
      manualClosed = true;
      autoOpened = false;
    } else {
      autoOpened = false;
    }
    // 如果还有抽屉是我们打开且还开着的，顺手收干净
    if (weOpenedDrawer) {
      try {
        const sr = getR3Shadow(doc);
        if (sr?.querySelector('.bbi-qbar-drawer')) toggleNativeDrawer(doc, sr);
      } catch { /* 忽略 */ }
      weOpenedDrawer = false;
    }
    applyNativeHide(false);
  }

  function close() { closeInternal(false); }
  function toggle(anchor) { if (open) { close(); return false; } return show(anchor); }

  return {
    get isOpen() { return open; },
    show, close, toggle, update,
    dispose() {
      closeInternal(false);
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
