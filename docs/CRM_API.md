# FTW CRM 内部接口与共享数据合约

适用于 1.2.21，数据库 Schema 40。当前实现和验证范围见[项目状态](PROJECT_STATUS.md)。

桌面 WebView 通过 Tauri 的 `crm_request` 调用 Core，参数对象包含 `command`。Rust 调用者可以使用 `ftw_ipc::crm::Command` 与 `ftw_ipc::crm::Result`。桌面操作由 Core 识别为 `manual`。MCP 经受限命令进入同一套 CRM 校验，Core 记录 Agent 来源和请求标识。下表是主要桌面接口，MCP 客户端用 [MCP 工具合约](MCP_MAIL.md)。

内部 IPC 请求示例

```json
{"version":1,"operation":{"crm":{"action":"list_contacts","query":{"keyword":"深圳","offset":0}}}}
```

IPC 响应返回 `{"status":"crm","data":{...}}`。桌面命令直接返回 `data`，错误通过 Promise rejection 返回 `code` 和 `detail`。表中的字段使用 snake_case。

| 操作 | 参数 | 成功返回 |
| --- | --- | --- |
| `list_contacts` | `query` 支持关键字与基础筛选，也支持 `filter`、`order`、`custom_columns`、`page_size`、`offset` | `contacts`，列表行包含客户来源、客户类型及首次沟通渠道 |
| `get_contact` | `id` | `contact`，含资料、渠道、兴趣、计算的联系日期、`record_revision` 与 `data_epoch` |
| `development_overview` | `id` | `development_overview`，返回精简身份与需求、最近五条活动、邮件与同步状态，以及最多二十条同公司或同域联系人；`related_has_more` 标记剩余结果。 |
| `state_catalog` | 无 | `state_catalog`，含稳定代码、标签和兼容别名 |
| `save_contact_checked` | `id`、`input`、`allow_duplicate`、`expected_revision`、可选 `expected_epoch` | `saved` 或 `duplicates`，旧版本时返回 `crm_revision_conflict` |
| `save_contact` | `id`（新建为空）、`input`、`allow_duplicate` | `saved` 或 `duplicates` |
| `set_archived` | `id`、`archived` | `saved` |
| `list_leads` | `offset`、`review_status` | `leads` |
| `get_lead` | `id` | `lead`，含证据网址、重复项、`record_revision` 和 `data_epoch` |
| `save_lead` | `id`（新建为空）、`input`、`allow_duplicate`，编辑传当前 `expected` | `saved` 或 `duplicates` |
| `set_lead_review` | `id`、`rejected`、当前 `expected` | `saved` |
| `promote_lead` | `id`、`allow_duplicate`、当前 `expected` | `saved`（正式客户 ID）或 `duplicates` |
| `list_activities` | `contact_id`（空值查询所有客户）、`event_type`、`offset` | `activities` |
| `save_activity` | `id`（新建为空）、`input` | `saved` |
| `update_activity` | `id`、`expected_revision`、`input` | `saved` |
| `list_lead_evidence` / `list_contact_evidence` | `lead_id` 或 `contact_id`，及 `offset` | `lead_evidence`，含证据、核验状态、统计及 `epoch` |
| `contact_history` / `custom_field_history` | `id`、`offset` | 客户字段变更记录及来源 |

报价记录沿用活动接口。查询 `list_activities` 或 `get_customer_timeline` 时传 `contact_id`、`event_type=quote_record` 和 `offset`。此筛选仅返回人工或 Agent 的 note、专属分类 `FTW:quote:v1` 且明细有效的记录，在分页前按发生时间、创建时间和插入顺序倒序排列。写入格式见[随包指南](FTW-Agent-Quickstart.txt)。Core 生成摘要并将 counts_as_contact 设为 false。修订需带原 ID、同客户和 expected_revision，不允许普通跟进和报价互相转换。异常明细保留在时间线。没有新增表、迁移或 MCP 参数。

常规列表分页结果含 `has_more`，客户视图可选择下文的分页大小。联系时间和发生时间使用 UTC Unix 秒，桌面按本地时区显示。归档后的联系人及跟进仍可读取，恢复后可继续编辑。候选写入的 `expected` 由当前 `record_revision` 和 `data_epoch` 组成，字段名为 `revision` 与 `epoch`。转正在同一事务中创建联系人、写入关联并记录审计，重复调用返回已有联系人。调查摘要、备注和置信度留在候选记录中，正式客户证据列表包含转正候选的证据并标记来源。

