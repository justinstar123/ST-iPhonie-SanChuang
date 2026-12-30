# 小手机内置化改造 Skill

> 目标：把酒馆扩展（SillyTavern plugin）变成小手机里的一个原生 App，快速、省 token、不破坏原功能。
> 应用商城的「AI 改造」与后续上架都按这份流程执行。

## 0. 两种内置方式（先判断用哪种）

| 类型 | 做法 | 适用 |
|---|---|---|
| **A. 深改内置**（现有 4 个） | 源码放进 `plugins/<名字>/`，改少量适配代码 + 写 `phone-skin.css`，由 `ui/plugin-host.js` 以 App 形式加载 | 强依赖酒馆聊天 DOM / 划线 / 主页面（故事神谕、柏宝绘、焦香鸡翅、嘎嘎） |
| **B. 通用内置**（待扩展） | 插件整份放进小手机 iframe 里跑，只注入 shim + 自动搬运 UI + 自动皮肤 | 自带面板的独立工具型插件 |

> 商城「安装」先把扩展装到酒馆（`/api/extensions/install`，原版可用）；要变成小手机 App 需按本 Skill 做 A 或 B。

## 1. 读取扩展（省 token）

不要整份源码喂给模型。本地先摘要：

- `manifest.json`（`js` / `css` / 名称 / 版本）
- 入口脚本：是否 ES module（`export` / `import`）、是否 `import.meta`、动态 `import(...)` 路径前 8 个、是否用 `$`/`jQuery`、是否 `document.body.appendChild`
- UI 线索：`id="..."`、`class="..."` 里出现最多的 20 个选择器
- 样式：`--变量` 名、是否有 `pa-dark` / `prefers-color-scheme` / `!important`

只有这些摘要交给模型（约 1–2k 字符），让它判断类型、入口和生成皮肤。

## 2. 放进小手机

1. **目录**：`iph-src/plugins/<短名>/`（如 `so` / `r3` / `bcw` / `gaga`）。保留 `来源说明.md`（原仓库、当前基线 commit、改了什么）。
2. **宿主 shim**：`ui/plugin-host.js` 的 `installPluginShims(ctx)` 已给 iframe 备好：
   - `window.SillyTavern` / `window.STBaiBaiBook`（父页面真对象）
   - `window.$` / `window.jQuery`（借父页面那份）
   - `window.toastr`（改走小手机 toast）
   - `window.__stHostImport(path)`：在小手机 iframe 里直接 `import('/scripts/...')` 会重新求值一份模块图（缺 jQuery、循环依赖 TDZ）→ 必须改走父页面 import
   - `#extensionsMenu` / `#extensions_settings` / `#extensions_settings2` 隐藏占位容器
3. **加载**：
   - `ui/apps.js`：`APPS` 加图标配色、`HOME.pages` 加位置
   - `ui/icons.js`：加 `glyph`（64×64 矢量）
   - `ui/phone.js`：`LOADERS` 加 `id: () => import('./plugin-host.js?v=...').then(m => m.xxxApp)`；`APP_STYLES[id]` 注册皮肤 CSS
   - `ui/plugin-host.js`：写 `loadXxx(ctx)` + `xxxApp(ctx)`（createView + `.plugin-mount` + waitFor 插件面板 + `plugin-ready` 类）；离开 App 时收面板
4. **代码适配（只改必要处）**：
   - 动态 `import('/scripts/...')` → `hostImport(...)`
   - `import.meta.url` 在普通 script 加载时不可用 → 改查自身 `script[data-...]` 的 `src`
   - 相对路径（`../../../world-info.js`）→ `/scripts/world-info.js`
   - 依赖悬浮球/菜单入口的 → 找到等价按钮（如 `#pf-open-settings`）或保留其入口元素
   - 强依赖酒馆聊天 DOM 的（划线、聊天输入框）→ 必须跑在酒馆主页面：`top.eval("import(url)")` 预热并在父页面挂载（参考柏宝绘 `warmPlugins`）
5. **皮肤 `phone-skin.css`（App 原生感）**：
   - 颜色全部换小手机变量：`--bg --card --card2 --ink --ink2 --line --accent --accent-ink --accent-soft --accent-btn --on-accent --danger`（深色模式自动跟随）
   - 外层窗口/遮罩摊平进 App 页：`position: static/inset:0; display:flex; 背景透明; 圆角0; 无阴影/无模糊`
   - 卡片：`border-radius: 22px; background: var(--card); box-shadow: var(--shadow)`
   - 分段按钮：容器 `display:flex !important`（不要把 `white-space:nowrap` 加在原插件固定等分的 grid 上，中文会撑出格子）；按钮 `flex: 1 0 auto; font-size:12px`
   - 标签行（Tab/子标签）：`flex-wrap:nowrap; overflow-x:auto; scrollbar-width:none`，单个标签 `flex:0 0 auto; white-space:nowrap; 13px`
   - 顶栏一行放不下可横滑，不要用 `overflow:hidden` 把「⋯」菜单裁掉（菜单改用 `position:fixed` 或允许溢出）
   - 深色覆盖写死的浅色/深色：检查插件有没有 `data-theme` / `.pa-dark` 之类运行时会加上的类，必要时在宿主去掉类 + 覆盖
   - 底部导航、按钮：`min-height:36–46px`、`border-radius:999px`
