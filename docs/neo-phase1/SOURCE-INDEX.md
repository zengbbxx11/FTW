# 源码索引 · FTW 1.2.21 工作树

配合[页面与能力清单](INVENTORY.md)使用。范围是 91 个前端源文件。大写组件、上下文、按需载入别名与 use 开头的 Hook 用本机 TypeScript 语法树读取，同名局部组件按文件区分。源文件是最终依据。

## 页面、组件与界面逻辑

|文件|声明|
|---|---|
|[AppShell.tsx](../../apps/desktop/src/AppShell.tsx)|`AppShell`|
|[crm/AdvancedFilters.tsx](../../apps/desktop/src/crm/AdvancedFilters.tsx)|`FilterSelect`、`AdvancedFilters`|
|[crm/CompanyContacts.tsx](../../apps/desktop/src/crm/CompanyContacts.tsx)|`CompanyContacts`、`CompanyProfileEditor`、`CompanyDirectory`|
|[crm/CompanyDirectory.tsx](../../apps/desktop/src/crm/CompanyDirectory.tsx)|`CompanyDirectory`、`CompanyAvatar`、`CompanyCard`、`CompanyCounts`、`CompanyTags`、`CompanyQuickPanel`|
|[crm/CompanyRecordEditor.tsx](../../apps/desktop/src/crm/CompanyRecordEditor.tsx)|`CompanyRecordEditor`|
|[crm/CompanyWorkspace.tsx](../../apps/desktop/src/crm/CompanyWorkspace.tsx)|`CompanyWorkspace`、`CompanyRelated`|
|[crm/ContactDetail.tsx](../../apps/desktop/src/crm/ContactDetail.tsx)|`ContactDetail`、`CustomerMail`|
|[crm/ContactEditor.tsx](../../apps/desktop/src/crm/ContactEditor.tsx)|`ContactEditor`、`NewCustomerFieldManager`、`CustomerEditorDialog`、`StateSelect`|
|[crm/ContactHistory.tsx](../../apps/desktop/src/crm/ContactHistory.tsx)|`ContactHistory`、`BuiltInHistory`、`CustomHistory`|
|[crm/ContactOverview.tsx](../../apps/desktop/src/crm/ContactOverview.tsx)|`ContactOverview`|
|[crm/ContactQuick.tsx](../../apps/desktop/src/crm/ContactQuick.tsx)|`ContactQuick`、`QuickFollowup`|
|[crm/Contacts.tsx](../../apps/desktop/src/crm/Contacts.tsx)|`AdvancedFilters`、`ContactList`、`ContactBoard`、`BoardColumn`、`StateFilter`|
|[crm/CustomerIcon.tsx](../../apps/desktop/src/crm/CustomerIcon.tsx)|`CustomerIcon`|
|[crm/CustomerTable.tsx](../../apps/desktop/src/crm/CustomerTable.tsx)|`SystemEditor`、`CustomerCellEditor`、`CustomerTable`|
|[crm/CustomerWorkspace.tsx](../../apps/desktop/src/crm/CustomerWorkspace.tsx)|`CustomerWorkspace`|
|[crm/Fields.tsx](../../apps/desktop/src/crm/Fields.tsx)|`useCustomerFields`、`FieldInput`、`CustomValueInputs`、`CustomFieldValue`、`NewCustomerFields`、`CustomerFieldPanel`、`CustomerLevelManager`、`CustomerLevelEditor`、`FieldManager`、`DefinitionEditor`|
|[crm/LeadEvidence.tsx](../../apps/desktop/src/crm/LeadEvidence.tsx)|`LeadEvidencePanel`|
|[crm/Leads.tsx](../../apps/desktop/src/crm/Leads.tsx)|`LeadList`、`LeadStatusTag`、`LeadEditor`、`LeadDetail`|
|[crm/Orders.tsx](../../apps/desktop/src/crm/Orders.tsx)|`useOrders`、`OrderSummary`、`CompanyOrders`、`CustomerOrders`、`OrderEditor`、`BatchEditor`、`OrderLinks`|
|[crm/Quality.tsx](../../apps/desktop/src/crm/Quality.tsx)|`CustomerQuality`、`QualityPriority`、`QualityDetails`、`CompareCustomers`|
|[crm/SampleQuickEditor.tsx](../../apps/desktop/src/crm/SampleQuickEditor.tsx)|`SampleQuickEditor`|
|[crm/Samples.tsx](../../apps/desktop/src/crm/Samples.tsx)|`SampleWorkspace`|
|[crm/SavedViews.tsx](../../apps/desktop/src/crm/SavedViews.tsx)|`ViewEditor`、`useSavedViews`、`SavedViewBar`、`ColumnSettings`|
|[crm/StatusColors.tsx](../../apps/desktop/src/crm/StatusColors.tsx)|`StatusColorContext`、`useStatusColorState`、`StatusColorProvider`、`StatusColorSettings`|
|[crm/Timeline.tsx](../../apps/desktop/src/crm/Timeline.tsx)|`Timeline`、`FollowupCustomerPicker`、`ActivityEditor`|
|[crm/ViewEditor.tsx](../../apps/desktop/src/crm/ViewEditor.tsx)|`AdvancedFilters`、`ViewEditor`|
|[crm/api.ts](../../apps/desktop/src/crm/api.ts)|类型、常量或辅助函数|
|[crm/components.tsx](../../apps/desktop/src/crm/components.tsx)|`Field`、`Problem`、`Empty`、`Pagination`、`Duplicates`、`ConfirmButton`|
|[crm/contactState.ts](../../apps/desktop/src/crm/contactState.ts)|`useStateCatalog`|
|[crm/fieldTypes.ts](../../apps/desktop/src/crm/fieldTypes.ts)|类型、常量或辅助函数|
|[crm/orderApi.ts](../../apps/desktop/src/crm/orderApi.ts)|类型、常量或辅助函数|
|[crm/useViewLayout.ts](../../apps/desktop/src/crm/useViewLayout.ts)|`useViewLayout`|
|[crm/viewSummary.ts](../../apps/desktop/src/crm/viewSummary.ts)|类型、常量或辅助函数|
|[crm/viewTypes.ts](../../apps/desktop/src/crm/viewTypes.ts)|类型、常量或辅助函数|
|[data/AgentChanges.tsx](../../apps/desktop/src/data/AgentChanges.tsx)|`AgentChanges`、`ChangeBadge`、`ChangeDetail`|
|[data/AgentRuns.tsx](../../apps/desktop/src/data/AgentRuns.tsx)|`AgentRuns`、`RunDetail`、`RequestReview`、`MailJobList`|
|[data/Backups.tsx](../../apps/desktop/src/data/Backups.tsx)|`RecentBackups`、`BackupWorkspace`、`BackupDetail`、`Protection`|
|[data/CoreChanges.tsx](../../apps/desktop/src/data/CoreChanges.tsx)|`CoreChanges`|
|[data/CustomerFiles.tsx](../../apps/desktop/src/data/CustomerFiles.tsx)|`CustomerFiles`、`PhotoPreview`|
|[data/CustomerTransfer.tsx](../../apps/desktop/src/data/CustomerTransfer.tsx)|`CustomerTransfer`|
|[data/Dashboard.tsx](../../apps/desktop/src/data/Dashboard.tsx)|`Dashboard`、`Metric`、`PanelHeading`、`Progress`、`Trend`|
|[data/DataAudit.tsx](../../apps/desktop/src/data/DataAudit.tsx)|`useAudit`、`RecentAudit`、`AuditWorkspace`、`SourceTag`、`AuditTable`|
|[data/DataError.tsx](../../apps/desktop/src/data/DataError.tsx)|`DataError`|
|[data/DataTools.tsx](../../apps/desktop/src/data/DataTools.tsx)|`DataTools`、`DataOverview`|
|[data/GlobalSearch.tsx](../../apps/desktop/src/data/GlobalSearch.tsx)|`GlobalSearch`、`Preview`|
|[data/MailAnalytics.tsx](../../apps/desktop/src/data/MailAnalytics.tsx)|`MailAnalytics`、`ReportBody`、`Trend`、`Distribution`|
|[data/OpsUI.tsx](../../apps/desktop/src/data/OpsUI.tsx)|`OpsStat`、`OpsTag`|
|[data/SystemStatus.tsx](../../apps/desktop/src/data/SystemStatus.tsx)|`SystemStatus`|
|[data/Updates.tsx](../../apps/desktop/src/data/Updates.tsx)|`useUpdate`、`UpdateNotice`、`UpdatePanel`|
|[data/UsageGuide.tsx](../../apps/desktop/src/data/UsageGuide.tsx)|`UsageGuide`|
|[data/api.ts](../../apps/desktop/src/data/api.ts)|类型、常量或辅助函数|
|[data/changeKeys.ts](../../apps/desktop/src/data/changeKeys.ts)|类型、常量或辅助函数|
|[mail/Accounts.tsx](../../apps/desktop/src/mail/Accounts.tsx)|`Accounts`、`AccountForm`、`SignatureSettings`|
|[mail/AgentMail.tsx](../../apps/desktop/src/mail/AgentMail.tsx)|`AgentMail`、`PolicyEditor`|
|[mail/AttachmentActions.tsx](../../apps/desktop/src/mail/AttachmentActions.tsx)|`AttachmentActions`|
|[mail/AutoSync.tsx](../../apps/desktop/src/mail/AutoSync.tsx)|`useReplyBaseline`、`AutoSync`、`ReplyNotice`|
|[mail/ExternalSent.tsx](../../apps/desktop/src/mail/ExternalSent.tsx)|`ExternalSent`、`SentAccount`、`SentDetail`、`Purpose`、`Failure`|
|[mail/Inbox.tsx](../../apps/desktop/src/mail/Inbox.tsx)|`ErrorBox`、`ImapAccountSettings`、`InboxView`、`MailThread`、`MailMessage`、`InboxContents`|
|[mail/MailCenter.tsx](../../apps/desktop/src/mail/MailCenter.tsx)|`ErrorNotice`、`MailCenter`、`SuppressionSettings`、`ReplyComposer`、`DraftForm`、`DraftView`|
|[mail/MailDiscovery.tsx](../../apps/desktop/src/mail/MailDiscovery.tsx)|`ReviewMail`、`ReviewForm`|
|[mail/MailWorkspace.tsx](../../apps/desktop/src/mail/MailWorkspace.tsx)|`MailStatus`、`MailSearch`|
|[mail/Templates.tsx](../../apps/desktop/src/mail/Templates.tsx)|`TemplateError`、`useTemplates`、`Templates`、`TemplateEditor`、`TemplateGuide`、`Preview`、`DraftTemplatePicker`|
|[mail/api.ts](../../apps/desktop/src/mail/api.ts)|类型、常量或辅助函数|
|[mail/inboxApi.ts](../../apps/desktop/src/mail/inboxApi.ts)|`useImapAccounts`|
|[mail/syncSettings.ts](../../apps/desktop/src/mail/syncSettings.ts)|`useSyncFrequency`|
|[main.tsx](../../apps/desktop/src/main.tsx)|`MailCenter`、`DataTools`、`AgentRuns`、`SystemStatus`、`App`|
|[ui/ColorPicker.tsx](../../apps/desktop/src/ui/ColorPicker.tsx)|`ColorPicker`|
|[ui/Select.tsx](../../apps/desktop/src/ui/Select.tsx)|`Select`|
|[ui/WorkbenchUI.tsx](../../apps/desktop/src/ui/WorkbenchUI.tsx)|`HelpTip`、`IconButton`、`ActionMenu`、`MenuAction`、`ToolPopover`|
|[ui/WorkspaceMetrics.tsx](../../apps/desktop/src/ui/WorkspaceMetrics.tsx)|`WorkspaceMetrics`|
|[ui/colors.ts](../../apps/desktop/src/ui/colors.ts)|类型、常量或辅助函数|

