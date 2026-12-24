# 08 · 设计系统

## 1. 设计原则

1. **论文是主角**：标题、作者、摘要的字号、字重、留白优先于一切装饰；界面的视觉重量集中在文字上。
2. **克制**：毛玻璃只在浮层（顶栏、底部标签栏、抽屉 / 弹层）出现；不铺在阅读区域。
3. **现代**：大留白、清晰层级、少边框多留白、单一强调色、圆角柔和、动效短而准；不用拟物阴影、不用渐变大标题、不用老式卡片边框与彩色图标堆叠。
4. **快**：动效只做 `transform` / `opacity`，首屏不等待动画；任何动效在 `prefers-reduced-motion` 下关掉。
5. **无障碍不是可选项**：对比度、触控尺寸、键盘操作、读屏标签、动态字体从第一天就有。
6. **不出现「推荐」**：文案、按钮、排序里都没有这个词，也没有该动作。

---

## 2. 色彩令牌

| Token | 浅色 | 深色 | 用途 |
| --- | --- | --- | --- |
| `--bg` | `#F6F7F9` | `#0B0E13` | 页面底色 |
| `--surface` | `#FFFFFF` | `#131821` | 卡片 / 面板 |
| `--surface-2` | `#EEF1F5` | `#1B222D` | 次级底（输入框、嵌套块） |
| `--ink` | `#101418` | `#E7EAF0` | 主文字 |
| `--ink-2` | `#4B5563` | `#A4ADBA` | 次文字 |
| `--ink-3` | `#6B7280` | `#7C8694` | 辅助文字 / 时间 |
| `--line` | `rgba(16,20,24,.26)` | `rgba(231,234,240,.10)` | 分割线 / 边框 |
| `--accent` | `#1D4ED8` | `#8AB4FF` | 强调、链接、选中 |
| `--accent-weak` | `rgba(29,78,216,.10)` | `rgba(138,180,255,.14)` | 强调底 |
| `--ok` | `#15803D` | `#4ADE80` | 已认证 / 成功 |
| `--warn` | `#B45309` | `#FBBF24` | 提示 / 待同步 |
| `--danger` | `#B91C1C` | `#F87171` | 错误 / 已撤销 |
| `--glass-bg` | `rgba(255,255,255,.72)` | `rgba(19,24,33,.68)` | 浮层毛玻璃底 |
| `--glass-line` | `rgba(16,20,24,.20)` | `rgba(231,234,240,.12)` | 毛玻璃高光边 |

已核算对比度（WCAG 2.x）：`--ink` 对 `--bg` 浅 17.3 : 1、深 16.0 : 1；`--ink-2` 浅 7.1 : 1、深 8.5 : 1；`--ink-3` 浅 4.5 : 1、深 5.2 : 1（均 ≥ 4.5 : 1）；`--accent` 浅底 6.7 : 1、深底 9.3 : 1。

- 语义色只用在徽章、状态点、边框；不用大面积铺色。
- 颜色不单独承载信息：每个徽章都有文字（如「已认证」「未签名」）。
- 深色模式由 `prefers-color-scheme` 驱动，用户可在设置里强制「浅色 / 深色 / 跟随系统」；手工选择写 `data-theme` 到 `<html>`。

---

## 3. 字体与排版

| 角色 | 字体栈 | 字号 / 行高 | 字重 |
| --- | --- | --- | --- |
| UI 字体 | `-apple-system, "SF Pro Text", "Segoe UI Variable", "PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif` | 15 / 22 | 400–600 |
| 论文标题（列表） | 同 UI，负字距 `-0.01em` | 18 / 25，最多 2 行（超出省略） | 600 |
| 论文标题（详情） | 同 UI | 28 / 36（窄屏 24 / 32），`clamp(1.5rem, 3.2vw, 1.9rem)` | 650 |
| 摘要 / 正文 | 同 UI | 16 / 27；行宽上限 38em | 400 |
| 元数据 / 时间 | 同 UI，`font-variant-numeric: tabular-nums` | 13 / 18 | 450 |
| 徽章 / 标签 | 同 UI | 11.5 / 16 | 500 |

