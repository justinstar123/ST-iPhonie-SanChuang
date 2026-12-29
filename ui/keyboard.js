/** 软键盘让位（二创）
 *
 *  手机上在小手机里点输入框时，弹出的键盘会把底部挡住（故事神谕的输入框、聊天输入条等都一样）。
 *  多数手机浏览器弹键盘时会把「可视区」变小，酒馆里的面板会跟着收（index.js 的 panelBounds）；
 *  但有些内置浏览器（尤其 iOS 的 App 内置网页）的键盘是直接盖在页面上的，可视区一点都不变，
 *  页面还以为自己很高，输入框就被埋在键盘底下。
 *
 *  这里在小手机 iframe 里直接量：本页底边比宿主的可视区底边低多少，就是被键盘盖住的多少；
 *  宿主什么也不报时（打字中、全屏手机），先按屏幕高度留一块当作键盘。
 *  量到的数值写进根上的 --stt-kb，样式里把手机外壳底部裁掉这么多，输入框就露在键盘上方。
 */
export function installKeyboardRoom(win, signal) {
  const doc = win.document, root = doc.documentElement;
  let host = null;
  try { host = win.parent && win.parent !== win ? win.parent : null; } catch { host = null; }
  const touch = !!(win.matchMedia?.('(pointer: coarse)').matches || (win.navigator?.maxTouchPoints || 0) > 0);

  let editing = false, base = 0, last = -1, frame = 0, timers = [];

  const editable = el => !!(el && (el.isContentEditable || el.tagName === 'TEXTAREA'
    || (el.tagName === 'INPUT' && /^(text|search|url|email|password|tel|number)$/.test(el.type || 'text'))));

  /** 宿主（酒馆页面）是页面坐标里的可视高度；没有宿主（单独打开）就用自己。 */
  function hostMetrics() {
    const w = host || win;
    const layout = w.innerHeight || 0, vv = w.visualViewport;
    return {layout, visible: vv && vv.height > 0 ? vv.height : layout, top: vv ? (vv.offsetTop || 0) : 0};
  }

  /** 没在打字时的宿主高度 = 没有键盘时的基准；打字期间只往上记（防止键盘弹出瞬间把基准改小）。 */
  function noteBase() {
    const layout = hostMetrics().layout;
    if (!layout) return;
    if (!editing || !base || layout > base) base = layout;
  }

  /** 小手机这个框的下沿，比宿主当前能看见的底边低多少 = 被键盘盖住的高度。 */
  function covered() {
    try {
      const fe = win.frameElement;
      if (!fe || !host) return 0;
      const r = fe.getBoundingClientRect(), m = hostMetrics();
      return Math.max(0, Math.round(r.bottom - (m.top + m.visible)));
    } catch { return 0; }
  }

  function measure() {
    if (!editing) return 0;
    const m = hostMetrics(), own = win.innerHeight || 0;
    let kb = covered();
    if (kb < 30) {
      const reported = base ? Math.max(base - m.visible, base - m.layout) : 0;
      if (reported > 60) {
        kb = 0; // 浏览器 / 宿主已经自己收好了（整页或面板缩了），不用再让
      } else if (touch && !root.hasAttribute('data-floating') && (win.innerWidth || 0) <= 560) {
        // 可视区完全没变、键盘是盖上去的：按手机常见键盘高度先留出来（全屏手机才这样，平板/浮窗不动）
        kb = Math.round(Math.min(470, Math.max(280, m.layout * 0.5)));
      }
    }
    return Math.max(0, Math.min(kb, Math.round(own * 0.62)));
  }

  function sync() {
    frame = 0;
    noteBase();
    const kb = measure();
    if (kb === last) return;
    last = kb;
    if (kb >= 30) {
      root.style.setProperty('--stt-kb', kb + 'px');
      root.setAttribute('data-kb', 'true');
    } else {
      root.style.removeProperty('--stt-kb');
      root.removeAttribute('data-kb');
    }
  }

  function schedule() {
    if (!frame) frame = win.requestAnimationFrame(sync);
  }

  /** 键盘弹出 / 收起有动画，尺寸要过一会儿才稳：分几次再量。 */
  function burst() {
    for (const id of timers) win.clearTimeout(id);
    timers = [0, 150, 380, 720].map(ms => win.setTimeout(sync, ms));
  }

  doc.addEventListener('focusin', e => {
    if (!editable(e.target)) return;
    editing = true;
    burst();
  }, {signal, capture: true});

  doc.addEventListener('focusout', e => {
    if (!editable(e.target)) return;
    win.setTimeout(() => {
      if (editable(doc.activeElement)) return;
      editing = false;
      for (const id of timers) win.clearTimeout(id);
      timers = [];
      schedule();
    }, 60);
  }, {signal, capture: true});

  win.addEventListener('resize', () => { noteBase(); schedule(); }, {signal, passive: true});
  win.addEventListener('orientationchange', () => {
    editing = editable(doc.activeElement);
    if (!editing) base = 0;
    burst();
  }, {signal});
  const own = win.visualViewport;
  own?.addEventListener('resize', schedule, {signal, passive: true});
  own?.addEventListener('scroll', schedule, {signal, passive: true});

  if (host) {
    const onHost = () => { noteBase(); schedule(); };
    host.addEventListener('resize', onHost);
    host.addEventListener('orientationchange', onHost);
    const hv = host.visualViewport;
    hv?.addEventListener('resize', onHost, {passive: true});
    hv?.addEventListener('scroll', onHost, {passive: true});
    signal.addEventListener('abort', () => {
      host.removeEventListener('resize', onHost);
      host.removeEventListener('orientationchange', onHost);
      hv?.removeEventListener('resize', onHost);
      hv?.removeEventListener('scroll', onHost);
    }, {once: true});
  }

  editing = editable(doc.activeElement);
  noteBase();
  if (editing) burst();
}
