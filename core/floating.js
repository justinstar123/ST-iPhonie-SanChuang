// ST-iPhonie floating entry（v4.9.11 起精简为纯三灯指示列）：
// 原来的小手机圆球 / 细竖条悬浮窗按用户要求撤掉（和状态灯列重叠、已无必要），屏幕上只保留三颗竖排指示灯胶囊。
// 保留原有对外接口（update / cover / setMode / animate / applyTheme / closeStatusCard / destroy），方便 index.js 无感调用。
import {createLauncherStatus} from './launcher-status.js?v=4.9.72';

const STYLE_ID = 'sttts-floating-style';
const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));

function ensureStyle() {
  const href = new URL('../floating.css?v=4.9.15', import.meta.url).href;
  const exist = document.getElementById(STYLE_ID);
  if (exist) {
    if (exist.getAttribute('href') !== href) exist.setAttribute('href', href);
    return;
  }
  const link = document.createElement('link');
  link.id = STYLE_ID;
  link.rel = 'stylesheet';
  link.href = href;
  document.head.append(link);
}

export function phoneScreen() {
  const m = query => !!globalThis.matchMedia?.(query)?.matches;
  const touch = m('(pointer: coarse)') || m('(any-pointer: coarse)') || globalThis.navigator?.maxTouchPoints > 0;
  return touch && m('(max-width: 540px), (max-height: 540px)') || m('(max-width: 360px)');
}