6. **注册与缓存**
   - `plugin-host.js` 引用插件脚本时带版本参数（`?v=YYYYMMDDx`）
   - `phone.js` 里 `plugin-host.js?v=...`（5 处）与皮肤参数同步更新
7. **验证**
   - `node --check` 所有改动 JS
   - 酒馆里 Ctrl+F5 → 小手机 → 打开 App → 测试功能；
   - 离开 App / 返回桌面：确认插件浮层、弹窗没有残留（如柏宝绘 `.bbi-overlay` 需在 detach 时关闭）
   - 故事神谕浮窗这类要显示在主聊天页面的元素：挂到 `top.document.body`

## 3. 改造后：上架与更新登记

1. 在 `appstore/registry.json` 的 `apps` 里登记该插件（`upstream` 仓库、`upstreamBaseline.sha/date`、`baseVersion`，并把二改点写进 `customizations` 数组，商城升级时用来提示「会保留什么」）。
2. 在 `releases` 顶部加一条：新 `version`、`date`、`title`、`notes`（用户会在商城「更新」里看到这些内容）。
3. 推送到 `justinstar123/ST-iPhonie-SanChuang`（`origin`）；服务器上通过酒馆扩展更新（`/api/extensions/update`）拉到新版本。
4. 更新注意：上游作者更新后，先用本 Skill 对照 diff（`tools/sync-upstream.mjs` 用于小手机本体；插件用各自仓库的 `upstream` remote），只合入必要改动，保留我们的适配与皮肤（见第 5 节）。

## 4. 应用商城里的 AI 改造与三类更新（v4.4.0 起）

- 在「发现」页填插件仓库：
  1. 「AI 改造 / AI 草稿」：商城本地抓 `manifest.json` / 入口脚本 / CSS，自动提取上面的摘要（不把整份源码发给模型）→ 交给**小手机当前模型**（如 DeepSeek 4.1 Flash），输出：类型、入口线索、风险、改造步骤、`phone-skin.css` 草案；结果只保存为草案/可复制。
  2. 「适配给小手机」：把同一份本地摘要 + 改造要求复制给助手（小手机这边），按第 1–3 节合入并发布新版；不需要重复拉取摘要。
- 三类插件在商城里的处理：

| 插件状态 | 商城里看到什么 | 怎么更新 |
|---|---|---|
| 原版扩展（未二改，酒馆里已装） | 更新页「原版扩展（未二改）」：原作者版本 / 最新提交 / 更新内容 | 从扩展 `manifest.json` 的 `homePage` 找到 GitHub 仓库，对比上游版本与提交；点「更新」调酒馆 `/api/extensions/update`（`git pull`），刷新后生效。没写主页或二改版不自动更新 |
| 定制过的内置插件（二创/三创） | 「内置插件」：原版有更新时显示紧凑卡片（默认收起明细） | 点卡片「让 AI 帮我升级」打开引导弹窗 → 复制升级指令发给电脑端 WorkBuddy（有文件/Git/部署能力；不要发给小手机内置「助手」聊天 App）→ 助手按第 5 节合入上游、保留定制清单并发布新版 → 用户回商城点「检查更新 / 立即更新」。商城「立即更新」只拉二创仓库已适配好的版本，不会覆盖定制 |
| 全新插件（没装过） | 发现页「安装原版 / AI 改造 / 适配给小手机」 | 先装原版在酒馆里用；「适配给小手机」复制请求（含摘要）给助手 → 按第 1–3 节做成内置 App 并发布 |

## 5. 内置插件跟随上游升级（保留二改）

1. **基线**：以 `appstore/registry.json` 的 `apps[].upstreamBaseline.sha` 为当前内置基线，`apps[].customizations` 为必须保留的二改清单；插件目录 `来源说明.md` 要与代码一致。
2. **拉上游**：把 `app.upstream` 克隆/更新到临时目录，看 `git log base..HEAD --oneline` 与 diff；只关心上游的修复与新功能。
3. **三方合并**：把「上游 base → 上游 HEAD」的差异当作补丁，逐个文件合到我们的插件文件；冲突或旁路处以 customizations 为准（删绘台、浮窗挂主页面、标签单行、分段按钮 flex、文案精简、`phone-skin.css`、host shim）。上游新功能能接就接，接不上要在发布说明里写清。
4. **验证**：`node --check` 全部改动的 JS；`plugins/r3/index.js` 是 CRLF，改后保持 CRLF；皮肤只写小手机主题变量；缓存参数 `?v=` 递增。
5. **登记**：`upstreamBaseline.sha/date` 改成新 HEAD，`baseVersion` 同步；`releases` 顶部升版本，写清「上游改了什么 + 我们保留了什么」；更新插件 `来源说明.md`。
6. **发布**：push 二创仓库 → 服务器 `/api/extensions/update` → 商城「检查更新」可见 → 「立即更新」拿到新版。
7. **边界**：商城「立即更新」只拉二创仓库里已适配好的版本；上游新提交本身不会直接进内置版，必须走上面流程适配发布。
