# 当前项目状态

当前源码、本地体验版和 [GitHub 正式版](https://github.com/zengbbxx11/FTW/releases/tag/v3.6.10) 均为 **3.6.10 / Schema 56**。下列构建与验收按版本倒序记录，历史限制仅描述当时行为。

| 要查的内容 | 入口 |
| --- | --- |
| 日常使用与接入 | [工作台手册](USER_GUIDE.md) · [快速接入](FTW-Agent-Quickstart.txt) · [任务模板](FTW-Agent-Workflows.txt) |
| 数据含义与权限 | [CRM 接口](CRM_API.md) · [MCP 操作](MCP_MAIL.md) · [桌面与 Agent 对照](ui-review/HUMAN_AGENT_PARITY.md) |
| 维护与交付 | [架构与迁移](ARCHITECTURE.md) · [变更记录](CHANGELOG.md) · [验收用例](ACCEPTANCE_TESTS.md) · [发行流程](RELEASING.md) |

## 3.6.10 正式发行 · 2026-12-28

标签 [v3.6.10](https://github.com/zengbbxx11/FTW/releases/tag/v3.6.10) 指向提交 `198314a`。使用 `scripts/build-portable.ps1 -ForRelease` 生成构建 `20261228-233442-289aeb`。便携包、更新清单和 Ed25519 签名保存在 `.ftw-dev/packages/v3.6.10`。ZIP 的 SHA-256 为 `19c93a10bbd4758d415822f50cffb0d92a6695bfce0cf4fe9ee628d150e5eebd`。

GitHub 已将该版列为最新正式版，三个附件的大小和摘要与本地一致。用 FTW 更新器以 2.1.0 为当前版本在线检查更新并下载，清单签名、ZIP 摘要和四个程序均通过核验。

隔离数据验证了从 2.1.0（Schema 41）和 3.6.9（Schema 56）升级、重启与备份复核。随包 MCP 通过 2025-06-18 和 2025-11-25 两版协议测试。未通过真实 WorkBuddy 客户端或真实邮箱发信，未覆盖所有 Windows 环境。

## 3.6.10 客户跟进定位

从客户动态或单据打开跟进时，工作台直接定位到目标在该客户时间线中的位置。左侧可查看同页其他跟进，单条结果用整行显示。数据结构仍为 Schema 56。

本地构建 `20261228-224751-ce8189` 已校验程序、随包指南、ZIP 摘要和签名。用隔离数据完成 3.6.9 → 3.6.10 升级、重启和备份复核。`cargo test --locked -p ftw-core --test core_process` 共 16 项通过，包括同一秒内的排序、跨页定位和客户归属。`npm run typecheck`、`npm run lint`、`scripts/test-customer-workspace.cjs` 和随包程序的两版 MCP 协议测试通过。界面使用隔离模拟数据和前端构建，未操作日常桌面窗口。

固定体验目录已用本次构建的更新器从 3.6.9 原位升级至 3.6.10。更新前已完成一致性备份，更新后核对四个程序及随包资料，业务文件哈希、103 张表的行数和已有备份均与更新前一致。SQLite 快速检查和外键检查通过。56 份迁移文件与源码提交逐字节一致。未自动启动日常工作台。

## 3.6.9 邮件审批和异常处理

工作台核对后点击一次「人工批准」即生效。发送仍需单独提交。持续授权范围内，Agent 可按当前修订提交待审和已批准的邮件。发信记录中的失败与退信可标为已处理或恢复待处理，不重发，不改变原投递结果、客户邮箱风险或统计历史。

本地构建 `20261228-184507-355786`。已校验签名、ZIP、随包文档及四个程序文件，用更新器原位更新。更新前备份，更新后业务文件哈希及原有备份一致。后续已核实日常库迁移到 Schema 56，本机 MCP 可读取持续授权状态。已验证真实异常归档、重复草稿回收、复读与审计，未新增发送尝试。未发布 GitHub Release。

- 隔离环境执行 `cargo test --locked -p ftw-core -p ftw-mcp -p ftw-ipc`。首次进程测试缺少调试版 ftw-mcp，执行 `cargo build --locked -p ftw-mcp` 后完整重跑，113 项通过。覆盖批准快照、重复批准、持续授权提交待审稿、退回限制和未知结果保护。
- `npm run typecheck`、`npm run lint`、便携构建、3.6.8 隔离升级及重启通过。`node scripts/test-mail-decisions.cjs` 使用模拟桌面接口验证 1366 × 768 和 700 × 600 的批准、标记和撤销。
- `scripts/test-mcp.mjs` 用构建及随包程序通过两版 stdio 协议，含 21 条失败跨页核查、退信、未知结果、冲突、幂等和审计。未操作真实 WorkBuddy、未在真实窗口执行人工批准、未投递真实邮件。

## 3.6.8 跟进阅读与记录

客户主页与全局跟进共用摘要时间线和详情。选中记录后查看客户反馈、沟通原文及关联业务。Agent 新增或编辑时，明确的未回复等占位文本会被拒绝。客户表达仍需核对原文。[验收记录](FTW_3.6.8_ACCEPTANCE.md)

## 3.6.7 客户主页

移除客户姓名下的经营优先级按钮及对应查询。阶段、等级和重点星标保留。工作台、客户经营及 MCP 仍可查看优先级。

## 3.6.6 外部往来与原件

已核实的普通业务往来也阻止首次开发，保留其原有业务用途。支持在后台保存不超过 32 MiB 的已发送原件。[验收记录](FTW_3.6.6_ACCEPTANCE.md)

## 3.6.5 外部发件核实与防重复开发

按账户查看已索引信头和 FTW 副本，支持按批核对外部正文与发件方式，保留独立提交和重复副本。工作台动效跟随系统。[验收记录](FTW_3.6.5_ACCEPTANCE.md)

## 3.6.4 历史发信与退信核实 · 已更新本地体验版

提交、审批、客户来源、业务用途和投递结果分别核对。健康检查可定位待分类封数、地址异常原因、收款待核实的样品单数及单张原单。迁移 0054 保留原邮件和结构化报告。[验收记录](FTW_3.6.4_ACCEPTANCE.md)

## 3.6.3 付费试样复查与样品明细 · 已更新本地体验版

样品成交可按联系人核原单，转批量跟进和今日业务按独立采购决定去重。复查日、等待事项和已失效计划分别展示。迁移 0053 只更新视图。[验收记录](FTW_3.6.3_ACCEPTANCE.md)

构建 `20261228-072401-a649dd` 已在固定目录原位更新。已通过 3.6.2 隔离升级与恢复、签名和文件核验、MCP 六种范围、内置指南复制及隔离界面复查。日常目录使用 full 和 daily 只读回查，业务数据保持一致。仓库全量 Rust 格式检查仍有差异。

## 3.6.2 使用指南与随包文档 · 已更新本地体验版

构建 `20261227-224238-4968eb`，沿用 Schema 52。内置使用指南按主题读取接入指南和任务模板的构建内容。已验证两种窗口尺寸、六种工具范围、签名和原位更新。[本次验收](FTW_3.6.2_ACCEPTANCE.md)

## 3.6.1 自主权限与业务操作复验 · 已更新本地体验版

构建 20261227-151848-11a226，Schema 52。已修复收件管理错误回执和操作归属、待核对来信建档、外部已发送查询和用途更正、资料建议处理后的任务状态。管理入口需 admin 或 full，先在 discover_workflows 指定 administration 查看命令。详见 [3.6.1 验收记录](FTW_3.6.1_ACCEPTANCE.md)。

## 3.6.0 完全自主与工作空间 · 已更新本地体验版

构建 20261227-145128-5cc3e3，Schema 52。按 Core 当前身份和授权判断管理权限，MCP 从 get_workbench_context 的 agent.crm_permissions 读取。完全自主的本机 Agent 可更正已有归因并管理调查、经验、样品收款日、星标、业务字段和视图，保留实际身份及发送约束。工作空间按三组导航。参见 [3.6.0 验收记录](FTW_3.6.0_ACCEPTANCE.md)。

## 3.5.2 客户复盘逐项复验 · 已更新本地体验版

构建 20261227-105350-279c24，Schema 52。已修正简报嵌套对象、复查计划与优先级、共享商机和企业范围收件提示。资料核对新增来源冲突，保留原始归因，待人工核实后重新纳入确定渠道。原生客户操作及来源权限以 Core 为准。见 [3.5.2 复验记录](FTW_3.5.2_ACCEPTANCE.md)。

## 3.5.1 客户复盘与 MCP · 本地验收

构建 20261227-095323-5f1019，Schema 51。简报 current、跟进复盘、资料核对、获客渠道与批次复盘已接入。先读取原件和等待对象，再决定下一步。转批量队列与通用样品建议去重，商机自身更新后可重排计划。企业来源保留判断依据，国家、实收和邮件分类证据不足时不推定。见 [3.5 验收记录](FTW_3.5.1_ACCEPTANCE.md) 和 [MCP 说明](MCP_MAIL.md)。

## 3.4.1 MCP 逐项复验 · 本地验收

构建 20261226-222725-1a9c01，Schema 49。已更新固定体验目录。修正无效筛选、待核对与失败混合回执、邮件发送状态、工具范围导航、简报与共享任务的客户范围。接手使用 resume_input，转批量跟进可新建商机协作任务。保留本机共享权限。隔离测试包括 Codex CLI 调用与两个 SDK 客户端接力，未逐一实测第三方宿主。见 [3.4.1 复验记录](FTW_3.4.1_ACCEPTANCE.md) 和 [MCP 说明](MCP_MAIL.md)。

## 3.4.0 MCP 业务协作与可靠性 · 本地验收

Schema 49。构建 20261226-174030-8937eb。保留原工具名，新增 discover_workflows、get_customer_briefs、get_today_work、list_shared_work、coordinate_work。工具按领域导航，默认完整模式，工作台接入指南支持选择六种工具范围。客户端自报标记仅供交接，继续使用本机共享权限。批处理同时返回逐项结果和汇总，查询区分无效筛选和真实空数据。客户简报支持按模块、字段和版本批量读取。今日业务与协作任务共用 Core 视图，交接使用版本校验、幂等、审计和变更通知。详见 [MCP 说明](MCP_MAIL.md) 和 [3.4 验收](FTW_3.4.0_ACCEPTANCE.md)。

固定体验工作台已备份，使用更新器原位升级。核验签名、文件、原有备份、31 张业务表、完整性、外键、所有在用客户简报与未变化结果。隔离测试覆盖 Codex CLI、MCP TypeScript 和 Python 客户端、两版协议、并发接手、恢复及浏览器界面。未修改第三方配置，未验证其余客户端桌面版、未在日常工作台操作真实邮件，未发布 GitHub Release。

## 3.3.2 业务摘要与提醒 · 本地验收

[开发守则](../AGENTS.md#业务信息取舍与验收)明确默认视图的信息取舍、来源、时间与跨入口验收要求。Schema 48 重建相关视图。工作台、公司、客户、样品订单与商机概况统一检查联系依据，保留原始时间线与审计。Agent 摘要区分内部笔记和实际联系，注明更多记录，进行中的商机进展和承诺对应同一采购决定。资料更新时间与业务日期分开。相同内容的跟进、单据和批次保存不再抬高业务版本。经营交接省略相邻相同的商机快照。到期复查与商机承诺分开，保留原件变化提醒。报表区分没有样本和零转化。客户页去掉重复身份字段，审计编号按需展开。详见 [CRM 接口](CRM_API.md)和[验收用例](ACCEPTANCE_TESTS.md)。

本机构建 20261226-142150-cec626。通过 Rust 工作区 release 测试、前端 lint、类型检查、生产构建、变更刷新、客户动态、两版 MCP 协议、订单、商机与经营回归、千条隔离分页及 Chromium 界面测试。经营界面使用隔离 MCP，其他界面含模拟桌面接口。已从 2.1.2、3.3.1 隔离验证更新、重复启动、故障回退和恢复。已核对 ZIP 摘要、更新清单签名、程序与文档。固定工作台一致性备份后使用更新器原位安装，核对替换前后数据目录及原有备份。通过正常 Core 启动从 Schema 47 升至 48，核对数据库完整性、外键、22 张业务表与全部在用客户的 MCP 摘要。没有代替用户确认原件变更。未操作日常原生界面、逐个第三方客户端或真实收发信，未对外发布。Vite 仍有大于 500 kB 的分块提示。

## 3.3.1 客户动态清理 · 本地验收

客户动态仅展示近期跟进和有效寄送。取消按资料更新时间构造的样品单、历史单和批量订单条目。型号查找可定位关联跟进。样品与订单摘要只用关联跟进和实际寄送作为最近进展依据。商机原件列表不再把单据修改时间显示成业务日期。

固定工作台已从 3.3.0 原位升级，构建 20261225-115300-941f2b。Schema 47 不变，升级前保存一致性备份。已核验签名、ZIP 摘要、程序文件、随包资料、原有备份、99 张表行数及原数据文件哈希。通过前端 lint、类型检查、生产构建、动态与摘要渲染测试、隔离 Chromium 工作台搜索和跳转测试、订单与客户经营 MCP 回归、隔离原位更新及重复启动。未启动日常原生界面或发信，未发布 GitHub Release。

## 3.3.0 客户优先级与试样转批量 · 本地验收

固定体验目录已通过 FTW-Update.exe 从 3.2.0 更新至构建 20261225-085533-61d323。签名、ZIP 摘要、程序和随包文件已核验。更新前保存一致性备份，安装后核对原始文件、98 张表行数及原有备份。本机日常账户通过 MCP 完成 Schema 46 → 47，逐页核对全部在用联系人分层，为有付款依据的在跟商机追加内部复查计划。已比对回执、交接记录、今日提醒、原有人工等级与星标、客户、跟进、单据、收款日期、商机及邮件等数据。数据库快速检查通过，外键检查无异常。未发信或对外发布。

优先级按业务依据动态计算，按独立采购决定跟进付费试样。客户动态标明资料更新时间和历史样品型号，概览按实际关联跟进、寄送和非导入单据的建单时间选择最近记录。[业务规则与接口](CRM_API.md)和[使用指引](USER_GUIDE.md)已同步。

通过 Rust 工作区 release 测试、前端类型检查及构建、ESLint、Schema 导出、两版协议 MCP、订单与商机交接、并发与幂等、提醒及历史单据渲染回归。使用隔离的 1,000 名新增联系人验证筛选，334 名付费联系人分 17 页无漏项或重复。隔离升级覆盖 2.1.2 和 3.2.0 的迁移、重复启动、故障回滚与恢复。生产前端通过模拟 Tauri 接口连接隔离 Core/MCP，验证从 P1 进入跟进、登记复查和显示已安排。原生 WebView2 及各第三方客户端实机重连未测，保留 Vite 大文件提示。

## 3.2.0 付费样品成交与批量转化 · 本地验收

固定体验目录 FTW-LastTest 已由 FTW-Update.exe 从 3.1.1 原位更新到 3.2.0（20261225-083204-2fd9e0）。已核验签名、ZIP 摘要、程序与随包说明。更新前已在本机忽略目录保存一致性备份，替换后核对原数据文件、97 张表行数及原有备份。日常账户已通过 MCP 启动新版 Core 并完成 Schema 45 → 46，按原单和跟进依据补记历史样品收款日，推定日期在依据中注明。缺少收款证据的单据保留待核对。已复核工具回执、商机和来源结果，原订单及明细、客户、跟进、商机及邮件等业务记录与备份一致，数据库快速检查与外键检查通过。未发信，未对外发布。

「工作台 → 样品成交」按有效单据分别统计样品成交额和实收。商机可筛选含付费样品成交，批量确认仍单独记录。试样转批量按有日期且归属明确的采购决定去重。详见[业务口径](CRM_API.md#付费样品与批量成交320schema-46)。

隔离验证通过 Rust 工作区测试、前端检查及构建、MCP 权限与变更通知、样品和订单、经营报表与商机交接、附件保留，以及 2.1.2 和 3.1.1 升级、重启和故障回滚。覆盖同一商机多笔试样、退款归档、跨币种、无公司归属、转化天数与 30 天复查。生产前端通过模拟 Tauri 接口连接真实隔离 Core/MCP 验证。未实测原生 WebView2 和各第三方客户端重连，Vite 仍有大文件提示。

## 3.1.1 全方案复核与本地验收

固定体验目录 FTW-LastTest 已使用 FTW-Update.exe 从 3.1.0 原地更新到 3.1.1。开发构建编号为 20261224-231850-54601e，已核验签名、ZIP 摘要、10 个程序和随包文件以及验收说明。更新前一致性备份位于本机 .ftw-dev/backups/before-v3.1.1-1798125597112。更新后 95 张表计数、原数据文件及已有备份文件哈希一致。核对时日常库为 Schema 44，由日常 Windows 账户首次启动时迁移到 45。未从开发会话启动该工作台，未对外发布。

补齐需求待核对、商机与公司来源核查、联系人后续归属及批次去重、双批对照、待补单与未关联订单、同产品经验和交接筛选。详见[分项验收记录](FTW_3.1.1_ACCEPTANCE.md)。外部搜索与归纳由获准客户端承担。五个客户端实机重连、原生 WebView2 与日常库首次启动未验证。

## 3.1.0 客户经营与业务交接 · 本地体验版

已按批准方案合并交付第二至第六阶段，保留第一阶段商机。最终构建 `20261224-164840-cfe4bd`。使用原有更新器将固定 FTW-LastTest 目录从 2.1.2 更新到 3.1.0，未发布 GitHub Release。程序文件、Core、MCP、更新器和随包资料已核对。备份位于本机忽略目录 `.ftw-dev/backups/before-v3.1.0-1798118825041`。更新后 10 个程序与随包文件匹配，原有 81 张表计数、数据文件与已有备份文件一致。未启动日常工作台，更新后的真实数据库仍是 Schema 42，日常 Windows 账户首次启动时迁移到 44。不得从开发会话启动日常 Core 做验收。

- 客户管理下有商业机会和客户经营两个入口。后者提供企业经营概况、调查差异与核对、开发批次与历史核查、企业及商机来源报表、客户价值、建议与待办、成败案例、能力与经验、交接历史。已确认来源更正需保留理由。来源报表以正式企业和采购决定分别去重。
- 对应 MCP 工具为 `manage_opportunities` 与 `manage_customer_operations`。调查提议、能力及经验须人工确认后才能成为正式资料。历史回溯由桌面指定范围启动，已有资料不自动全库重整。口径见 [CRM 接口](CRM_API.md#接续写入)，使用方法见 [客户经营](USER_GUIDE.md#客户经营)。
- 当前每项商机维护一个主要合作障碍。匹配依赖明确的产品、条件、范围和有效期。复购建议来自可解释的历史间隔规则。销售经验按历史样本、提议和确认分层。外部调查与自然语言归纳由获授权客户端完成。FTW 不代为搜索、自动联系或将历史案例承诺给其他客户。
- 本机客户端共享身份，client 是交接标记。两个独立 stdio 进程已测试。WorkBuddy、Codex 客户端、Claude、DSH、ChatGPT 的真实连接器重连均未验证。实际原生桌面、真实数据迁移及休眠跨日效果待用户使用时确认。没有向真实邮箱发信或改变客户端配置。

### 3.1.0 验收记录

| 验证 | 结果 |
| --- | --- |
| Rust、Core 进程、迁移 | cargo test --workspace --release --locked --no-fail-fast 通过 107 项，含人工确认、来源更正、暂停、恢复纪元和历史业务兼容。 |
| 桌面 | TypeScript、ESLint、Vite、Tauri Windows x64 生产构建和 test-change-keys.mjs 的 7 项检查通过。仍有 Vite 大块产物提示。客户经营界面按需加载。 |
| 协议 | crm_schema 的 command、result 导出及解析通过。test-mcp.mjs 的 2025-06-18、2025-11-25 协议共验证 118 个工具、权限与接入暂停。 |
| 隔离业务 | test-orders-mcp.mjs、test-opportunities-mcp.mjs --retention、test-operations-mcp.mjs 通过。验证合并、邮件归属、共享附件、成交与分配、同企业参加两批、两次采购 5,000 和 3,000 美元、改期与暂停、退订、同步缺口及恢复、发送结果未知、条件过期和多人接续。企业数 1、商机数 2、金额 8,000 美元。人工审核另有 Rust 测试。 |
| 跨客户端 | 两个独立 MCP 进程复核同一请求回执，争写同一版本仅一笔提交，经营域版本增加一次，另一进程重新读取到新版本。单次并发及重读 29.4 毫秒，不含桌面轮询等待。 |
| 界面 | 生产前端在无头 Chromium 通过测试桥接连接隔离 MCP 和 Core，验证新增调查、资料矛盾、开发批次、成员登记、报表、商机冲突、窄窗及退出。另通过 test-neo-closeout.cjs 和 --quota。没有使用真实客户界面。 |
| 便携包 | build-portable.ps1 -ReuseNodeModules 成功。ZIP 校验和 Ed25519 清单签名通过。SHA-256 为 `ceffc67a12ae59f78d7534afd733cfd0f6bcf905bc78cd050297b963915d7327`。使用 2.1.2 和 3.0.0 隔离旧包分别完成升级、重启、故意制造冲突与恢复重试。迁移逐号提交，42 升级过程中若 44 失败，已提交的 43 保留而 44 回滚。恢复使用升级前的完整备份。 |

本机隔离测量使用相同的 1,000 项合成商机，预热后取 7 次中位数。3.0.0 和 3.1.0 清单分别 3.8、3.7 毫秒，均为 5,740 字节。搜索均 4.4 毫秒，概况均 3.4 毫秒、1,222 字节。3.1.0 经营提醒合计一次读取 0.5 毫秒、310 字节，来源报表 33.0 毫秒、4,675 字节。新增 1,000 名批次成员后，读取未处理首屏 2.5 毫秒、5,404 字节。第 44 号迁移显式新增 9 个索引。单次合成商机建库写入分别 24 与 13 毫秒，受缓存和调度影响，不能推断持续性能改善。未以这组数据外推真实业务库速度。

## 3.0.0 第一阶段 · 商业机会与业务交接

沿用已批准的升级方案，首期只落地商机和业务交接。Schema 43 追加在既有 0042 后。桌面与 MCP 使用同一商机服务。客户开发概况新增未结束数量、最近进展与下一次承诺时间。一个商机对应一次独立采购决定，可关联同一正式公司的多人、跟进、报价、业务邮件活动、样品和订单。公司改绑不符时暂停读取，联系人合并同步调整参与人。成交与订单金额分别维护。今日工作显示已约定的事项和归属、原件异常。自动整理保留商机关联联系人。详见 [共用请求和操作约定](CRM_API.md#共用请求)。

保留原有邮件保护和本机共享身份。没有给真实历史资料补建商机，也没有自动确认成交、客户关系或发信。来源记录仅保存已知业务事实，双口径来源报表、开发批次、企业调查历史、价值评估、主动建议和经验分级等后续能力尚未交付。

第一阶段的操作边界如下。

- 商机标题可由需求生成。一次更新提交完整快照。旧版回执按同一身份与请求编号查询，恢复后应重读。版本冲突不静默覆盖。桌面编辑在用户明确核对后保留改过的字段，未改字段采用当前版本，列表字段按整个列表核对。
- 草稿保留在当前打开的界面内。交接历史保存商机快照和引用版本，原信、单据和报价仍依赖原有保存状态。缺失、改绑或版本变化时需要核对。已确认公司改绑后，当前需先恢复原归属再调整关联。
- 金额在商机详情中读取，按当前有效批量订单、明确分配与原币种计算。未分配余额按订单编号展示，在多个商机查看同一张合单时不能重复相加。来源聚合报表留待后续阶段。日期在工作台本地时间显示，换时区后按原时间戳转换。

本地构建 `20261224-161728-4ffa58` 已验签，替代早先邮件来源查询仍有问题的试构建。ZIP SHA-256 为 `78935bef5c47075e4dce0d66e15cb7e1de61253df0726c456c31877fa1210fa8`。未发布 GitHub Release。固定目录 FTW-LastTest 的 2.1.2 工作台、MCP 与 Core 正在使用，交付检查退出，未对日常数据备份、迁移或替换。待保存并关闭工作台及连接器，确认释放后再做一致性备份，用最终构建的 FTW-Update.exe 原地更新并比对程序、随包说明及数据。不要把此构建当作已安装版本。

### 第一阶段验证记录

- `cargo test --release --locked --workspace --no-fail-fast` 通过，工作区 106 项通过，含 Core 进程和数据库迁移。通过 `crm_schema` command 与 result 导出并解析，确认两端包含商机。TypeScript、ESLint、Vite 和 Tauri 便携构建通过。Vite 仍提示大块产物，商机窗口按需加载。
- `node scripts/test-change-keys.mjs` 六项通过。使用 release 二进制运行 `scripts/test-mcp.mjs`，2025-06-18 和 2025-11-25 两版协议发现 117 个工具，暂停接入也阻止商机查询。运行 `scripts/test-orders-mcp.mjs` 和 `scripts/test-opportunities-mcp.mjs`，隔离验证合并、改绑、复购、并发、回执、改期、金额缺失、多币种、合单分摊、800 件分 300 和 500 寄送及整单取消。商机脚本加 `--retention` 验证原信归属、报价版本和自动整理下的共享附件保留。
- 最终包 1000 条合成在办商机，一次 MCP 清单调用首屏 20 条，data 部分 5740 字节，单次实测 5 毫秒。联系人关联查询计划命中 opportunity_by_member 覆盖索引。仅为该机样本，不代表大型真实库响应保证。
- 生产前端在无头 Chromium 下通过模拟桌面调用桥接隔离的真实 Core 与 MCP，验证 1300 和 665 像素宽度、新建、交接、Esc 返回和冲突保留。另运行 `scripts/test-neo-closeout.cjs` 及 `--quota` 模拟界面回归。没有操作日常界面、真实邮箱或修改客户端配置。未实测 WorkBuddy 等真实客户端重连、Windows 休眠跨日以及原生 WebView2 界面。
- 旧版 2.1.2 干净便携包与合成库通过更新器升级、42 → 43 迁移、重复启动、冲突迁移失败保护和从旧库备份恢复后再升级。核对了四个程序、两份 Agent 说明、ZIP 校验值和清单签名。

## 2.1.3 开发构建 · 2026-12-23

修复 WorkBuddy 加载工具清单时在 `tools[73].inputSchema.properties.command` 报错的问题。`manage_workbench.command` 由布尔 Schema 改为可选对象，保留 Core 校验与原有权限。构建 `20261223-173105-033928` 通过签名、ZIP 哈希和两版 MCP 协议测试。隔离比对 116 个工具，仅该工具定义变化。固定目录仍运行 2.1.2，待退出后备份、原地更新并在 WorkBuddy 重连验证。

## 2.1.2 本地体验版 · 2026-12-21

「Agent 发信权限」集中设置账户总上限与持续授权上限，支持按邮箱同步较低的账户上限、预览并一次保存。发件账户页仅保留跳转，单独编辑签名不会覆盖额度。Core 为逐封审批和持续授权入队核对最近 24 小时尝试及排队占用，保留 SMTP 前检查。桌面和 MCP 提供用量、实际剩余与预计释放时间，详见 [MCP 邮件说明](MCP_MAIL.md#持续授权的发送额度)。沿用 Schema 42。

开发构建 `20261221-172631-98183a`，签名、哈希与 ZIP 内容验证通过。固定体验目录已通过本次更新器原地更新，未重启。备份位于 `.ftw-dev/backups/before-v2.1.2-1797845273874`。已核对 10 个根目录文件、验收材料、数据文件、81 张表行数及 764 个原备份文件。未更改日常授权，未发送或重发真实邮件，未发布 GitHub Release。

通过 Core 单元测试 82 项、进程集成测试 14 项、MCP 两版协议、刷新测试 5 项、桌面类型检查和改动文件 ESLint。隔离 Chromium 使用模拟 IPC 跑通 `test-neo-closeout.cjs --quota` 和完整脚本，覆盖跳转、单邮箱同步、撤销和一次保存。未操作真实桌面或验证真实 SMTP。

## 2.1.1 本地体验版 · 2026-12-21

Agent 持续授权每邮箱滚动 24 小时可设 1–100 封，首次设置默认 30 封。Schema 42 保留已保存的授权、版本和安全账本要求，重建权限变更通知触发器。发件账户独立额度、每任务上限、发送间隔和其他发送检查保持原样。设置方法见 [MCP 邮件说明](MCP_MAIL.md#持续授权的发送额度)。

运行 `scripts/build-portable.ps1 -ReuseNodeModules` 生成构建 `20261221-164954-790195`，签名、哈希和 ZIP 内容核验通过。更新前无待发和发送中任务，备份位于 `.ftw-dev/backups/before-v2.1.1-1797843065196`。本次更新器已原地更新 FTW-LastTest，根目录 10 个文件与验收材料匹配，数据文件哈希、81 张表行数和 752 个原备份文件核对通过。未启动日常工作台，日常库仍为 Schema 41，下次启动自动备份并迁移。未发布 GitHub Release。

隔离验证通过 Core 单元测试 81 项、进程集成测试 14 项及 `scripts/test-mcp.mjs`。覆盖 41 升 42、授权原值及变更通知、拒绝 0 和 101、保存 100、滚动窗口过期及安全账本第 101 次拦截。未实机操作桌面或向真实客户发信。

## 2.1.0 发行构建 · 2026-12-19

[GitHub Release v2.1.0](https://github.com/zengbbxx11/FTW/releases/tag/v2.1.0) 已正式发布，标签指向源码提交 `17ba1b59546cf7665bf3b1acba831c1c79179247`，并被 GitHub 标记为最新稳定版。公开资产与本地发行包的 SHA-256 一致。

发行前修复附件导入与自动清理同时运行时的竞争，清理时核对客户文件、其他草稿、收件原文及外部发信原文的引用。隔离测试验证导入期间的事务保护、共用附件保留及独占附件清理。Schema 仍为 41。

执行 `scripts/build-portable.ps1 -ForRelease`，构建编号 20261219-145404-0717e7，签名包位于 `.ftw-dev/packages/v2.1.0`。ZIP 的 SHA-256 为 `4d0512604905801035326990123e642c76e211bd8caa2bf2ef49bcf1117c7566`。用户固定体验目录已用本次更新器原地更新，一致性备份位于 `.ftw-dev/backups/before-v2.1.0-release-1797663264705`。更新前队列无待发任务，更新后数据文件、81 张表及已有备份核对一致，数据库保持 Schema 41。

已通过三项附件整理定向测试、隔离 Schema 40 升级到 41、正式前端生产构建和签名打包。模拟 2.0.0 工作台更新到 2.1.0，核对了样例客户、邮件、受保护凭据、附件、备份和迁移。使用真实更新器从线上发现、校验并下载 2.1.0，四个程序与发行包一致。测试时 GitHub API 走直连、资产走代理；代理出口达到匿名 API 配额时可能暂时返回 403。未使用真实邮件测试，长期整理调度、真实环境备份恢复和全部 Agent 管理命令尚未完整验证。

## 2.1.0 本地体验版 · 2026-12-18

以 2.0.1 未提交工作树为基础，保留报价记录。本机构建 20261218-193141-420445，签名及 SHA-256 已核对。按 active-workbench.json 指定的 FTW-LastTest 原地更新，使用本次更新器 --no-restart --quiet。备份 .ftw-dev/backups/before-v2.1.0-1797593488295。更新后十个根目录文件与包一致，data 文件哈希、76 张业务表行数及 731 个已有备份文件核对通过。更新器额外备份九个文件。未启动日常工作台，日常库仍为 Schema 40，首次新版 Core 启动时自动备份并迁移到 41。未启用完全自主和自动整理，未发真实邮件。

本机 Agent 管理工具 manage_workbench 增加接入、账户、授权、备份、恢复、线索处理、沉睡查询和唤醒。每个 Windows 用户下共享身份。设置位于邮件中心的 Agent 发信权限。清理要求最近 24 小时内成功同步，存在相关收件、合并或未核对线索时保守跳过。仅统计沉睡人数、清理封数及正文逻辑大小，未实现磁盘净变化统计。重复管理请求编号返回已处理过的提示，调用方需核实实际结果。部分底层桌面管理服务仍记录人工来源，另查 automation_history 的请求来源。

已验证 Release Core 三项定向测试、隔离 40→41 升级与备份、两版 MCP 协议、前端构建与 Lint、模拟客户和邮件界面回归。尚未端到端验证每项管理命令、新开关实际操作、共享附件并发回收、长期调度及真实环境恢复。未发布。

## 历史版本

2026-12-16 更新。当时源码及固定体验目录程序为 **2.0.1**，数据库 Schema **40**，MCP 提供 **115 个工具**。正式发行版为 [2.0.0](https://github.com/zengbbxx11/FTW/releases/tag/v2.0.0)。

## 2.0.1 本地交付验证

客户报价复用 note 跟进和 FTW:quote:v1 分类。Core 在分页前筛选，报价和时间线共用 ID，保存时不计入联系日期。人工和 Agent 可更正原条目，真实调价须另增一条。见[使用手册](USER_GUIDE.md#报价记录)。

Release 模式 32 项 CRM 单元测试、Lint、类型检查、生产构建、四种宽度的客户界面测试和两种协议的 MCP 测试通过。界面采用模拟 IPC，MCP 使用隔离 Core。未运行全量 Rust 测试、真实收发或日常账户桌面验收。主分块仍有 Vite 体积提示。

本次构建签名、ZIP 哈希和四个可执行文件核验通过。固定目录更新前队列为空、程序已退出。一致性备份后用本次更新器将 2.0.0 原地更新至 2.0.1，核对九项随包文件、两库内容、76 张业务表及 722 个既有备份文件。未执行数据库迁移。

## 历史交付记录

截至 2026-12-05，最新正式 [GitHub Release 为 1.2.10](https://github.com/zengbbxx11/FTW/releases/tag/v1.2.10)。1.2.13 已完成本地体验版交付，源码推送与正式发行是不同的操作；是否发布 Release 以用户要求为准。

2026-12-05 交接检查发现固定体验目录中的 `FTW-Agent-Quickstart.txt` 和 `FTW-Agent-Workflows.txt` 仍标注 1.2.10。两份随包说明已在 1.2.13 体验版更新时同步。

## 2.0.0 本地交付验证

- 2026-12-15。FTW NEO 航线第一轮重设计作为 2.0.0 里程碑，统一 Cargo、桌面、Tauri 和随包 Agent 指南版本。数据库结构、邮件审批和 Agent 权限规则未因升版改变。
- 使用公开版 1.2.10 和合成客户、邮件、样品与订单数据，隔离模拟原地更新至本次 2.0.0。四程序匹配，数据从 Schema 35 升至 40，10 张样例表的记录数、代表性字段、数据库完整性和外键通过；附件、旧备份及 Schema 35 迁移前备份保留。未使用真实邮件服务。
- Release 构建、签名、ZIP 哈希及四项程序核对通过；前端 Lint、隔离 UI 收尾脚本、两种 MCP 协议及样品订单 MCP 检查通过。未运行完整 Rust 测试、真实邮箱、线上自动更新及日常账户原生桌面验收。Vite 主分块约 503 kB，仍有体积提示。
- 固定体验目录从 1.2.62 原地更新到 2.0.0，更新前队列为空且工作台、Core、MCP 均未运行。备份 .ftw-dev/backups/before-v2.0.0-1797314925634；两份数据库、76 张表、713 个既有备份及九项程序与随包文件核对一致。Schema 40 未迁移；工作台由日常 Windows 账户自行打开。
- 已发布 [GitHub Release v2.0.0](https://github.com/zengbbxx11/FTW/releases/tag/v2.0.0)，标签指向源码提交 6c53516321839fc04d28da61b1c02104dae434c1。公开下载的 ZIP、清单和签名与本地资产 SHA-256 一致。验证时当前网络的 GitHub 匿名 API 配额用尽，在线发现返回 403；联网安装与重启尚未验证。公开仓库以 [2.0.0 当前截图](ui-review/v2.0.0/README.md)展示界面，历史截图保留在本地，公开历史记录中的截图链接改为文字。

## 1.2.62 开发验证

- 2026-12-15。第一轮全局 UI 重构收尾。按原始清单记录[37 组能力的界面验收与边界](ui-review/v1.2.62/REVIEW.md)。邮件分析、异常邮箱、Agent 设置、分类回执、模板与拒发查找、CSV、自定义字段、更新入口和系统诊断集中完成。未改 Core 业务逻辑、数据库、MCP、发信规则或 WorkBuddy 配置。
- npm run build、npm run lint、node scripts/test-neo-closeout.cjs、test-customer-workspace.cjs、test-mail-scroll.cjs、test-mail-decisions.cjs、test-change-keys.mjs、test-crm-columns.mjs、test-status-colors.mjs、cargo build --release --locked -p ftw-core -p ftw-mcp -p ftw-updater、cargo test --release --locked -p ftw-core --bin ftw-core 的 3 项筛选测试和 scripts/build-portable.ps1、git diff --check 通过。旧状态色测试的纯黑假设与 1.2.47 的浅底分档不符，改测明暗区分、浅底范围及实际文字对比度。最低 4.515∶1。Vite 主分块 503.30 kB 有体积告警。未跑完整 Rust、外部 MCP、真实邮箱、多端并发、日常账户桌面验收或线上更新。测试权限配置仅预览与撤销，未实际授权。
- 构建 .ftw-dev/builds/v1.2.62/20261215-094527-efd3b4，备份 .ftw-dev/backups/before-v1.2.62-1797299145080。清单签名、ZIP SHA-256 和四程序匹配。更新前后无程序占用，排队与发送中均为零。用本次 FTW-Update.exe --apply --no-restart --quiet 原地更新 .ftw-dev/packages/FTW-LastTest，桌面实测 1.2.62。9 项程序和随包文件及验收文档匹配。两份数据库完整性、逐表内容、主库 76 张表行数、数据目录散列（除 SQLite 共享内存）与 704 个原备份文件核对一致。Schema 40 未迁移，未启动日常工作台。未提交、推送或发布。

## 1.2.61 开发验证

- 2026-12-15。[邮件中心](ui-review/v1.2.61/REVIEW.md)调整权限提示、收发件列表、收件筛选与批量操作、同步设置和阅读动作。支持从当前邮箱地址发起关键词检索、键盘定位、分栏偏好与取消回复后回到原工作区。未改动发信授权、Core 业务规则、MCP 接口和数据库。
- npm run build、npm run lint、node scripts/test-mail-scroll.cjs、node scripts/test-mail-decisions.cjs、node scripts/test-customer-workspace.cjs、cargo build --release --locked -p ftw-core -p ftw-mcp -p ftw-updater、cargo test --release --locked -p ftw-core --bin ftw-core 的三项筛选测试、scripts/build-portable.ps1 和 git diff --check 通过。模拟收件测试覆盖 1280×800 地址搜索、分栏、键盘与回复返回，另测四种核对窗口和两种审批窗口。Vite 主分块 501.65 kB 有体积告警。未跑完整 Rust、独立 MCP 端到端、真实邮箱或日常账户原生桌面验收。
- 构建 .ftw-dev/builds/v1.2.61/20261215-092302-3b6822，备份 .ftw-dev/backups/before-v1.2.61-1797297805349。更新清单签名、ZIP SHA-256 和四个 EXE 核验通过。更新前无占用，队列为空。用本次 FTW-Update.exe --apply --no-restart --quiet 原位更新 .ftw-dev/packages/FTW-LastTest。实测 1.2.61，程序与随包文件 9 项及验收说明匹配。两份数据库完整性与逐表内容、主库 76 张表行数、数据目录散列（不含 SQLite 共享内存文件）及原有 695 个备份文件核对一致。更新后无排队或发送中任务。Schema 保持 40，未启动工作台，未执行迁移。未提交、推送或发布，未发送真实测试邮件。

## 1.2.60 开发验证

- 2026-12-15，固定目录从 1.2.58 直接升级至 1.2.60。包含 1.2.59 的可选只读 mail_target_id 字段与[时间线原信定位](ui-review/v1.2.59/REVIEW.md)。本轮在原信复核来源跟进、客户及修订，展开已关联的样品单和批量订单。可筛选运单、直接定位批次并逐级返回。切换分类和输入运单号不再请求单据列表。未新增业务写入、MCP 工具或数据库迁移。见[截图和复核记录](ui-review/v1.2.60/REVIEW.md)。
- npm run build、npm run lint、node scripts/test-customer-workspace.cjs、node scripts/test-mail-decisions.cjs、cargo build --release --locked -p ftw-core -p ftw-mcp -p ftw-updater、cargo test --release --locked -p ftw-core --bin ftw-core 的 3 项筛选测试（来信关联、模拟 SMTP 人工及 Agent 发件、系统邮件事件写入限制）、scripts/build-portable.ps1 和 git diff --check 通过。Vite 主分块约 501.63 kB，略超告警阈值。未跑全量 Rust、独立 MCP 端到端、真实多端并发或日常 Windows 账户桌面验收。未发真实邮件。
- 构建 .ftw-dev/builds/v1.2.60/20261215-085813-09eb56，备份 .ftw-dev/backups/before-v1.2.60-1797296316455。清单签名、ZIP SHA-256、四程序比对通过。更新前后无占用，排队和发送中均为零。使用本次 FTW-Update.exe --apply --no-restart --quiet 更新 .ftw-dev/packages/FTW-LastTest，桌面版本实测 1.2.60。9 项程序和说明及另行同步的验收文档匹配。两份数据库的完整性与逐表内容、主库 76 张表行数、数据目录文件哈希及 686 个既有备份文件均已核对。未启动日常工作台，未提交、推送或发布。

## 1.2.58 开发验证

- 从寄送批次查看单据文件，按客户、完整文件名和方向分开查找，按序号打开原邮件附件，返回时保留批次和筛选。通过原有 file_workspace、客户档案及邮件定位入口实现，未改 Core 规则、MCP 合约或数据库。见[四张隔离截图与复核](ui-review/v1.2.58/REVIEW.md)。
- npm run build、npm run lint、node scripts/test-customer-workspace.cjs、node scripts/test-mail-decisions.cjs、cargo test --release --locked -p ftw-core --bin ftw-core mail::approval::tests::exports_outbound_attachment_without_overwriting_files（1 项）、cargo build --release --locked -p ftw-core -p ftw-mcp -p ftw-updater、scripts/build-portable.ps1 均通过。Vite 提示一个压缩前的生产分块略超 500 kB。隔离场景覆盖同一封邮件两件同名附件、选择时无额外列表请求、发件校验、两种来源返回。未跑全量 Rust、独立 MCP 端到端或日常账户桌面验证，未向真实客户发信。
- 构建 .ftw-dev/builds/v1.2.58/20261214-200006-b59457。清单签名、ZIP SHA-256 和四个程序一致。备份 .ftw-dev/backups/before-v1.2.58-1797249623114。按配置用本次 FTW-Update.exe --apply --no-restart --quiet 更新 .ftw-dev/packages/FTW-LastTest，前后无占用，排队和发送中均为零。桌面版本实测 1.2.58，9 项程序和说明及单独同步的验收文档匹配。两份数据库完整性与逐表内容、主库 76 张表行数、数据文件哈希及 677 个既有备份文件核验通过。Schema 40 未迁移。未提交、推送或发布。

## 1.2.57 开发验证

- Agent 任务与来源邮件支持多层返回，恢复明细关键词、状态、结果说明和触发焦点。取消发送或准备重试后显示 Core 返回的修订号和草稿入口，当前版本不同时提示核对，筛选外记录可由用户选择清除筛选并定位。复用原有业务接口，未调整审批、授权、数据库及 MCP 工具。见[五张隔离截图与复核说明](ui-review/v1.2.57/REVIEW.md)。
- npm run build、npm run lint、node scripts/test-customer-workspace.cjs、node scripts/test-mail-decisions.cjs、cargo test --release --locked -p ftw-core --bin ftw-core mail::approval::tests::cancelling_an_unattempted_job_reopens_its_draft_without_smtp（1 项通过）及 scripts/build-portable.ps1 通过。模拟检查取消、准备重试、版本不同、结果未知与返回路径。未运行全量 Rust、独立 MCP 端到端或日常账户桌面验证。未向真实客户发信。
- 构建 .ftw-dev/builds/v1.2.57/20261214-194705-4737ba。已验证清单签名、ZIP SHA-256 和四程序。备份 .ftw-dev/backups/before-v1.2.57-1797248838470。固定目录 .ftw-dev/packages/FTW-LastTest 使用本次 FTW-Update.exe --apply --no-restart --quiet 更新，前后无占用且排队与发送中为零。桌面 EXE 实测 1.2.57，9 项程序和说明及单独同步的验收文档匹配。两份数据库内容与完整性、主库 76 张表行数、数据文件哈希和 668 个已有备份文件均核验通过。Schema 40 未迁移。未提交、推送或发布。

## 1.2.56 开发验证

- 已退回草稿可核对驳回说明、被驳回的修订、起草与最近操作来源。修改对照涵盖发件账户、收件人、主题、正文、用途及附件。重新提交前核对已保存内容，提交成功后保留回执。前端驳回说明按去除两端空白的 UTF-8 字节数计算。详见[复核与截图](ui-review/v1.2.56/REVIEW.md)。
- Core 与 IPC 扩充草稿详情；仅返回最近六条指定操作的类型、来源与时间，不增加正文历史或新工具。隔离 SQLite 查询计划使用 audit_entity 索引。桌面 request_approval 可选 expected 包含 revision 和 data_epoch，在事务内比对。旧请求与 MCP 入参、批准和发信授权保持兼容。
- npm run build、npm run lint、node scripts/test-mail-decisions.cjs、node scripts/test-customer-workspace.cjs、cargo test --release --locked -p ftw-core --bin ftw-core mail::approval::tests::（18 项）、scripts/build-portable.ps1 通过。客户工作区测试在首轮 UI 后运行，最终调整后重跑双尺寸邮件测试，另以隔离数据复核深浅色与窄窗。未运行全量 Rust、独立 MCP 端到端、日常账户桌面或 Windows 原生审批窗口，未真实发信。
- 构建 .ftw-dev/builds/v1.2.56/20261214-193142-d023b2，签名、ZIP SHA-256 与四程序一致。一致性备份 .ftw-dev/backups/before-v1.2.56-1797247916543。更新前后无占用、排队或发送中邮件。只读检查时出现一个 0 字节 SQLite WAL，核对数据库内容后以更新前稳定状态复验，数据哈希相同。固定目录 .ftw-dev/packages/FTW-LastTest 经本次 FTW-Update.exe --apply --no-restart --quiet 原地更新，桌面实测 1.2.56，9 项程序及说明和单独同步的验收文档已匹配。两份数据库完整性与内容、主库 76 张表行数、659 个已有备份文件核验通过。Schema 40 未迁移。未提交、推送或发布。

## 1.2.55 开发验证

- 已有草稿编辑默认收起列表，支持 F6 及显式恢复。附件区复用精确文件名查询，显示当前编辑来源、顺序、大小与校验前缀，支持同名版本原位替换、另行添加、去重和恢复原附件。草稿参考、预览与人工审核按原编号定位。未更改 Core 业务规则、数据库、MCP 工具、审批或附件授权。见[隔离截图与复核](ui-review/v1.2.55/REVIEW.md)。
- npm run build、npm run lint、node scripts/test-customer-workspace.cjs、node scripts/test-mail-decisions.cjs、cargo test --release --locked -p ftw-core --bin ftw-core mime_contains_approved_attachment_bytes（1 项通过）及 scripts/build-portable.ps1 通过。模拟修订冲突验证保存请求、输入保留与序号。未运行全量 Rust 或独立 MCP 端到端测试，未测试日常账户启动、真实 Windows 文件选择或审批窗口，未真实发信。
- 构建 .ftw-dev/builds/v1.2.55/20261214-184125-80942a，已核验清单签名、ZIP SHA-256 和四程序。一致性备份 .ftw-dev/backups/before-v1.2.55-1797244780020。固定目录 .ftw-dev/packages/FTW-LastTest 使用本次 FTW-Update.exe --apply 更新，跳过启动。更新前后未占用，排队与发送中均为零。桌面 EXE 实测 1.2.55，9 项程序和说明及单独同步的验收文档匹配。两份数据库内容与完整性、主库 76 张表行数、数据文件哈希和 650 个旧备份文件均通过核验。Schema 40 未迁移。未提交、推送或发布。

## 1.2.54 开发验证

- 客户资料与邮件附件提供完整同名查找、本页校验结果定位与来源核对。文件关联区按实际批次型号与状态查找，支持返回单据或批次。单据关联区可设置文件对照基准，查看不触发关联变更。Core 在分页前按可选 exact_filename 做只读筛选，原有关键词、MCP 文档范围、数据库和邮件权限不变。见[隔离复核](ui-review/v1.2.54/REVIEW.md)。
- npm run build、npm run lint、node scripts/test-customer-workspace.cjs、cargo test --release --locked -p ftw-core --test core_process document（2 项通过）和 scripts/build-portable.ps1 通过。Core 以独立临时数据验证完整同名、跨页、旧请求和文档备份恢复。隔离 Edge 验证同名校验提示、批次查找与跨入口返回，截图覆盖 1440、700 像素宽度。未运行全量 Rust 和独立 MCP 端到端测试，未发送真实邮件或使用真实客户试写，未代为启动日常工作台。
- 构建 .ftw-dev/builds/v1.2.54/20261214-161137-e433b4，更新清单签名、ZIP SHA-256 和四项 EXE 均验证通过。一致性备份 .ftw-dev/backups/before-v1.2.54-1797235791032。固定目录 .ftw-dev/packages/FTW-LastTest 使用本次 FTW-Update.exe --apply 原地升级并跳过自动启动。更新前后无进程占用，排队及发送中邮件为零。实测桌面版本 1.2.54，9 项程序与说明及额外同步的验收文档匹配。两份数据库内容与完整性、主库 76 张表行数、原数据文件哈希和 641 个既有备份文件均核验通过。Schema 保持 40，未执行迁移。未提交、推送或发布。

## 1.2.53 开发验证

- 客户总览、基本资料和侧栏共用在用单据摘要，按种类、进度和批次状态进入，支持最近单据及返回。详情复用档案查询。保存后按记录 ID 定位，按回读版本展示反馈。公司目录增加本页批次筛选和匹配统计，长标题、型号、数字与批次明细按宽度重排。未改变业务规则、数据库或 MCP 合约。见[隔离复核](ui-review/v1.2.53/REVIEW.md)。
- npm run build、npm run lint、node scripts/test-customer-workspace.cjs、cargo test --release --locked -p ftw-core --bin ftw-core crm::orders::tests::company_directory_includes_orders_from_other_company_contacts（1 项通过）、scripts/build-portable.ps1 均通过。隔离 Edge 验证返回焦点、筛选、模拟保存与查询复用，截图覆盖 700、1440、1920 像素宽度。未运行全量 Rust 或独立 MCP 端到端测试，未真实发信或使用真实客户试写，未验证日常账户首次启动。
- 构建 .ftw-dev/builds/v1.2.53/20261214-155029-fd9f4e，已验证清单签名、ZIP SHA-256 和四项程序。一致性备份 .ftw-dev/backups/before-v1.2.53-1797234551064。更新前后无进程占用，排队和发送中邮件均为零。使用本次 FTW-Update.exe --apply 原地更新 .ftw-dev/packages/FTW-LastTest 并跳过启动。桌面 EXE 实测 1.2.53，9 项程序及说明与单独同步的验收文档均匹配。两份数据库内容与完整性、主库 76 张表行数、原数据文件哈希和 632 个既有备份文件核验通过。Schema 保持 40，未执行迁移。未提交、推送或发布。

## 1.2.52 开发验证

- 重排订单、样品单、寄送批次编辑区，新增同列录入、缺项定位、关联行提示、批次查找、恢复和错误焦点。金额预览采用四位定点输入与八位乘积，保留手动总额。核对和未保存提示使用同一份实际差异。未修改 Core 规则、MCP、数据库结构或邮件流程。见[截图与隔离验证](ui-review/v1.2.52/REVIEW.md)。
- cargo build --release --locked -p ftw-core -p ftw-mcp -p ftw-updater、scripts/build-portable.ps1（TypeScript、Vite、Tauri）、npm run lint、scripts/test-customer-workspace.cjs、git diff --check 通过。专项脚本首次使用旧构建目录未启动测试，修正本轮路径后 cargo test --release --locked -p ftw-core --bin ftw-core crm::orders::tests::independent_orders_batches_and_exact_total_share_the_customer_filter 通过 1 项。隔离 Edge 检查 1440、960、700 宽的编辑区、批次零值拦截、同列焦点、取消返回、原始 ID 与版本、精度和留空行的模拟保存参数。未跑全部 Rust、MCP 和真实邮件联调，未启动日常账户原生窗口。
- 构建 .ftw-dev/builds/v1.2.52/20261214-140437-e0d3b3。签名、ZIP 哈希和四程序均已验证。一致性备份 .ftw-dev/backups/before-v1.2.52-1797228185485。更新前后无占用，排队与发送中均为零。使用本次 FTW-Update.exe --apply 原地更新 .ftw-dev/packages/FTW-LastTest 并跳过启动。桌面 EXE 实测 1.2.52，九项程序和说明、单独同步的验收文档均匹配。两份数据库内容与完整性、主库 76 张表行数、原数据文件哈希和 623 个既有备份文件核验通过。Schema 40 未迁移。未提交、推送或发布。

## 1.2.51 开发验证

- 客户「样品与订单」新增寄送清单，按批次组合筛选，显示物流、单据和批次各自状态。两批按同单型号行 ID 对齐数量，定位和返回保留批次、对照列、筛选与焦点。复用已有单据 list，未更改 Core、MCP 业务或数据库。见[隔离复核记录](ui-review/v1.2.51/REVIEW.md)。
- 开发中修复批次操作组 JSX 闭合错误和全局表格最小宽度引起的对照列截断。cargo build --release --locked -p ftw-core -p ftw-mcp -p ftw-updater、scripts/build-portable.ps1（TypeScript、Vite、Tauri）、npm run lint、scripts/test-customer-workspace.cjs 和 git diff --check 通过。隔离 Edge 桌面 CSP 在 1440、960、700 宽验证清单内部滚动宽度、同名型号行、四位小数、零和缺失值、取消与待发出记录及请求次数。未运行全套 Rust、MCP 或真实邮件联调，未启动日常账户原生窗口。
- 构建 .ftw-dev/builds/v1.2.51/20261214-134512-ff5467。清单签名、ZIP 哈希、四个程序均匹配。一致性备份 .ftw-dev/backups/before-v1.2.51-1797227014833。更新前后无占用，排队与发送中均为零。使用本次 FTW-Update.exe --apply 对 .ftw-dev/packages/FTW-LastTest 原地更新并跳过启动。桌面 EXE 实测 1.2.51，九项程序及随包文件、另行同步的验收说明均匹配。两份数据库内容和完整性、主库 76 张表行数、原数据文件哈希及 614 个原有备份文件均通过核验。Schema 40 未迁移，未提交、推送或发布。

## 1.2.50 开发验证

- 在邮件原附件旁核对客户、邮件主题与往来，同名来信按本页封数展示。命中多件时按原序号跳转，返回原件和公司筛选位置。附件编号不随定位标记移动。使用已有会话查询和离开保护，不改 Core 业务、IPC、数据库或 MCP 工具。见[隔离截图与测量](ui-review/v1.2.50/REVIEW.md)。
- 首次类型检查发现全局搜索附件入口没有客户 ID，改为仅对携带客户 ID 的入口加强核对。cargo build --release --locked -p ftw-core -p ftw-mcp -p ftw-updater、scripts/build-portable.ps1（TypeScript、Vite、Tauri）、npm run lint、scripts/test-customer-workspace.cjs、scripts/test-mail-decisions.cjs 和 git diff --check 通过。桌面 CSP 隔离 Edge 检查 1440、960、700 宽下的来源与会话布局，另验客户改关联后不再标记原件。未跑全套 Rust、MCP 或真实邮件联调，未启动日常账户原生窗口。
- 构建 .ftw-dev/builds/v1.2.50/20261214-093434-1b5774。ZIP 哈希、清单签名及四个程序核对通过。一致性备份 .ftw-dev/backups/before-v1.2.50-1797211978647。更新前后无占用，排队与发送中均为零。用本次 FTW-Update.exe --apply 对 .ftw-dev/packages/FTW-LastTest 原地更新，跳过启动。桌面实测 1.2.50，九项程序及说明、单独同步的验收文档均匹配。两份数据库完整性及内容、主库 76 张表行数、原数据文件哈希与 605 个既有备份文件核验通过。Schema 40 未迁移。未提交、推送或发布。

## 1.2.49 开发验证

- 客户资料下方按单据分组展示寄送批次，支持单据、型号、批次、状态及物流线索查找、键盘定位和返回。批次查找复用已读单据，不创建文件与批次的直接关联。公司文件行补充可选 file_source，保留原行 ID、原附件序号及旧响应兼容，MCP 工具和授权范围不变。见[隔离复核](ui-review/v1.2.49/REVIEW.md)。
- cargo test --release --locked -p ftw-core --bin ftw-core crm::company::tests 通过 4 项，cargo test --release --locked -p ftw-ipc --test protocol 通过 5 项。核对 crm_schema result 可选字段、私有附件过滤及旧响应。cargo build --release --locked -p ftw-core -p ftw-mcp -p ftw-updater、scripts/build-portable.ps1（TypeScript、Vite、Tauri）、npm run lint、scripts/test-customer-workspace.cjs、git diff --check 通过。工作区覆盖 1920、1366、920、700 宽，另用隔离 Edge 检查 1440、960、700 宽的文件与批次布局。rustfmt --check 仍报告 company.rs 和 protocol.rs 的既有测试段排版差异，未改动这些段落。未跑全套 Rust、MCP 或真实邮件联调，未验证日常账户原生窗口。
- 开发构建 .ftw-dev/builds/v1.2.49/20261214-091115-b2fafd，已核验 ZIP、清单签名和四个程序。一致性备份 .ftw-dev/backups/before-v1.2.49-1797210581107。更新前后无占用，排队与发送中均为零。用本次 FTW-Update.exe --apply 原地更新 .ftw-dev/packages/FTW-LastTest，未重启。桌面 EXE 实测 1.2.49，九项程序和随包文件、另行同步的验收说明均匹配。两份数据库、主库 76 张表行数、原数据文件哈希与 596 个既有备份文件核验通过。Schema 40 未迁移，未提交、推送或发布。

## 1.2.48 开发验证

- 客户等级与阶段的按钮及选项内容居中，单字母等级缩至 56 CSS 像素，保留整块着色。公司文件来源按页统计，结合联系人、关键词定位客户资料、来信和发件附件。复用 Core 已返回的复合标识与原有阅读器，未改业务规则、MCP 或数据库。见[隔离截图与测量](ui-review/v1.2.48/REVIEW.md)。
- cargo build --release --locked -p ftw-core -p ftw-mcp -p ftw-updater、scripts/build-portable.ps1（类型检查、Vite、Tauri）、npm run lint、scripts/test-customer-workspace.cjs、git diff --check 通过。工作区覆盖 1920、1366、920、700 宽，颜色弹窗最小 480×500。首次完整测试未展开客户导航，调整脚本后通过。补齐模拟收件列表并单独核对三类文件、重复文件名的第二个附件及返回焦点。未跑全套 Rust、MCP 或真实邮件联调，未验证日常账户的原生桌面窗口。
- 开发构建 .ftw-dev/builds/v1.2.48/20261214-085806-fe5a9e。ZIP SHA-256、清单签名和四程序已验证。一致性备份 .ftw-dev/backups/before-v1.2.48-1797209781356。更新前后无占用，排队与发送中均为零。使用本次 FTW-Update.exe 对 .ftw-dev/packages/FTW-LastTest 原地更新并跳过启动。桌面 EXE 实测 1.2.48，九项程序及说明和单独同步的验收文档均匹配。两份数据库完整性、数据内容、主库 76 张表、原数据文件哈希及 587 个既有备份文件核验通过。Schema 40 未迁移，未提交、推送或发布。

## 1.2.47 开发验证

- 客户等级和阶段在表格按钮、选择器、选项及状态设置中整块着色。快览、看板、档案统一解析等级别名。48 个等级预设最低对比度 4.515∶1。公司联系人整合邮箱、单据和跟进导航。单据、沟通记录及相关文件按本页联系人和关键词查找，保留业务归属。未改 Core 规则、MCP 工具及数据库结构。见[隔离界面复核](ui-review/v1.2.47/REVIEW.md)。
- cargo build --release --locked -p ftw-core -p ftw-mcp -p ftw-updater、scripts/build-portable.ps1（TypeScript、Vite、Tauri）、npm run lint、scripts/test-customer-workspace.cjs（含 neo-workspace-cases.cjs）、git diff --check 通过。客户工作区 1920、1366、920、700 宽与 480×500 颜色弹窗通过。另用隔离同名联系人核对沟通和文件筛选，首次模拟目录未覆盖预加载，补齐初始模拟后通过。未跑完整 Rust、MCP 及真实邮件联调，未验证日常账户的原生窗口。
- 开发构建 .ftw-dev/builds/v1.2.47/20261214-084538-1cdca5。已验证 ZIP SHA-256、清单签名及四个 EXE。一致性备份 .ftw-dev/backups/before-v1.2.47-1797209042643。更新前后无程序占用，排队和发送中为零。通过本次 FTW-Update.exe --apply 原固定目录 --no-restart --quiet 完成原地更新，实际桌面版本 1.2.47，九项程序及随包文件和另行同步的验收说明均匹配。两份数据库完整性与内容、主库 76 张表、数据文件哈希及 578 个已有备份文件均核验通过。Schema 40 未迁移。未提交、推送或发布。

## 1.2.46 开发验证

- 客户动态支持近期摘要、在用单据、型号和寄送线索查找，分类计数和连续导航。按批次 ID 定位原单，支持批次键盘切换和 Esc 返回索引。跟进时间线支持本页关联单据的跟进定位、F6 往返和 Alt+↑／↓ 切换。客户总览复用档案已有订单结果，查找期间单据列表请求数未增加。客户阶段、样品进度、批量订单与邮件开发状态保持独立。见[隔离界面复核](ui-review/v1.2.46/REVIEW.md)。
- cargo build --release --locked -p ftw-core -p ftw-mcp -p ftw-updater、scripts/build-portable.ps1（含 TypeScript、Vite、Tauri）、npm run lint、scripts/test-customer-workspace.cjs（含 neo-workspace-cases.cjs）及 git diff --check 通过。中间构建 20261213-200358-f863bb 的首次批次定位检查失败，未安装。修正后验证无缓存定位、来源返回、跨单据与跟进切换、客户工作区多尺寸布局。64 个前端文件与最终截图所用构建哈希一致，入口 JS 498.08 kB。未执行完整 Rust、MCP、邮件专项、真实邮件、日常账户 WebView2 或多屏 DPI 验证。
- 最终构建 .ftw-dev/builds/v1.2.46/20261213-200525-843aa1，ZIP 哈希、清单签名、四个 EXE 与 Agent 指南已核对。一致性备份 .ftw-dev/backups/before-v1.2.46-1797163345570。更新前后无占用，待发和发送中均为零。使用本轮更新器对 .ftw-dev/packages/FTW-LastTest 原地更新，未重启。实际桌面版本 1.2.46，九项程序及文档与另行同步的验收说明匹配。两份数据库内容与完整性、主库 76 张表行数、数据文件哈希及原有 569 个备份文件均已核对。Schema 40 未执行迁移。未提交、推送或发布。

## 1.2.45 开发验证

- 邮件驳回、移入回收站、恢复与加入发件队列后保留原文和回执，显示本页可接续邮件。Agent 详情支持展开、F6 列表往返、Alt+↑／↓ 切换本页任务、异常明细逐条核对与返回定位。修正快速切换时因重新挂载造成的焦点丢失。未改变 Core 业务规则、发信权限、MCP 或数据库。见[隔离界面复核](ui-review/v1.2.45/REVIEW.md)。
- 客户、公司、候选、跟进和设置按需加载。Vite 入口 JS 由 734.54 kB 降至 498.08 kB，gzip 后为 157.62 kB。未测量日常桌面冷启动时间。
- cargo build --release --locked -p ftw-core -p ftw-mcp -p ftw-updater、scripts/build-portable.ps1（含 TypeScript、Vite、Tauri）、npm run lint、scripts/test-customer-workspace.cjs（含 neo-workspace-cases.cjs）、scripts/test-mail-decisions.cjs、scripts/test-mail-scroll.cjs 和 git diff --check 均通过。重新生成前端产物后复核脚本、样式和入口文件完整。Edge 使用模拟 IPC，已验证驳回续读、移入回收站与恢复回执、任务详情和异常定位。未验证真实发信、实际加入发送队列、日常 WebView2 启动、原生窗口与多屏 DPI，未跑完整 Rust 或 MCP 专项。
- 最终构建 .ftw-dev/builds/v1.2.45/20261213-194830-a41268，核对 ZIP 哈希、清单签名、四个 EXE 和两份 Agent 指南。一致性备份 .ftw-dev/backups/before-v1.2.45-1797162407076。原地更新 .ftw-dev/packages/FTW-LastTest，工作台未重启。更新前后无程序占用，待发及发送中均为零。桌面实际版本 1.2.45，九项程序及随包文件和单独同步的验收说明匹配。两份数据库完整性与内容、主库 76 张表行数、数据文件哈希及 560 个原备份文件均已核对。Schema 40 未迁移，未向真实客户发信，未提交、推送或发布。

## 1.2.44 开发验证

- 邮件中心增加当前页目录、地址与主题查找、上一封与下一封、列表和阅读区焦点往返。同一会话支持连续对照。优化驳回后选中项离页时的显示、连续弹出关闭提示和末封焦点。主窗口接入系统关闭请求，沿用已登记的离开保护。未改 Core 业务逻辑、MCP 接口、发信规则和数据库。见[隔离界面复核](ui-review/v1.2.44/REVIEW.md)。
- cargo build --release --locked -p ftw-core -p ftw-mcp -p ftw-updater、scripts/build-portable.ps1（含 TypeScript、Vite、Tauri）、npm run lint、scripts/test-customer-workspace.cjs、scripts/test-mail-decisions.cjs、scripts/test-mail-scroll.cjs 和 git diff --check 通过。Edge 隔离测试使用模拟数据与窗口事件。Vite 主分块 734.54 kB，保留 500 kB 提示。未执行完整 Rust 与 MCP 专项，未验证真实邮件、日常 WebView2、原生 Alt+F4、贴靠和多屏 DPI。
- 最终构建 .ftw-dev/builds/v1.2.44/20261213-191915-a1415a，ZIP 哈希、清单签名、四项 EXE 和两份 Agent 指南匹配。更新前一致性备份 .ftw-dev/backups/before-v1.2.44-1797160659461。更新前后均无程序占用，待发与发送中均为零。使用本次 FTW-Update.exe 对 .ftw-dev/packages/FTW-LastTest 原地更新，未重启。桌面实际版本 1.2.44，9 项程序及随包文件和另行同步的验收说明一致。两份数据库内容、主库 76 张表行数、数据文件哈希和 551 个原有备份文件均已核对，Schema 40 未迁移。未发真实邮件，未提交、推送或发布。

## 1.2.43 开发验证

- 新增折翼 SVG 和十档 Windows ICO，侧栏图标与桌面使用同一图形。工作区顶栏增加最小化、最大化、还原及关闭窗口，支持拖动、双击、已登记编辑的关闭提示和切换系统标题栏。为主窗口配置所需 Tauri 窗口权限。邮件对照阅读支持长正文放大与检索、收起信息、按原序号核对附件、返回编辑。未改 Core、MCP、邮件审批、发信规则或数据库。见[隔离界面复核](ui-review/v1.2.43/REVIEW.md)。
- cargo build --release --locked -p ftw-core -p ftw-mcp -p ftw-updater、npm run lint、npm run typecheck、Vite、Tauri、scripts/build-portable.ps1、scripts/test-customer-workspace.cjs、scripts/test-mail-scroll.cjs、scripts/test-mail-decisions.cjs、git diff --check 通过。最后一次仅修正附件序号及换行 CSS，重建并复测邮件决策和截图。主分块 733.97 kB，保留 500 kB 提示。未跑完整 Rust 和 MCP 专项，未验证真实邮件、Windows 原生窗口操作、多屏 DPI、贴靠及日常 WebView2 启动。
- 最终构建 .ftw-dev/builds/v1.2.43/20261213-185210-0dbad7，ZIP 哈希、清单签名、四项 EXE 和两份 Agent 指南匹配。备份 .ftw-dev/backups/before-v1.2.43-1797159089706。更新前后均无程序占用，队列待发及发送中均为零。FTW-Update.exe 在 .ftw-dev/packages/FTW-LastTest 原地升级且未重启。桌面实际版本 1.2.43，十档图标均已嵌入，9 项程序及随包文件一致，验收文档已同步。两份数据库内容、主库 76 张表行数、数据文件哈希和 542 个原有备份文件核验通过。Schema 40 未迁移，无提交、推送及正式发布。

## 1.2.42 开发验证

- 公司联系人和公司单据新增本页查找、键盘定位与匹配范围内连续浏览。产品与批次可按型号、物流信息交叉查找并定位原批次。样品单、批量订单和寄送批次与客户编辑共用字段核对，支持查找和对照编辑初值。未改 Core 规则、邮件、MCP 或数据库。见[隔离界面复核](ui-review/v1.2.42/REVIEW.md)。
- npm run lint、npm run typecheck、Vite、Tauri、cargo build --release --locked -p ftw-core -p ftw-mcp -p ftw-updater、scripts/build-portable.ps1、scripts/test-customer-workspace.cjs 和 git diff --check 通过。恢复会话时发现未跟踪脚本 scripts/neo-workspace-cases.cjs 只含空字节，基于本地 Git 对象 0f6201c9b646 恢复可读场景，补入本轮测试。无法逐字确认中断前脚本。合并回归覆盖严格 CSP、四档客户工作区尺寸、状态颜色及弹窗，另以隔离数据检查深色 700 × 600 批次核对。主分块 716.46 kB，仍有 500 kB 提示。未跑完整 Rust、MCP、邮件专项回归，未操作真实收发、验证日常账户 WebView2 启动或系统缩放。
- 本地构建 .ftw-dev/builds/v1.2.42/20261213-150952-36a587，清单签名、ZIP 哈希、四项程序和两份 Agent 指南已核对。固定目录无占用，更新前后待发及发送中均为零。备份 .ftw-dev/backups/before-v1.2.42-1797145719979。本次 FTW-Update.exe 将 .ftw-dev/packages/FTW-LastTest 由 1.2.41 原地更新到 1.2.42，未重启。桌面产品版本 1.2.42，9 项程序及随包文件匹配，验收文档已同步。两份数据库内容、主库 76 张表行数、数据文件哈希及 533 个原有备份文件核验通过。Schema 40 未迁移，未提交、推送或发布。

## 1.2.41 开发验证

- 客户表格新增本页定位、按列查找、按屏及页内首尾移动和表格专注模式。客户表单增加字段定位和修改核对，采用按需加载窗口，支持联系方式、产品兴趣行的新增移除对照与折叠区焦点定位。未改变 Core 业务规则、MCP 接口、邮件逻辑和 Schema。见[隔离界面复核](ui-review/v1.2.41/REVIEW.md)。
- npm run lint、npm run typecheck、Vite、Tauri、cargo build --release --locked -p ftw-core -p ftw-mcp -p ftw-updater、scripts/test-customer-workspace.cjs 及 git diff --check 通过。隔离 Edge 测试 1920 × 1040、1366 × 768、920 × 690 和 700 × 600 的客户工作区，另核对深色 480 × 500。主分块 704.04 kB，仍提示超过 500 kB，字段核对独立脚本 6.15 kB。未执行完整 Rust、MCP 或邮件专项回归，未验证真实业务写入、收发、Windows 系统缩放组合及日常账户 WebView2 启动。
- 会话重置后确认桌面包尚未生成，重新运行 scripts/build-portable.ps1 并保留合并回归和构建日志。最终构建 .ftw-dev/builds/v1.2.41/20261213-143058-696ada，清单签名、ZIP 哈希、四项程序及两份 Agent 指南核验通过。更新前工作台、连接器与后台无占用，队列在更新前后待发和发送中均为 0。备份目录 .ftw-dev/backups/before-v1.2.41-1797143368853。用本次 FTW-Update.exe 原地升级 .ftw-dev/packages/FTW-LastTest，未重启。桌面实际版本 1.2.41，9 项程序及随包文件匹配，验收文档已同步。两份数据库、76 张表行数、数据文件哈希及 524 个原备份文件核验通过。Schema 40 未执行迁移。未提交、推送或发布。

## 1.2.40 开发验证

- 命令中心新增只查操作、分组筛选、多词匹配和当前页面操作。工作清单快览、客户详情、草稿、Agent 字段及关联任务沿用原有动作与离开保护。搜索预览和完整搜索共用关联入口，F6 切换预览，Ctrl+Enter 保留选中项。未改动 Core 规则、MCP 接口、邮件权限或 Schema。见[隔离界面复核](ui-review/v1.2.40/REVIEW.md)。
- npm run lint、npm run typecheck、Vite、Tauri、cargo build --release --locked -p ftw-core -p ftw-mcp -p ftw-updater、scripts/test-customer-workspace.cjs 和 git diff --check 通过。模拟接口检查操作模式零业务搜索、草稿保护、键盘焦点、关联跳转与 Agent 来源。主分块 698.41 kB，仍有超过 500 kB 提示。未执行完整 Rust、MCP 或邮件专项回归，未验证真实收发、审批及日常账户 WebView2 启动。
- scripts/build-portable.ps1 最终构建 .ftw-dev/builds/v1.2.40/20261213-135858-d1e314。清单签名、ZIP 哈希、四项程序及两份 Agent 说明核验通过。工作台、连接器与后台无占用，更新前后待发及发送中均为 0。一致性备份 .ftw-dev/backups/before-v1.2.40-1797141485674。用本次 FTW-Update.exe 原地升级 .ftw-dev/packages/FTW-LastTest，未重启。实际桌面版本 1.2.40，9 项程序及随包文件匹配，验收文档已同步。两份数据库、76 张表行数、数据文件哈希及 515 个原备份文件核对通过。Schema 40 未执行迁移。未提交、推送或发布。

## 1.2.39 开发验证

- Agent 任务、字段核对与客户历史支持按来源往返。核对区并列显示三组字段值，将冲突提示移到前面。请求编号和客户对象分别核对，同号多条结果不自动选择。邮件明细可定位需核对项。未改变 Core 规则、邮件审核与发送、MCP 接口或 Schema。见[隔离界面复核](ui-review/v1.2.39/REVIEW.md)。
- npm run lint、npm run typecheck、Vite、Tauri、cargo build --release --locked -p ftw-core -p ftw-mcp -p ftw-updater、scripts/test-customer-workspace.cjs 与 git diff --check 通过。隔离 Edge 使用模拟接口检查同号请求、冲突禁用、未保存说明、逐层返回和窄窗。主分块 691.65 kB，仍有超过 500 kB 提示。未跑完整 Rust、MCP 或邮件专项回归，未验证真实审核写入、收发或日常账户 WebView2 启动。
- scripts/build-portable.ps1 最终构建 .ftw-dev/builds/v1.2.39/20261213-094646-5a22a3，清单签名、ZIP 哈希及四项程序核验通过。工作台、连接器与后台无占用，更新前后待发和发送中均为 0。一致性备份保存在 .ftw-dev/backups/before-v1.2.39-1797126385212。用本次 FTW-Update.exe 原地升级 .ftw-dev/packages/FTW-LastTest，未重启。实际桌面版本 1.2.39，9 项程序及随包文件匹配，验收文档已同步。两份数据库、76 张表行数、数据文件哈希及 506 个原备份文件核验通过。Schema 40 未执行迁移。未提交、推送或发布。

## 1.2.38 开发验证

- 客户跟进新增分栏阅读、键盘定位与关联单据核对，客户资料按需查询。单据关联区可查看跟进原文并逐层恢复来源。未改变 Core 规则、邮件审批、MCP 接口及 Schema。见[隔离界面复核](ui-review/v1.2.38/REVIEW.md)。
- npm run lint、npm run typecheck、Vite、Tauri、scripts/test-customer-workspace.cjs 与 git diff --check 通过。首轮合并回归发现跟进进入订单后另一条跟进缺少入口，修复并验证了二层返回。隔离 Edge 核对浅深色、窄窗、搜索展开、反馈和未保存输入。主分块 688.01 kB，仍有超过 500 kB 提示。未执行完整 Rust、MCP 或邮件专项回归，未操作真实邮件、文件导出或关联写入。
- scripts/build-portable.ps1 最终构建 .ftw-dev/builds/v1.2.38/20261213-093354-13ee0f，清单签名、ZIP 哈希、四项程序及两份 Agent 指南通过核对。工作台及连接器无占用、锁已释放，更新前后待发和发送中均为零。备份 .ftw-dev/backups/before-v1.2.38-1797125619937。经最终构建的 FTW-Update.exe --apply 从 1.2.37 原地更新至 1.2.38，未启动。9 项程序和配套文件、验收说明、两个数据库、76 张表记录数和 497 个既有备份文件核对通过。除共享内存和锁外数据文件哈希未变。Schema 40 未执行迁移。未发布 GitHub Release。

## 1.2.37 开发验证

- 客户附件支持本页逐件浏览、按文件名查找往来、SHA-256 对照、返回筛选和原文件。客户资料按 ID 反查样品与批量订单，单据跟进和文件分栏检索与单项核对。复用文件、跟进及单据接口，未改变 Schema、Core 业务规则、MCP 合约或邮件逻辑。单据关联不推断到寄送批次。见[界面复核](ui-review/v1.2.37/REVIEW.md)。
- npm run lint、npm run typecheck、Vite、Tauri、scripts/test-customer-workspace.cjs、git diff --check 通过。隔离 Edge 覆盖订单来源定位、文件搜索与逐项返回、同名缺校验值和相同校验值、发件附件焦点、700 × 600 深色窄窗。主分块 693.14 kB，保留超过 500 kB 的构建提示。未执行完整 Rust、MCP 或邮件专项回归，未在日常账户中启动或实际收发、导出文件或写入关联。
- scripts/build-portable.ps1 生成 .ftw-dev/builds/v1.2.37/20261213-091314-0621f3。清单签名、ZIP 哈希、四项程序及两份 Agent 指南一致。固定体验包从 1.2.36 经本次 FTW-Update.exe --apply 原地升级至 1.2.37，无自动启动。更新前无进程占用，Core 锁已释放，更新前后待发与发送中均为零。一致性备份 .ftw-dev/backups/before-v1.2.37-1797124371356。9 项程序与配套文件、验收说明、两个数据库、76 张表记录数和 488 个原有备份文件核对通过。除共享内存和锁外数据文件哈希未变。Schema 40 未执行迁移，未发布 GitHub Release。

## 1.2.36 开发验证

- 邮件会话支持本页逐封切换与收放目录，摘要和完整正文当前段支持查找。写信区可直接跳转、展开正文、引用原信选段、检查末尾签名和查找客户文件。复用现有收件与文件接口，未改变审批、发送、关联、Core 规则、MCP 合约或 Schema。见[隔离界面复核](ui-review/v1.2.36/REVIEW.md)。
- npm run lint、npm run typecheck、Vite、Tauri、scripts/test-customer-workspace.cjs、scripts/test-mail-decisions.cjs、scripts/test-mail-scroll.cjs 通过。邮件审核和滚动用例在清理写信表单样式之前通过。最终前端复核客户工作区、回复草稿、明暗主题和窄窗回焦。主分块 687.95 kB，仍有超过 500 kB 的提示。未跑全量 Rust 与 MCP 回归，未测试真实收发或日常账户下的桌面启动。
- scripts/build-portable.ps1 最终构建 .ftw-dev/builds/v1.2.36/20261213-085840-bc3551。清单签名、ZIP 哈希、四项程序及两份 Agent 指南核对通过。早期构建未用于安装。
- 后台自行退出后确认无进程占用、Core 锁释放，更新前后 queued、sending 均为零。备份 .ftw-dev/backups/before-v1.2.36-1797123540828。使用该构建的 FTW-Update.exe --apply 原地升级 1.2.35 至 1.2.36，未自动启动。9 项程序与配套文件、验收说明、两个数据库、76 张表记录数及 479 个既有备份文件核对通过。除共享内存和锁外数据文件哈希未变。Schema 40 未执行迁移。未发布 GitHub Release。

## 1.2.35 开发验证

- 客户管理发件分页与邮件左栏同步，支持客户、公司、邮件的来源返回。发件记录按任务 ID 查找，核对任务明细并恢复原记录。未修改 Core 业务逻辑、MCP 合约和数据库结构。见[界面复核](ui-review/v1.2.35/REVIEW.md)。
- npm run lint、npm run typecheck、Vite、Tauri、scripts/test-customer-workspace.cjs 和 scripts/test-mail-decisions.cjs 通过。隔离 Edge 复核同号任务、编号不匹配、逐层返回、公司联系人与未保存写信输入。主分块 687.95 kB，仍有超过 500 kB 的构建提示。未跑全量 Rust 与 MCP 回归，未测试真实收发。
- scripts/build-portable.ps1 生成 .ftw-dev/builds/v1.2.35/20261213-005251-05a8f8。更新清单签名、ZIP 哈希、四项程序与 target/release、两份 Agent 指南一致。
- 更新前程序无占用，Core 文件锁已释放，queued、sending 为零。一致性备份 .ftw-dev/backups/before-v1.2.35-1797094382619。本次 FTW-Update.exe --apply 将固定工作台从 1.2.34 原地升级到 1.2.35，未自动启动。9 项程序及配套文件、验收说明、两个数据库、76 张表记录数、470 个既有备份文件核对通过，除共享内存和锁外数据文件哈希未变。Schema 40 未执行迁移。未发布 GitHub Release。

## 1.2.34 开发验证

- 客户管理中的公司本页连续浏览、联系人分区保持与返回定位。看板列内键盘翻页、空尾页恢复与移组焦点。收发附件清单按原序号定位，保留未命中项与来源。未改变数据库结构、Core 业务规则及 MCP 合约。见[隔离界面复核](ui-review/v1.2.34/REVIEW.md)。
- npm run lint、npm run typecheck、Vite、Tauri、scripts/test-customer-workspace.cjs、scripts/test-mail-decisions.cjs 通过。隔离 Edge 另检查公司页面、跨列移组、未完整来信及同名附件模拟另存。主分块 686.18 kB，仍有超过 500 kB 提示。未跑全量 Rust 或 MCP 回归，未进行真实邮件收发和真实附件另存。
- scripts/build-portable.ps1 生成 .ftw-dev/builds/v1.2.34/20261213-002012-f96575。更新清单签名、ZIP 哈希、四个程序与 target/release、两份 Agent 指南均核对通过。未发布 GitHub Release。
- 初次更新检查发现工作台运行，提示保存退出后等待 Core 正常释放。备份前确认文件锁可用、queued 和 sending 为零。一致性备份 .ftw-dev/backups/before-v1.2.34-1797092734489。使用本次 FTW-Update.exe --apply 原地从 1.2.33 更新至 1.2.34，未自动启动。实际程序版本、9 项程序及配套文件、验收说明、两个数据库、76 张表记录数与 461 个旧备份文件核对通过。除锁与共享内存外数据文件哈希一致。Schema 40 未执行迁移。

## 1.2.33 开发验证

- 客户看板按需加载，支持分组定位、方向键、独立翻页和移组反馈。公司归属对照复用现有查询。单据浏览保留筛选、返回焦点，增加多批次定位。未改变数据结构、Core 业务规则和 MCP 工具。见[隔离界面复核](ui-review/v1.2.33/REVIEW.md)。
- npm run lint、npm run typecheck、Vite、Tauri 和 scripts/test-customer-workspace.cjs 通过。隔离 Edge 另检查跨列拖动、下拉移动、空列定位、归属冲突、单据前后切换与返回。主分块 683.60 kB，保留 Vite 超过 500 kB 提示。未跑全量 Rust、MCP 或独立邮件决策回归，未收发真实邮件，未在日常账户下启动。
- scripts/build-portable.ps1 生成 .ftw-dev/builds/v1.2.33/20261213-000634-02f9aa。更新清单签名、ZIP 哈希、包内四个可执行文件与 target/release、两份 Agent 指南均核对通过。
- 更新前确认工作台、连接器和后台无占用，Core 锁已释放，queued 和 sending 为零。一致性备份 .ftw-dev/backups/before-v1.2.33-1797091612608。使用本次 FTW-Update.exe --apply 原地从 1.2.32 升级至 1.2.33，未自动启动。核对实际版本、9 项程序及配套文件、验收说明、两个数据库、76 张表的记录数和 452 个旧备份文件。除锁与共享内存外的数据文件哈希均一致，Schema 40 未执行迁移。未发布正式版本。

## 1.2.32 开发验证

- 条件栏支持逐项移除。高级筛选支持还原与应用后范围，查看已保存及当前工作区设置，按名称与显示范围查找列。宽屏自动快览缩窄时不再覆盖正在编辑的筛选。公司快览支持本页连续切换并恢复返回焦点。见[界面复核](ui-review/v1.2.32/REVIEW.md)。
- npm run lint、npm run typecheck、Vite、Tauri 与 scripts/test-customer-workspace.cjs 通过。隔离 Edge 模拟公司与联系人、宽窄切换与深色渲染。主分块 682.56 kB，仍有 500 kB 提示。未运行全量 Rust、MCP 或独立邮件决策回归，未测试真实收发或写入客户。
- scripts/build-portable.ps1 生成 .ftw-dev/builds/v1.2.32/20261212-234638-c67e87。清单签名、ZIP 哈希、四项程序与 target/release、接入说明均比对通过。
- 固定工作台无程序占用，Core 锁释放，queued、sending 均为零。备份 .ftw-dev/backups/before-v1.2.32-1797090412109。使用本次 FTW-Update.exe --apply 原地从 1.2.31 更新至 1.2.32，未自动启动。核对 9 项程序及配套文件、验收说明、两个数据库、76 张表记录数、443 个既有备份文件。除锁与共享内存外的数据文件内容一致。Schema 40 未执行迁移。未发布正式版本。

## 1.2.31 开发验证

- 客户查重支持全库关键词筛选、两份档案差异核对、保留方向与关联单据预览。批量操作沿用现有选择和 Core 校验，增加勾选快照及预览内查找。恢复表格滚动与焦点。见[界面复核](ui-review/v1.2.31/REVIEW.md)。
- npm run lint、npm run typecheck、Vite、Tauri 和 scripts/build-portable.ps1 通过。scripts/test-customer-workspace.cjs 和 scripts/test-mail-decisions.cjs 通过。首组回归进程未留存退出状态，复核运行取得两组退出码 0。主分块 676.60 kB，仍有 500 kB 提示。未运行全量 Rust、MCP 测试，未进行真实业务写入或邮件发送。
- 本地开发构建 .ftw-dev/builds/v1.2.31/20261212-233037-7b0dcc 的签名、ZIP 哈希、四项程序与 target/release、两份接入说明均核对通过。没有发布正式版本。
- 在工作台与连接器退出、Core 锁可用、queued 和 sending 均为零后，建立一致性备份 .ftw-dev/backups/before-v1.2.31-1797089464418。使用该构建 FTW-Update.exe --apply 原地从 1.2.29 更新至 1.2.31，不重启。9 个程序和配套文件及验收说明通过比对。两个数据库一致，76 张表记录数一致，旧备份 434 个文件哈希均未变化。除锁与共享内存外的数据文件内容一致。Schema 40 未迁移。工作台保留给用户以日常 Windows 账户启动。

## 1.2.30 开发验证

- 客户长表单增加分区修改标记、批量开合、空行定位及放弃前复核。邮件阅读增加正文查找、附件摘要与返回收发人。驳回说明接入离开提示，并校验编辑起点与当前修订是否一致。共享确认框调整长文案和操作层次。
- npm run lint、npm run typecheck、Vite 和 Tauri 构建通过。scripts/test-customer-workspace.cjs、scripts/test-mail-decisions.cjs 使用隔离 IPC 和 Edge 通过，详见[复核记录](ui-review/v1.2.30/REVIEW.md)。主分块 672.42 kB，仍有超过 500 kB 的提示。本次未运行全量 Rust 和 MCP 测试，未使用真实邮件或系统审批。
- scripts/build-portable.ps1 生成开发构建 .ftw-dev/builds/v1.2.30/20261212-200538-904049。清单签名、ZIP 哈希、四个程序与 target/release 比对、两份接入说明与源码比对通过。构建内工作台版本 1.2.30。
- 当时工作台仍在运行，未单独安装 1.2.30。后续通过 1.2.31 合并交付。

## 1.2.29 开发验证

- 命令面板支持分类、命中数、纯文本摘要和进入完整搜索。搜索结果可以直达客户来信、文件和单据。收发附件按序号和名称定位。从文件打开记录后支持恢复文件选择、查找条件与上一级搜索。客户表格支持方向键移动、快速查看和复制反馈，窄表格按实际可用宽度处理固定列。
- npm run typecheck 通过。ESLint 首次报告快捷提示含全角空格，修正后 npm run lint 通过。首次集中回归发现旧模拟搜索命中缺少 Core 已提供的 occurred_at，补齐测试数据后 scripts/test-customer-workspace.cjs 通过。最终构建的 TypeScript、Vite 和 Tauri 通过，主分块 670.71 kB，仍有 500 kB 提示。未重复全量 Rust、MCP 测试。详见[隔离截图与边界](ui-review/v1.2.29/REVIEW.md)。
- scripts/build-portable.ps1 交付开发构建 `.ftw-dev/builds/v1.2.29/20261212-192937-695d87`。清单签名与 ZIP 哈希验证通过，桌面、Core、MCP 和更新器与 target/release 一致。
- 固定工作台在 queued、sending 为零、相关进程退出及 core.lock 释放后建立一致性备份 `.ftw-dev/backups/before-v1.2.29-1797074995270`。使用本次 FTW-Update.exe 原地更新且不重启。桌面文件版本实测 1.2.29。9 项程序与随包文件、验收说明匹配，两库完整性与逐表摘要、主库 76 张表行数、数据文件哈希及 425 个既有备份文件核对一致。数据库保持 Schema 40，无新增迁移，未执行迁移。未发布。

## 1.2.28 开发验证

- 客户动态合并近期跟进、在用单据和已填寄送时间的批次，支持原记录定位。会话索引和 Agent 逐封明细均标明本页范围。回信可对照原文、原附件名称，长正文按段回读。从任务进入客户、草稿后可返回原筛选和选中任务。
- 本轮首次构建发现取消回信回调缺少结束括号，修正后 npm run typecheck、npm run lint、scripts/test-customer-workspace.cjs 均通过。首次成功构建的隔离渲染后调整窄屏会话定位与任务概况，最终构建再次通过 TypeScript 与 Vite，主分块 665.52 kB，仍有大分块提示。最终产物定向复核见[截图和边界](ui-review/v1.2.28/REVIEW.md)。未运行全量 Rust、MCP、真实邮件或原生工作台测试。
- scripts/build-portable.ps1 从最终源码构建 Desktop、Core、MCP 和更新器。交付构建 `.ftw-dev/builds/v1.2.28/20261212-183915-8a821b`，签名、ZIP 哈希和四个程序一致性核验通过。
- 固定体验目录更新前 queued、sending 均为零，进程和 core.lock 已释放。一致性备份 `.ftw-dev/backups/before-v1.2.28-1797071972502`。用该构建 FTW-Update.exe 原地升级且未启动工作台。文件版本实测 1.2.28，9 项程序及随包文件、验收说明与新构建一致。两库完整性和逐表摘要、主库 76 张表行数、数据文件哈希及原有 416 个备份文件核对通过。Schema 40 未变，未新增或执行迁移。未发布。

## 1.2.27 开发验证

- 客户单据检索针对该客户在当前归档范围内的完整单据集合。公司列表、公司详情和独立公司联系人页支持定位单据。订单与批次分区编辑，邮件模板、草稿和账户设置增加编辑反馈。未改业务接口、发信规则或数据库。
- npm run lint 和 scripts/test-customer-workspace.cjs 通过。首次渲染后补齐独立公司联系人页传参，调整附件容量条。最终构建重新执行 TypeScript、Vite 和四程序构建，主分块 663.31 kB，仍有 500 kB 提示。最终包针对性复验了样品入口、公司联系人定位、窄屏批次和附件容量。见[截图与验证边界](ui-review/v1.2.27/REVIEW.md)。未重复全量 Rust 或 MCP 测试。
- scripts/build-portable.ps1 最终开发构建位于 `.ftw-dev/builds/v1.2.27/20261212-182421-ddd201`。清单签名、ZIP 哈希、包内四个程序与 target/release 一致。
- 更新前查询 queued、sending 均为零，检查进程及 core.lock 后创建一致性备份 `.ftw-dev/backups/before-v1.2.27-1797071089405`。用最终构建的 FTW-Update.exe 原地更新，未重启。workbench.exe 文件版本实测 1.2.27，9 项程序及随包文件和验收说明匹配。两库完整性和逐表摘要、主库 76 张表行数、数据文件哈希与 407 个原备份文件核对一致。Schema 保持 40，无新增迁移，未执行迁移。未发布。

## 1.2.26 开发验证

- 今日工作增加队列、失败与未知结果及同步问题明细。支持顶栏返回工作台或全局搜索。加入紧凑列表、客户表单缺项定位和部分未保存编辑保护。首页、搜索、样品、指南等六个非首屏入口改为按需加载，主分块由 699.30 kB 降至 659.11 kB，仍有 Vite 分块提示。
- npm run lint、构建内 TypeScript 和 Vite 检查、scripts/test-mail-decisions.cjs、scripts/test-mail-scroll.cjs 通过。scripts/test-customer-workspace.cjs 首次因新增未保存提示拦截跳转，补充保留编辑和放弃离开的断言后通过。见[隔离渲染与验证边界](ui-review/v1.2.26/REVIEW.md)。未重复全量 Rust、MCP 回归。
- cargo build --release --locked 构建 Core、MCP 和更新器，scripts/build-portable.ps1 完成桌面与开发包。构建目录 `.ftw-dev/builds/v1.2.26/20261212-140024-09ab7a`，清单签名、ZIP 哈希和四个程序校验通过。
- 固定目录在队列清空、进程和文件锁释放状态下建立一致性备份 `.ftw-dev/backups/before-v1.2.26-1797055260678`。经本次 FTW-Update.exe 原地更新，未启动日常工作台。桌面版本实测 1.2.26，9 项程序与说明文件、验收说明一致。两库完整性及逐表摘要、主库 76 张表行数、数据文件哈希与 398 个原备份文件核对一致。Schema 40，未新增或执行迁移。未发布。

## 1.2.25 开发验证

- 候选审核保留列表条件，完整档案、证据及来信审核可直达。全局跟进可在单客户与原列表间切换。来信核对保留当前邮件表单，区分搜索和已选客户，展示发件依据，外部已发改为宽屏分栏。草稿展示当前审批状态与附件信息。未改动 Core 规则、持久化结构或 MCP 接口。
- npm run lint、便携构建内的 TypeScript 和 Vite 检查、scripts/test-mail-decisions.cjs 与 scripts/test-mail-scroll.cjs 通过。Vite 主分块 699.30 kB，仍有体积提示。隔离核对候选、跟进和邮件，见[截图和验证边界](ui-review/v1.2.25/REVIEW.md)。未跑全量 Rust 或 MCP 回归。
- cargo build --release --locked 构建 Core、MCP 和更新器，scripts/build-portable.ps1 完成桌面及开发包。目录 `.ftw-dev/builds/v1.2.25/20261212-134829-50bb15`。清单签名、ZIP 哈希和四项程序校验通过。
- 按本机配置解析固定目录，确认队列和占用安全后备份到 `.ftw-dev/backups/before-v1.2.25-1797054549470`，用本次 FTW-Update.exe 原地更新，不启动日常工作台。工作台文件版本实测 1.2.25，9 项程序与说明文件和验收说明一致。两库完整性及逐表摘要、主库 76 张表行数、数据文件哈希和 389 个原备份文件核对一致。Schema 保持 40，无新增迁移，未执行迁移。未发布。

## 1.2.24 开发验证

- 本轮合并公司档案与沟通定位、工作台设置、数据总览、快照筛选、审计关联追查和列表键盘预览。仅调整桌面交互及版本、文档，Core 业务规则、邮件审核、MCP 工具和数据结构保持原样。
- npm run lint、便携构建内的 TypeScript 检查和 Vite 构建通过。主分块 695.69 kB，仍有大分块提示。无头 Edge 使用构建产物及模拟通信核对本轮主要交互，见[截图和验证范围](ui-review/v1.2.24/REVIEW.md)。未重复全量 Rust、MCP 与前端回归，未用真实邮箱或日常 WebView2 窗口做测试。
- cargo build --release --locked 构建 Core、MCP 和更新器，scripts/build-portable.ps1 完成桌面与开发包。构建目录 `.ftw-dev/builds/v1.2.24/20261212-133410-23848d`。更新清单签名、ZIP 哈希、四项程序一致性通过。
- 依据本机配置解析固定目录。检查进程、Core 锁和邮件队列后建立一致性备份 `.ftw-dev/backups/before-v1.2.24-1797053668594`，用本次 FTW-Update.exe 原地更新，未自动启动。工作台文件版本 1.2.24，9 项程序与说明文件校验一致，验收说明单独备份并同步。更新前后两库完整性、逐表摘要、数据文件与 380 个原备份文件核对一致。未新增或执行迁移，Schema 40。未发布。

## 1.2.23 开发验证

- 客户总览、沟通时间轴、样品与订单、邮件写信参考及 Agent 执行核对已按「航线」深化。复用 Core 的客户范围查询、单据列表、指定邮件定位与已有授权。未增加数据库迁移或修改发信规则。见[隔离界面截图和验证边界](ui-review/v1.2.23/REVIEW.md)。
- npm run lint、npm run build、六组前端回归通过，含跨模块场景。以 release 产物运行 scripts/test-mcp.mjs，2025-06-18 和 2025-11-25 两种协议的隔离测试通过。未重跑所有 Rust 测试，未验证真实邮箱、外部 Agent 客户端或原生窗口。Vite 大分块和第三方下拉组件滚动样式 CSP 警告见视觉报告。
- scripts/build-portable.ps1 生成开发构建 `.ftw-dev/builds/v1.2.23/20261212-131622-5bc501`。已核对更新清单签名、ZIP 校验值与四项可执行文件。检测到 Core 锁后等其自然退出，复查队列、进程及文件锁后重新建立最终一致性备份 `.ftw-dev/backups/before-v1.2.23-1797052884094`。使用本次构建 FTW-Update.exe 原地更新并跳过启动。工作台文件版本实测 1.2.23，9 项程序与说明文件一致，验收文档另行备份、同步核对。两个数据库完整性检查和逐表比对通过，数据文件与 371 个原备份文件校验一致。未发布。

## 1.2.22 开发验证

- 落地 FTW NEO A「航线」的桌面框架、明暗主题、搜索与命令、今日工作、客户概况和邮件中心。保留现有客户启动页、全局搜索页、业务状态颜色及 Agent 授权。样品与订单、公司、设置等复用公共界面样式和原业务流程。范围见[视觉检查](ui-review/v1.2.22/REVIEW.md)和[设计约定](UI_DESIGN.md)。
- npm run lint、npm run build 和六组前端脚本通过。Vite 提示入口分块大于 500 kB，当前约 681 kB，gzip 后约 193 kB。测试使用无头 Edge、模拟 IPC 与隔离数据，未验证原生 WebView2、真实邮箱和外部 Agent 客户端，未重跑完整 Rust 测试套件。
- 使用 scripts/build-portable.ps1 从当前工作树构建桌面、Core、MCP、更新器。开发构建位于 `.ftw-dev/builds/v1.2.22/20261212-092743-0136c8`。签名、归档和四个程序哈希通过。原地更新前一致性备份位于 `.ftw-dev/backups/before-v1.2.22-1797038849383`。通过 FTW-Update 原地更新并跳过启动。9 项文件与构建一致，验收说明另行同步和核对。2 个数据库逐表比对一致，既有文件和 362 个备份文件校验通过。未发布。

## 1.2.21 开发验证

- 增加人工驳回与可恢复的草稿回收站。退回后即使 Agent 编辑或恢复草稿，也必须重新获得人工批准；未受驳回影响的持续授权保持原规则。
- 电话、WhatsApp 和领英可直接添加并在客户总览查看；客户列表新增默认隐藏列，支持全库筛选、排序及 CSV 导入导出。已有 `other` 不自动转换。客户总览入口改为显示具体去向，使用指南按需展开。
- Rust 工作区 94 项测试通过（含隔离 Schema 39 升级及备份、联系人往返、Agent 编辑和回收后强制人工审核及模拟 SMTP）；最后一项回执兼容测试及审批窗口中断的针对性复验通过。前端构建、ESLint、模拟 IPC 的邮件审核、客户工作台和使用指南多尺寸检查，以及两种 MCP 协议的发行构建隔离回归通过。未使用真实邮箱、实际 Agent 模型客户端或用户的原生桌面。
- 已从当前源码构建四个 Windows 程序，开发构建位于 `.ftw-dev/builds/v1.2.21/20261212-003411-4d0cad`；更新清单签名及四个程序一致性检查通过。原地更新前创建一致性备份 `.ftw-dev/backups/before-v1.2.21-1797006876591`；更新后 9 项程序及随包文件匹配，2 个数据库的既有数据与备份逐表比较一致，350 个既有备份文件保留，验收说明已同步并备份旧副本。数据保持 Schema 39；Schema 40 将在日常 Windows 用户首次启动时迁移，原生窗口和本机迁移尚待用户验证。

## 1.2.20 开发验证

- 修复 1.2.19 正式安全策略阻止动态等级样式的问题；状态颜色仍保存在原设置中，列表、详情和选择控件改用兼容该策略的共享颜色变量，不改变策略或数据结构。
- 已在隔离浏览器中启用与正式版相同的 CSP，复现 S 级保存鲜艳红却显示灰色，并验证修复后切换等级、编辑、主页、其他等级及重新打开后的颜色；客户工作台、邮件审核滚动和 48 个等级预设对比度回归通过。前端构建与 ESLint、2 项 Core 颜色测试和两种 MCP 协议隔离回归通过。
- 已从当前源码构建 4 项 Windows 程序，开发构建位于 `.ftw-dev/builds/v1.2.20/20261209-201457-423e74`；更新清单签名和程序文件一致性检查通过。关闭工作台后等待 Core 正常空闲退出，建立一致性备份 `.ftw-dev/backups/before-v1.2.20-1796819215683` 并原地更新；更新后 9 项程序及随包文件匹配，2 个数据库的 75 张既有表与备份逐表比较一致，341 个既有备份文件保留，验收说明已同步并备份旧副本。数据库保持 Schema 39，S 级已保存的颜色未改变。更新器未自动启动工作台，原生窗口由日常 Windows 用户打开体验。

## 1.2.19 开发验证

- 状态颜色设置改为分类单面板和即时保存；等级文字与浅色背景统一应用于列表、详情、主页总览和选择菜单，保留用户原有颜色和等级身份。单项更新在 Core 事务中合并，不新增迁移或 MCP 工具。
- Rust 工作区 89 项测试通过，新增颜色命令的旧接口和新参数序列化检查另行通过；两种 MCP 协议的隔离回归通过。前端生产构建、ESLint 和 5 项刷新规则检查通过。隔离浏览器模拟验证了连续选择、失败重试、恢复默认、重新打开、等级别名、自定义与停用等级，以及不同窗口尺寸和键盘操作；客户工作台和邮件审核滚动回归通过。48 个预设及边界颜色的等级文字对比度检查通过。
- `cargo fmt --all -- --check` 未通过：工作区已有多处无关文件不符合当前 rustfmt 规则，例如未修改的桌面 Tauri 入口；本轮涉及的 Rust 文件已单独通过格式检查。本轮未批量重排无关代码。
- 已从最终源码构建四个 Windows 程序，开发构建位于 `.ftw-dev/builds/v1.2.19/20261209-193411-b6a7f5`，更新清单签名和四个程序一致性检查通过。更新前创建一致性备份 `.ftw-dev/backups/before-v1.2.19-1796816005724`；原地更新后 9 项程序及随包文件与构建一致，2 个数据库的 75 张既有表与备份逐表比较一致，332 个既有备份文件保留，验收说明已同步并备份旧副本。数据库保持 Schema 39；更新器未自动启动工作台，实际原生窗口及人工视觉体验尚待日常用户验证。

## 1.2.18 开发验证

- 客户等级默认 S、A、B、C、D，人工和 Agent 可管理等级选项，停用保留历史值及筛选。重点标记由人工单独维护；旧 A 级不会被推断为人工重点，相关工作清单范围会随人工标记变化。
- Rust 工作区 87 项测试通过；最终修改后另复验等级、旧视图、CSV 和权限检查。前端构建、ESLint、两种 MCP 协议隔离回归通过；模拟 IPC 的客户工作台界面验证覆盖四种视口、单个及批量重点操作和等级设置。未向真实客户发送邮件，未验证真实 Agent 模型客户端或原生窗口。
- 已从最终源码构建四个 Windows 程序，开发构建位于 `.ftw-dev/builds/v1.2.18/20261209-151041-926fa6`；包签名、ZIP 哈希及四个程序一致性检查通过。更新固定体验包前创建一致性备份 `.ftw-dev/backups/before-v1.2.18-1796799922118`；更新后 9 项程序与随包文件匹配，2 个数据库的 73 张既有表与备份一致，320 个既有备份文件保留，验收说明同步并备份旧副本。升级器未自动启动工作台；Schema 38 → 39 将由日常 Windows 用户首次启动完成，实际原生窗口和本机迁移尚待验证。

## 1.2.17 开发验证

- 客户视图按基础视图、邮件开发和我的视图分组；全库统计与保存视图分别标明当前范围，保留原有筛选与列布局。没有对应可见保存视图的临时分类只在当前会话修改布局，不覆盖此前的视图。
- Windows Rust 工作区全目标测试 83 项、前端构建与 ESLint、6 项列布局和变更刷新回归通过。隔离数据与模拟 IPC 的浏览器检查覆盖四种窗口尺寸、键盘和减少动效，以及保存筛选、快捷分类、临时布局、新建／恢复视图、隐藏视图与侧栏导航；原邮件审核滚动回归四种视口通过。未复测实际 Windows 系统缩放或真实邮箱。
- 已从当前源码构建 1.2.17 的桌面、Core、MCP 和更新器，开发构建位于 `.ftw-dev/builds/v1.2.17/20261209-003213-eb303d`；便携包签名、ZIP 哈希及四个程序一致性验证通过，发行构建 MCP 的两种协议隔离回归通过。固定体验目录更新前建立一致性备份；更新后核对 2 个数据库内容、73 张表、311 个既有备份文件及 9 项程序和随包文件，验收说明已同步并保留旧副本。发信队列更新前为空，Schema 未变化；实际原生窗口由日常 Windows 用户打开体验。

## 1.2.16 开发验证

- 客户姓名打开完整主页，总览使用既有客户资料、开发概况、跟进和单据；保留原详情分区与操作。客户工作清单在宽窗口显示可调宽的快捷资料，全部联系人默认保留完整表格，窄窗口按需打开快捷资料。标题统计及视图工具更紧凑，恢复默认列布局位于「属性与列设置」。客户资料或快捷跟进弹窗打开时，全局搜索快捷键不会中断编辑。
- Windows Rust 工作区全目标测试 83 项、前端构建与 ESLint、6 项列布局和变更刷新回归通过。发行构建的 MCP 在 2025-06-18 和 2025-11-25 两种协议下通过隔离工具和权限回归。隔离数据和模拟 IPC 的浏览器回归覆盖 1920 × 1040、1366 × 768、920 × 690 和 700 × 600 视口，检查列表与主页往返、搜索保留、Agent 变更刷新、快捷跟进、未保存编辑保护、归档操作限制、键盘调宽和宽窄切换；原邮件审核滚动回归四种视口通过。未测试实际 Windows 系统缩放、真实客户数据或真实邮箱。
- 从当前源码重新构建桌面、Core、MCP 和更新器；便携包签名、ZIP 哈希和四个程序一致性通过。固定体验目录更新前完成一致性备份；最终更新后核对 2 个数据库内容、73 张表、302 个既有备份文件及 9 项程序和随包文件；单独同步验收说明并保留旧副本。Schema 未变化。未在维护会话自动启动实际工作台，由日常 Windows 用户打开验证原生窗口。

## 1.2.15 开发验证

- 修复客户编辑等长表单中下拉组件的隐藏控件使整个页面产生额外滚动空间的问题。隐藏控件定位在自身组件内，保留工作区及表单的独立滚动。
- 使用合成数据和模拟 IPC 的实际前端浏览器检查了 1920 × 1040、1366 × 768、920 × 690 和 700 × 600 视口，覆盖普通及可搜索下拉框、鼠标与键盘选择、列表及表单滚动和工作台位置；前端构建及 ESLint 通过。恢复旧定位后隔离检查复现了整页滚动，修复后通过。未进行真实 Windows 多种缩放或真实邮件测试。
- 已从当前源码重建四项 Windows 程序，验证便携包哈希、签名和程序一致性；固定体验目录更新前建立一致性备份，更新后两个数据库逐表内容与备份一致，原有 284 个备份文件保留，9 项程序和随包文件匹配构建。以日常 Windows 用户手动打开工作台；未在维护会话自动启动实际工作台。

## 1.2.14 开发验证

- Core 将同账户、同址且引用明确的外部回信送入人工待核对，历史引用和外发日期分批补查、保存进度。已处理审核可重新打开；暂不建档及已有客户关联不会留下无效的邮件发现候选。
- 发现列表收窄已可靠关联的历史范围，支持筛选及稳定续页；外发日期、冲突处理、联系日期和最近开发发信的同步账户统一。首次开发与 SMTP 提交前继续检查外部证据。
- 更新器等待窗口就绪回执，失败时保留已更新文件并提示手动打开；Core 连接冲突给出明确提示。历史 `window_creation_failed` 根因仍未确认。
- Windows Rust 工作区全目标测试 83 项、两种发信模式的隔离阻断检查、Schema 36 迁移与备份测试、前端构建和 ESLint 通过。发行构建的 MCP 在 2025-06-18 和 2025-11-25 协议下通过隔离检查；便携 ZIP 的哈希和签名已验证，未向真实客户发送测试邮件。
- 固定目录更新前在 Core 数据锁保护下建立一致性备份；更新器替换后 9 项程序及随包文件与本次构建一致，原有 70 张表及 272 个既有备份文件已核对。因维护会话与日常 Windows 用户身份不同，本次跳过自动启动，等待日常用户启动以执行实际数据库迁移。
- 沙箱隔离原生窗口的一次尝试记录 `window_creation_failed` 和 `webview_error_hex_800700aa`；使用独立 WebView 目录的另一次尝试在 20 秒内未就绪，未确定具体原因。旧版隔离工作清单检查也未就绪；实际用户桌面尚待确认，不能将其描述为已彻底修复。

## 1.2.13 开发交付

- 外部已发送由用户按账户手动同步，默认回溯最近 90 天。邮件发现复用「客户来信待核对」和候选客户，人工确认后原子建档或关联。外部证据参与收件核对、首次开发检查和适用的客户指标。
- Rust 工作区全目标测试 70 项、前端构建与 ESLint、6 项前端回归通过。已构建四项 Windows 程序并核验本地 ZIP 哈希和更新签名。发行构建的 MCP 在 2025-06-18 和 2025-11-25 协议上通过隔离验证，包含提案重试和禁止 Agent 转正。
- 固定目录升级前已创建一致性备份。更新器替换后 9 项程序与随包说明匹配，24 张业务表对比一致，现有数据文件及旧备份核对保留。后台 Core 已完成 Schema 35 → 36。
- 更新器自动打开桌面时记录 `window_creation_failed`，隔离的原生 WebView2 验证也未就绪。浏览器使用合成 IPC 通过外部已发送、Agent 建档建议与一次人工提交、用户状态色、快捷键、减少动效和 920px 窗口检查。未测得真实桌面冷启动或内存，未使用真实邮箱或 WorkBuddy 模型客户端。
- 随后排查了工作台系统状态的连接超时。迁移期间启动的 Core 与日常桌面使用不同 Windows 用户身份，占用同一数据目录锁。该后台已安全退出，遗留的失败窗口已清理。日常桌面 13:31 重新启动，Core 就绪并完成 IMAP 同步，13:32 的桌面 MCP 客户查询通过。复跑 Core 进程集成测试 12 项及随包 MCP 的两种协议回归均通过。
- 同一合成数据上的公司目录近况排序首屏 SQL 中位数从约 592 ms 降至 7.7 ms。首屏 JavaScript（含预加载）gzip 约 260 kB，1.2.12 的首屏约 292 kB。SQL 时延只表示合成数据查询用时。

## 已提供的能力

- 1.2.12 桌面采用暖白、鼠尾草绿、灰蓝、淡紫和暖米色；客户统计位于视图与筛选之前，公司卡片分区呈现资料和业务。顶部可减少动效，并遵循系统设置。Ctrl+K 打开全局搜索，客户列表 Ctrl+F 搜索当前视图。
- 人工与本机 MCP Agent 共用 Rust Core、SQLite、客户、字段与视图、跟进、样品、文件和邮件记录。当前 Windows 用户无需登记令牌；工作台可暂停接入。持续发信仍由用户在工作台授权账户、用途和限额。
- CRM 支持联系人、公司关系、查重合并、CSV、数据质量与精简客户开发概况。统计卡片按 Core 全库规则筛选；工作台“已发且有回复客户”进入对应客户范围。
- 1.2.0 客户详情支持多笔样品单和批量订单、型号、独立寄送批次、测试与反馈、金额／付款／生产／质检记录，以及关联已有跟进和客户文件。公司页可查看关联联系人单据；原客户级进度在无正式单据时保留。
- 1.2.0 Schema 31 将旧样品客户阶段并入“报价跟进”，迁移保存视图的对应条件，保留原跟进及未明确归属的历史记录，并提供迁移统计。旧阶段视图的匹配范围可能扩大。待核对和自动回复不会计入最近联系日期。
- 客户工作清单通过 Core 在分页前筛选重点、已有客户回复、样品或业务进展；暂停、流失、不开发客户仅保留重点例外。首张统计卡片显示工作清单的全库数量并可直接切换；全部客户仍可通过视图栏查看。默认范围可切换，不改变客户和邮件记录。
- 工作清单和全部客户的默认列显示客户来源、邮件开发状态和主要邮箱；客户类型、首次沟通渠道及记录来源可选。已有视图的列宽、顺序及已保存的隐藏状态保留，新增客户来源在这两个内置视图中默认可见。来源“AI 寻客”保留 `agent_research` 内部代码及旧别名，和联系渠道、邮件开发状态分别记录。来源、客户类型和首次沟通渠道的后续变更进入客户变更历史。
- 客户管理的联系人／公司入口共用同一 CRM。公司目录支持卡片、表格、快速详情及全库筛选，独立公司可先建档再关联联系人；公司资料与联系人资料分别保存，订单、沟通和文件按现有关联汇总。旧档案与公司名称＋地区分组仍保留；不同邮箱的同公司／同域联系人可正常建档，相同邮箱仍查重。
- Agent 任务的重复建档提醒可关联最终客户或填写说明后不再处理，并可恢复。原响应与幂等记录保持不变；处理状态独立保存，UI／MCP 使用同一修订检查和审计。
- 视图可从当前设置或空白创建，配置组合筛选、排序、显示字段、列顺序、密度及表格／看板布局，并显示条件摘要和后端匹配数量。自建视图可删除；默认视图先更换默认项，内置视图可隐藏、归档和恢复。删除视图不删除客户。
- 下拉框统一使用 Radix Select，长列表通过 Popover / cmdk 搜索；输入焦点使用单圈边框。客户表格支持实时拖宽、双击适配本页、列菜单、直接新增属性，以及右侧固定的编辑／跟进／邮件按钮。列宽、顺序、显示状态和密度单独自动保存到当前视图，筛选和排序仍需主动保存。
- 客户表格铺满可用面板，剩余空间由弹性区域承接，不自动拉大已设置的数据列宽；窗口变窄时在表格内部横向滚动。
- 客户阶段、样品进度、客户等级与自定义字段可从 48 种预设或自选颜色中选择；单选、多选字段按具体选项显示颜色。用户已设置的颜色保留，字段颜色由桌面与 MCP 共用 Core 校验。
- 客户主页展示完整资料；客户快捷区初始宽度偏好为 375 像素，宽窗口可调整，窄窗口按需打开。跟进编辑器按实际可用宽度排列，较长内容占整行。归档说明及恢复入口见「使用指南」。
- 客户详情与全局跟进时间线分区完整显示沟通详情和客户反馈；记录来源、沟通方式、渠道及跟进类型分开标示。填写提示区分沟通过程和客户反馈。
- 邮件支持 SMTP、IMAP、草稿、回复、模板、多账户、附件和发送队列。Core 保留授权、拒发、配额、节流、首次开发查重、快照、幂等与并发保护；SMTP 结果未知不盲目重发。
- 邮件用途区分主动开发与普通业务邮件，历史用途可单独标注，原授权用途和安全账本保持不变。客户概况提供其他渠道往来确认及 Agent 授权范围，确认由人工或符合条件的人工跟进产生。
- 收件箱保留全部来信；普通未关联邮件不再全部计入客户提醒。有客户邮箱线索或关联建议的业务来信进入“客户来信待核对”。自动回复及投递报告不作为人工回复。
- 人工和 Agent 可按明确选择的邮件标记非客户或恢复，不屏蔽后续来信。分类受处理版本校验和审计保护，重复同步保留标记。待核对界面可搜索已有客户或使用现有表单新建后关联。
- FTW 运行时默认每 10 分钟自动同步已配置邮箱，可调整或关闭；关闭桌面后停止界面定时同步，手动与 MCP 同步保留。
- 客户文件及邮件附件支持下载、发送和逐项管理。PDF 可下载和发送。已有来源资料保留，工作流不要求额外创建调查证据。
- 使用指南按当前路径生成 WorkBuddy 配置；便携更新验证 GitHub Release 清单签名和 ZIP 哈希后原位置安装。诊断报告包含版本、错误和任务关联摘要，不包含邮箱凭据或邮件正文。

## 版本验证与边界

- 1.2.12 前端类型、ESLint、客户列配置和 4 项数据刷新检查通过；Windows release 构建与便携包签名校验完成。发布版 MCP 在两个协议版本下通过隔离工具发现与调用检查。隔离 Tauri／WebView2 检查了客户筛选、公司切换、邮件入口、任务、搜索、批量操作、快捷键和减少动效，[截图与说明](ui-review/v1.2.12/REVIEW.md)。设备像素比仅为模拟；未覆盖真实 Windows 10、所有系统缩放、真实收发邮件和 WorkBuddy 模型客户端。
- 1.2.12 固定体验版升级前建立一致性备份，通过原更新器替换后，9 项程序及随包文件与构建一致，原数据文件和既有备份保留；Core 健康状态为 1.2.12／Schema 35。24 张业务表核对一致，但新工作台启动的 MCP 探测使本机 Agent 的最近连接时间发生了变化。
- 1.2.11 前端类型、ESLint、Windows release 构建及 4 项数据刷新检查通过；release 构建的 MCP 在两个协议版本下通过工具发现与调用检查。隔离 Tauri／WebView2 检查了客户、公司、邮件编辑、任务、搜索、批量操作、快捷键和减少动效，[截图与说明](ui-review/v1.2.11/REVIEW.md)。设备像素比仅为模拟，未覆盖真实 Windows 10、所有系统缩放、真实收发邮件和 WorkBuddy 模型客户端。
- 1.2.11 固定体验版升级前建立一致性备份；升级后 9 项程序及随包文件匹配构建，Schema 保持 35，24 张业务表与备份比对一致，原有数据文件和备份保留。更新器自动打开窗口时记录 `window_creation_failed`，需要手动运行工作台；本次更新不代表全量业务回归。
- 1.2.10 前端类型、ESLint、数据刷新测试与 Windows release 构建通过；隔离 Tauri／WebView2 界面检查了卡片不同区域的点击、键盘、快捷入口、资料刷新、筛选、排序、分页及窄窗口切换。[截图和说明](ui-review/v1.2.10/REVIEW.md)。发布版 MCP 通过两个协议版本的既有调用检查。本轮未重复运行整个 Rust 工作区测试。
- 1.2.10 更新前建立一致性备份；更新后 9 项程序及随包文件与构建一致，Schema 保持 35，24 张业务表逐行比对一致，原数据文件和既有备份保留。便携包哈希与签名验证通过。更新器自动打开窗口时记录 `window_creation_failed`，需手动打开工作台；未进行真实收发邮件、WorkBuddy 模型客户端及 Windows 多种缩放比例测试。
- 1.2.9 Rust 工作区全目标测试通过（66 项），覆盖公司组合筛选及跨页、样品单和批量订单分类；前端类型、ESLint 和数据刷新测试通过，发布版 MCP 在两个协议版本下通过筛选和单据调用检查。隔离 Tauri／WebView2 界面检查了导航、归档视图跳转、公司筛选及快捷详情，[截图与说明](ui-review/v1.2.9/REVIEW.md)。
- 1.2.9 固定体验版升级前建立一致性备份；更新后 9 项程序及随包文件与构建一致，Schema 保持 35，24 张业务表逐行比对一致，数据文件和原有备份保留。便携包哈希及签名验证通过。更新器自动打开窗口时记录 `window_creation_failed`，需手动打开工作台；未进行真实收发邮件、WorkBuddy 模型客户端及 Windows 多种缩放比例测试。
- 1.2.8 Rust 工作区全目标测试通过（66 项），覆盖旧库迁移、独立公司及联系人关联、公司业务汇总和文件权限；发布构建的 MCP 通过两个协议版本的工具发现和调用检查。前端 TypeScript、ESLint、数据刷新测试与 Windows release 构建通过。隔离 Tauri／WebView2 环境使用虚构资料核对公司卡片、表格、筛选、详情、订单入口、独立建档及关联已有联系人，[截图与说明](ui-review/v1.2.8/REVIEW.md)。
- 1.2.8 固定体验版升级前建立一致性备份；更新后 9 项程序及随包文件与构建一致，Schema 由 34 升至 35，24 张业务表按升级前字段逐行比对一致，数据文件和既有备份保留。便携包哈希与签名校验通过。更新器自动拉起窗口时记录 `window_creation_failed`，需手动打开工作台。未进行真实 SMTP／IMAP、WorkBuddy 模型客户端、Win10 或 Windows 不同缩放比例测试。
- 1.2.7 Rust 工作区全部目标测试通过（63 项）；隔离用例覆盖客户与订单、迁移与视图、人工／Agent 协同、邮件授权、模拟发信、收件及附件。前端 TypeScript、ESLint、列配置、数据刷新检查通过；发布构建的 MCP 在两个协议版本下通过工具发现及调用检查。测试中发现并修复 Windows 下查询工作台状态定义时可能导致 Core 栈溢出的问题。
- 1.2.7 固定体验版升级前建立一致性备份，先在隔离副本核对用户指定的来源更改，再经 Core 更新实际记录并保留审计。升级后 Schema 由 33 升至 34，9 项程序和随包文件匹配构建，其他业务记录、阿里国际站客户和既有备份经核对保留；源值与新值可在变更历史中查看。便携包哈希与签名校验通过。更新器自动拉起桌面时记录 `window_creation_failed`，需手动打开；未使用 Computer Use，未进行真实邮件、模型客户端或跨设备测试，界面由用户自行体验。
- 1.2.6 前端 TypeScript 与 ESLint 检查通过；隔离测试覆盖内置默认列、已有视图的宽度和隐藏设置、人工与 Agent 查询共享客户来源和筛选，独立 MCP 协议检查通过。Windows 构建、便携包、清单和签名校验完成；固定体验版升级前建立一致性备份，9 项程序及随包文件与构建一致，22 张业务表逐行比对一致，Schema 保持 33。更新器自动拉起桌面时记录窗口创建失败，需要由用户手动打开。未使用 Computer Use，未进行真实邮件或模型客户端测试；全屏实际显示由用户体验。
- 1.2.5 已通过 15 项邮件审批与模拟发送检查、4 项收件检查、6 项视图检查及旧库迁移检查；独立 MCP stdio 已验证工具发现、客户概况和 Agent 不能通过自身跟进确认往来。前端类型、ESLint、Vite 及 Core／MCP 编译检查通过。未使用 Computer Use，未进行真实邮件或模型客户端测试；桌面界面由用户体验。
- 1.2.5 Windows release 构建完成，便携包与更新清单签名已核验。固定体验目录升级前建立一致性备份；最终更新后 9 个程序及随包文件与构建一致，Core 健康检查为 1.2.5／Schema 33，22 张既有业务表按升级前字段逐行比对一致。更新器自动重启桌面时记录 `window_creation_failed`；用户随后手动启动，日志显示窗口及 Core 就绪，并完成一次收件同步。此项不代表桌面交互或真实发信测试。
- 1.2.4 前端类型、ESLint、Vite、Rust Core／MCP 检查及两项隔离 Core 检查通过。隔离界面模拟核对等级别名、颜色设置、保存及恢复，旧色与新默认色的文本对比度均达标；MCP 字段颜色读写检查通过。Windows release 构建完成，便携包和更新清单签名已核验。未使用 Computer Use，未进行真实邮件或模型客户端测试。
- 1.2.4 安装前正常关闭工作台，通过 Core 安全更新接口确认后台空闲并建立一致性备份；更新后 9 项程序与随包文件哈希一致，Schema 保持 31，客户、邮件、跟进、订单及关联等 13 张业务表、自定义字段和状态颜色与备份一致，已有备份和其他数据文件保留。安装后 Core 健康检查确认版本 1.2.4 和原便携数据目录；界面由用户自行体验。
- 1.2.3 两项 Core 隔离检查通过，覆盖新旧颜色持久化、人工和 Agent 共用字段及无效颜色；48 种预设的对比度和标签渲染检查通过。隔离 MCP stdio 调用已验证新增颜色的保存与读取。前端类型、ESLint、Vite、Rust Core／MCP 检查及 Windows release 构建通过，便携包与更新清单签名已核验；界面由用户自行体验，未使用 Computer Use，未进行真实邮件或模型客户端测试。
- 1.2.3 简单复核：隔离 UI 模拟检查了预设／自定义颜色、预览、恢复默认以及保存后重新打开；再次通过上述 Core 和 MCP 颜色检查，并确认本机四个程序文件与当前构建一致。模拟不代表 Windows 桌面视觉验收。
- 1.2.3 安装前创建一致性备份并确认邮件队列空闲；更新后 9 项程序和随包文件哈希一致，Schema 保持 31，客户、邮件、跟进、订单及关联等 13 张业务表与备份逐行比较一致；自定义字段及选项、字段值和状态颜色也与备份一致，保留的数据文件及已有备份未改变。本次安装不代表全量业务或视觉验收。
- 1.2.2 前端 TypeScript、ESLint、Vite 及 Windows release 构建通过；便携 ZIP 与更新清单已生成并核验签名。界面由用户自行体验，未使用 Computer Use，未进行真实邮件或模型客户端测试。
- 1.2.2 安装前创建一致性备份并确认邮件队列空闲；更新后 9 项程序和随包文件哈希一致，Schema 保持 31，客户、邮件、跟进、单据及其关联等 13 张业务表与备份逐行比较一致，保留的数据文件和已有备份文件哈希一致。本次安装不代表全量业务或视觉验收。

- 1.2.1 的 9 项订单／迁移检查和 6 项视图隔离检查通过；独立 MCP stdio 订单查询、写入、幂等重试及版本冲突检查通过。前端 TypeScript、ESLint、Vite 和 Windows release 构建通过，便携 ZIP 与更新清单已生成并核验签名。界面尚未由用户体验，未使用 Computer Use，未进行真实邮件或模型客户端测试。
- 1.2.1 安装前创建一致性备份并确认邮件队列空闲；更新后 9 项程序和随包文件哈希一致，Schema 保持 31，客户、邮件、跟进、单据及其关联等 13 张业务表与备份逐行比较一致，保留的数据文件和已有备份文件哈希一致。本次安装不代表全量业务或视觉验收。

- 1.2.0 已执行 7 项订单／迁移隔离检查和 6 项保存视图检查；独立 MCP stdio 环境检查了订单工具发现、创建、幂等重试、批次与并发冲突。前端 TypeScript、ESLint、Vite 和 Windows release 构建通过，便携 ZIP 与更新清单已生成并核验签名。界面尚未由用户体验，未使用 Computer Use，未进行真实邮件或模型客户端测试。
- 1.2.0 安装前创建一致性备份，确认无排队或发送中的邮件；固定体验目录由 Schema 30 升至 31，程序及随包文件哈希、原有业务记录数量、保留的数据文件和已有备份均核对一致。按用户确认将本机历史样品资料整理为单据，原跟进保留；迁移统计和需核对项可在客户详情的「样品与订单」查看。本机具体数据不写入项目文档。
- 1.1.15 按用户要求未执行自动化测试或界面操作测试；Windows release 构建及构建中包含的前端类型检查通过。未进行真实邮件或模型客户端测试。
- 1.1.15 安装前创建一致性备份，确认没有排队或发送中的邮件；安装后 9 项程序及随包文件哈希匹配，Schema 保持 30，客户、跟进、邮箱、草稿、发送与收件记录数量同备份一致，非数据库数据文件和原有备份文件哈希一致。此项为安装核对，不代表功能测试。
- 1.1.14 的 6 项 CRM 视图隔离测试、2 项旧库升级进程测试和 3 项变更刷新测试通过；本地 MCP stdio 两种协议版本的工具发现及工作清单查询通过。前端类型、ESLint、Rust 工作区全目标检查及 Windows release 构建通过。界面由用户自行体验，未使用 Computer Use，未运行真实邮件或模型客户端测试。
- 1.1.14 安装前创建一致性备份，确认没有排队或发送中的邮件；安装后由 Core 完成 Schema 29 → 30 迁移并安全退出。9 项程序及随包文件哈希匹配，客户、跟进、邮箱、草稿、发送与收件记录数量同备份一致，非数据库数据文件和原有备份文件哈希一致；当前默认视图为工作清单。此项为安装核对，不代表全量业务回归。
- 1.1.13 前端类型检查、ESLint、Rust 工作区全目标检查和 Windows release 构建通过；本轮不改业务数据、数据库迁移或 MCP 接口。界面由用户自行体验，不使用 Computer Use，未运行真实邮件和模型客户端测试。
- 1.1.13 安装前建立一致性备份；安装后 9 项程序及随包文件哈希匹配，Schema 仍为 29，客户、跟进、邮箱、草稿、发送与收件记录数量同备份一致，非数据库数据文件和原有备份文件哈希一致。此项为安装核对，不代表业务全量回归。
- 1.1.12 使用不含邮箱账户的隔离数据核对客户详情：1002 × 742 窗口、全屏以及将抽屉拖窄至 340 像素；样品跟进保存及取消另一条跟进的操作符合预期。未覆盖不同 Windows 缩放比例。[截图与说明](ui-review/v1.1.12/REVIEW.md)。
- 1.1.12 安装前创建一致性备份；安装后 9 项程序及随包文件哈希匹配，Schema 仍为 29，客户、跟进、邮箱、草稿、发送与收件记录数量同备份一致，非数据库数据文件及既有备份文件哈希一致。此项为安装核对，未追加真实邮件或模型客户端测试。
- 1.1.11 的 3 项新增隔离 Rust 用例、1 项跟进中统计回归通过；实际 MCP stdio 核对 106 个工具、公司目录、同邮箱查重及不同邮箱建档。桌面处理后 MCP 可读，MCP 恢复后桌面自动刷新并显示修订变化。全屏、窄窗口及公司详情返回做了本轮核对。[截图及边界](ui-review/v1.1.11/REVIEW.md)。
- 1.1.11 安装前等待工作台、连接器和后台退出并创建一致性备份。安装后 Schema 由 28 升至 29，9 项程序及随包文件与本次构建哈希一致；客户、活动、邮箱、草稿、已发、收件和客户文件数量与备份一致，持久保存的非数据库文件逐项哈希一致。SQLite 的运行时 WAL／SHM 不作为持久文件比较。原有请求响应与幂等摘要逐条比较一致，重复建档提醒留待用户确认。实际桌面确认 Core 1.1.11、Schema 29 与 MCP 106 个工具。
- 1.1.10 已核对全屏、窄窗口及详情并排布局，列宽拖动与持久化仍有效；构建和静态检查通过。[实际截图及边界](ui-review/v1.1.10/REVIEW.md)。
- 1.1.10 安装前等待 Core 正常退出并建立一致性备份；安装后 Schema 仍为 28，客户、活动、邮箱、草稿、已发、收件与客户文件数量保持一致，保留的非数据库文件哈希与备份一致。此项为安装核对，未追加全量业务回归。
- 已执行 Rust workspace 全目标编译检查、TypeScript、ESLint、Vite 与 Windows 发布构建；主前端包约 917 kB，仍有超过 500 kB 的体积提示。
- 1.1.9 在独立数据目录中做了桌面控件核对：下拉选择后保存、搜索选项和 Enter、实时拖宽、双击适配、列布局持久化、新字段显示及三个行操作入口。数据库回读确认临时关键词未随列宽保存，其他视图布局未被更改。[截图与边界](ui-review/v1.1.9/REVIEW.md)。
- 1.1.8 已补充视图删除、统计与查询一致、邮件分类恢复等隔离回归用例；本轮未运行整套功能回归、模型客户端测试或最终验收。1.1.9 没有新增迁移，Schema 保持 28；本轮不改变邮件授权和发送规则。
- 1.1.9 固定目录升级前已建立一致性备份，安装后客户、活动、邮箱、草稿、已发、收件、客户文件数量与升级前一致，Schema 保持 28；保留的非数据库文件与备份逐项哈希一致。此项属于安装核对，不代表业务全量回归。
- 1.2.12 未向真实客户发送测试邮件，不把编译通过表述为业务回归通过。Win10、不同缩放、跨设备及在线更新全链路未在该轮复验。
- MCP 精简模式与工具分组暂缓，现有工具继续完整暴露；是否按需加载由客户端决定。

## 文档导航

- [日常使用](../README.md) · [Agent 接入](FTW-Agent-Quickstart.txt) · [任务模板](FTW-Agent-Workflows.txt)
- [MCP 与邮件](MCP_MAIL.md) · [CRM 接口](CRM_API.md) · [架构和迁移](ARCHITECTURE.md)
- [新对话交接](HANDOFF.md) · [界面设计约定](UI_DESIGN.md)
- [发行与固定体验目录](RELEASING.md) · [验收用例和历史结果](ACCEPTANCE_TESTS.md) · [变更记录](CHANGELOG.md)
