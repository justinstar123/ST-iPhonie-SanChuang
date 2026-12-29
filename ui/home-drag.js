// 二创：桌面图标与 Dock 栏长按拖动排序（支持跨页、支持桌面 ↔ 底栏互拖）。
// 桌面结构：.home-pages > .home-page* > .apps-grid > .app-icon[data-app]；底栏：.phone-dock > .app-icon[data-app]。
// 做法：按住图标不动约 0.4 秒 → 进入拖动：原地留一个淡色占位（就是原图标自己），一个影子跟着手指走；
//       路过别的图标时占位插到它旁边（其它图标滑过去让位）；拖到 Dock 栏区域插进 Dock（最多 MAX_DOCK 个），
//       从 Dock 拖回桌面网格就移回对应页；松手后按桌面与底栏当前 DOM 顺序回调 onDrop({pages, dock, dockFull}) 保存。
// deps: {pagesEl, dockEl, homeEl, mount, win, doc, signal, onDrop({pages, dock, dockFull}), onError(error)}
import {nudge} from './carry.js';

const HOLD = 420;        // 长按多久进入拖动（毫秒）
const MOVE_CANCEL = 8;   // 长按前手指移动超过这么多，就当滑页 / 点击，不进入拖动
const EDGE_ZONE = 34;    // 手指离屏幕左右边缘多近算「靠边」
const EDGE_HOLD = 480;   // 靠边停多久翻一页
export const MAX_DOCK = 5; // Dock 栏最多图标数（再多会挤成一团）