## 样式所有者

[crm.css](../../apps/desktop/src/crm.css) · [crm/company-workspace.css](../../apps/desktop/src/crm/company-workspace.css) · [crm/contact-profile.css](../../apps/desktop/src/crm/contact-profile.css) · [crm/contact-quick.css](../../apps/desktop/src/crm/contact-quick.css) · [crm/core-workspaces.css](../../apps/desktop/src/crm/core-workspaces.css) · [crm/customer-workspace.css](../../apps/desktop/src/crm/customer-workspace.css) · [crm/insights.css](../../apps/desktop/src/crm/insights.css) · [crm/research-workspace.css](../../apps/desktop/src/crm/research-workspace.css) · [crm/status-colors.css](../../apps/desktop/src/crm/status-colors.css) · [data/data-workspace.css](../../apps/desktop/src/data/data-workspace.css) · [data/operations.css](../../apps/desktop/src/data/operations.css) · [data/workbench.css](../../apps/desktop/src/data/workbench.css) · [mail/mail-workspace.css](../../apps/desktop/src/mail/mail-workspace.css) · [review.css](../../apps/desktop/src/review.css) · [styles.css](../../apps/desktop/src/styles.css) · [ui/business-workspaces.css](../../apps/desktop/src/ui/business-workspaces.css) · [ui/color-picker.css](../../apps/desktop/src/ui/color-picker.css) · [ui/floating-workspace.css](../../apps/desktop/src/ui/floating-workspace.css) · [ui/select.css](../../apps/desktop/src/ui/select.css) · [ui/workbench.css](../../apps/desktop/src/ui/workbench.css)

