// Silence Player（防后台休眠）内置到小手机。
// 原理：循环播放 Extension-Silence 扩展目录里的静音音频 silence.m4a，让手机浏览器把这个标签页当作
// “正在放声音”的页面，切到后台或锁屏时不轻易杀掉/冻结酒馆。
// 为什么挂在酒馆主页面（top.document.body）而不是小手机窗口里：
//   关掉小手机悬浮窗、甚至小手机内嵌页刷新，这个播放器都还在酒馆主页面继续跑，保活不中断。
// 注意：调用 start/toggle 必须由用户手指点击直接触发（iOS Safari 规定，否则浏览器拒绝播放）。

const HOST_KEY = '__stttsSilenceKeepAlive';
const AUDIO_ID = 'sttts-silence-keepalive';
const SRC_PATH = '/scripts/extensions/third-party/Extension-Silence/silence.m4a';

function hostWindow(win) {
  try { if (win.top && win.top.document) return win.top; } catch { /* 跨域兜底 */ }
  return win;
}

export function silencePlayer(win) {
  const host = hostWindow(win);
  if (host[HOST_KEY]?.api) return host[HOST_KEY].api;

  const subs = new Set();
  let lastError = '';

  function isPlaying() {
    const a = ensureAudio();
    return !a.paused && !a.ended;
  }

  function notifySubs() {
    const on = isPlaying();
    for (const fn of [...subs]) { try { fn(on, lastError); } catch { /* 单个监听出错不影响其它 */ } }
  }

  function ensureAudio() {
    let a = host.document.getElementById(AUDIO_ID);
    if (!a) {
      a = host.document.createElement('audio');
      a.id = AUDIO_ID;
      a.preload = 'auto';
      a.loop = true;
      a.src = new URL(SRC_PATH, host.location.origin).href;
      // 不用 display:none（个别机型隐藏后限制播放），挪到屏幕外隐藏即可
      a.style.cssText = 'position:fixed;left:-9999px;top:0;width:2px;height:2px;opacity:0;pointer-events:none;';
      a.setAttribute('aria-hidden', 'true');
      (host.document.body || host.document.documentElement).appendChild(a);
    }
    if (a.dataset.stttsBound !== '1') {
      a.dataset.stttsBound = '1';
      for (const ev of ['play', 'playing', 'pause', 'ended']) a.addEventListener(ev, notifySubs);
      a.addEventListener('error', () => {
        lastError = '静音音频加载失败：请确认酒馆里 Silence Player 插件还在';
        notifySubs();
      });
    }
    return a;
  }

  function start() {
    const a = ensureAudio();
    lastError = '';
    // 原扩展抽屉里如果也开了一个同名音频，停掉它，避免两条静音一起跑
    try {
      host.document.querySelectorAll('#silence_container audio').forEach(x => {
        if (x !== a && !x.paused) x.pause();
      });
    } catch { /* 忽略 */ }
    a.loop = true;
    a.muted = false;
    a.volume = 1; // 音频文件本身就是纯静音；音量不能设 0，否则部分浏览器不算它后台保活
    let p = null;
    try { p = a.play(); } catch (e) { lastError = e?.message || String(e || '启动失败'); }
    notifySubs();
    if (p && typeof p.catch === 'function') {
      p.catch(e => {
        if (a.paused) {
          lastError = e?.name === 'NotAllowedError' ? '浏览器拦了一下自动播放，请再点一下这块小组件' : (e?.message || '静音播放启动失败');
          notifySubs();
        }
      });
    }
    return p;
  }

  function stop() {
    ensureAudio().pause();
    notifySubs();
  }

  function toggle() {
    if (isPlaying()) { stop(); return false; }
    start();
    return isPlaying();
  }

  function subscribe(fn) {
    subs.add(fn);
    return () => subs.delete(fn);
  }

  const api = {isPlaying, start, stop, toggle, subscribe, error: () => lastError};
  host[HOST_KEY] = {audio: ensureAudio(), api};
  return api;
}
