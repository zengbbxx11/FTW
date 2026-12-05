# 1.2.12 柔和多色工作台检查

截图来自隔离的 Tauri／WebView2 工作台，使用虚构公司、联系人、样品单和跟进记录；未读取日常客户或邮箱。隔离环境未配置 SMTP／IMAP，邮件页面显示实际空状态，没有发送邮件。

- [客户管理](customers.png)、[客户详情](customer-detail.png)、[批量操作](customers-bulk.png)
- [公司管理](companies.png)、[工作台](dashboard.png)、[样品单](sample-orders.png)、[客户单据](customer-orders.png)
- [邮件中心](mail.png)、[邮件编辑器](mail-compose.png)、[邮件用途选择](mail-compose-dropdown.png)
- [Agent 任务](agent-tasks.png)、[全局搜索](search.png)
- [1000 × 700 窄窗口](companies-narrow.png)、[1280 × 720 模拟 125%](companies-medium.png)、[1280 × 720 模拟 150%](companies-scaled.png)
- 改造前的 [1.2.11 客户页面](../v1.2.11/customers.png)和[公司页面](../v1.2.11/companies.png)。

隔离界面核对了客户统计筛选和恢复、公司卡片切换、客户详情与邮件入口、批量选择与取消、搜索快捷键、公司及任务导航、下拉菜单与 Esc、减少动效开关及刷新后的保持、系统减少动效媒体查询。还检查了窄窗口工作区边界、中等窗口统计列数及侧栏底部位置。

主按钮、正文、辅助文字、导航及五组企业标签的代表性组合计算对比度为 4.63∶1 以上；未审计所有用户自定义颜色。主包 gzip 大小约为 JS 292.21 kB、CSS 34.32 kB；1.2.11 分别约为 292.18 kB、33.73 kB。没有新增动效运行库；未进行帧率或功耗基准测试。

上述缩放为 WebView2 设备像素比模拟，不等同于更改 Windows 系统缩放；未覆盖真实 Windows 10、所有缩放比例、真实邮件或 WorkBuddy 模型客户端。截图为实际隔离工作台界面，非参考设计图。

视觉方向参考 [Velo CRM 设计](https://dribbble.com/shots/27100188-Velo-Business-Automation-CRM-Dashboard-SaaS-UX-UI-Design)的柔和多色和信息层次，未复制其源码或品牌素材；继续使用现有 Radix 和 Lucide 依赖。