- 中文行高不低于 1.55；英文 `letter-spacing: -0.005em`。
- 根字号 16 px；所有尺寸用 `rem`，尊重系统字体缩放；禁止用 `px` 写文本容器高度。
- 数字（分数、日期、计数）用等宽数字对齐。
- 不引入网络字体；字体子集只随壳打包。

---

## 4. 间距、圆角、层级

| 项 | 值 |
| --- | --- |
| 间距阶 | 4 / 8 / 12 / 16 / 20 / 24 / 32 / 40 / 56（`--s1`…`--s9`） |
| 圆角 | `--r-sm: 10px`（徽章、输入框）· `--r-md: 16px`（按钮、浮层内块）· `--r-lg: 20px`（面板）· `--r-xl: 28px`（抽屉、弹层）· `999px`（胶囊）；论文流的一行一篇不加圆角（无框） |
| 边框 | 1 px `--line`；输入聚焦 2 px `--accent` |
| 阴影 | 仅浮层：`0 12px 40px rgba(0,0,0,.14)`（浅）/ `0 16px 48px rgba(0,0,0,.5)`（深）；卡片不用阴影，用 1 px 边框区分 |
| 分隔 | 优先留白；必须分隔时用 `--line` 1 px；不用粗线、不用双线 |

---

## 5. 毛玻璃（Glass）

**只允许**三处：

| 层 | 规则 |
| --- | --- |
| 顶栏 `AppBar` | 滚动内容从其下方经过时显示玻璃底；`backdrop-filter: blur(20px) saturate(1.6)`；底边 1 px `--glass-line` |
| 底部标签栏 / 侧栏 | 同上，`blur(24px)`；移动端加 `padding-bottom: env(safe-area-inset-bottom)` |
| 抽屉 / 弹层 / 轻提示 | 底部 sheet 用 `--glass-bg` + `blur(32px) saturate(1.7)`，圆角 28，1 px `--glass-line` 边；遮罩 `rgba(16,20,24,.28)` + `blur(18px) saturate(1.3)`；轻提示 Toast 用 `--glass-bg` + `blur(24px) saturate(1.6)`，1 px `--glass-line` 边；不支持 `backdrop-filter` 时三者落回实底 |

```css
.glass {
  background: var(--glass-bg);
  -webkit-backdrop-filter: blur(20px) saturate(1.6);
  backdrop-filter: blur(20px) saturate(1.6);
  border-bottom: 1px solid var(--glass-line);
}
@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
  .glass { background: var(--surface); }
}
```

- **禁止**：论文流、详情正文、列表项使用毛玻璃（阅读区域必须实底，避免文字对比被背后的内容干扰）。
- 同屏最多 3 个元素有 `backdrop-filter`；滚动列表里的元素不加。
- 玻璃层下方不叠复杂图片；深色下降低透明度 ∶ `--glass-bg` 深色取 0.68。

---
## 6. 组件规范