export class FloatingPlayer {
  constructor({openSettings, prepare, position, savePosition, levels, loudness, theme, motion, status}) {
    Object.assign(this, {openSettings, prepare, savePosition, levels, loudness, theme, motion});
    this.side = position?.side === 'left' ? 'left' : 'right';
    this.y = Number.isFinite(position?.y) ? clamp(position.y) : .58;
    this.phase = 'idle';
    this.mode = 'docked';
    this.covered = false;
    ensureStyle();

    this.root = document.createElement('div');
    this.root.id = 'sttts-floating';
    this.root.setAttribute('role', 'group');
    this.root.setAttribute('aria-label', '小手机状态灯');
    this.root.innerHTML = `<div class="float" data-side="${this.side}" data-mode="docked" data-phase="idle" data-engine="fish" data-form="dots"><span class="float-dots" data-empty="false" aria-label="三颗状态指示灯：单击开快捷面板，双击打开小手机，按住可上下拖动"><button type="button" class="fdot fbeat" data-fdot="beat" data-state="none" aria-label="故事神谕推进状态，点看详情"><span class="fn"></span></button><button type="button" class="fdot fgen" data-fdot="gen" data-state="idle" aria-label="探针正文生成状态，点看详情"></button><button type="button" class="fdot fdraw" data-fdot="draw" data-busy="0" aria-label="生图状态，点看详情"></button></span></div>`;
    (document.documentElement || document.body).append(this.root); // 挂 html 根节点下，跳出 body 的 transform/层叠限制
    this.box = this.root.querySelector('.float');
    this.dots = this.root.querySelector('.float-dots');
    this.orb = this.dots; // 兼容外部只读矩形的位置引用

    this.abort = new AbortController();
    const opts = {signal: this.abort.signal};
    this.colorScheme = matchMedia('(prefers-color-scheme: dark)');
    this.colorScheme.addEventListener('change', () => this.applyTheme(), opts);
    window.addEventListener('resize', () => this.place(), opts);
    window.visualViewport?.addEventListener('resize', () => this.place(), opts);
    try { this._ro = new ResizeObserver(() => this.place()); this._ro.observe(document.documentElement); } catch { /* 忽略 */ }

    // 三灯列本身支持按住拖动：拖松手后吸附到较近一侧的屏幕边缘并记住位置；轻点不触发拖动，照常弹二级卡片。
    const d = this.dots;
    d.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      const r = d.getBoundingClientRect();
      this._pd = {id: e.pointerId, sx: e.clientX, sy: e.clientY, left: r.left, top: r.top, w: r.width || 11, h: r.height || 39, moved: false};
      window.addEventListener('pointermove', this._onPM = ev => this._dragMove(ev), opts);
      window.addEventListener('pointerup', this._onPU = ev => this._dragEnd(ev), opts);
      window.addEventListener('pointercancel', this._onPU, opts);
    }, opts);

    // 外部停靠脚本直接把点击转发到 #sttts-floating 根节点时，视为想打开小手机
    this.root.addEventListener('click', e => { if (e.target === this.root) { this.closeStatusCard(); this.openSettings?.(); } }, opts);

    this.statusCtl = status ? createLauncherStatus(this, status) : null;
    this.applyTheme();
    this.place();
    this._placeTimer = setInterval(() => this.place(), 1500); // 视口/滚动条/软键盘布局微调后自动贴回边缘
  }

  measure() {
    this.vw = document.documentElement.clientWidth || innerWidth;
    this.vh = window.visualViewport?.height || innerHeight;
  }
  width() { this.measure(); return this.vw; }
  height() { this.measure(); return this.vh; }

  applyTheme() {
    const theme = this.theme?.();
    const dark = theme === 'dark' || theme === 'system' && this.colorScheme.matches;
    this.box.dataset.theme = dark ? 'dark' : 'light';
    if (this.dots) this.dots.dataset.theme = this.box.dataset.theme;
  }

  place() {
    if (!this.dots || this.dead || this._pd?.moved) return;
    const vw = this.width(), vh = this.height();
    const dw = this.dots.offsetWidth || 11, dh = this.dots.offsetHeight || 39;
    const top = Math.round(clamp(24 + this.y * Math.max(0, vh - 136), 10, Math.max(10, vh - dh - 10)));
    const left = Math.round(this.side === 'right' ? vw - dw : 0);
    this.box.dataset.side = this.side;
    if (this._lastLeft !== left) { this._lastLeft = left; this.dots.style.left = left + 'px'; }
    if (this._lastTop !== top) { this._lastTop = top; this.dots.style.top = top + 'px'; }
  }

  _dragMove(ev) {
    const g = this._pd;
    if (!g || ev.pointerId !== g.id) return;
    const dx = ev.clientX - g.sx, dy = ev.clientY - g.sy;
    if (!g.moved && Math.hypot(dx, dy) < 8) return;
    if (!g.moved) {
      g.moved = true;
      this.dots.style.transition = 'none';
      this.dots.classList.add('is-dragging');
    }
    const vw = this.width(), vh = this.height();
    const left = clamp(g.left + dx, 0, Math.max(0, vw - g.w));
    const top = clamp(g.top + dy, 8, Math.max(8, vh - g.h - 8));
    this._lastLeft = Math.round(left); this._lastTop = Math.round(top);
    this.dots.style.left = Math.round(left) + 'px';
    this.dots.style.top = Math.round(top) + 'px';
    this._dragPos = {left, top};
    this.statusCtl?.positionCard?.();
  }

  _dragEnd(ev) {
    const g = this._pd;
    if (!g || ev.pointerId !== g.id) return;
    window.removeEventListener('pointermove', this._onPM);
    window.removeEventListener('pointerup', this._onPU);
    window.removeEventListener('pointercancel', this._onPU);
    this._onPM = this._onPU = null;
    this._pd = null;
    this.dots.style.transition = '';
    this.dots.classList.remove('is-dragging');
    if (g.moved) {
      // 只吞掉松手紧跟着的那一次 click（不设置时间死窗，拖完马上点另一盏灯也能正常响应）
      this.swallowClick = true;
      clearTimeout(this._swallowT);
      this._swallowT = setTimeout(() => { this.swallowClick = false; }, 200);
      const vw = this.width(), vh = this.height(), pos = this._dragPos || {left: g.left, top: g.top};
      this.side = pos.left + g.w / 2 < vw / 2 ? 'left' : 'right';
      this.y = clamp((pos.top - 24) / Math.max(1, vh - 136));
      this.place();
      try { this.savePosition?.({side: this.side, y: this.y}); } catch { /* 忽略 */ }
    }
  }

  setMode(mode) {
    this.mode = mode === 'docked' ? 'docked' : 'rest';
    this.box.dataset.mode = this.mode;
  }
  cover(on) { this.covered = !!on; }
  update(value) {
    this.phase = value?.phase || 'idle';
    this.box.dataset.phase = this.phase;
    if (value?.engine) this.box.dataset.engine = value.engine;
    this.applyTheme();
  }
  animate() {}
  closeStatusCard() { this.statusCtl?.closeCard(); }

  destroy() {
    this.dead = true;
    if (this._onPM) window.removeEventListener('pointermove', this._onPM);
    if (this._onPU) { window.removeEventListener('pointerup', this._onPU); window.removeEventListener('pointercancel', this._onPU); }
    clearInterval(this._placeTimer);
    try { this._ro?.disconnect(); } catch { /* 忽略 */ }
    clearTimeout(this._swallowT);
    this.statusCtl?.dispose();
    this.abort.abort();
    this.root.remove();
  }
}