## 桌面合约核对入口

各模块 action 字符串字面量及并集的静态列表，包含嵌套动作，不能按数量推断权限或等同顶层命令。文件选择、诊断、升级、Agent 配置等直接调用另见 [Tauri 适配器](../../apps/desktop/src-tauri/src/main.rs) 和 [Rust IPC](../../crates/ftw-ipc/src)。

### [crm/api.ts](../../apps/desktop/src/crm/api.ts)

`get_status_colors`、`save_status_colors`、`update_status_color`、`list_views`、`save_view`、`move_view`、`archive_view`、`delete_view`、`update_cells`、`preview_bulk_contacts`、`update_matching_contacts`、`list_fields`、`save_field`、`archive_field`、`move_field`、`get_field_values`、`patch_field_values`、`create_contact_with_fields`、`state_catalog`、`customer_level_options`、`save_contact_checked`、`customer_stats`、`customer_quality`、`company_contacts`、`associate_company`、`find_company_profiles`、`get_company_profile`、`company_records`、`save_company_record`、`save_company_profile`、`set_company_membership`、`merge_contacts`、`list_agent_changes`、`sample_workspace`、`resolve_agent_change`、`list_contacts`、`preview_contacts`、`get_contact`、`get_lead`、`development_overview`、`set_business_relationship`、`set_customer_priority`、`list_lead_evidence`、`add_lead_evidence`、`list_contact_evidence`、`add_contact_evidence`、`review_lead_evidence`、`save_contact`、`set_archived`、`set_contact_archive`、`list_leads`、`lead_workspace`、`save_lead`、`set_lead_review`、`promote_lead`、`list_activities`、`get_activity`、`save_activity`、`update_activity`、`contact_history`、`custom_field_history`