查重查询可按规范化邮箱、网站域名、公司与国家组合提示。建档仅阻断邮箱相同的匹配，由调用者复核后按现有规则提交 `allow_duplicate: true`；同公司或同域名允许不同联系人正常建档，源记录不会合并或删除。每种渠道最多设一个主要账号。产品兴趣为自由文本，数量用非负整数，可标记为估算。联系方式和产品兴趣随联系人事务提交并保留已有子项 ID。

Schema 40 在已有 `email`、`phone`、`whatsapp`、`wechat` 和 `other` 渠道上新增 `linkedin`；桌面和 Agent 都通过原有客户接口读写。`list_contacts` 的主要 `phone`、`whatsapp`、`linkedin` 可用于列表展示、全库筛选与排序；新列默认隐藏，不改变既有视图。原先录在 `other` 的资料保留，不自动推测或转换为领英。CSV 可导入和导出各渠道的主要值。

业务错误为 `crm_invalid_field`（`detail` 是字段或校验名称）、`crm_not_found`、`crm_read_only` 和 `database_unavailable`。常规错误响应不包含 SQL 或客户正文。Core 事务审计保存操作者、来源、操作和对象 ID。

`quick_view` 支持 `worklist`、`priority`、`sample` 与 `in_progress`，空值查询全部有效客户。`worklist` 选择重点客户，以及未暂停、流失或不开发且有可靠关联客户回复、样品进展或指定业务阶段的客户；重点客户不受暂停、流失和不开发阶段限制。仅已联系或仅发信未见回复不视为进展。筛选在 Core 分页前执行。跟进可保存独立的 `channel`、`followup_category` 与 `customer_feedback`。这些字段缺省时保存为空文本，旧跟进在迁移后继续可读。

Schema 39 将重点从客户等级中独立出来。旧“重点客户”及 A 级仍作为 A 级识别，不自动推断为人工重点；`priority`、统计和工作清单只读取人工标记 `is_priority`。桌面 `set_customer_priority` 接收带版本及纪元的 `targets` 和布尔值 `priority`，也可用有指纹校验的筛选范围批量操作；Core 拒绝 Agent 标记或取消重点。联系人详情、列表和开发概况返回该只读状态。

客户等级默认 S、A、B、C、D。`customer_level_options` 的 `list` 返回选项、版本和纪元；`save` 提交完整有序列表及所读取的版本与纪元。已有选项通过稳定代码重命名、排序和停用，新选项的 `code` 为 null，由 Core 分配代码。停用保留历史值和筛选，不能分配给其他客户；原有未知或已停用值可以原样保存。新设置的未知等级返回 `crm_invalid_field`／`customer_level_unavailable`。管理操作保留前后配置及操作来源。客户来源和客户类型规则不变。

客户 CSV 的桌面入口为「数据与审计 → 客户 CSV」。预览在事务中校验并回滚，正式导入重新检验，跳过冲突或无效行。CSV 导出含 UTF-8 BOM，导出到数据根目录的 `exports`。

`level`、`sample_status`、`customer_type` 和 `source` 的筛选接收稳定代码和可识别别名。历史文本保留在记录中。重点和活跃样品预设使用统一规则。表格和详情的联系日期由 Core 组合真实沟通与人工日期，纯便签默认不参与。人工及 Agent 可用 `counts_as_contact` 标记业务事件。

## 沟通时间线原信定位

1.2.59 起，list_activities 和 get_activity（id）共用 Activity 响应中的可选只读字段 mail_target_id。只有系统生成、客户相符的收发记录才可能返回。email_received 对应 inbox_messages.id，限定业务来信、非客户标志为否及 thread 或 manual 匹配。email_sent 按已保存的 email_messages → email_outbox_jobs → email_drafts 返回原草稿 id，邮件和草稿须属于该客户。缺失时省略，不能据此判断是否收到回复。该字段不属于 ActivityInput。

按既有主键关联读取，不返回邮件正文，不按主题、时间或邮箱推断。桌面和 MCP 共用 Rust 查询与响应 Schema，未增加工具或写入权限。

## 样品单、批量订单与兼容迁移

