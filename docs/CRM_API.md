# FTW CRM 内部接口与共享数据合约

适用于 **FTW 3.6.10 / Schema 56**。[项目状态](PROJECT_STATUS.md) · [管理权限与实际调用](MCP_MAIL.md#业务管理权限) · [邮件发现和来源更正](MCP_MAIL.md#来源更正与邮件核对)

桌面从客户动态或关联单据定位跟进时，使用 `locate_activity`，传入 `contact_id` 和记录 `id`。返回 `activity_page`，含 `offset`、`rows` 和 `has_more`。按发生时间降序、同一秒按 ID 升序定位，每页 20 条。目标不存在或不属于该客户时返回空页，避免选错其他记录。翻页和筛选沿用 `list_activities`，Agent 继续使用 `get_customer_timeline`。

## 读写约定

- 桌面与 MCP 共用 Core 业务校验，操作来源取自实际调用身份。读取 `get_workbench_context` 的 `agent.crm_permissions` 判断当前管理能力。权限变化后重取字段与视图定义。
- 经核实的局部改动可用 `update_customer`。完全自主并提供当前版本时可能直接写入，推断资料须设 `review_only: true`。`suggest_customer_detail` 总是提交建议。接受或保留原值时使用建议编号。[核对资料建议](MCP_MAIL.md#查找并调用管理命令)
- `update_customer_profile` 使用 `target` 中的 `id`、`revision`、`epoch`。提供的集合按整组替换，先读原件，保留未改动的行及其 ID。更换地址后不能继承原地址的核实状态。
- 数据恢复后旧纪元失效。客户版本或操作对象变化时先核对最新资料。不能用改写请求编号绕过冲突。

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

每次真实沟通只记一次。summary 简述本次事实。details 保留原文、译文、我方处理和有依据的消息状态，注明时间与来源。customer_feedback 只写客户本次明确表达的要求、异议或意向。没有就留空，不写我方动作、已读、未回复、推测或历史需求。内部分析用 note 且 counts_as_contact=false，明确承诺才写入对应商机，内部复查另记。先用 get_customer_timeline 查重，修正时用 edit_customer_activity 携带原记录完整输入和当前修订号，保留原文、发生时间和样品信息，冲突先复读。 Core 拒绝明确的无反馈占位语，返回 crm_invalid_field 和 customer_feedback 提示。该规则不替代语义核实。

Schema 39 起，客户等级、重点星标 `is_priority` 与后续的 P0–P4 动态优先级分别处理。旧“重点客户”按 A 级识别，不自动设星标。桌面及有权限的本机 Agent 可用 `set_customer_priority` 设置或取消星标。MCP 通过 `manage_workbench` 的 `crm` 命令提交带版本与纪元的 `targets` 及布尔值 `priority`。普通 Agent 可从客户详情、列表与开发概况读取。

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

桌面客户管理中的字段管理入口可新增字段并管理选项、默认值、颜色、显示和顺序。归档会保留定义和值，可恢复。字段与选项使用稳定 ID，改名后现有值仍有效。现有字段的类型固定。新建客户时 Core 应用当前默认值，旧客户数据继续保留。

字段及选项的 `color` 可使用既有名称 `gray`、`teal`、`blue`、`green`、`amber`、`purple`、`rose`，或 6 位十六进制颜色代码（例如 `#008c88`）。桌面和 MCP 共用这一格式与 Core 校验；选项 ID 和字段值不会因更改颜色而改变。客户阶段、样品进度和客户等级的颜色属于工作台偏好，不修改业务状态或等级。

`list_fields` 与 `get_field_values` 分别读取定义和值。用 `patch_field_values` 提交 `contact_id`、最新 `expected_revision` 和 `expected_epoch`，及数组 `entries`。每项含 `field_id` 和带 `type`、`value` 的值，传 `null` 清除。新建可用 `create_contact_with_fields` 在同一事务提交客户和属性。

MCP 的 `create_customer_profile` 与桌面共用上述原子创建规则，`input` 使用 [`ContactInput`](../crates/ftw-ipc/src/crm.rs)，附带的 `entries` 限 Agent 可写字段。后续读取和写入仍遵守字段的当前访问等级。客户字段历史可以区分人工和 Agent，普通模式下按字段访问权限过滤历史，完全自主按当前管理权限查看。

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

`query_customers` 和桌面 `list_contacts` 可接收组合条件。`filter` 支持 `group`（AND 或 OR）及 `rule`（稳定字段和选项 ID、运算符、类型化值）。分页支持 20、50 或 100 行。最多 3 个排序字段和 12 个投影自定义字段。表格列和看板分组需要保留原有的字段访问规则。行内和批量更新要求对应联系人的记录版本和数据纪元；`update_customer_batch` 指定选区可传 1–1000 个 `targets`，按筛选更新应先预览并传原查询及指纹。可修改阶段、等级、样品进度或有权限的重点标记。逐人不同的改动使用 `update_customers_batch`，逐项检查回执。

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

1.2.14 起，确认的外部普通业务邮件也进入通用最近发信；开发状态和同步时间使用最近一条有效开发发信的账户。外发邮件头日期与 IMAP 存档日期分别保留，标识冲突须由用户或有权限的本机 Agent 区分独立邮件或重复副本后才参与开发统计。邮件发现候选的 `closed` 表示本次审核已结束、资料仍保留；可从原邮件重新核对。

工作台可以在创建客户、批量选择客户或详情中确认已有其他渠道往来；人工记录的电话、聊天和会议可按计入联系日期规则自动确认。Agent 只能读取确认情况，不能自行更改。首次开发去重、发信授权和其他发送规则继续由 Core 执行。

## 1.2.13 邮件发现与人工建档

桌面通过 `inbox_request` 的 `discovery_detail` 读取审核目标和最新版本，通过 `resolve_discovery` 确认或拒绝。创建客户时共用现有 CRM 表单和查重服务，提交时要求邮件处理版本、审核版本和数据纪元。重复邮箱返回现有查重结果，先核对可关联的客户。来信和审核历史独立保留。邮件发现候选在单独候选详情提供原来信入口，普通候选和通用 CRM 建档使用原有权限。

完全自主的本机 Agent 通过 `manage_workbench` 先读 `inbox.discovery_detail`，再按最新目标提交 `discovery`。仅本次审核涉及的地址可在确认事务中通过线索建档。保留 Agent 来源，禁止代填人工关系确认。

已确认有效业务回复可加入默认工作清单。开发指标根据已确认的开发发信及对应来信计算。已确认有效来信但缺少发信依据时显示「已确认来信」。已关联的普通回复与拒绝合作保留在往来记录，退订进入地址拒发名单，自动回复及退信单列。


## 商业机会与业务交接（3.0.0，Schema 43）

桌面从「客户管理 → 商业机会」进入，或在联系人、独立公司、跟进、报价、已关联业务邮件、样品及订单中就地打开。退出商机窗口后继续原页面。查看待核对项时也检查「今日工作」。同名公司分组不能用作跨联系人授权依据。一次独立采购决定可以包含两档报价、多个联系人和多批寄送。复购有独立采购决定时另建并填写 previous_id。

### 共用请求

桌面使用 crm_request 的 `{action:"opportunities",command}`，MCP 使用 `manage_opportunities({command})`。外层结果为 `{kind:"opportunities",data}`。以下均描述 command。通过原有 crm_schema command 和 result 出口导出类型。

| action | 参数和语义 |
| --- | --- |
| list | filter 可省，offset 从 0 起，每页 20。返回 rows、total、epoch。支持 contact_id（含参与人）、company_id（正式公司）、keyword、source、due_before、link_kind 与 link_id、status。默认 active，另有 all、archived、review 和各阶段。按未完成承诺最早到期时间、更新时间倒序、编号排序。 |
| candidates | company_id 或 contact_id 指定独立公司或同公司参与人。无约束的字段填空字符串。另传 keyword 和 offset。 |
| get | id 返回 record，含 revision、epoch、input、members、sources、review、amounts、orders、unallocated 和 remaining。只有明确展示原件时再用原工具查正文。 |
| sources | contact_id、可选 keyword、mail_id 或 offset。mail_id 可为已关联的业务来信编号或已发草稿编号。使用结果中的 kind、id、revision 作为引用。 |
| today | through 为本地当日结束 Unix 秒，可选 offset。每个到期的 open 承诺一项，每项异常商机一条。无日期不判超期。 |
| history | id、可选 offset，按版本倒序，每页 10 项，含录入时间、操作来源和当时的商机快照。 |
| save | 完整 input、expected_epoch、稳定的 request_id。更新还带 id 和 expected_revision。返回 saved、id、revision、epoch。 |
| receipt | request_id 查询同一操作身份、同一恢复纪元内已提交的结果。找不到时核对业务记录。 |

### 新建例子

```json
{
  "command": {
    "action": "save",
    "request_id": "example-purchase-001",
    "expected_epoch": "<list 返回的 epoch>",
    "input": {
      "contact_id": "<已确认联系人编号>",
      "title": "", "need": "确认 800 件产品的交期", "product": "A",
      "quantity": "800 件", "budget": "", "status": "inquiry",
      "occurred_at": 1798070400, "evidence": "采购员在会议中确认了采购需求",
      "progress": "", "next_step": "提供规格表", "reason": "", "resume_when": "",
      "enterprise_source": "", "source": "展会", "previous_id": null,
      "won_at": null, "decision_basis": "", "archived": false,
      "participants": [], "links": [], "commitments": []
    }
  }
}
```

- 用 list 先核对是否已有同一需求。含糊线索留在跟进或原核对流程，不猜测采购决定。明确需求后允许已获接入的 Agent 新建。标题为空时取需求摘要。来源按本次记录保留，未知留空，不改客户首次来源或阶段。
- 更新从 get 的 input 开始。省掉列表会丢失语义，不能直接删除已有承诺。稳定编号用 8 至 120 位字母、数字、下划线、减号或冒号。每次新操作更换请求编号，原样重试沿用。版本冲突重读，恢复后拒绝旧纪元。人工与 Agent 留有不同来源，同一本机身份不能区分具体客户端。
- status 可取 inquiry、quoted、testing、negotiating、paused、won、lost。暂缓记录 reason 或 resume_when。明确下单后填写 won_at 和 decision_basis，更正成交须填写 reason。历史记录始终保留。归档前先处理未完成承诺。没有回复、样品通过、发信或创建订单都不自动成交。
- commitments 每项含 id、party（us 或 customer）、text、basis、due_at（Unix 秒或 null）、date_only、zone、state（open、done、cancelled）、outcome。日期按工作台本地零点保存，具体时间保留时区。改期沿用原编号。跨时区使用时按工作台本地时间显示。
- links 每项含 kind（activity 或 order）、id、revision、scope 和 allocation（原币十进制字符串或 null）。引用变化后先核对最新原件。删除引用不删原件。多个型号可用 scope 说明范围。已确认、生产中、质检中、寄送中、完成的未归档批量订单才参与金额统计。单独关联默认全额，多项关联只计明示分配，remaining 按订单编号返回尚未分配的金额，跨商机汇总时以订单编号去重。报价、定金、样品与批次不计金额。整单取消移出金额，核对有无替代单再决定是否更正结果。
- 成员改绑冲突时暂停展示并在今日工作提醒，核对并恢复原公司关系后再处理。合并联系人保留历次版本，若跨公司归属冲突则阻止合并。为避免自动整理损坏交接资料，当前保留所有仍有关联商机的联系人，包含已归档商机。无自动历史建档、自动发信或客户阶段联动。


## 付费样品与批量成交（3.2.0，Schema 46）

样品成交由有效样品单的收款事实派生。批量成交由商机状态 won 和下单依据判定。两类可以出现在同一商机，样品付款不结束商机或改变客户阶段。兼容原有 won、amounts 和 without_order，它们仍按批量口径返回。

- health 仍按联系人及问题去重。unclassified_count 是待分类邮件封数，sample_count 是待核实样品单数。只有单张待核实时返回 sample_order，核对 list_customer_orders 的 orders[].input.id。订单金额、发货、签收均不独立证明收款。address_issue、delivery_status 表示当前邮箱问题和可确定的失败码。mail.invalid_address 是发送风险标记，mail.address_issue 区分邮箱满、找不到收件人、地址被拒、其他退信、无效标记及多种原因。
- manage_customer_operations 的 page 新增 section=sample_sales。支持 keyword（含单号）、product、contact_id（3.6.3 起按原单联系人）、company_id、opportunity_id、batch_id、country、industry、source、since 和 through。日期为本机收款日。state 可取 paid、unverified、free、refunded、undated 和 follow。按样品单去重并在分页前统计。商机来源按唯一关联归属，共用一张样品单的多个项目先核对，不重复分给渠道。
- 样品单明确已付且没有零金额冲突，或有正实收且付款情况为空或明确部分收款，记为 paid。明确免费、全退和取消不计入。仅有价格、总额、发货或测试结果不认定收款。部分收款按整单成交额和实际收款分别展示。各币种独立合计，币种不明的金额不加入合计。
- stats.sample_sales、stats.groups[来源].sample_sales、商机 get 的 sample_sales 分别给出汇总。orders 为付费样品单数，customers 按正式企业去重，无企业按联系人。amounts 为成交单总额，receipts 为实收。gaps 表示有币种、金额或实收缺口的成交单数。dated 表示已核实日期的成交单数。projects 为有日期且归属唯一的采购项目，converted 为其中已确认批量采购且时间符合顺序的项目。days_total 除以 converted 得平均转化天数，多笔试样从首次已知收款日计算。样品明细的日期筛选限定收款时间；来源分析仍使用需求发生期，显式截止日也限制可观察的样品收款。历史查询基于当前有效单据。
- 通过 apply 的 change.kind=sample_date 记录日期，带 order_id、order_revision（行 fields.order_revision 转整数）、paid_on（YYYY-MM-DD）及 basis。expected_revision 使用该行 revision，沿用 epoch 和 request_id。Agent 可按证据首次补录，改期或清除需要桌面用户或有 `correct_sample_date` 权限的本机 Agent 核实。原单收款金额、币种、付款状态变化后日期需要重新核对，旧记录保留在交接日志。管理原单继续走 manage_customer_order，不能为满足报表补造付款。
- manage_opportunities.list 的 filter.status=paid_sample 支持查询含样品成交的商机。清单返回 paid_samples。客户经营 value 和来源明细分别展示 paid_samples、sample_amounts、sample_receipts。follow 是内部复盘筛选，不产生发信或逾期承诺。

## 客户经营与协作（3.1.0，Schema 44）

在客户管理进入「客户经营」。正式公司档案也能进入当前企业的情报与历史。所有业务数据使用现有目录，升级不会自动建批次、补写来源或重放旧承诺。

桌面入口为 `crm_request` 的 `{action:"operations",command}`，MCP 工具为 `manage_customer_operations`，传入 `{command}`。结果在 `data`，类型见 `ftw_ipc::operations`，复用 crm_schema 的 command 和 result。以下为可复制的只读请求。

```json
{"command":{"action":"page","section":"companies","filter":{"keyword":"示例"},"offset":0}}
```

每页 20 项，先过滤再分页。返回 rows、total、epoch 及适用的 stats。每行包含 id、revision、title、state、at、company_id、opportunity_id、detail、basis、fields。时间为 Unix 秒。通用筛选支持 keyword、state、company_id、opportunity_id、since、through，按各分区的业务时间选择。企业、批次、客户价值和来源支持 country、industry，来源按当前企业资料匹配。批次成员和来源可带 batch_id，来源可带 source。客户未归属正式公司时可按联系人回溯，来源报表不把姓名或域名当成正式企业。企业字段 industry 未确认时参考原档案 company_type。

| section | 读取与写入约定 |
| --- | --- |
| companies、research | 对照原有档案和已确认情报。research 只追加本次观察，不要求上传附件。字段支持 business、products、brand、markets、channels、purchasing、roles、cooperation、industry。填写 observed_at、source、statement、judgment、questions、facts，按需提供同一公司的 opportunity_id。expected_revision 为公司 revision。普通模式下 Agent 不能直接 confirm 或 verify。核实调查时，带调查版本和当前 fields.profile_revision。未确认资料不会覆盖已确认字段，较旧调查不能倒写当前概况。 |
| batches、members | batch 的 mode 为 development 或 review。目标 title、筛选依据 reason、country、industry、channel、strategy、executor、since、through、company_ids、contact_ids 分别保存。历史回溯由桌面或完全自主的本机 Agent 指定范围启动，明确选中对象时优先使用已选对象，否则按国家、行业与联系人建档日期取集合。开发批次可后续 enroll。按企业去重。batch_state 支持 active、paused、complete。progress 传 member_id、business_version（fields 中数字字符串转整数）、state 和 note。状态 pending、checked、review、skipped。版本变化显示 changed。暂停后拒绝继续登记，恢复前重读版本及未处理范围。 |
| enterprise_sources、opportunity_sources | 以正式公司和独立采购决定为分母。前者保留范围内没有商机的公司，来源无可靠值时归入未知；后者按需求发生时间选取。企业归属来源优先使用更正登记，其次使用一致的已填企业首次来源。attribution 只提供一个目标 company_id 或 opportunity_id，另传 previous、source、reason 及行 revision。普通模式 Agent 仅能补充未知值，已有归因需管理权限更正。更正同步保留历史。 |
| value | 分开展示合作方向、采购情况、已核实业务来信、报价、样品、测试反馈、商机结果及订单额。无综合评分。 |
| today、signals、tasks | today 传 filter.through 为本地今天最后一秒，返回 tasks、suggestions、exceptions 三种计数，商机承诺继续通过 manage_opportunities.today 查询。signals 有 suggestion 和 exception。respond 传 signal_id、decision、reason，later 或 task 还需要未来 due_at。handled、ignored 不再重复显示同一证据。明确待办通过 done 或 cancelled 结束。复购建议需要同一正式公司同产品至少三次成交，最近两次间隔差在前一间隔的四分之一内且已经过平均间隔的八成。此为调查提示，不生成承诺。企业变化、试样反馈和经营条件变化也可提供提示。未来承诺、拒发、资料冲突、邮件同步缺口和未知发送结果会抑制相应建议。 |
| cases、blockers | 由已成交、未成交、暂缓商机自动形成案例。blocker 以商机为目标，传 opportunity_revision 和 fields.blocker_revision（转换为 expected_revision）、condition、scope、required、basis。保留一项当前主要障碍，其他可写进说明。商机变化后重新核对。 |
| capabilities | capability 提出我方现行条件。product、condition、scope、value、basis 和 expires_at 必填。moq 和 lead_time 分别用正整数件数与天数。custom、certification、range 按要求匹配。other 仅用于非条件障碍。仅匹配同产品同范围的明确历史障碍，不从库存担忧推断起订量。确认相同范围的新条件后旧条件停用。过期不再作为匹配依据。 |
| patterns、lessons | patterns 是分产品的成败样本。lesson 提炼自已结束案例，记录 method、scope、counterexample。review 由桌面用户或有 `review_knowledge` 权限的本机 Agent 提交，传 record_id、approve、reason。确认后优先展示。能力和经验修正采用停用后提出新记录，历史保留。经验只作内部参考，生成对外内容前须剔除客户身份、专属条件和历史承诺。 |
| handoff | 读取商机与经营操作时间、来源、结果摘要、目标及请求编号。以原始业务状态为准，未完成范围查询 members，待办和异常分别读取。 |

### 归因和金额

时间窗口使用需求发生日，截止日以后确认的成交不计入已观察成交。金额取当前关联有效批量订单，按编号去重、原币计算，不代表利润或历史时点财务快照。未分配的款项与金额缺失分开显示，不将报价、样品或寄送批次当作订单。报表 groups 按来源汇总，未知来源使用空键。比较时使用相同观察期，保留分子分母与未知数，不对覆盖不足的渠道排名。未指定批次时 unassigned 为时间范围内未归属正式企业的商机数；指定批次时为该批次未归属企业的成员数，uncovered 为未查、跳过、待复核或业务有变的成员数。不同批次可能重叠，不能直接相加。

### 商机与经营资料核对（3.1.1，Schema 45）

- 已核实联系人有一条待判定的需求时，可在 manage_opportunities.save 使用 status=pending。允许关联跟进、报价、邮件。核实前不能录入承诺、复购关系或关联订单。不计入正式商机统计，未归档时出现在 review 和 today，保留在 history 及 handoff。核实后更新原编号。明确不成立时归档。已进入正式阶段的商机不能降回待核对。
- get 返回的 enterprise_source 为企业当前归属，空字符串表示待核对，null 表示没有正式公司。input.enterprise_source 为原始登记。已登记的来源通过客户经营 attribution 更正，不能直接覆盖原始记录。
- cases、lessons、patterns、blockers、capabilities 支持 filter.product 精确匹配。原商机的重要判断发生变化时，关联经验退回待核实。产品与当前案例不符或原结果已撤销时禁止确认。单纯更正商机来源不改变合作障碍。经营待办与销售建议仍不会触发发信。
- 通过 handoff 的 batch_id、company_id 或 opportunity_id 限定交接范围。批次中原先独立的联系人确认公司后按企业合并，原进度与请求编号保留。重新读取 members 核对 changed 状态与 business_version 后再续办；checked、skipped、pending、review、changed 互斥。翻页处理会改变筛选结果时，从首个未处理项继续。
- 来源报表的 stats.without_order 单列已成交但没有有效批量订单的商机数，fields.amounts 为该行的分币种金额 JSON。尚未归属正式公司的采购决定在商机视角保留，企业视角只计正式公司。value 按已确认公司下全部有效批量订单汇总，包括未关联商机的历史订单。它们不分配给任何来源。跨批次对照使用同条件分别读取两份报表，不跨批相加。

### 接续写入

```json
{"command":{"action":"apply","request_id":"example-research-001","expected_epoch":"<读取结果中的 epoch>","expected_revision":1,"client":"示例客户端","change":{"kind":"research","company_id":"<已核实企业编号>","observed_at":1798070400,"source":"企业目录","statement":"目录出现新品牌","judgment":"可了解代工需求","questions":"待核对采购方式","facts":{"brand":"示例品牌"}}}}
```

新批次、经营条件、经验用版本 0。更新传入对应行的 revision。保存返回 id、revision、epoch 和 affected。相同身份、请求编号和内容的重试复用原回执。调用 `{"command":{"action":"receipt","request_id":"example-research-001"}}` 查回执。恢复后旧纪元不可复用。发生冲突先核对最新资料，不用旧草稿直接覆盖。client 仅用于交接展示。本机共享身份、暂停接入和所有邮件限制不变。

## 客户业务事实（3.5.2，Schema 52）

共享商机简报按成员投影，保留 owner_contact_id。最近活动与最近有效联系均为对象或空值。样品已有跟进时，同一商机不重复显示未安排项。企业范围查询涵盖关联账号的收件缺口，影响人数仍按整个账号计算。企业初次归因来自 Agent、且与全部在用联系人的统一已知渠道冲突时，报表暂列未知并给出 recorded_source 和 suggested_source。核对时 previous 取 recorded_source。

0050_business_facts 增加内部跟进历史 ops_followups、试样复查等待方和引用版本。按 subject、target 和版本区分不同业务。复用 operations 的纪元、版本校验、业务收据、历史、审计和变更通知。ops_daily 为今日业务视图，ops_tracking 按对象合并有效单据、商机和内部复查。ops_market 按原来源归类、提示资料矛盾，不改写原始文本。详见 [MCP 工作流](MCP_MAIL.md)。

## 任务协作与统一工作视图（3.4.1，Schema 49）

operations.page 增加 agenda 与 assignments。分别按本机日期汇集工作、按业务对象维护协作任务，使用同一套状态与筛选校验。operations.briefs 接受 query，在读取前校验模块与字段组合，单事务读取指定在用联系人。简报和 assignments 按客户查询时包含所在公司及本人参与且归属明确的商机。agenda 按客户查询同时覆盖未限定个人或商机的本公司事项。批次协作仍按批次编号查。operations.apply 的 coordinate 变更与 ops_assignments、ops_assignment_history、ops_journal、审计和 operations 域通知共同提交。读取 Receipt 按身份、请求号和 epoch 检查。浏览最新任务用 assignments，查询快照用 handoff 加任务编号关键词。桌面可处理 Agent 中断的工作。共享客户端标签仅供协作。详见 [MCP 任务入口与回执](MCP_MAIL.md#日常任务与业务回执)。

## 业务摘要与时间依据（3.3.2，Schema 48）

get_customer_development_overview 的 open_opportunities 只统计当前归属明确、未归档且进行中的采购决定，排除待核对、暂停、成交和流失。focus_opportunity_id、focus_opportunity_title、opportunity_progress 和 next_commitment_at 来自同一项。优先最早的有期承诺，否则按最近修改和编号选取。历史成交和其他承诺仍可通过商机明细查阅。

活动摘要最多 5 条，activities_has_more 表示仍有符合条件的记录。source 与 counts_as_contact 区分记录来源及是否计入实际联系。crm_business_activities 标记有效联系，opportunity_activities 在默认业务视图中排除缺少可靠归属、自动、退信、退订等系统来信，原始时间线和审计仍保留。商机来源 time_basis 分为 activity_occurred（跟进发生）及 order_updated（单据更新），单据更新不能用作寄送或成交时间。

today 未指定截止时间时，经营待办截至本机当日结束。trial_due 仅含 check_due，trial_open 统计待安排及待核对。已有承诺且无另设复查日时显示 commitment，已有内部复查日时按该日期判断到期。无实际变动的跟进编辑、单据保存、批次保存、关联和归档不抬高业务版本。交接省略与上一版本内容相同的商机快照，保留原始历史与幂等记录。

## 样品复查与当前计划

- `sample_sales` 的 `filter.contact_id` 只筛原单持有人，适用于尚未关联公司的个人客户。用 `opportunity_id` 核对同一采购下全部样品。每张在跟的付费单返回 `trial_state`、`review_order` 和 `review_owner`，分别表示项目状态、代表原单和该单的联系人。有效计划另有 `phase`、`waiting`、`review_on` 和 `review_status`。
- `stats.sample_sales.due_reviews` 按所筛样品关联的采购决定去重，包含 `overdue_reviews`，未来安排另计 `scheduled_reviews`。即使筛选历史收款期，这三个数也表示目前的内部复查。旧字段 `follow_up` 和 `review_after_30_days` 仍按满足 30 天提示的原单计数。
- `conversions`、`tracking` 和 `agenda` 支持按参与人查看共享采购。多笔付费试样归属同一商机时，选最近已知收款的原单展示跟进，保留 `paid_samples` 和最早已知收款日 `first_paid`。未能唯一归属时逐单核对。`priorities.fields.active_trials` 表示当前参与的跟进项目数，`paid_samples` 仍为本人名下的付费原单数。按联系人读 `tracking` 时，`subject=contact` 且 `plan_recorded=0` 只提供登记入口。
- `get_customer_briefs` 的 `work.due_reviews`、`overdue_reviews` 和 `scheduled_reviews` 统计该联系人的所有有效内部计划，不受简报数组截断影响。`work.review_count` 只统计商机核对项。复查状态为 `today`、`overdue` 或 `scheduled`。如版本变化，先核对 `verify_link` 或 `plan_needed`，`previous_plan` 仅供核实。原单或项目变化后不得按旧等待对象或旧日期执行。

## 客户优先级与转批量复查（3.3.0，Schema 47）

- manage_customer_operations.page 的 priorities 按在用、未合并联系人返回，支持 filter.contact_id、company_id、country、keyword、state（P0 至 P4）。确认批量订单或明确成交商机优先，依次取付费样品、已有进展但收款待核实的样品、明确需求或报价及试样线索、其余潜客。批量商机仅覆盖确认的参与人。保留已有星标和等级。
- conversions 按有效付费商机去重，缺少可靠归属时按单列出。状态为 verify_link、plan_needed、check_due、scheduled，3.3.2 加入 commitment。可按联系人、公司、商机、状态及关键词查询。today 返回 trial_due 和 trial_open。复查日期按本机日历，独立于商机承诺。样品退款或归档、商机成交、暂停、流失或归档后动态调整。
- apply 的 trial_check 携带 opportunity_id、opportunity_revision（fields.decision_revision）、phase（receipt、testing、blocker、terms）、waiting（us、customer、technical、internal、logistics、date）、observation、next_action、review_on（YYYY-MM-DD，今天起）。expected_revision 取行 revision。沿用 epoch、request_id 和 receipt，复查记录逐次追加，handoff 可按商机查询。不写客户联系时间、商机承诺或发信授权。
