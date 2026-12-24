# OpenPaper 客户端与后台 · 文档集

| 项 | 值 |
| --- | --- |
| 产品 | OpenPaper |
| 应用标识 | `com.cyprite.openpaper` |
| 版本 | 1.0.0 |
| 端 | iOS、Android、macOS、Windows、网页 SPA（含网页后台） |
| 规范依据 | [OpenPaperProtocol 1.0.0](https://github.com/LostAbaddon/OpenPaperProtocol/blob/master/OPP-Protocol-v1.0.0.md)、OpenPaper 应用设计方案 1.0.0 |

本目录是 OpenPaper 五端应用与网页后台的实现规格：把协议与应用设计方案里面向实现的条款，展开为可以直接开工的文档（模块、数据表、接口、流程、设计令牌、验收口径）。

协议文本是数据格式与校验规则的唯一准则；本目录文档与协议冲突时以协议为准，与产品需求冲突时以需求为准。

---

## 文档索引

| 文档 | 内容 |
| --- | --- |
| [01-product-scope.md](01-product-scope.md) | 产品范围、角色、五端形态、需求对照、非目标 |
| [02-architecture.md](02-architecture.md) | 系统架构、代码仓库布局、数据流、信任边界 |
| [03-protocol-core.md](03-protocol-core.md) | 协议核心库：规范化与签名、`paper_id`、TOFU、锚定、别名、认领、评分、排序、测试向量 |
| [04-git-integration.md](04-git-integration.md) | Git 平台适配、仓库探测、**空仓库初始化**、提交与冲突、拉取与外部修改 |
| [05-auth-and-identity.md](05-auth-and-identity.md) | 五端登录、登录中继、本机档案、网页后台账号、跨端设备授权与 `.oppkey` |
| [06-web-backend.md](06-web-backend.md) | 网页后台：进程结构、表结构、API 清单、抓取调度、账号隔离、安全 |
| [07-web-offline.md](07-web-offline.md) | 网页端 Service Worker、离线阅读与离线评分评论、重连同步 |
| [08-design-system.md](08-design-system.md) | 视觉语言：克制的毛玻璃、配色、字体、组件、响应式与无障碍 |
| [09-ux-flows.md](09-ux-flows.md) | 导航结构、≤3 次操作规则、手机滑动手势、各任务流程与空态 |
| [10-client-shells.md](10-client-shells.md) | 四端外壳（Capacitor / Tauri）、本地表、密钥存放、后台任务、构建发布 |
| [11-testing-and-acceptance.md](11-testing-and-acceptance.md) | 测试层级、验收清单、黄金测试向量、占位凭据与联调准备 |

阅读顺序：01 → 02 → 03 → 04 → 05 → 06 → 07 → 08 → 09 → 10 → 11。

---

## 用词约定

- **必须**：验收必查项，做不到不算完成。
- **应当**：默认做法；偏离需在实现说明里写明理由。
- **可以**：可选项，不影响验收。
- 「点击 / 触碰次数」按 [09-ux-flows.md](09-ux-flows.md) 的定义计数：从任一一级入口（论文流 / 订阅 / 我的）开始，到动作完成为止的点击或触碰次数，不含文字输入；不常用功能允许更深。
- 文档中出现的所有时间均为 UTC（`YYYY-MM-DDTHH:MM:SSZ`），界面显示按本机时区。
- 中文引号用「」，英文与数字之间留空格。

## 运行与技术底座（速查）

| 项 | 选择 |
| --- | --- |
| 语言 | TypeScript（单一代码库，pnpm workspace） |
| 前端 | React SPA，五端共用同一套界面与业务逻辑 |
| 移动壳 | Capacitor（iOS / Android） |
| 桌面壳 | Tauri 2（macOS / Windows） |
| 网页后台 | Node + TypeScript + SQLite（每账号独立库） |
| 网页端本地存储 | IndexedDB + Service Worker |
| 四端本地存储 | SQLite |
| 规范核心 | `opp-core` 纯函数库（无平台依赖） |

各模块职责见 [02-architecture.md](02-architecture.md)。

## 硬性约束（所有端一致）

1. 界面上没有「推荐」：没有推荐字段、推荐角色、推荐按钮与推荐入口。
2. 发布人、作者、评分评论者三类角色分离；作者身份以签名认领为准，发布只代表「这里列了一篇论文」。
3. 私钥只在本机；网页端的私钥也只在浏览器内（口令加密存 IndexedDB），不进后台。
4. 仓库地址来自用户：任何端接入 Git 仓库时，地址都是用户在运行时录入或由配置注入的，不内置、不写死。**空仓库必须先走初始化流程**，该流程适用于所有端、所有用户录入的仓库。
5. 所有常见操作 ≤3 次点击完成；手机端的常见动作优先用滑动而非按钮；网页端适配窄屏到超宽屏的各种尺寸。
6. 网页端支持离线阅读、离线评分与离线评论，重连后自动同步。
7. 应用版本 1.0.0，与协议 1.0.0 配套。