桌面 `crm_request` 的 `orders` 接收 `command`，具体类型见 [`orders.rs`](../crates/ftw-ipc/src/orders.rs)。`list`、`get`、`company_directory` 读取客户或公司关联的单据；`save` 保存单据及其型号，`save_batch` 单独保存寄送批次，`set_link` 关联同一客户的已有跟进或客户文件，`set_archived` 归档或恢复。修改需要当前单据版本和数据纪元，批次和关联操作会推进单据版本；删除已被批次引用的型号会被拒绝。数量、单价和金额为非负十进制字符串，最多四位小数；只有每个明细同时具有数量和单价时才计算自动总额。`total_override` 为空时使用自动总额。

同一客户可有多笔样品单和批量订单；订单内各批次独立维护，不以最近一条覆盖其他记录。已有正式单据时对应客户级进度字段是历史回退值，修改进度应操作单据或批次；其他客户字段仍可修改。`sample` 预设仅统计进行中的单据或批次，无正式样品单时使用客户原字段。`company_directory` 按现有公司关系分页，其他客户不受影响。

桌面快捷修改使用现有订单 `get`、`save` 和 `save_batch`：只有一笔有效样品单时直接选择其状态，多笔或多个批次时先选择具体目标，仍执行单据版本和数据纪元检查。无单据的客户继续使用客户级字段；归档单据不能直接修改。`get_status_colors` 和 `save_status_colors` 保持原有接口；桌面即时选色使用 `update_status_color`，在事务内合并单项颜色，`color: null` 恢复该项默认值。颜色是桌面偏好，保存在工作台数据库的现有设置中；单项和整表写入均限人工，不增加 MCP 工具或数据库迁移。

读取历史样品单时，Core 隐藏 FTW 自动生成的固定整理说明，原有跟进及自填备注不变；无法识别的历史状态仍会显示和提示核对。

Schema 31 在迁移前沿用现有一致性备份，将 `sample_in_progress` 客户阶段与已保存视图中的对应阶段条件改为 `quote_sample`（报价跟进），原选项合并后相关视图的匹配范围可能扩大。原样品跟进和字段保留；历史批次只在用户确认归为一单后，通过 `import_legacy_samples` 从已有批次编号整理，未记录的数量、时间和物流不会补造。`migration_report` 提供阶段迁移数量、受影响视图、已整理单据数、未关联记录和需核对的数量。报告中的 `notice` 记录迁移时的初始提示；整理后的实际归属以实时的已整理单据数、未关联记录和问题列表为准。待核对或自动来信不计入客户联系日期，可靠关联或人工确认的客户业务回复才计入。

## 自定义客户字段

桌面「客户 → 字段管理」可新增字段并管理选项、默认值、颜色、显示和顺序。归档会保留定义和值，可恢复。字段与选项使用稳定 ID，改名后现有值仍有效。现有字段的类型固定。新建客户时 Core 应用当前默认值，旧客户数据继续保留。

字段及选项的 `color` 可使用既有名称 `gray`、`teal`、`blue`、`green`、`amber`、`purple`、`rose`，或 6 位十六进制颜色代码（例如 `#008c88`）。桌面和 MCP 共用这一格式与 Core 校验；选项 ID 和字段值不会因更改颜色而改变。客户阶段、样品进度和客户等级的颜色属于工作台偏好，不修改业务状态或等级。

`list_fields` 与 `get_field_values` 分别读取定义和值。用 `patch_field_values` 提交 `contact_id`、最新 `expected_revision` 和 `expected_epoch`，及数组 `entries`。每项含 `field_id` 和带 `type`、`value` 的值，传 `null` 清除。新建可用 `create_contact_with_fields` 在同一事务提交客户和属性。

MCP 的 `create_customer_profile` 与桌面共用上述原子创建规则，`input` 使用 [`ContactInput`](../crates/ftw-ipc/src/crm.rs)，附带的 `entries` 限 Agent 可写字段。后续读取和写入仍遵守字段的当前访问等级。客户字段历史可以区分人工和 Agent，受限字段的历史仅在桌面查看。

