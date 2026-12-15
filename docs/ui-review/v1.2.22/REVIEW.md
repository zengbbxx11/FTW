> 本公开副本保留历史记录文字，历史截图保留在本机。[查看 2.0.0 截图](../v2.0.0/README.md)。

# FTW NEO 航线 · 1.2.22 视觉检查

2026-12-12。截图来自桌面项目编译后的前端，以无头 Edge 运行，视口 1440 × 900 CSS 像素。资源来自本地 dist，使用正式 CSP、模拟 Tauri IPC 和合成记录。客户、邮件、工作台统计分别使用独立样本，数量不可跨图对账。没有读取日常客户或邮件来生成截图。

## 页面

- 今日工作（本地历史截图 `today.png`） · 深色主题（本地历史截图 `today-dark.png`） · 搜索与命令（本地历史截图 `commands.png`）
- 客户工作清单与概况（本地历史截图 `customers.png`） · 客户主页（本地历史截图 `profile.png`）
- 草稿与审批（本地历史截图 `approval.png`） · 展开阅读（本地历史截图 `reading.png`） · 长邮件驳回（本地历史截图 `rejection.png`） · 来信关联与 Agent 提议（本地历史截图 `verification.png`）

## 对照记录

采用[第一阶段](../../neo-phase1/DESIGN.md)的测试尺寸及客户和邮件样本。浅色首屏与深色首屏使用同一套空间规则，几何量取约数。保留实际业务筛选和权限入口。

|指标|1.2.21 基线|1.2.22 航线|
|---|---:|---:|
|客户表格可见宽度|633 px|813 px|
|第一行顶端距窗口顶端|329 px|273 px|
|草稿阅读容器宽度|645 px|823 px|
|草稿阅读容器高度|607 px|620 px|

客户工作清单说明移到标题旁的「工作清单范围」，保留全库分类、保存视图、筛选、属性、列设置。已有用户自定义宽度继续生效。此样本所有列合计仍约 1814 px，需要横向滚动。邮件把文件夹从左列移至上方，保留人工审批和持续授权状态入口。这里测量的是可视空间，未测量真实业务完成时间。

## 复验

从项目根目录运行以下脚本。桌面先在 apps/desktop 执行 npm run build。界面脚本依赖本机 Playwright 及 Edge，使用环境变量 FTW_PLAYWRIGHT_MODULE 与 FTW_BROWSER_EXECUTABLE 指向本机安装。

- `node scripts/test-customer-workspace.cjs` 检查严格 CSP、主题和栏宽记忆、命令首选结果、键盘导航、焦点恢复、编辑弹窗、分组视图、筛选及状态颜色。
- `node scripts/test-mail-scroll.cjs` 检查四种视口中的来信核对滚动。`node scripts/test-mail-decisions.cjs` 检查展开阅读、74 行长邮件的驳回定位、退回、回收、恢复与指南。首次检查发现长邮件顶部点驳回会在屏外展开，修复后在 1366 × 768 和 700 × 600 断言文本框获焦且位于可视范围。
- `node scripts/test-change-keys.mjs`、`node scripts/test-crm-columns.mjs`、`node scripts/test-status-colors.mjs` 分别覆盖变更刷新、列偏好及等级色。
- 另用模拟工作台数据检查明暗主题、搜索命中和客户跳转。未逐页核验所有主题组合，未在 Windows 原生 WebView2 上执行本轮交互，未连接真实邮箱或外部 Agent。样品、订单、公司、设置等沿用已有业务布局与流程，后续可分模块继续验证。

[界面规范](../../UI_DESIGN.md) · [阶段一功能保留清单](../../neo-phase1/INVENTORY.md)
