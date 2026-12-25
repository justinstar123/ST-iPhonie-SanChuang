// 应用商城（二创）：
//   · 更新：检查二创仓库的新版本、显示「更新了啥」，点一下真正更新（酒馆扩展更新接口），刷新页面后生效；
//   · 内置应用：列出已内置的小手机本体与 4 个插件，检测各插件上游作者是否有新提交（GitHub API）；
//   · 发现：从 GitHub 安装酒馆扩展；按「内置化改造 Skill」用当前模型生成皮肤与改造草案（只发摘要，省 token）；
//   · 改造 Skill：查看 / 复制完整的改造流程文档。
import {createView, esc, heading, copyText} from './common.js';
import {icon, glyph} from './icons.js';
import {APPS} from './apps.js';

const EXT_NAME = 'ST-iPhonie-SanChuang';
const LS_KEY = 'sttts.appstore.v1';
const CHECK_EVERY_MS = 10 * 60 * 1000;

const AI_SYSTEM = [
  '你是「小手机内置化改造 Skill」的执行者。目标：把酒馆扩展变成小手机里的原生 App，快速、省 token。',
  '规则提要：',
  '1) 只根据给出的摘要判断：单脚本还是模块、是否用 jQuery / SillyTavern、是否直接往 document.body 挂 UI、是否依赖酒馆聊天 DOM。',
  '2) 皮肤只能用小手机主题变量：--bg --card --card2 --ink --ink2 --line --accent --accent-ink --accent-soft --accent-btn --on-accent --danger；不要写死深色底。',
  '3) phone-skin.css 做法：外层窗口摊平铺满 App 页（position static / inset 0 / flex）；卡片圆角 22px；分段按钮容器改 display:flex（不要把 white-space:nowrap 加在原插件固定等分的 grid 上）；标签行 flex-wrap:nowrap + overflow-x:auto；弹层浅色。',
  '4) 只输出一个 JSON，不要代码块外文字：{"name":"应用名","type":"classic|module|multi","entryHint":"怎么打开面板（选择器或函数）","risks":["风险"],"plan":["步骤1","步骤2","步骤3"],"skinCss":"phone-skin.css 草案"}',
  '5) skinCss 控制在 60 行内；摘要信息不足时宁缺毋滥，用注释标注待确认。'
].join('\n');

const fmtDate = value => {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const ago = ts => {
  const s = Math.max(0, Date.now() - Number(ts || 0)) / 1000;
  if (s < 60) return '刚刚';
  if (s < 3600) return `${Math.round(s / 60)} 分钟前`;
  if (s < 86400) return `${Math.round(s / 3600)} 小时前`;
  return `${Math.round(s / 86400)} 天前`;
};
const parseVer = v => String(v || '').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
function cmpVer(a, b) {
  const x = parseVer(a), y = parseVer(b);
  for (let i = 0; i < 3; i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; }
  return 0;
}
function cleanRepo(input) {
  let s = String(input || '').trim();
  if (!s) return '';
  s = s.replace(/^https?:\/\/(www\.)?github\.com\//i, '').replace(/\.git$/i, '').split(/[?#]/)[0].replace(/^\/+|\/+$/g, '');
  const m = s.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)/);
  return m ? `${m[1]}/${m[2]}` : '';
}
function parseJsonLoose(text) {
  let s = String(text || '').trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch { return null; }
}
const topN = (list, n) => {
  const count = new Map();
  for (const item of list) count.set(item, (count.get(item) || 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(x => x[0]);
};

async function fetchWithTimeout(url, options = {}, ms = 9000) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), ms);
  try { return await fetch(url, {...options, signal: ac.signal}); }
  finally { clearTimeout(timer); }
}