| 组件 | 关键规格 |
| --- | --- |
| `AppBar` | 高 56（移动）/ 64（桌面）；左侧返回或页面标题；标题 17 / 600；右侧最多 2 个图标按钮（44×44 热区） |
| `TabBar`（移动） | 4 项：**论文流 / 发布 / 订阅 / 我的**；图标 24 + 标签 11；高 56 + 安全区；选中用 `--accent`，未选中用 `--ink-3` |
| `SideRail`（≥ 600 宽） | 72 px 图标栏或 232 px 展开栏；同一组四项 + 底部设置 |
| `PaperRow`（论文行） | 一行一篇的纯文本行：无卡片框、无圆角、无底色，上下内边距 16，行间 1 px `--line` 分隔线（首行无）；内容顺序：标题（最多 2 行）→ 信息行 → 徽章行（有标记时）；**不用玻璃** |
| `PaperRow` 信息行 | 作者 · 分类 · 期刊（有 `venue` 时）· 发布时间（`YYYY/MM/DD`）· 来源数，**全部同一行、紧凑**（13 px，纯文本「 · 」分隔，无小方块）；不换行，作者过长省略；**不显示排序分值 `S`**，也不放版本数与我评分 |
| `Badge` | 11.5 px，圆角 999，tonal 底 + 文字：`已认证`（ok）、`声明作者`（ink-2）、`未签名`（warn）、`有异议`（warn）、`已撤稿 / 已移除`（danger）、`未收录`（ink-3） |
| `CategoryChip` | 11.5 px、`--r-sm` 描边胶囊，可横向滚动；主分类在第一个且字重 600 |
| `RatingSlider` | 0–10 整数，滑块高 44 热区；当前值大字 24；刻度点每 1 分；拖到整值有 10 ms 轻震（安卓 / iOS）；键盘 ← → 可调；松手即提交 |
| `CommentComposer` | 底部 sheet；`textarea` 自动增高至 6 行；右下角字数（4000 上限）；发送按钮仅在有内容时可点 |
| `BottomSheet` | 顶部圆角 28 + 玻璃；拖拽把手 36×4；下滑关闭（或点遮罩）；高度上限 88vh |
| `Dialog` | 桌面用居中卡片；移动端一律改为 BottomSheet |
| `SegmentedControl` | 排序切换：标准 / 纯时间 / 时间正序 / 自定义；移动端放进 BottomSheet 里选 |
| `Toast` | 底部（移动）或右下（桌面），最多 1 行 + 动作（如「撤销」），1.8–3 s 自动消失 |
| `Banner` | 置顶细条：离线、待同步、外部修改、身份异常；1 行，可展开 |
| `Skeleton` | 浅色淡扫光不过 1 次；列表 3 行占位；不闪烁、不循环过快 |
| `EmptyState` | 一句说明 + 一个主操作 |
| 图标 | 线性（Lucide 风格），描边 1.5，20 / 24；不用彩色图标 |

- 所有可点元素热区 ≥ 44×44（移动） / 32×32（桌面，鼠标）；相邻热区间距 ≥ 8。
- 焦点态：2 px `--accent` 轮廓 + 2 px 偏移；不用 `outline: none`。

---

## 7. 响应式与布局

| 断点 | 宽度 | 导航 | 论文流 | 论文详情 | 页面边距 |
| --- | --- | --- | --- | --- | --- |
| `xs` | < 600 | 底部标签栏 | 单列列表 | 全屏单列；底部固定操作条 | 16 |
| `sm` | 600–1023 | 左侧 72 px 图标栏 | 单列列表 | 单列 720 居中 | 24 |
| `md` | 1024–1439 | 左侧 232 px 栏 | 单列列表 | 双栏：主 720 + 侧 320 | 32 |
| `lg` | 1440–1919 | 232 px 栏 | 单列列表 | 主 760 + 侧 360，整体居中 | 40 |
| `xl` | ≥ 1920 | 232 px 栏 | 单列列表（内容最大宽 1560 居中） | 同 `lg` | 48 |

