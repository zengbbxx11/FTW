# 1.2.11 柔和悬浮工作台检查

截图来自隔离的 Tauri／WebView2 工作台，使用虚构公司、联系人、样品单和跟进数据；未读取日常客户或邮箱。邮件编辑器因隔离环境没有 SMTP 账户显示配置提示，没有发送邮件。

- [客户表格](customers.png)、[客户详情](customer-detail.png)、[批量操作](customers-bulk.png)
- [工作台](dashboard.png)、[公司目录](companies.png)、[公司样品单](sample-orders.png)、[客户单据](customer-orders.png)
- [邮件中心](mail.png)、[邮件编辑器](mail-compose.png)、[下拉菜单](mail-compose-dropdown.png)
- [Agent 任务](agent-tasks.png)、[全局搜索](search.png)
- [1000 × 700 窄窗口](companies-narrow.png)、[1280 × 720 模拟 125%](companies-medium.png)、[1280 × 720 模拟 150%](companies-scaled.png)

已检查全局与当前视图搜索快捷键、客户详情和邮件编辑入口、批量选择与取消、公司及任务导航、下拉菜单和 Esc 关闭、减少动效的开关与页面重新加载后保留、系统减少动效媒体查询。第一次截图发现中等窗口下侧栏底部被裁切，调整网格高度和公司统计的容器布局后复验通过。

主要文字及主按钮所用的典型色彩组合计算对比度为 4.55∶1 以上；这不代表已审计所有用户自定义颜色。1.2.11 主包 gzip 大小约为 JS 292.18 kB、CSS 33.73 kB；1.2.10 分别约 290.39 kB、30.40 kB。没有新增动效运行库，未进行帧率或功耗基准测试。

上述缩放是 WebView2 的设备像素比模拟，不等同于更改 Windows 系统缩放；未覆盖真实 Windows 10、所有缩放比例、真实邮件或 WorkBuddy 模型客户端。历史参考图片目录在本机不可用，本轮结合仓库中之前的实测截图及用户指定方向检查。

视觉方向参考 [Figma UI3](https://www.figma.com/blog/behind-our-redesign-ui3/) 的可折叠面板和内容优先布局，以及 [Motion 无障碍指南](https://motion.dev/docs/react-accessibility) 对减少动效的处理。本轮未复制这些项目的源码，继续使用现有 Radix 和 Lucide 依赖。