export function storeApp(ctx) {
  const {api} = ctx, v = createView(ctx, 'store');
  const LS = ctx.win.localStorage;
  const load = (key, fallback) => { try { return JSON.parse(LS.getItem(`${LS_KEY}.${key}`)) ?? fallback; } catch { return fallback; } };
  const save = (key, value) => { try { LS.setItem(`${LS_KEY}.${key}`, JSON.stringify(value)); } catch { /* 存不下不要紧 */ } };

  let local = null, remote = null, remoteErr = '';
  let tab = 'update';
  let checking = false, updating = false, updatedNow = false, reloading = false, installing = '';
  let notice = '', noticeTone = 'ok';
  let upstream = load('upstream', {}) || {};
  let checkedAt = Number(load('checkedAt', 0)) || 0;
  let installed = load('installed', []) || [];
  let repoQuery = '';
  let aiBusy = false, aiOut = null, aiError = '';
  let skillText = '', skillErr = '';
  let drafts = load('drafts', []) || [];

  const say = (text, tone = 'ok') => { notice = text; noticeTone = tone; };

  // ---------- data ----------
  async function loadLocal() {
    const res = await fetch(new URL('../appstore/registry.json', import.meta.url).href, {cache: 'no-store'});
    if (!res.ok) throw Error(`内置清单读不到（${res.status}）`);
    return res.json();
  }
  async function fetchRemoteRegistry() {
    const repo = local?.repo || 'justinstar123/ST-iPhonie-SanChuang';
    const branch = local?.branch || 'main';
    const urls = [
      `https://raw.githubusercontent.com/${repo}/${branch}/appstore/registry.json`,
      `https://cdn.jsdelivr.net/gh/${repo}@${branch}/appstore/registry.json`,
    ];
    let lastErr = '网络不通';
    for (const url of urls) {
      try {
        const res = await fetchWithTimeout(`${url}?t=${Date.now()}`, {cache: 'no-store'}, 8000);
        if (!res.ok) { lastErr = `HTTP ${res.status}`; continue; }
        const data = await res.json();
        if (data && data.version) return data;
        lastErr = '清单格式不对';
      } catch (error) { lastErr = error?.name === 'AbortError' ? '超时' : (error?.message || '网络不通'); }
    }
    throw Error(lastErr);
  }
  async function ghJson(path) {
    const res = await fetchWithTimeout(`https://api.github.com${path}`, {headers: {Accept: 'application/vnd.github+json'}, cache: 'no-store'}, 9000);
    if (res.status === 403 || res.status === 429) throw Error('GitHub 接口限流了，过一会儿再试');
    if (!res.ok) throw Error(`GitHub API ${res.status}`);
    return res.json();
  }
  async function latestCommit(repo) {
    const list = await ghJson(`/repos/${repo}/commits?per_page=1`);
    if (!Array.isArray(list) || !list.length) throw Error('读不到提交');
    const c = list[0], info = c.commit || {};
    return {sha: String(c.sha || ''), date: info.committer?.date || info.author?.date || '', msg: String(info.message || '').split('\n')[0].slice(0, 90)};
  }
  async function rawText(repo, branch, path, max = 400000) {
    const url = `https://raw.githubusercontent.com/${repo}/${branch}/${String(path).split('/').map(encodeURIComponent).join('/')}`;
    const res = await fetchWithTimeout(url, {cache: 'no-store'}, 12000);
    if (!res.ok) throw Error(`HTTP ${res.status}`);
    const text = await res.text();
    return text.length > max ? text.slice(0, max) : text;
  }

  // ---------- update ----------
  const newerReleases = () => {
    if (!local || !remote || cmpVer(remote.version, local.version) <= 0) return [];
    const list = Array.isArray(remote.releases) ? remote.releases : [];
    const newer = list.filter(r => cmpVer(r.version, local.version) > 0);
    return newer.length ? newer : [{version: remote.version, date: remote.released || '', title: '新版本', notes: Array.isArray(remote.notes) ? remote.notes : []}];
  };

  async function checkAll(quiet = false) {
    if (checking || !local) return;
    checking = true; if (!quiet) say('');
    if (tab === 'update') render();
    try { remote = await fetchRemoteRegistry(); remoteErr = ''; checkedAt = Date.now(); save('checkedAt', checkedAt); }
    catch (error) { remoteErr = error?.message || '网络不通'; }
    checking = false; if (tab === 'update') render();
    // 逐个检查内置插件的上游
    for (const app of (local.apps || [])) {
      if (app.kind === 'core' || !app.upstream) continue;
      upstream[app.id] = {state: 'checking'};
      if (tab === 'update') render();
      try {
        const info = await latestCommit(app.upstream);
        const base = String(app.upstreamBaseline?.sha || '').slice(0, 7);
        const isNew = !!base && !info.sha.startsWith(base);
        upstream[app.id] = {state: isNew ? 'new' : 'latest', ...info};
      } catch (error) {
        upstream[app.id] = {state: 'error', message: error?.message || '网络不通'};
      }
      save('upstream', upstream);
      if (tab === 'update') render();
    }
  }

  async function postApi(path, body) {
    const csrfRes = await fetch('/csrf-token', {credentials: 'same-origin', cache: 'no-store'});
    if (!csrfRes.ok) throw Error('拿不到酒馆校验令牌（' + csrfRes.status + '）');
    const csrf = await csrfRes.json();
    const res = await fetch(path, {
      method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: {'Content-Type': 'application/json', 'X-CSRF-Token': csrf?.token || ''},
      body: JSON.stringify(body || {})
    });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { /* 有的接口回纯文本 */ }
    if (!res.ok) throw Error(data?.error || data?.message || text.slice(0, 200) || `HTTP ${res.status}`);
    return {data, text};
  }

  async function doUpdate() {
    if (updating) return;
    updating = true; updatedNow = false; say('正在更新…'); render();
    try {
      const {data, text} = await postApi('/api/extensions/update', {extensionName: EXT_NAME});
      const upToDate = data?.isUpToDate === true || data?.isUpToDate === 'true' || /already up.to.date/i.test(text || '');
      if (upToDate) say('已经是最新版本（服务器上的扩展已是最新），不需要更新。');
      else {
        const sha = String(data?.shortCommitHash || data?.short_commit_hash || data?.commitHash || '').slice(0, 10);
        updatedNow = true;
        say(sha ? `已更新到 ${sha}。刷新酒馆页面后生效。` : '更新已完成。刷新酒馆页面后生效。');
      }
    } catch (error) { say('更新失败：' + (error?.message || '请求失败'), 'err'); }
    updating = false; render();
  }

  function reloadPage() {
    if (reloading) return;
    reloading = true; render();
    try { (ctx.win.parent !== ctx.win ? ctx.win.parent : ctx.win).location.reload(); }
    catch { try { ctx.win.location.reload(); } catch { reloading = false; render(); } }
  }

  // ---------- install ----------
  async function doInstall(input) {
    const repo = cleanRepo(input);
    if (!repo) { say('请填写正确的 GitHub 仓库：owner/repo', 'err'); if (tab === 'discover') render(); return; }
    const was = installing; if (was) return;
    installing = repo; say(`正在安装 ${repo}…`); if (tab === 'discover') render();
    try {
      await postApi('/api/extensions/install', {url: `https://github.com/${repo}`, global: false});
      installed = [...new Set([...installed, repo])]; save('installed', installed);
      say(`「${repo}」已安装到酒馆。刷新酒馆页面后，在酒馆的扩展/魔棒里就能用它；想变成小手机 App 可按「改造 Skill」继续。`);
    } catch (error) { say(`安装 ${repo} 失败：` + (error?.message || '请求失败'), 'err'); }
    installing = ''; render();
  }

  // ---------- AI 改造（内置 Skill） ----------
  async function buildDigest(repo) {
    let info;
    try { info = await ghJson(`/repos/${repo}`); }
    catch (error) { throw Error('读不到仓库信息（仓库名不对，或 GitHub 接口连不上）：' + (error?.message || '')); }
    const branch = info.default_branch || 'main';
    let manifestText = '';
    try { manifestText = await rawText(repo, branch, 'manifest.json', 60000); } catch { /* 有的仓库没有 manifest */ }
    let manifest = {};
    try { manifest = JSON.parse(manifestText); } catch { /* 不是 JSON 就算了 */ }
    const jsPaths = (Array.isArray(manifest.js) ? manifest.js : [manifest.js || 'index.js']).filter(Boolean).slice(0, 2);
    let jsPath = jsPaths[0] || 'index.js', jsText = '';
    for (const p of jsPaths) { try { jsText = await rawText(repo, branch, p, 1200000); jsPath = p; break; } catch { /* 试下一个 */ } }
    let cssText = '';
    const cssPaths = Array.isArray(manifest.css) ? manifest.css : (manifest.css ? [manifest.css] : []);
    for (const p of cssPaths.slice(0, 2)) { try { cssText = await rawText(repo, branch, p, 120000); break; } catch { /* 没样式就算了 */ } }
    if (!jsText && cssText) { /* 纯样式扩展也允许 */ }
    const ids = [...new Set([...jsText.matchAll(/\bid\s*[:=]\s*["'`]([A-Za-z][\w-]{1,30})["'`]/g)].map(m => m[1]))].slice(0, 14);
    const classTokens = [...jsText.matchAll(/class(?:Name)?\s*[:=]\s*["'`]([^"'`]{2,70})["'`]/g)].map(m => m[1].replace(/\s+/g, ' ').trim());
    const classes = topN(classTokens, 14);
    const dynamicImports = [...new Set([...jsText.matchAll(/import\s*\(\s*["'`]([^"'`]+)["'`]/g)].map(m => m[1]))].slice(0, 8);
    const cssVars = [...new Set([...cssText.matchAll(/--[a-z][\w-]{1,32}/gi)].map(m => m[0]))].slice(0, 24);
    const cssSelectors = [...new Set([...cssText.matchAll(/([.#][a-z][\w-]{1,30})/gi)].map(m => m[1]))].slice(0, 16);
    const lines = [];
    lines.push(`== 仓库 ${repo}（默认分支 ${branch}）`);
    lines.push(`== manifest: ${manifestText ? manifestText.slice(0, 420).replace(/\s+/g, ' ') : '（无）'}`);
    lines.push(`== 入口脚本 ${jsPath}：长度 ${jsText.length} 字符；ES module: ${/^\s*(?:import|export)\s/m.test(jsText)}；import.meta: ${/import\.meta/.test(jsText)}；动态 import: ${dynamicImports.join(', ') || '无'}`);
    lines.push(`== 用 jQuery: ${/\$\s*\(|jQuery\b/.test(jsText)}；直接挂 document.body: ${/document\.body\.(?:appendChild|append)\s*\(/.test(jsText)}；用 SillyTavern: ${/SillyTavern/.test(jsText)}`);
    lines.push(`== UI id: ${ids.join(', ') || '无'}`);
    lines.push(`== UI class 片段: ${classes.join(' ; ').slice(0, 400) || '无'}`);
    lines.push(`== CSS: ${cssText ? `${cssText.length} 字符；变量 ${cssVars.join(' ') || '无'}；常见选择器 ${cssSelectors.join(' ') || '无'}；含 !important: ${/!important/.test(cssText)}` : '无'}`);
    return lines.join('\n').slice(0, 2600);
  }

  async function doAi(input) {
    const repo = cleanRepo(input);
    if (!repo) { say('先填一个 GitHub 仓库（owner/repo），再点 AI 改造', 'err'); if (tab === 'discover') render(); return; }
    if (aiBusy) return;
    if (typeof api.storeAsk !== 'function') { say('模型接口还没加载：先按 Ctrl+F5 刷新酒馆页面再用 AI 改造', 'err'); if (tab === 'discover') render(); return; }
    aiBusy = true; aiOut = null; aiError = ''; say('正在提取摘要并请模型生成改造草案…'); if (tab === 'discover') render();
    try {
      const digest = await buildDigest(repo);
      const reply = await api.storeAsk({system: AI_SYSTEM, prompt: `插件仓库：${repo}\n以下是本地自动提取的摘要（已尽量短）：\n${digest}\n请按要求输出 JSON。`, responseLength: 950});
      const parsed = parseJsonLoose(reply);
      if (!parsed) throw Error('模型返回的内容不是 JSON：' + String(reply || '').replace(/\s+/g, ' ').slice(0, 100));
      aiOut = {...parsed, repo, _chars: digest.length, at: Date.now()};
      say(`AI 改造草案已生成（发给模型的摘要 ${digest.length} 字符，省 token）。`);
    } catch (error) { aiError = error?.message || '生成失败'; say('AI 改造失败：' + aiError, 'err'); }
    aiBusy = false; render();
    if (aiOut) showAiDialog(aiOut);
  }

  const aiPlain = out => [
    `# AI 改造草案 · ${out.name || out.repo}（${out.repo}）`,
    out.type ? `类型：${out.type}` : '',
    out.entryHint ? `入口线索：${out.entryHint}` : '',
    Array.isArray(out.risks) && out.risks.length ? `风险：${out.risks.join('；')}` : '',
    Array.isArray(out.plan) && out.plan.length ? `步骤：\n${out.plan.map((x, i) => `${i + 1}. ${x}`).join('\n')}` : '',
    out.skinCss ? `\n## phone-skin.css\n${out.skinCss}` : '',
  ].filter(Boolean).join('\n');

  function showAiDialog(out) {
    const safe = out || aiOut; if (!safe) return;
    const css = String(safe.skinCss || '');
    const risks = Array.isArray(safe.risks) ? safe.risks.filter(Boolean) : [];
    const plan = Array.isArray(safe.plan) ? safe.plan.filter(Boolean) : [];
    const dlg = ctx.dialog(`AI 改造草案 · ${safe.name || safe.repo}`, `
      <div class="store-ai-panel" style="border-top:0;padding-top:0;margin-top:0">
        <p class="hint">模型：小手机当前连接 · 只发送了自动提取的摘要（${safe._chars || '约 2k'} 字符）</p>
        ${safe.type ? `<p class="hint"><strong>类型：</strong>${esc(safe.type)}${safe.entryHint ? ` · <strong>入口：</strong>${esc(safe.entryHint)}` : ''}</p>` : (safe.entryHint ? `<p class="hint"><strong>入口：</strong>${esc(safe.entryHint)}</p>` : '')}
        ${risks.length ? `<p class="hint"><strong>注意：</strong>${esc(risks.join('；'))}</p>` : ''}
        ${plan.length ? `<ol style="margin:4px 0 0;padding-left:18px;font-size:12.5px;color:var(--ink2);line-height:1.6">${plan.map(x => `<li>${esc(x)}</li>`).join('')}</ol>` : ''}
        ${css ? `<h4 style="margin:12px 0 0;font-size:13px;color:var(--ink)">phone-skin.css 草案</h4><pre class="store-dialog-code">${esc(css)}</pre>` : ''}
        <div class="actions">
          <button type="button" class="secondary" data-ai-copy>${icon('copy')}复制全部</button>
          <button type="button" class="secondary" data-ai-save>存为草稿</button>
        </div>
      </div>`);
    dlg.body.addEventListener('click', async e => {
      const b = e.target.closest('[data-ai-copy],[data-ai-save]'); if (!b) return;
      if (b.hasAttribute('data-ai-copy')) {
        const ok = await copyText(ctx.win, aiPlain(safe));
        ctx.notify(ok ? '已复制改造草案' : '复制失败', ok ? undefined : {error: true});
      } else {
        if (!drafts.some(d => d.at === safe.at)) { drafts = [safe, ...drafts].slice(0, 20); save('drafts', drafts); }
        ctx.notify('已存为改造草稿');
        if (tab === 'skill' || tab === 'discover') render();
      }
    });
  }

  // ---------- rendering ----------
  const tileOf = app => {
    const meta = APPS[app.id];
    const [t1, t2, tac] = meta?.colors || ['#cfe4ff', '#4a86e0', '#fff0a8'];
    return `<span class="mini-tile" style="--t1:${t1};--t2:${t2};--tac:${tac}">${meta ? glyph(app.id) : icon('phone')}</span>`;
  };
  const releaseHtml = rel => `<div class="store-rel">
      <div class="store-rel-head"><strong>v${esc(rel.version)}</strong>${rel.title ? `<span>${esc(rel.title)}</span>` : ''}<small>${esc(rel.date || '')}</small></div>
      ${(rel.notes || []).length ? `<ul>${rel.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
    </div>`;

  function upstreamHtml(app) {
    if (!app.upstream) return '';
    const u = upstream[app.id];
    const base = String(app.upstreamBaseline?.sha || '').slice(0, 7);
    if (app.kind === 'core') return `<span class="store-up">官方上游 ${esc(app.upstream)}${base ? `（二创基线 ${esc(base)}）` : ''}</span>`;
    if (!u) return `<span class="store-up">上游 ${esc(app.upstream)}${base ? `（内置基线 ${esc(base)}）` : ''}</span>`;
    if (u.state === 'checking') return '<span class="store-up">正在检查上游…</span>';
    if (u.state === 'latest') return `<span class="store-up">上游已是最新（${esc(String(u.sha || '').slice(0, 7))} · ${esc(fmtDate(u.date))}）</span>`;
    if (u.state === 'new') return `<span class="store-up new">上游有新提交（${esc(fmtDate(u.date))}）：${esc(u.msg || '')}<br>内置版基于 ${esc(base)}；上游新版需按改造 Skill 适配后随版本发布</span>`;
    if (u.state === 'error') return `<span class="store-up err">上游检测失败：${esc(u.message || '网络不通')}</span>`;
    return `<span class="store-up">上游 ${esc(app.upstream)}</span>`;
  }

  function updateTab() {
    const newer = newerReleases();
    const thisRel = local.releases?.[0];
    const hero = `<div class="group pad">
        <div class="store-hero">
          <div class="store-main"><strong>小手机二创版</strong><small>当前 v${esc(local.version)} · ${esc(local.released || '')}${checkedAt ? ` · ${esc(ago(checkedAt))}检查` : ''}</small></div>
          <button type="button" class="chip-button" data-store="check" ${checking ? 'disabled' : ''}>${icon('refresh')}${checking ? '检查中…' : '检查更新'}</button>
        </div>
      </div>`;
    let updateBlock = '';
    if (checking) updateBlock = `<div class="group pad"><p class="hint">正在检查更新与上游…</p></div>`;
    else if (remoteErr) updateBlock = `<div class="group pad"><p class="store-notice err">检查二创仓库失败：${esc(remoteErr)}。可以直接更新扩展试试，或稍后再检查。</p>
        <div class="store-actions-row">
          <button type="button" class="secondary small" data-store="update" ${updating ? 'disabled' : ''}>${icon('download')}${updating ? '更新中…' : '直接更新扩展'}</button>
        </div></div>`;
    else if (newer.length) updateBlock = `<div class="group pad">
        <div class="store-banner">
          <div><strong>发现新版本 v${esc(remote.version)}</strong><small>${esc(remote.released || '')} · 来自 ${esc(remote.repo || local.repo)}</small></div>
          <div class="actions"><button type="button" class="primary" data-store="update" ${updating ? 'disabled' : ''}>${icon('download')}${updating ? '更新中…' : '立即更新'}</button></div>
        </div>
        ${newer.map(releaseHtml).join('')}
        <p class="hint">更新会拉取二创仓库最新提交（包含内置插件的改良与皮肤），完成后需要刷新酒馆页面。</p>
      </div>`;
    else if (remote) updateBlock = `<div class="group pad"><p class="hint">✓ 已是最新版本 v${esc(local.version)}。</p></div>`;
    else updateBlock = `<div class="group pad"><p class="hint">还没检查过更新。点右上「检查更新」，会同时看看内置插件的上游有没有新提交。</p>
        <div class="store-actions-row"><button type="button" class="secondary small" data-store="update" ${updating ? 'disabled' : ''}>${icon('download')}${updating ? '更新中…' : '直接更新扩展'}</button></div></div>`;

    const status = notice ? `<div class="group pad"><p class="store-notice${noticeTone === 'err' ? ' err' : ''}">${esc(notice)}${updatedNow && !updating ? '<br><button type="button" class="secondary small" data-store="reload" style="margin-top:8px">刷新酒馆页面</button>' : ''}</p></div>` : '';

    const apps = (local.apps || []).map(app => {
      const name = app.name || APPS[app.id]?.name || app.id;
      const ver = app.kind === 'core' ? `v${local.version}` : (app.baseVersion ? `上游 ${app.baseVersion}` : '随本体发布');
      const pill = app.kind === 'core' ? '<span class="store-pill ok">本体</span>' : '<span class="store-pill">内置</span>';
      return `<div class="store-row">${tileOf(app)}
          <div class="store-main"><strong>${esc(name)}<span class="store-ver">${esc(ver)}</span></strong><small>${esc(app.desc || '')}</small>${upstreamHtml(app)}</div>
          <div class="store-act">${pill}</div>
        </div>`;
    }).join('');

    const thisBlock = thisRel ? `<details class="store-details"><summary>查看当前版本 v${esc(thisRel.version)} 的更新内容（${esc(thisRel.title || '')}）</summary><div class="group pad">${releaseHtml(thisRel)}</div></details>` : '';
    const foot = `<p class="store-foot">更新来源：github.com/${esc(local.repo)} · 上游检测使用 GitHub API（匿名有频率限制，失败过会儿再试）</p>`;

    return hero + updateBlock + status + `<div class="group-title">已内置应用 <span>上游更新检测</span></div><div class="group">${apps}</div>` + thisBlock + foot;
  }

  function discoverTab() {
    const catalog = local.catalog || [];
    const rows = catalog.map(c => {
      const builtin = c.builtin && (local.apps || []).some(a => a.id === c.builtin);
      const isInstalled = installed.includes(c.repo);
      const act = builtin ? '<span class="store-pill ok">已内置</span>'
        : isInstalled ? '<span class="store-pill ok">已安装</span>'
          : `<button type="button" class="secondary small" data-store="install-repo" data-repo="${esc(c.repo)}" ${installing === c.repo ? 'disabled' : ''}>${installing === c.repo ? '安装中…' : '安装'}</button>`;
      return `<div class="store-row">
          <div class="store-main"><strong>${esc(c.name)}</strong><small>${esc(c.desc || '')} · ${esc(c.repo)}</small></div>
          <div class="store-act">${act}<button type="button" class="secondary small" data-store="ai-repo" data-repo="${esc(c.repo)}" ${aiBusy ? 'disabled' : ''}>${aiBusy ? 'AI 中…' : 'AI 改造'}</button></div>
        </div>`;
    }).join('');

    const status = notice ? `<p class="store-notice${noticeTone === 'err' ? ' err' : ''}">${esc(notice)}</p>` : '';
    return `<div class="group pad">
        <strong style="font-size:15px">从 GitHub 安装扩展</strong>
        <p class="hint" style="padding-left:0">填 owner/repo 或粘贴 github.com 链接。会装到酒馆（原版），刷新酒馆页面后生效。</p>
        <div class="store-input-row">
          <input class="search" type="search" data-store-repo placeholder="owner/repo" value="${esc(repoQuery)}" aria-label="GitHub 仓库">
          <button type="button" class="primary" data-store="install-input" ${installing ? 'disabled' : ''}>安装</button>
        </div>
        <div class="store-actions-row">
          <button type="button" class="secondary small" data-store="ai-input" ${aiBusy ? 'disabled' : ''}>${aiBusy ? 'AI 改造中…' : 'AI 改造（生成皮肤草案）'}</button>
        </div>
        ${status}
        <p class="hint" style="padding-left:0">AI 改造会先自动提取摘要（manifest / 入口 / CSS，最多约 2k 字符），再交给小手机当前模型，返回改造步骤与 phone-skin.css 草案；不会改服务器文件，按「改造 Skill」合入后才会成为内置 App。</p>
      </div>
      <div class="group-title">推荐应用 <span>上游原版</span></div>
      <div class="group">${rows || '<p class="hint">清单里还没有推荐应用。</p>'}</div>
      ${installed.length ? `<div class="group-title">本机商城安装记录</div><div class="group">${installed.map(r => `<div class="store-row"><div class="store-main"><strong>${esc(r)}</strong><small>通过应用商城安装</small></div><div class="store-act"><span class="store-pill ok">已安装</span></div></div>`).join('')}</div>` : ''}
      <p class="store-foot">安装接口：酒馆扩展安装 · 只会装原版扩展；内置化按「改造 Skill」进行</p>`;
  }

  function skillTab() {
    const draftRows = drafts.map(d => `<div class="store-row">
        <div class="store-main"><strong>${esc(d.name || d.repo)}</strong><small>${esc(d.repo)} · ${esc(d.at ? fmtDate(new Date(d.at).toISOString()) : '')}</small></div>
        <div class="store-act"><button type="button" class="secondary small" data-store="draft" data-at="${esc(String(d.at || ''))}">查看</button></div>
      </div>`).join('');
    return `<div class="group pad">
        <strong style="font-size:15px">内置化改造 Skill</strong>
        <p class="hint" style="padding-left:0">把酒馆扩展变成小手机原生 App 的固定流程；商城「AI 改造」也按它执行，只发摘要、省 token。</p>
        <ol class="store-steps">
          <li><strong>本地摘要</strong>：读 manifest、入口脚本、CSS，只提取动态 import、是否用 jQuery/SillyTavern、UI 选择器、颜色变量等（不把整份源码发给模型）</li>
          <li><strong>模型出方案</strong>：小手机当前模型输出类型、入口线索、风险、改造步骤与 <code>phone-skin.css</code> 草案</li>
          <li><strong>放进 plugins/</strong>：按 Skill 接好 import 桥与挂载点、套皮肤，在 apps.js / icons.js / phone.js 注册</li>
          <li><strong>登记与发版</strong>：更新 appstore/registry.json 的上游基线、版本与更新说明 → 推二创仓库 → 商城「检查更新」</li>
        </ol>
        <div class="store-actions-row">
          <button type="button" class="secondary small" data-store="skill-copy">${icon('copy')}复制完整 Skill</button>
        </div>
        ${drafts.length ? `<div class="store-ai-panel"><h4>改造草稿（${drafts.length}）</h4>${draftRows}</div>` : ''}
        <details class="store-details"><summary>完整 Skill 文档</summary>${skillText ? `<pre class="store-code">${esc(skillText)}</pre>` : `<p class="hint">${esc(skillErr || '读取中…')}</p>`}</details>
      </div>
      <p class="store-foot">流程与现有 4 个内置 App（故事神谕 / 柏宝绘 / 焦香鸡翅 / 嘎嘎人设）的改造方式一致</p>`;
  }

  function render() {
    if (!local) { v.draw(heading('应用商城', '', 'App Store') + '<div class="group pad"><p class="hint">正在读取商城清单…</p></div>'); return; }
    const seg = `<div class="segmented" role="tablist" aria-label="应用商城">${[['update', '更新'], ['discover', '发现'], ['skill', '改造 Skill']].map(([k, label]) => `<button type="button" role="tab" data-store-tab="${k}" aria-pressed="${tab === k}">${label}</button>`).join('')}</div>`;
    const body = tab === 'update' ? updateTab() : tab === 'discover' ? discoverTab() : skillTab();
    v.draw(heading('应用商城', '', 'App Store') + seg + body);
  }

  // ---------- events ----------
  v.on('click', '[data-store-tab]', b => { tab = b.dataset.storeTab; render(); });
  v.on('click', '[data-store="check"]', () => checkAll(false));
  v.on('click', '[data-store="update"]', () => doUpdate());
  v.on('click', '[data-store="reload"]', () => reloadPage());
  v.on('click', '[data-store="install-input"]', () => doInstall(repoQuery));
  v.on('click', '[data-store="install-repo"]', b => doInstall(b.dataset.repo));
  v.on('click', '[data-store="ai-input"]', () => doAi(repoQuery));
  v.on('click', '[data-store="ai-repo"]', b => doAi(b.dataset.repo));
  v.on('input', '[data-store-repo]', b => { repoQuery = b.value; });
  v.on('click', '[data-store="skill-copy"]', async () => {
    if (!skillText) { ctx.notify('Skill 文档还没读出来，稍后再试', {error: true}); return; }
    const ok = await copyText(ctx.win, skillText);
    ctx.notify(ok ? '已复制完整 Skill' : '复制失败', ok ? undefined : {error: true});
  });
  v.on('click', '[data-store="draft"]', b => {
    const d = drafts.find(x => String(x.at) === b.dataset.at);
    if (d) showAiDialog(d);
  });

  v.refresh = render;

  async function boot() {
    render();
    try {
      local = await loadLocal();
      render();
    } catch (error) {
      v.draw(heading('应用商城', '', 'App Store') + `<div class="group pad"><p class="store-notice err">商城清单读取失败：${esc(error?.message || '')}</p></div>`);
      return;
    }
    // 读 Skill 文档（放后台，不挡首屏）
    (async () => {
      try {
        const res = await fetch(new URL('../appstore/internalize-skill.md', import.meta.url).href, {cache: 'no-store'});
        if (!res.ok) throw Error(`HTTP ${res.status}`);
        skillText = await res.text();
      } catch (error) { skillErr = 'Skill 文档读取失败：' + (error?.message || ''); }
      if (tab === 'skill') render();
    })();
    // 10 分钟内检查过就不自动再查（省 GitHub API 限额）
    if (Date.now() - checkedAt > CHECK_EVERY_MS) checkAll(true);
    else if (upstream && Object.values(upstream).some(u => u?.state === 'checking')) {
      for (const k of Object.keys(upstream)) if (upstream[k]?.state === 'checking') delete upstream[k];
    }
  }

  boot();
  return v;
}
