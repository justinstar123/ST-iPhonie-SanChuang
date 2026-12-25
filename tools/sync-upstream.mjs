#!/usr/bin/env node
/**
 * ST-iPhonie 二创版 · 官方上游增量更新脚本
 *
 * 用法（在仓库根目录运行）：
 *   node tools/sync-upstream.mjs              只检查：官方比我们新了哪些提交、改了哪些文件、有没有碰到我们改过的文件
 *   node tools/sync-upstream.mjs --merge      检查并合并（git merge upstream/main）；冲突时列出文件，退出码 1
 *   node tools/sync-upstream.mjs --merge --push   合并成功后顺手推到我们的仓库（origin）
 *
 * 约定：官方上游 = https://github.com/hey8v0/ST-iPhonie （remote 名 upstream）
 *       我们的仓库 = https://github.com/justinstar123/ST-iPhonie-SanChuang （remote 名 origin）
 */
import {execFileSync} from 'node:child_process';
import {existsSync} from 'node:fs';

const UPSTREAM_URL = 'https://github.com/hey8v0/ST-iPhonie.git';
const UPSTREAM_BRANCH = 'main';

// 二创自己改过/加过的文件：上游若也改到这些，合并可能冲突，要人看一眼（前缀匹配）
const OUR_FILES = [
  'core/wardrobe.js',      // 衣柜上限 600 → 2500
  'ui/apps.js',            // 4 个插件入口 App
  'ui/icons.js',           // 4 个新图标
  'ui/phone.js',           // LOADERS 里注册 4 个插件入口
  'manifest.json',         // 二创版信息
  'README.md',             // 二创说明
  'tools/',                // 本脚本 + 以后加的工具
  'plugins/',              // 内置插件（以后加）
];

const args = process.argv.slice(2);
const doMerge = args.includes('--merge');
const doPush = args.includes('--push');

function git(list, {allowFail = false} = {}) {
  try {
    return execFileSync('git', list, {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trimEnd();
  } catch (error) {
    if (allowFail) return null;
    const msg = String(error?.stderr || error?.message || error).trim();
    throw new Error(msg || 'git 出错');
  }
}

function ensureUpstream() {
  const url = git(['remote', 'get-url', 'upstream'], {allowFail: true});
  if (url == null) git(['remote', 'add', 'upstream', UPSTREAM_URL]);
  else if (url !== UPSTREAM_URL) git(['remote', 'set-url', 'upstream', UPSTREAM_URL]);
}

function ours(file) { return OUR_FILES.some(f => f.endsWith('/') ? file.startsWith(f) : file === f); }

function main() {
  ensureUpstream();
  console.log('→ 抓取官方上游（' + UPSTREAM_URL + ' ' + UPSTREAM_BRANCH + '）…');
  try { git(['fetch', 'upstream', UPSTREAM_BRANCH, '--prune']); }
  catch (error) {
    console.log('✗ 连不上 GitHub（网络/代理问题），稍后再试：' + error.message.split('\n')[0]);
    process.exit(2);
  }

  const commits = git(['log', '--oneline', 'HEAD..upstream/' + UPSTREAM_BRANCH]);
  if (!commits) {
    console.log('✓ 已是最新：官方上游没有新提交。');
    return;
  }

  const lines = commits.split('\n').filter(Boolean);
  console.log('\n■ 官方上游有 ' + lines.length + ' 条新提交：');
  for (const line of lines) console.log('   ' + line);

  const changed = git(['diff', '--name-only', 'HEAD...upstream/' + UPSTREAM_BRANCH]).split('\n').filter(Boolean);
  const stat = git(['diff', '--stat', 'HEAD...upstream/' + UPSTREAM_BRANCH]).split('\n');
  console.log('\n■ 改了 ' + changed.length + ' 个文件（最后一个合计行）：');
  console.log('   ' + stat[stat.length - 1].trim());

  const touched = changed.filter(ours);
  if (touched.length) {
    console.log('\n⚠ 上游碰到了二创改过的文件（合并时可能冲突，合并后要试一下这些功能）：');
    for (const file of touched) console.log('   - ' + file);
  } else {
    console.log('\n✓ 上游没碰我们改过的文件，可以直接合并。');
  }

  if (!doMerge) {
    console.log('\n（只检查，没有动代码。要合并：node tools/sync-upstream.mjs --merge）');
    return;
  }

  console.log('\n→ 开始合并（git merge upstream/' + UPSTREAM_BRANCH + '）…');
  try {
    git(['merge', '--no-edit', 'upstream/' + UPSTREAM_BRANCH]);
  } catch (error) {
    const conflicts = (git(['diff', '--name-only', '--diff-filter=U'], {allowFail: true}) || '').split('\n').filter(Boolean);
    if (conflicts.length) {
      console.log('✗ 有 ' + conflicts.length + ' 个文件冲突，需要手动合：');
      for (const file of conflicts) console.log('   - ' + file);
      console.log('\n改完冲突后：git add <文件> && git commit，然后 git push');
    } else {
      console.log('✗ 合并失败：' + error.message.split('\n')[0]);
    }
    process.exit(1);
  }
  console.log('✓ 合并完成。');

  // 语法检查：改动里能直接 node --check 的 .js 文件
  const merged = (git(['diff', '--name-only', 'HEAD@{1}', 'HEAD'], {allowFail: true}) || '').split('\n').filter(Boolean).filter(f => f.endsWith('.js'));
  let bad = 0;
  for (const file of merged) {
    if (!existsSync(file)) continue;
    try { execFileSync(process.execPath, ['--check', file], {stdio: 'ignore'}); }
    catch { console.log('⚠ 语法检查没过：' + file); bad++; }
  }
  console.log('语法检查：' + (bad ? '✗ ' + bad + ' 个有问题' : '✓ 改动的 ' + merged.length + ' 个 js 文件都通过') );

  if (doPush) {
    console.log('\n→ 推送到我们的仓库（origin）…');
    try { git(['push', 'origin', 'HEAD:main']); console.log('✓ 已推送'); }
    catch (error) { console.log('✗ 推送失败：' + error.message.split('\n')[0]); process.exit(1); }
  } else if (bad === 0) {
    console.log('\n接下来：node --check 已通过 → git push 推我们仓库 → 在酒馆扩展管理里点更新（或让我远程更新）。');
  }
}

main();