- **论文流是单一列表**：一行一篇（`ul.feed-list > li > .paper-row`），没有卡片框、没有分类小方块、没有分组标题；行与行之间用 1 px 分隔线，首行不加线。列表与上方的搜索 / 排序控件同宽（`max-width: 920px` 居中）。
- **论文流分页**：一次加载 20 条（`FEED_PAGE_SIZE = 20`，`src/lib/paging.ts` 的 `usePagedList`），滑到列表末尾（列表末尾哨兵 `.feed-sentinel` 进入视口）自动加载后续 20 条，加载完哨兵消失；搜索词或排序方式变了回到第一批 20 条。作者页的论文列表用同一套分页。五端（网页 / macOS / Windows / iOS / Android）一致。
- 详情页条目信息栏宽不超过 38em；侧栏放「分数构成、来源、版本、认领」。
- **论文阅读页（`/read/:paperId`）是独立全屏页**：不套侧栏 / 底栏 / 顶栏（`position: fixed; inset: 0`），正文阅读区边距移动 16、≥600 为 32，行宽上限 48em；LaTeX / Lean 源码与 PDF 阅读器铺满余下视口高度并独立滚动。详情页不内嵌正文，只给「阅读论文」入口与正文文件清单。
- 页面内容与顶栏之间必须留间距：`.app-main` 各断点顶部内边距不得为 0（移动 20 px，≥1024 为 24 px）。
- `< 600 px` 不显示左侧栏（`.siderail` 隐藏），只用底部标签栏；≥ 600 px 才出现侧栏。
- 320 / 360 / 375 / 414 / 600 / 768 / 834 / 1024 / 1280 / 1440 / 1728 / 2560 宽都要测；`min-width: 320px` 不出现横向滚动（分类条与版本列表除外，它们自身可横滑）。
- 移动端：`viewport-fit=cover`，安全区 `env(safe-area-inset-*)`；底部操作条避开手势区。
- 桌面窗口（Tauri）：默认 1280×840，最小 960×640；应用菜单精简；无系统标题栏装饰时不遮按钮。
- 文字缩放 200%：不截断、按钮不重叠（用 `rem` 与换行）。
- 横屏手机：底部标签栏不显示（高度 < 500 px 时改为侧栏图标或顶栏菜单）。

---

## 8. 动效

| Token | 值 | 用途 |
| --- | --- | --- |
| `--dur-1` | 120 ms | 按下、悬停 |
| `--dur-2` | 180 ms | 切换、徽章 |
| `--dur-3` | 240 ms | 页面转场、抽屉 |
| `--dur-4` | 320 ms | 大面板 |
| `--ease` | `cubic-bezier(.2,.7,.2,1)` | 标准 |
| `--ease-out` | `cubic-bezier(0,0,.2,1)` | 进场 |

- 只动 `transform` 与 `opacity`；不动布局属性。
- 页面转场：共享元素（卡片 → 详情标题）可选，但不得超过 280 ms；性能不够就降级为淡入。
- `prefers-reduced-motion: reduce`：动效时长 0，滚动平滑关闭。

---

## 9. 文案与格式

- 中（默认） / 英双语；所有字符串放 `opp-i18n` 字典，不硬编码在组件里。
- 文案语气：直白、具体、少形容词；报错先说发生了什么再说怎么办（例：「没连上仓库：令牌已过期。重新授权后再试。」）。
- 时间：相对时间（「刚刚」「3 小时前」「2 天前」）< 30 天；之后显示 `YYYY-MM-DD`；悬停 / 长按显示 UTC 与「锚定时间」说明。**论文行的发布时间一律用绝对日期 `YYYY/MM/DD`**（本地时区、月日补零），不用相对时间、不得只写到年。
- 数字：分数一位小数；评分整数；日期按 `YYYY/MM/DD` 补零。
- 术语与协议一致：`anchor` 显示为「锚定时间」，`unlisted` 显示「未收录」，`entry_removed` 显示「已移除」；不发明「推荐值」「热度」等说法。
- 界面语言切换即时生效，不重启。

---

## 10. 图标与品牌