export function installHomeDrag({pagesEl, dockEl = null, homeEl = null, mount, win, doc, signal, onDrop, onError}) {
  const host = homeEl || pagesEl;
  let press = null, drag = null, swallowUntil = 0;
  const now = () => Date.now();
  const iconsOf = grid => (grid ? [...grid.children].filter(el => el.classList.contains('app-icon') && el.dataset.app) : []);
  const pageOf = el => el?.closest?.('.home-page') || null;
  const pageWidth = () => pagesEl.clientWidth || 1;
  const nextIcon = el => { let n = el.nextElementSibling; while (n && !n.classList?.contains('app-icon')) n = n.nextElementSibling; return n || null; };

  /** 指针（视口坐标）落在哪一页的桌面网格上；不在桌面页（比如漂到 dock 上、或今天页上）返回 null。 */
  function pageAt(x, y) {
    const r = pagesEl.getBoundingClientRect();
    if (y < r.top || y > r.bottom) return null;
    const n = pagesEl.children.length;
    if (!n) return null;
    const i = Math.max(0, Math.min(n - 1, Math.floor((pagesEl.scrollLeft + (x - r.left)) / pageWidth())));
    const child = pagesEl.children[i];
    return child?.classList?.contains('home-page') ? child : null;
  }

  /** 当前视野里的桌面页（从 Dock 起拖的图标没有所在页，用这个兜底；按水平可见重叠最多算，不受「今天」页占位影响）。 */
  function visiblePage() {
    const pages = [...pagesEl.children].filter(el => el.classList?.contains('home-page'));
    if (!pages.length) return null;
    const r = pagesEl.getBoundingClientRect();
    let best = pages[0], bestOverlap = -Infinity;
    for (const p of pages) {
      const pr = p.getBoundingClientRect();
      const ov = Math.min(pr.right, r.right) - Math.max(pr.left, r.left);
      if (ov > bestOverlap) { bestOverlap = ov; best = p; }
    }
    return best;
  }

  /** 指针是否落在 Dock 栏附近（上下留一点余量方便对准，又不会碰到网格最后一排——网格底部有 --home-foot 留白）。 */
  function inDockZone(x, y) {
    if (!dockEl || dockEl.hidden) return false;
    const r = dockEl.getBoundingClientRect();
    return y >= r.top - 18 && y <= r.bottom + 12 && x >= r.left - 10 && x <= r.right + 10;
  }

  /** FLIP：记下桌面网格与 Dock 里每个图标原来的位置，动完以后让它从原位置滑到新位置。 */
  function snapshot() {
    const map = new Map();
    for (const el of pagesEl.querySelectorAll('.home-page .apps-grid .app-icon')) map.set(el, el.getBoundingClientRect());
    if (dockEl) for (const el of iconsOf(dockEl)) map.set(el, el.getBoundingClientRect());
    return map;
  }
  function settle(before, skip = null) {
    for (const [el, r] of before) {
      if (el === skip || !el.isConnected) continue;
      const n = el.getBoundingClientRect(), dx = r.left - n.left, dy = r.top - n.top;
      if (dx || dy) nudge(win, el, [{transform: `translate(${dx}px,${dy}px)`}, {transform: 'none'}], {duration: 240, easing: 'soft'});
    }
  }

  function cancelPress() {
    if (!press) return;
    win.clearTimeout(press.timer);
    press = null;
  }

  function moveGhost(x, y) {
    drag.ghost.style.transform = `translate3d(${Math.round(x - drag.grabX)}px,${Math.round(y - drag.grabY)}px,0) scale(1.07)`;
  }

  function begin() {
    const p = press;
    press = null;
    if (!p) return;
    const icon = p.icon, r = icon.getBoundingClientRect();
    if (!r.width) return;
    const ghost = icon.cloneNode(true);
    ghost.classList.add('home-drag-ghost');
    ghost.removeAttribute('aria-label');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.style.width = `${r.width}px`;
    ghost.style.height = `${r.height}px`;
    doc.body.append(ghost);
    icon.classList.add('home-drag-origin');
    pagesEl.setAttribute('data-reordering', '');
    dockEl?.setAttribute('data-reordering', '');
    drag = {
      icon, ghost, id: p.id, x: p.x, y: p.y,
      grabX: p.x - r.left, grabY: p.y - r.top,
      edgeDir: 0, edgeTimer: 0, snap: pagesEl.style.scrollSnapType, dockFull: false,
    };
    pagesEl.style.scrollSnapType = 'none';
    try { win.getSelection?.()?.removeAllRanges?.(); } catch { /* no selection here */ }
    moveGhost(drag.x, drag.y);
    try { win.navigator?.vibrate?.(8); } catch { /* 桌面浏览器没有振动 */ }
  }

  /** 把占位图标挪到指针所在的位置（Dock 里按左右就近插；网格里就近的图标旁边，落在最后一排下面算末尾）。 */
  function place(x, y) {
    if (!drag) return;
    if (inDockZone(x, y)) {
      placeIntoDock(x);
      return;
    }
    if (dockEl) delete dockEl.dataset.drop;
    const page = pageAt(x, y) || (y > pagesEl.getBoundingClientRect().top ? visiblePage() : null);
    const grid = page?.querySelector('.apps-grid');
    if (!grid) return;
    const items = iconsOf(grid).filter(el => el !== drag.icon);
    let ref = null;
    if (items.length) {
      const rects = items.map(el => el.getBoundingClientRect());
      let best = 0, bestD = Infinity, hitX = 0;
      for (let i = 0; i < rects.length; i++) {
        const r = rects[i], cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        const d = (x - cx) ** 2 + (y - cy) ** 2;
        if (d < bestD) { bestD = d; best = i; hitX = cx; }
      }
      const maxBottom = Math.max(...rects.map(r => r.bottom));
      const idx = y > maxBottom ? items.length : best + (x > hitX ? 1 : 0);
      ref = items[idx] || null;
    }
    if (drag.icon.parentElement === grid && nextIcon(drag.icon) === ref) return;
    const before = snapshot();
    grid.insertBefore(drag.icon, ref);
    settle(before, drag.icon);
  }

  /** 往 Dock 里插（x 横坐标决定插到哪个图标前面）；满了且图标本来不在 Dock 里则不插进去、标记 dockFull。 */
  function placeIntoDock(x) {
    if (!dockEl) return;
    const inDockAlready = drag.icon.parentElement === dockEl;
    const items = iconsOf(dockEl).filter(el => el !== drag.icon);
    if (!inDockAlready && items.length >= MAX_DOCK) {
      drag.dockFull = true;
      dockEl.dataset.drop = 'full';
      return;
    }
    drag.dockFull = false;
    dockEl.dataset.drop = 'yes';
    const rects = items.map(el => el.getBoundingClientRect());
    let idx = rects.findIndex(r => x < r.left + r.width / 2);
    if (idx < 0) idx = items.length;
    const ref = items[idx] || null;
    if (drag.icon.parentElement === dockEl && nextIcon(drag.icon) === ref) return;
    const before = snapshot();
    dockEl.insertBefore(drag.icon, ref);
    settle(before, drag.icon);
  }

  /** 翻一页（dir -1 上一页 / +1 下一页）；翻不动（已到头、或旁边是今天页）返回 false。 */
  function turn(dir) {
    const page = pageOf(drag.icon) || visiblePage();
    if (!page) return false;
    let sib = dir < 0 ? page.previousElementSibling : page.nextElementSibling;
    while (sib && !sib.classList.contains('home-page')) sib = dir < 0 ? sib.previousElementSibling : sib.nextElementSibling;
    if (!sib) return false;
    pagesEl.scrollLeft = [...pagesEl.children].indexOf(sib) * pageWidth();
    place(drag.x, drag.y);
    return true;
  }

  /** 靠边停住时：到时间就翻一页；还按在边上就继续等下一秒。 */
  function edge(x) {
    if (!drag) return;
    const r = pagesEl.getBoundingClientRect();
    const dir = x <= r.left + EDGE_ZONE ? -1 : x >= r.right - EDGE_ZONE ? 1 : 0;
    if (dir === drag.edgeDir) return;
    drag.edgeDir = dir;
    win.clearTimeout(drag.edgeTimer);
    drag.edgeTimer = 0;
    if (!dir) return;
    const arm = () => {
      if (!drag || drag.edgeDir !== dir) return;
      drag.edgeTimer = win.setTimeout(() => {
        drag.edgeTimer = 0;
        if (!drag || drag.edgeDir !== dir) return;
        if (turn(dir)) arm();
      }, EDGE_HOLD);
    };
    arm();
  }

  function cleanupDom(d) {
    pagesEl.removeAttribute('data-reordering');
    pagesEl.style.scrollSnapType = d?.snap || '';
    dockEl?.removeAttribute('data-reordering');
    if (dockEl) delete dockEl.dataset.drop;
    d?.icon?.classList?.remove('home-drag-origin');
    d?.ghost?.remove();
  }

  function finish() {
    const d = drag;
    if (!d) return;
    drag = null;
    win.clearTimeout(d.edgeTimer);
    swallowUntil = now() + 450;
    cleanupDom(d);
    const pages = [...pagesEl.querySelectorAll('.home-page')].map(page => iconsOf(page.querySelector('.apps-grid')).map(el => el.dataset.app));
    const dock = dockEl ? iconsOf(dockEl).map(el => el.dataset.app).slice(0, MAX_DOCK) : [];
    try {
      const result = onDrop?.({pages, dock, dockFull: !!d.dockFull});
      if (result?.catch) result.catch(error => onError?.(error));
    } catch (error) { onError?.(error); }
  }

  host.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (press || drag) return;
    const icon = e.target.closest('.home-page .apps-grid .app-icon[data-app], .phone-dock .app-icon[data-app]');
    if (!icon || !host.contains(icon)) return;
    press = {icon, id: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, timer: 0};
    press.timer = win.setTimeout(begin, HOLD);
  }, {signal});

  win.addEventListener('pointermove', e => {
    if (press && e.pointerId === press.id) {
      press.x = e.clientX; press.y = e.clientY;
      if (Math.hypot(e.clientX - press.x0, e.clientY - press.y0) > MOVE_CANCEL) cancelPress();
      return;
    }
    if (!drag || e.pointerId !== drag.id) return;
    e.preventDefault?.();
    drag.x = e.clientX; drag.y = e.clientY;
    moveGhost(drag.x, drag.y);
    place(drag.x, drag.y);
    edge(drag.x);
  }, {signal, passive: false});

  const end = e => {
    if (press && (!e || e.pointerId === press.id)) cancelPress();
    if (!drag || (e && e.pointerId !== drag.id)) return;
    finish();
  };
  win.addEventListener('pointerup', end, {signal});
  win.addEventListener('pointercancel', end, {signal});
  win.addEventListener('blur', () => { cancelPress(); finish(); }, {signal});

  // 拖动中：不让页面跟着手指滚、不选中文字、不弹长按菜单；拖完那一下的 click 也不打开 App。
  win.addEventListener('touchmove', e => { if (drag) e.preventDefault(); }, {signal, passive: false});
  mount.addEventListener('click', e => {
    if (now() < swallowUntil) { e.stopPropagation(); e.preventDefault(); }
  }, {signal, capture: true});
  host.addEventListener('contextmenu', e => { if (drag || press) e.preventDefault(); }, {signal});
  win.addEventListener('selectstart', e => { if (drag) e.preventDefault(); }, {signal, capture: true});
  win.addEventListener('dragstart', e => { if (drag) e.preventDefault(); }, {signal, capture: true});
  signal?.addEventListener('abort', () => {
    cancelPress();
    if (drag) { win.clearTimeout(drag.edgeTimer); cleanupDom(drag); drag = null; }
  }, {once: true});
}