MCP 的 `update_customer_profile` 只提交变动项和当前 `{id, revision, epoch}`。Core 读取当前档案并调用同一保存业务，沿用查重、字段校验和历史记录。`update_customer` 继续处理阶段、等级、备注等增量更新及待核对建议。[MCP 参数说明](MCP_MAIL.md#工具参数与结果)

## JSON Schema

从 Rust 合约生成命令和响应结构，在项目根目录执行：

```powershell
cargo run --locked -p ftw-ipc --example crm_schema -- command
cargo run --locked -p ftw-ipc --example crm_schema -- result
```

结构级校验由 Rust 反序列化执行，邮箱与网址规范化、长度限制、审核状态、归档和事务规则由 Core 执行。

## 保存视图

视图保存条件、排序、列宽、显示列、行密度、表格或看板布局。`list_views`、`save_view`、`archive_view` 与 `move_view` 是桌面的维护接口。视图修改需要当前版本。视图保存时清除分页位置和看板列值，恢复和归档保留客户原始记录。默认视图需要保持可见，切换默认视图后才可归档旧默认视图。

`query_customers` 和桌面 `list_contacts` 可接收组合条件。`filter` 支持 `group`（AND 或 OR）及 `rule`（稳定字段和选项 ID、运算符、类型化值）。分页支持 20、50 或 100 行。最多 3 个排序字段和 12 个投影自定义字段。表格列和看板分组需要保留原有的字段访问规则。行内和批量更新要求对应联系人的记录版本和数据纪元；批量最多更新 50 位客户，限阶段、等级和样品进度。

客户来源 `customer_source` 表示发现客户的方式；预设代码 `agent_research` 显示为“AI 寻客”，旧称“Agent 调查”仍可用于筛选。`first_contact_channel` 表示首次沟通方式，`source` 表示人工或 Agent 记录来源。来源和类型筛选可使用标准代码、已有中文名称或自定义值；首次沟通渠道支持文本筛选和排序。MCP 客户列表在这些字段有值时返回相应信息，空值省略以控制数据量。

Schema 34 起，客户来源、客户类型和首次沟通渠道的更改也会记录在客户变更历史中，包含原值、新值和操作主体；历史记录保持原样。

看板可按业务阶段或自定义单选字段分组。切换布局保留视图筛选和排序。看板各列单独分页，可拖动卡片或在卡片内用下拉菜单移动。

## 1.1.8 筛选、视图删除与来信处理

- `quick_view` 新增 `in_progress`，与 `customer_stats.in_progress` 使用相同阶段条件。`priority`、`sample` 继续复用各自的统计条件。
- `delete_view` 接收 `id` 和 `expected_revision`，仅删除自建视图定义；默认视图和内置稳定 ID 不允许删除。成功返回 `saved`，提交后通知 `crm_views` 数据域并记录审计。
- 桌面 `inbox_request` 的 `list` 新增可选 `filter`：`all`（默认）、`review`、`unassociated`、`non_customer`。旧 `unmatched=true` 同样使用新的客户待核对规则。
- `classify` 接收 `targets:[{id,expected_revision}]` 与 `non_customer`，每次 1–100 个明确邮件 ID，事务化执行；版本来自来信 `handling_revision`。已确认的客户关联不能直接标记非客户；未确认的初步关联在标记时解除，恢复后按现有客户线索重新核对。
- 来信新增 `non_customer` 和 `handling_revision`。`review_link` 可附 `expected_handling_revision`，防止旧核验页面覆盖最新分类。冲突返回 `mail_link_changed`。

## 1.1.11 公司目录与重复请求核对

桌面 Data 操作 `company_directory` 与 MCP `list_company_directory` 共用全库搜索、收藏及业务筛选、排序和分页。返回公司与关联联系人、样品单和批量订单的摘要；独立公司没有联系人时 `anchor_id` 为空，可用 `profile_id` 读取档案。未关联联系人按公司名称与地区归集，不自动建立归属；缺地区时不合并显示。

可选 `filters` 支持 `country`、`company_type`、`tag` 精确筛选；`include_facets: true` 同时返回全库可用地区、类型和标签。筛选在分页前执行，`stats` 始终是全库统计。公司单据的 `company_directory` 可选 `kind: "sample"` 或 `"bulk"`，省略时兼容原来的全部单据查询。

`get_company_profile` 按公司 ID 读取独立档案及可选业务资料；`save_company_record` 使用完整的 `input` 和 `details` 创建或按 `profile` 当前版本更新，可不提供联系人。`list_company_records` 按 `anchor_id` 分页读取 `activities` 或 `documents`，文件范围包含客户文件和邮件附件，Agent 不会看到未授权的发件附件。已有 `save_company_profile` 继续可用且不会覆盖新增企业资料。

1.2.49 的公司记录响应保留原有行 `id` 和所有请求参数。文件行增加可选 `file_source` 对象，`id` 为客户资料 ID（document）、来信 ID（inbox）或发件草稿 ID（outbound），`index` 是原附件列表从零开始的序号，客户资料固定为零。文件行的 `category` 标明来源。跟进行不返回该对象。权限过滤不重排原附件序号。旧响应仍可按原有复合标识读取。使用现有 crm_schema result 导出定义。

需要单家公司汇总时，可在 `list_company_directory` 提供 `company_id`（独立公司）或 `anchor_id`（联系人分组）；桌面使用同一汇总查询，因此关联和单据变化后会刷新数量。

`agent_runs` / `list_agent_runs` 的请求记录增加 `duplicates`、`review`、`review_epoch`。原始 `result` 和 `success` 表示当时调用结果；`review` 单独记录后续处理，已处理时不再要求核对，恢复后重新进入待核对。

桌面 `update_agent_run_review` 与同名 MCP 工具共用服务。参数为 `agent_id`、`operation`、`request_id`、`expected_revision`（未处理为 0）、`expected_epoch`、`disposition`（`linked`／`closed`／`pending`）、`contact_id` 和 `note`。关联必须选择存在的客户；不再处理必须填写说明。仅允许处理原结果为 `duplicates` 的请求，不能代替邮件结果核对或资料变更审批。并发冲突返回 `agent_review_conflict`，必须重读后处理。

联系人建档仅将邮箱匹配作为阻断查重；同网站、同公司继续出现在开发概况和公司关联提示中。候选资料的同类建档规则保持一致，邮件发送规则不变。

## 1.1.9 表格显示设置

1.1.10 的面板填充区域只负责窗口适配，不是客户属性，不写入视图列定义，不改变 MCP 查询结果或保存的列宽。

桌面的列宽、顺序、显示状态和密度通过原有 `save_view` 持久化。自动保存将显示修改合并到已保存的视图定义，保留其原查询与排序；当前页面尚未保存的业务条件不会进入自动保存请求。沿用 `expected_revision` 校验，冲突时保留本地预览并提示重新读取，不自动覆盖。自建字段仍通过 `save_field`，新增后仅在当前视图显示，受已有自定义列数量限制。客户姓名保持可见。数据库和 MCP 工具不新增。
## 1.2.5 多渠道客户与邮件开发

客户阶段反映整体业务进度；`mail_outreach` 只按明确开发用途计算开发状态和数量。通用最近发信、最近回复字段继续覆盖普通业务邮件；开发邮件时间使用 `outreach_last_sent_at` 和 `outreach_last_reply_at`。历史用途不明及关联待核对分别返回状态和标记。

1.2.14 起，确认的外部普通业务邮件也进入通用最近发信；开发状态和同步时间使用最近一条有效开发发信的账户。外发邮件头日期与 IMAP 存档日期分别保留，标识冲突须人工区分独立邮件或重复副本后才参与开发统计。邮件发现候选的 `closed` 表示本次审核已结束、资料仍保留；可从原邮件重新核对。

工作台可以在创建客户、批量选择客户或详情中确认已有其他渠道往来；人工记录的电话、聊天和会议可按计入联系日期规则自动确认。Agent 只能读取确认情况，不能自行更改。首次开发去重、发信授权和其他发送规则继续由 Core 执行。

## 1.2.13 邮件发现与人工建档

桌面通过 `inbox_request` 的 `discovery_detail` 读取审核目标和最新版本，通过 `resolve_discovery` 确认或拒绝。创建客户时共用现有 CRM 表单和查重服务，提交时要求邮件处理版本、审核版本和数据纪元。重复邮箱返回现有查重结果，先核对可关联的客户。来信和审核历史独立保留。邮件发现候选在单独候选详情提供原来信入口，普通候选和通用 CRM 建档使用原有权限。

已确认有效业务回复可加入默认工作清单。开发指标根据已确认的开发发信及对应来信计算。已确认有效来信但缺少发信依据时显示「已确认来信」。已关联的普通回复与拒绝合作保留在往来记录，退订进入地址拒发名单，自动回复及退信单列。