- 图标（App 图标与网页 favicon 同一套）：品牌蓝 `#1D4ED8` 圆角方底（rx 29）+ 白色折角纸页（三条镂空文字线、折角 `#A9BCF0`）+ 右上方飞出的白色纸飞机 —— 纸页＝论文，纸飞机＝分享。母版 `apps/web/public/icon.svg`，同一图形派生五端：网页 `icon.svg` / `favicon-32.png` / `icon-192.png` / `icon-512.png`（manifest）/ `apple-touch-icon.png`；桌面 `apps/desktop/src-tauri/icons`（icns / ico / 各尺寸 PNG）；iOS `AppIcon-512@2x.png`（1024 全出血、无透明）；Android 自适应图标（底色 `#1D4ED8`、前景图形在 66dp 安全圆内，另备圆角与圆形 `ic_launcher`）。iOS 与 Android 的 App 图标不带圆角，圆角由系统裁。
- 品牌色只有 `--accent` 一个；不用渐变 Logo —— 图标是纯品牌蓝底，图形只有白与折角浅蓝 `#A9BCF0`。
- 启动页背景 `--bg`，居中图标 + 产品名，不加标语。
- 空态只用文字说明与一个主操作，不引入插画库。

---

## 11. 令牌交付

- 所有颜色、间距、圆角、动效写成 CSS 自定义属性，集中放在 `apps/web/src/styles.css` 的 `:root` 段；组件只引用变量，不写死颜色。
- 主题切换：`<html data-theme="light|dark">`，未设置时按 `prefers-color-scheme`。
- 设计与实现的一致性以本文件为准；组件补丁需同步更新本表。

---

## 12. 等待提示

任何超过约 120 ms 的等待都必须看得见，不允许「点了没反应」。覆盖全部页面与四端（网页、桌面、移动共用同一套 `apps/web` 前端）。

| 层 | 规则 |
| --- | --- |
| 触发按钮 | 等待期间按钮禁用并换成 **转圈 +「处理中…」**（`Working` 组件），带 `aria-busy="true"`；操作结束后恢复原标签 |
| 全局提示 | 任一接口调用或密钥派生在跑时：顶部 3 px 进度条（`--accent` 扫光）+ 顶部居中的毛玻璃胶囊（转圈 +「处理中…」，`--glass-bg` + `blur(24px) saturate(1.6)` + 1 px `--glass-line`，`@supports` 落回实底），层级高于弹层与轻提示（z-index 70 / 71） |
| 首次加载 | 会话恢复期间显示转圈 +「加载中…」 |
| 计数口径 | `api()` 调用（网页后台与本机引擎同路）与 Argon2id 密钥派生（创建身份、解锁、导出 / 导入 `.oppkey`）全部登记进全局活动计数；同步重计算先等一帧把提示画出来再开始算 |
| 延迟出现 | 全局提示 120 ms 后才出现，短请求不闪烁；按钮内的「处理中…」立即出现 |
| 减少动态 | `prefers-reduced-motion: reduce` 下动画停转，文字提示仍在 |

```css
.spinner { animation: spin 0.8s linear infinite; }
.busy-bar { position: fixed; left: 0; right: 0; top: 0; height: 3px; z-index: 70; }
.busy-pill { background: var(--glass-bg); border: 1px solid var(--glass-line); backdrop-filter: blur(24px) saturate(1.6); }
```


---

## 13. Markdown 正文

论文正文里的 Markdown 用 **MarkUp** 解析器（LostAbaddon，v1.2.0）：