### [crm/orderApi.ts](../../apps/desktop/src/crm/orderApi.ts)

`list`、`company_directory`、`get`、`save`、`save_batch`、`set_archived`、`set_link`、`import_legacy_samples`、`migration_report`、`orders`

### [data/api.ts](../../apps/desktop/src/data/api.ts)

`company_directory`、`company_directory_item`、`update_agent_run_review`、`dashboard`、`data_overview`、`backups`、`create_backup`、`export_contacts`、`search`、`agent_runs`、`agent_run_mail`、`update_mail_job`、`mail_analytics`、`export_mail_analytics`、`restore`、`inspect_backup`、`audit`、`audit_workspace`、`import_contacts`、`export_selected_contacts`

### [mail/api.ts](../../apps/desktop/src/mail/api.ts)

`list_templates`、`get_template`、`save_template`、`set_template_archive`、`render_template`、`preview_template`、`agent_mail_settings`、`list_assets`、`prepare_draft_assets`、`customer_document_asset`、`list_suppression`、`set_asset_access`、`save_draft_with_assets`、`update_draft`、`set_agent_mail_policy`、`cancel_mail_policy_review`、`register_mail_agent`、`set_agent_paused`、`revoke_mail_agent`、`list_accounts`、`save_account`、`update_account`、`delete_account`、`set_default_sender`、`set_account_preferences`、`replace_password`、`test_account`、`get_draft`、`request_approval`、`open_approval`、`send_approved`、`reject_draft`、`set_draft_trashed`、`reply_purpose_suggestion`、`set_business_purpose`、`list_drafts`、`queue_summary`、`file_workspace`、`preview_customer_image`、`save_draft`、`create_reply_draft`、`set_suppression`

### [mail/inboxApi.ts](../../apps/desktop/src/mail/inboxApi.ts)

