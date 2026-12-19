# FTW 外贸工作台

FTW 是一款在 Windows 上运行的外贸客户管理软件。你可以在同一份客户档案里查邮件、记跟进、追踪样品和订单。业务资料保存在本机，也可以接入 WorkBuddy 或 Codex 协助整理。

比如，客户来信问「第二批样品寄了哪些型号？运单号是多少？」你可以打开这位客户的寄送清单，核对每个型号的数量，复制运单号，再回到原邮件回复。

**[下载 FTW 2.1.0 · Windows x64 便携版](https://github.com/zengbbxx11/FTW/releases/download/v2.1.0/FTW-Portable-win-x64.zip)**　·　[版本说明](https://github.com/zengbbxx11/FTW/releases/tag/v2.1.0)　·　[使用手册](docs/USER_GUIDE.md)　·　[界面截图](docs/ui-review/v2.0.0/README.md)

![FTW 客户工作清单，可同时查看客户列表和选中客户的资料](docs/ui-review/v2.0.0/customers.png)

*FTW 2.0.0 客户工作清单。截图中的客户和往来记录均为模拟数据。*

## 第一次使用

需要 Windows 10 或 11（64 位）和 Microsoft Edge WebView2 运行时。只管理客户和跟进记录时，可以先跳过邮箱和 AI 助手的配置。

1. **打开工作台。** 将下载的 ZIP 完整解压到有写入权限的文件夹，打开 `FTW-Portable`，双击 `workbench.exe`。请保留文件夹内的其他文件。
2. **添加客户。** 在工作台点「新增客户」。已有客户表格的话，进入「数据与审计 → 客户 CSV」，先预览字段和重复记录，再确认导入。
3. **记下第一次沟通。** 点击客户姓名，添加一条跟进。把谈了什么写在「详情」，把对方关心的型号、数量或交期写在「客户反馈或需求」。下次按 `Ctrl+K` 搜索客户，就能接着上次的记录继续谈。

> **刚录入的客户找不到？** 切换到「客户管理 → 全部联系人」。默认的「客户工作清单」主要显示重点客户和已有回复或业务进展的客户。

## 日常工作

| 想做什么 | 在 FTW 里怎么做 |
| --- | --- |
| 同时跟进一家公司的采购和工程师 | 在[公司档案](docs/USER_GUIDE.md#公司档案与联系人)里查看两人的沟通记录和关联单据。每个人的邮件往来分别保留。 |
| 确认一封来信属于谁 | 在[客户来信待核对](docs/USER_GUIDE.md#核对客户来信)中对照原信、历史发件信息和客户资料。确认后关联已有客户，也可以从发件人新建档案。 |
| 回复客户前核对承诺 | 打开[写信参考](docs/USER_GUIDE.md#写信与保存草稿)，对照近期跟进和客户需求，引用原信中的问题，检查附件。按 `Ctrl+S` 只保存草稿。 |
| 查询给客户报过的价格 | 在客户档案的「报价记录」查看多型号报价。重新报价时保留旧记录，也可以更正录入错误。 |
| 查某个型号分几批寄出 | 在客户档案的[样品与订单](docs/USER_GUIDE.md#样品与订单)中，按型号或运单号查找批次，核对每批登记的数量和寄送状态。 |

客户阶段反映整体业务进展，邮件开发状态只统计开发用途的邮件。样品和订单各自记录进度。寄出一批样品后，客户阶段仍由你判断。

## 收发邮件与 AI 协作

在「邮件中心 → 邮箱账户」配置发件账户（SMTP）和收件设置（IMAP），分别测试连接。同步后可以在收件箱查看来信，在「效果分析」查看发信和首次回复趋势。[查看邮件中心](docs/ui-review/v2.0.0/mail.png) · [查看效果分析](docs/ui-review/v2.0.0/analytics.png)

使用 WorkBuddy 时，在 FTW 侧栏的「使用指南」复制连接配置。使用 Codex 或其他支持 MCP 的客户端时，请看[接入说明](docs/FTW-Agent-Quickstart.txt)。连接后，把下面的名字换成客户姓名，就可以试着让助手准备一封回信。

> 找到客户 Alex Chen 最近一次询价和之后的跟进，列出客户还在等我们确认的问题。拟一封英文回复，只保存草稿，不要发送。没有确认的交期留给我填写。

在「Agent 任务」里可以回看执行记录，在「草稿与审批」里核对邮件。你可以逐封审批，也可以在「Agent 发信权限」限定发件账户、用途和额度，保存持续授权。**同一 Windows 用户下的本机 MCP 客户端共享这份授权。** [更多任务示例](docs/FTW-Agent-Workflows.txt)

按需开启完全自主模式后，本机 Agent 可以管理发信权限、邮箱、备份和客户线索。自动整理另有独立开关，启用后会按规则沉睡长期未回复的开发客户，并清理符合条件的旧开发信正文与独占附件。开启前请阅读[使用手册](docs/USER_GUIDE.md)中的说明。

## 常见问题

- **数据存在哪里？** 客户、邮件和附件保存在便携目录的 `data` 文件夹。可在「系统状态」确认实际路径，在「数据与审计 → 备份与恢复」创建备份。
- **怎么更新？** 先备份，等发送队列清空，关闭 WorkBuddy 等连接器，再到「系统状态 → 软件更新」检查更新。请保留原工作台目录。[旧版升级与换机说明](docs/USER_GUIDE.md#导入备份与更新)
- **邮件显示「结果未知」怎么办？** 先核对发件箱或邮箱服务商的记录，避免重复发送。显示「已提交 SMTP」只代表发件服务器已接受邮件。

<details>
<summary>开发者指南 · 从源码运行和构建</summary>

FTW 使用 Tauri 2、React、TypeScript 和 Vite 构建桌面界面。桌面端与 MCP 客户端共用 Rust Core，业务数据存储在 SQLite 中。

开发环境需要 Windows PowerShell 5.1、Node.js 24 或更高版本、npm、Rust x64 MSVC 工具链、Visual Studio C++ x64 Build Tools、Windows SDK 和 WebView2。

在仓库根目录打开 PowerShell，按需运行其中一条命令。

```powershell
# 启动开发版
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\scripts\dev.ps1

# 构建 Windows x64 便携版
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\scripts\build-portable.ps1
```

[系统架构](docs/ARCHITECTURE.md) · [CRM 接口](docs/CRM_API.md) · [邮件与 MCP](docs/MCP_MAIL.md) · [验证范围](docs/PROJECT_STATUS.md) · [构建与发行](docs/RELEASING.md)

</details>
