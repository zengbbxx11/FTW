> 本公开副本保留历史记录文字，历史截图保留在本机。[查看 2.0.0 截图](../v2.0.0/README.md)。

# FTW NEO 航线 · 第一轮设计收尾

2026-12-15，1.2.62。三批工作合并一次交付。保留全局设计基准，关闭按历史建议反复调整同一界面的计划。后续有具体缺陷、用户反馈或新增业务时再处理。

## 设计变更

- 邮件分析按来源排序、键盘逐日检查、异常账户优先、按 ID 直达 IMAP。原邮件与分析间逐级返回。异常邮箱的当前状态独立于历史统计区间。
- 权限设置支持变更预览、撤销和离开保护。失败分类保留请求清单，重新选择后由 Core 校验修订。模板和拒发名单只查本页。
- CSV 预览显示导入步骤、可导入与跳过数量、问题查询。字段管理可以按字段类型、名称与 Agent 权限查找。系统状态分区导航，指南可直达更新面板。
- 截图发现字段工具栏输入被挤到零宽，已给查找容器分配弹性宽度。去掉分析页重复返回按钮与窄窗重复日期，保留顶栏返回。新增测试验证原工作区恢复及字段筛选。
- 状态色测试原先假定所有等级底色与纯黑对比度大于 15，17 个预设不符合这条旧断言。依据 1.2.47 的明暗分档，改测浅底 HSL 亮度 0.82 至 0.91、同族柔和与鲜明的差异以及实际文字对比度。48 个预设最低 4.515∶1，保留旧命名颜色和边界测试，未改配色算法。

## 验收边界

[初始清单](../../neo-phase1/INVENTORY.md)中 37 组能力按下表逐项归档。冻结覆盖设计范围，不代表每项权限、数据库写操作和设备组合都已实测。收尾测试对应 [test-neo-closeout.cjs](../../../scripts/test-neo-closeout.cjs)，客户回归包含 neo-workspace-cases，来信和审批对应 test-mail-scroll 与 test-mail-decisions。渲染为 Vite 生产构建、Edge 无头模式、本地模拟 IPC。未连接真实邮箱、启动日常工作台、执行完整 Rust 或外部 MCP 端到端测试。

| 序号 | 保留项 | 本次证据与边界 |
|---|---|---|
| 1 | AppShell、App、CoreChanges | 客户回归与变更键测试，主题、命令、焦点、跨域刷新 |
| 2 | Dashboard | 收尾测试，今日工作与空数据渲染 |
| 3 | GlobalSearch | 客户回归与收尾测试，结果导航与搜索页 |
| 4 | UsageGuide | 收尾测试，软件更新直达与焦点 |
| 5 | CustomerWorkspace、ContactList | 客户回归，列表和详情切换 |
| 6 | SavedViewBar、ViewEditor、AdvancedFilters | 客户回归，分组、保存、恢复与切换 |
| 7 | CustomerTable、ColumnSettings、useViewLayout | 客户回归与列设置测试，列偏好、密度和状态色 |
| 8 | 批量选区 | 沿用 1.2.31 的选区和确认规则，未执行大批量写入 |
| 9 | ContactBoard、BoardColumn | 沿用 1.2.33–34 的分组与跨页策略 |
| 10 | Fields、StatusColors | 收尾测试与客户回归，权限筛选、在用字段、重排约束、等级对比度及状态弹窗 |
| 11 | ContactQuick、QuickFollowup | 客户回归，快览与焦点恢复 |
| 12 | ContactDetail、ContactOverview、CustomerMail | 客户回归，档案、沟通及邮箱入口 |
| 13 | ContactEditor、ContactHistory | 客户回归与收尾测试，新增表单、编辑、历史 |
| 14 | CustomerQuality | 收尾测试，数据质量入口和空状态，未执行合并 |
| 15 | CompanyDirectory、CompanyQuickPanel | 客户回归，公司列表和关联资料 |
| 16 | CompanyWorkspace、CompanyRecordEditor、CompanyContacts | 客户回归，公司资料联查与文件定位，未改档案写入 |
| 17 | LeadList、LeadEditor、LeadDetail、LeadEvidencePanel | 收尾测试，候选清单、新建与调查证据页，未转正 |
| 18 | Timeline、ActivityEditor | 客户回归与收尾测试，时间线、原邮件和返回 |
| 19 | SampleWorkspace | 收尾测试，历史样品工作区 |
| 20 | CustomerOrders、OrderSummary、CompanyOrders | 客户回归，样品、订单与批次定位 |
| 21 | OrderEditor、BatchEditor、SampleQuickEditor、OrderLinks | 沿用 1.2.52 录入规则，客户回归覆盖关联跳转，未写入生产单据 |
| 22 | InboxView、MailThread | 收尾测试与来信回归，筛选、会话、回复返回及分类失败复核 |
| 23 | ExternalSent | 沿用 1.2.25 的外部已发核对，未读取真实外部邮箱 |
| 24 | ReviewMail、ReviewForm | 来信回归，核对表单、对照、独立滚动 |
| 25 | ReplyComposer、DraftForm | 客户与来信回归，写信上下文和取消回复 |
| 26 | DraftView、MailStatus | 审批回归，退回和续读，未实际授权或发送 |
| 27 | 发送队列与发信记录 | 沿用既有队列及提交语义，固定目录只读检查空队列 |
| 28 | Accounts、ImapAccountSettings、AutoSync | 收尾测试，异常邮箱打开对应 IMAP 账户，未测试真实连接 |
| 29 | AgentMail、PolicyEditor、SuppressionSettings | 收尾测试，授权预览、撤销与拒发名单页内查找，不保存授权 |
| 30 | Templates | 收尾测试，按本页主题定位 |
| 31 | MailAnalytics | 收尾测试，时段、历史范围、逐日数据与返回 |
| 32 | AgentRuns、RunDetail、RequestReview、MailJobList | 客户回归与收尾测试，任务来源跳转和清单 |
| 33 | AgentChanges | 沿用 1.2.39 的请求复核，未提交实际处置 |
| 34 | DataTools、Backups | 源码核对，实际升级另做一致性备份，未在 UI 执行恢复 |
| 35 | CustomerTransfer、CustomerFiles | 收尾测试，CSV 预检、跳过原因与导出选择，客户回归覆盖文件定位 |
| 36 | DataAudit | 沿用 1.2.24 的追查与返回，未改审计写入 |
| 37 | SystemStatus、Updates | 收尾测试，服务检查页面与更新定位。便携更新器另行实测，未执行线上更新 |

## 隔离截图

分析（本地历史截图 `analytics.png`）

窄窗深色分析（本地历史截图 `analytics-dark.png`）

定位邮箱（本地历史截图 `account.png`） · 权限预览（本地历史截图 `policy.png`） · CSV 导入（本地历史截图 `csv.png`） · 窄窗 CSV（本地历史截图 `csv-small.png`） · 客户字段（本地历史截图 `fields.png`） · 更新定位（本地历史截图 `system.png`）