- `apps/web/public/vendor/markup.js` 原样内置，`index.html` 里以经典脚本加载（挂 `globalThis.MarkUp`）。它是按非严格模式写的，当 ESM 导入时表格会在 `total` 处抛错，所以不能走 `import`。
- `apps/web/src/markup.css` 是它的配套样式：选择器与结构与 vendor 的 `markup.css` 一致，容器类为 `.paper-markdown`，颜色改接本文件的令牌（`--ink` / `--surface-2` / `--line` / `--accent` / `--ok` …），明暗主题共用一套。
- 解析在 `apps/web/src/lib/markup.ts` 的 `renderMarkupDocument()`，返回 `{ html, hasMath }`：选项与 ai-cli-bridge 的正文一致（`singleSection`，不出目录 / 术语表 / 资源清单 / 作者 / 标题）；解析器缺失或抛错时退回转义纯文本（`hasMath: false`）。
- **白名单清理**（`apps/web/src/lib/sanitize.ts`）：MarkUp 会透传原文里的 HTML（`<script>`、`onerror`、`javascript:` 链接都能过），而正文来自任意发布者；所以解析结果先过白名单再 `innerHTML` —— `script` / `style` / `iframe` / `form` 等连内容丢掉，不认识的标签去壳留字，属性只留白名单（`href` / `src` 只认 http(s) 与 mailto，链接补 `target="_blank"` 与 `rel="noopener noreferrer nofollow"`）。
- **块边界补空行**：MarkUp 的引用 / 列表要连续两个空行才结束，只隔一个空行时后面的块会被吞并（引用吞列表、无序吞有序）。`separateBlocks()` 在解析前把「只隔一个空行、两边是不同种类的裸块（引用 / 无序 / 有序）」补成两个空行；松散列表、缩进嵌套与代码围栏内不动。
- **公式（MathJax 4.1.3，按需加载）**：`apps/web/src/lib/mathjax-bridge.ts` 移植自 ai-cli-bridge 的 `markup-mathjax-bridge.js`，协作口径一致：
  - 解析前先把 `$$…$$`、`\[…\]`（块）与 `$…$`、`\(…\)`（行内）取出换成占位标记 `%MATHJAX:BLOCK:n%` / `%MATHJAX:INLINE:n%`，免得算式里的 `_` `*` `\\` 被 MarkUp 当 Markdown 语法吃掉；围栏代码块与行内代码里的 `$` 一个字符都不动。
  - `$…$` 按 Pandoc 口径：同一行内、开 `$` 后非空白、闭 `$` 前非空白、闭 `$` 后非数字，`$233`、`$5 与 $10` 不算公式；正文里还有真公式时，含字面 `$` 的片段包进 `<span class="mathjax_ignore tex2jax_ignore">`，免得 MathJax 把两个 `$` 配成公式。
  - 顺序：取公式 → MarkUp 解析 → 白名单清理 → 把占位标记换回公式原文（`&` `<` `>` 先做 HTML 转义）。
  - `hasMath` 为真时 `<Markdown>` 组件才调用 `renderMathJaxForMarkUp()`：首次按需加载 `/vendor/mathjax/4.1.3/tex-svg.js`（SVG 输出，字体内置；非拉丁 / 数学变体按需从 `/vendor/mathjax/4.1.3/font/svg/dynamic/` 取），再 `typesetClear → typesetPromise`；没有公式的正文不加载。
  - 无障碍（语音 / 盲文 / 表达式浏览器）与右键菜单全关：`options.enableEnrichment / enableSpeech / enableBraille / enableExplorer` 为 false，且 `options.menuOptions.settings` 的 `enrich / speech / braille` 也要 false —— 4.x 的菜单设置会盖掉前者，不关它还会去加载 `sre/speech-worker.js`（约 4.5 MB 的语音引擎）。
  - 源文件：npm `mathjax@4.1.3` 的 `tex-svg.js`、LICENSE 与 npm `@mathjax/mathjax-newcm-font@4.1.3` 的 `svg/dynamic`，放在 `apps/web/public/vendor/mathjax/4.1.3/`（出处写在该目录的 `VERSION.txt`）；升级时换版本目录并改 `mathjax-bridge.ts` 的 `MATHJAX_VERSION`。
  - 样式：`markup.css` 末尾的 `mjx-container` 规则（块公式 `display: block`、超宽横向滚动）。
- 支持：标题（h1–h6）、段落、粗体 / 斜体 / 删除线、行内代码、代码块（带语言）、无序 / 有序 / 嵌套列表、任务列表（`- [ ]` / `[-]` / `[v]` / `[x]` → `li.task`，状态由 CSS 画出）、引用、表格（含对齐）、分隔线、链接、图片、`<sup>` / `<sub>` 等内联 HTML、公式（`$…$` / `$$…$$` / `\(…\)` / `\[…\]`，MathJax 排版）。Mermaid 不渲染（未接 Mermaid 桥）。