`accounts`、`configure`、`test`、`sync`、`list`、`classify`、`review_candidates`、`review_link`、`get`、`thread`、`download_full`、`read_body`、`link`、`reply_updates`、`list_sent_folders`、`sync_sent`、`configure_sent`、`sent_status`、`list_external_sent`、`external_sent_detail`、`download_external_sent`、`discovery_detail`、`set_external_purpose`、`resolve_discovery`、`read_external_sent_body`、`export_external_sent`

## Agent 操作检查表

按 [MCP 工具注册顺序](../../crates/ftw-mcp/src/main.rs)列出 115 个处理函数，仅做源码对照。真实可用性取决于权限、版本和上下文，详见[权限说明](../MCP_MAIL.md)。本轮没有启动连接器。

1. `update_customer_profile`
2. `update_customers_batch`
3. `get_workbench_context`
4. `get_workbench_definitions`
5. `get_customers_batch`
6. `create_customers_batch`
7. `add_customer_activities_batch`
8. `get_email_statuses`
9. `fetch_inbox_message`
10. `read_inbox_body`
11. `list_email_assets`
12. `attach_email_assets`
13. `list_customer_views`
14. `query_customers`
15. `list_customer_fields`
16. `search_workbench`
17. `list_customer_quality_issues`
18. `preview_customer_batch`
19. `update_customer_batch`
20. `get_mail_analytics`
21. `export_mail_analytics_csv`
22. `list_business_audit`
23. `review_lead_candidate`
24. `review_customer_evidence`
25. `confirm_reply_link`
26. `list_archived_customer_fields`
27. `move_customer_field`
28. `move_customer_view`
29. `set_customer_field_archived`
30. `get_customer_field_values`
31. `set_customer_field_values`
32. `get_customer_state_catalog`
33. `manage_customer_level_options`
34. `get_customer_timeline`
35. `list_lead_candidates`
36. `create_lead_candidate`
37. `get_lead_candidate`
38. `update_lead_candidate`
39. `create_customer`
40. `update_customer`
41. `suggest_customer_detail`
42. `list_lead_evidence`
43. `list_contact_evidence`
44. `get_customer_company`
45. `find_company_profiles`
46. `get_company_profile`
47. `list_company_records`
48. `save_company_record`
49. `save_company_profile`
50. `set_company_membership`
51. `associate_company_contact`
52. `create_company_contact`
53. `add_contact_evidence`
54. `add_lead_evidence`
55. `add_customer_activity`
56. `query_customer_view`
57. `list_sample_records`
58. `list_customer_orders`
59. `manage_customer_order`
60. `list_customer_duplicates`
61. `set_customer_archived`
62. `merge_customers`
63. `import_customer_csv`
64. `export_customer_csv`
65. `save_customer_field_definition`
66. `save_customer_view`
67. `archive_customer_view`
68. `delete_customer_view`
69. `classify_inbox_messages`
70. `list_archived_customer_views`
71. `restore_customer_view`
72. `list_customer_documents`
73. `upload_customer_document`
74. `read_customer_document`
75. `edit_email_draft`
76. `set_email_draft_trashed`
77. `edit_customer_activity`
78. `get_mail_task`
79. `get_customer_change_history`
80. `upload_customer_document_chunk`
81. `read_email_attachment`
82. `list_reply_review`
83. `get_reply_link_candidates`
84. `submit_mail_discovery`
85. `suggest_reply_link`
86. `get_customer_field_history`
87. `list_agent_runs`
88. `list_company_directory`
89. `update_agent_run_review`
90. `update_mail_job`
91. `set_email_business_purpose`
92. `list_contact_suppressions`
93. `get_pending_approvals`
94. `list_email_templates`
95. `save_email_template`
96. `set_email_template_archived`
97. `render_email_template`
98. `list_inbox`
99. `get_email_thread`
100. `sync_mailbox`
101. `get_mailbox_sync_status`
102. `create_reply_draft`
103. `list_customers`
104. `get_customer`
105. `get_customer_development_overview`
106. `get_customer_document_mail_asset`
107. `create_customer_profile`
108. `list_email_accounts`
109. `list_email_drafts`
110. `get_email_draft`
111. `create_email_draft`
112. `check_customer_outreach`
113. `send_authorized_email`
114. `request_email_approval`
115. `send_approved_email`
