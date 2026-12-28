import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'

const target = path.resolve(process.argv[2] ?? 'target')
const profileName = process.env.FTW_MCP_BUILD_PROFILE ?? 'debug'
const coreExe = path.join(target, profileName, 'ftw-core.exe')
const mcpExe = path.join(target, profileName, 'ftw-mcp.exe')
const profiles = path.resolve('.ftw-dev')
await mkdir(profiles, { recursive: true })
const profile = await mkdtemp(path.join(profiles, 'agent-protocol-'))

let previousContact
async function exercise(protocol, token) {
  const env = { ...process.env }
  delete env.FTW_AGENT_TOKEN
  if (token) env.FTW_AGENT_TOKEN = token
  const child = spawn(mcpExe, ['--dev-root', profile], { env, windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] })
  const reader = createInterface({ input: child.stdout })
  const responses = new Map()
  let number = 0
  reader.on('line', line => {
    const message = JSON.parse(line)
    responses.get(message.id)?.(message)
  })

  function send(method, params = {}) {
    const id = ++number
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        responses.delete(id)
        reject(new Error('Timed out: ' + method))
      }, 25_000)
      responses.set(id, value => {
        clearTimeout(timer)
        responses.delete(id)
        resolve(value)
      })
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    })
  }

  try {
    const init = await send('initialize', {
      protocolVersion: protocol, capabilities: {}, clientInfo: { name: 'ftw-stdio-regression', version: '1' },
    })
    assert.equal(init.result.protocolVersion, protocol)
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
    const listing = await send('tools/list')
    const tools = listing.result.tools
    assert.deepEqual(tools.map(tool => tool.name).sort(), [
      'get_customer_briefs','discover_workflows','get_today_work','coordinate_work','list_shared_work','manage_workbench', 'add_contact_evidence', 'add_customer_activity', 'add_lead_evidence', 'attach_email_assets', 'check_customer_outreach', 'create_customer', 'create_email_draft', 'create_lead_candidate', 'fetch_inbox_message',
      'get_customer', 'get_customer_company', 'get_customer_field_values', 'get_customer_state_catalog', 'get_customer_timeline', 'get_email_draft', 'get_email_thread', 'submit_mail_discovery',
      'get_pending_approvals', 'manage_customer_operations', 'manage_opportunities', 'list_contact_evidence', 'list_customer_fields', 'list_customer_views', 'list_customers', 'list_email_accounts', 'list_email_assets', 'list_email_drafts',
      'list_email_templates', 'list_inbox', 'list_lead_candidates', 'list_lead_evidence', 'query_customers', 'read_inbox_body', 'render_email_template', 'request_email_approval', 'send_approved_email', 'send_authorized_email', 'set_customer_field_values',
      'suggest_customer_detail', 'sync_mailbox', 'update_customer',
      'archive_customer_view', 'edit_customer_activity', 'edit_email_draft', 'get_customer_change_history', 'get_mail_task', 'list_customer_documents', 'query_customer_view', 'read_customer_document', 'save_customer_view', 'upload_customer_document',
      'list_sample_records', 'list_customer_orders', 'manage_customer_order', 'save_customer_field_definition', 'manage_customer_level_options',
      'list_customer_duplicates', 'merge_customers', 'set_customer_archived', 'list_company_directory', 'update_agent_run_review',
      'classify_inbox_messages', 'delete_customer_view', 'get_customer_development_overview', 'get_customer_document_mail_asset',
      'import_customer_csv', 'export_customer_csv',
      'get_customer_field_history', 'get_reply_link_candidates', 'list_agent_runs', 'list_contact_suppressions',
      'list_reply_review', 'read_email_attachment', 'suggest_reply_link', 'update_mail_job', 'upload_customer_document_chunk',
      'save_email_template', 'set_email_template_archived', 'get_lead_candidate', 'update_lead_candidate',
      'list_archived_customer_views', 'restore_customer_view',
      'find_company_profiles', 'save_company_profile', 'get_company_profile', 'save_company_record', 'list_company_records', 'set_company_membership', 'associate_company_contact', 'create_company_contact',
      'search_workbench', 'list_archived_customer_fields', 'set_customer_field_archived',
      'list_customer_quality_issues', 'preview_customer_batch', 'update_customer_batch',
      'get_mail_analytics', 'export_mail_analytics_csv', 'list_business_audit',
      'review_lead_candidate', 'review_customer_evidence', 'confirm_reply_link',
      'move_customer_field', 'move_customer_view',
      'create_customer_profile', 'create_reply_draft', 'get_mailbox_sync_status',
      'get_workbench_context', 'get_workbench_definitions', 'get_customers_batch', 'create_customers_batch',
      'add_customer_activities_batch', 'get_email_statuses', 'update_customer_profile', 'update_customers_batch', 'set_email_business_purpose', 'set_email_draft_trashed',
    ].sort())
    assert.ok(tools.every(tool => tool.inputSchema.type === 'object'))
    // WorkBuddy rejects boolean property schemas when loading the entire tool list.
    for (const { name, inputSchema } of tools) {
      for (const [key, schema] of Object.entries(inputSchema.properties ?? {})) {
        assert.ok(schema && typeof schema === 'object' && !Array.isArray(schema), name + '.' + key)
      }
    }
    const workbench = tools.find(tool => tool.name === 'manage_workbench').inputSchema
    assert.ok([workbench.properties.command.type].flat().includes('object'))
    assert.ok(!workbench.required.includes('command'))
    assert.deepEqual(tools.find(tool => tool.name === 'save_email_template').inputSchema.required,
      ['request_id', 'input'])
    if (!token) {
      for (const name of ['list_customers', 'list_email_accounts', 'list_inbox', 'get_workbench_context']) {
        const result = await send('tools/call', { name, arguments: {} })
        assert.ok(!result.error && !result.result?.isError, JSON.stringify(result))
      }
      return
    }
    const db = new DatabaseSync(path.join(profile, 'data', 'workbench.db'))
    db.exec("INSERT OR IGNORE INTO mail_templates(id,name,purpose,subject,body) VALUES ('mcp-template-fixture','Fixture','first_outreach','Hello {{contact_name}}','Market: {{country_region}}')")
    db.close()
    async function call(name, fields = {}) {
      const response = await send('tools/call', { name, arguments: fields })
      assert.ok(!response.error && !response.result?.isError, JSON.stringify(response))
      return JSON.parse(response.result.content[0].text)
    }
    const access = await call('manage_workbench', {operation:'status'})
    assert.equal(access.value.autonomous, false)
    const context = await call('get_workbench_context')
    assert.equal(context.schema_version, 56)
    assert.equal(context.agent.id, 'local-mcp')
    assert.deepEqual(context.sender_accounts, [])
    const full = await call('get_workbench_definitions', { kind: 'states' })
    assert.equal(full.version, context.definitions.states)
    const unchanged = await call('get_workbench_definitions', { kind: 'states', known_version: full.version })
    assert.equal(unchanged.unchanged, true)
    assert.ok(JSON.stringify(unchanged).length < JSON.stringify(full).length)
    const companyWrite = { request_id: 'company-record-' + protocol, profile: null,
      input: { name: 'Independent ' + protocol, website: '', notes: '', aliases: [] },
      details: { brand: 'Fixture brand', favorite: true, tags: ['Fixture'], country_region: 'Germany', company_type: 'Distributor' } }
    const company = await call('save_company_record', companyWrite)
    assert.deepEqual(await call('save_company_record', companyWrite), company)
    const companyInfo = await call('get_company_profile', { company_id: company.id })
    assert.equal(companyInfo.details.brand, 'Fixture brand')
    const directory = await call('list_company_directory', { keyword: companyInfo.profile.name, scope: 'favorite' })
    assert.equal(directory.total, 1)
    assert.equal(directory.rows[0].contacts, 0)
    const filteredDirectory = await call('list_company_directory', { keyword: companyInfo.profile.name,
      filters: { country: 'Germany', company_type: 'Distributor', tag: 'Fixture', include_facets: true } })
    assert.equal(filteredDirectory.total, 1)
    assert.ok(filteredDirectory.facets.countries.includes('Germany'))
    assert.ok(filteredDirectory.facets.tags.includes('Fixture'))
    assert.equal((await call('list_company_directory', { keyword: companyInfo.profile.name, filters: { tag: 'Other' } })).total, 0)
    const member = await call('create_company_contact', { request_id: 'company-contact-' + protocol,
      profile: { id: companyInfo.profile.id, revision: companyInfo.profile.revision, epoch: companyInfo.profile.epoch },
      input: { display_name: 'Company member ' + protocol } })
    assert.equal((await call('get_customer_company', { contact_id: member.id })).profile.id, company.id)
    const refreshedCompany = await call('list_company_directory', { company_id: company.id })
    assert.equal(refreshedCompany.row.contacts, 1)
    assert.equal((await call('list_company_records', { anchor_id: member.id, category: 'activities' })).rows.length, 0)
    await call('manage_customer_order', { request_id: 'company-sample-' + protocol,
      command: { action: 'save', input: { contact_id: member.id, kind: 'sample', title: 'Sample fixture', status: 'planned' } } })
    await call('manage_customer_order', { request_id: 'company-bulk-' + protocol,
      command: { action: 'save', input: { contact_id: member.id, kind: 'bulk', title: 'Bulk fixture', status: 'confirmed' } } })
    const companySamples = await call('manage_customer_order', { request_id: 'company-sample-list-' + protocol,
      command: { action: 'company_directory', anchor_id: member.id, offset: 0, kind: 'sample' } })
    const companyBulk = await call('manage_customer_order', { request_id: 'company-bulk-list-' + protocol,
      command: { action: 'company_directory', anchor_id: member.id, offset: 0, kind: 'bulk' } })
    assert.deepEqual(companySamples.data.rows.map(row => row.kind), ['sample'])
    assert.deepEqual(companyBulk.data.rows.map(row => row.kind), ['bulk'])
    if (previousContact) {
      const record = (await call('get_customer', { contact_id: previousContact })).record
      const result = await call('update_customer_profile', {
        request_id: 'cross-agent-edit', target: { id: record.id, revision: record.record_revision, epoch: record.data_epoch },
        patch: { company_name: 'Shared handoff fixture' },
      })
      assert.equal(result.id, previousContact)
    }
    const customer = { request_id: 'fixture-' + protocol, display_name: 'MCP fixture ' + protocol, email: 'original-' + protocol + '@example.test' }
    const saved = await call('create_customer', customer)
    previousContact = saved.id
    assert.equal(saved.kind, 'saved')
    const worklist = (await call('list_customer_views')).views.find(view => view.id === 'worklist')
    assert.equal(worklist.config.query.quick_view, 'worklist')
    assert.equal(worklist.is_default, true)
    assert.ok(!(await call('query_customer_view', { view_id: 'worklist' })).rows.some(row => row.id === saved.id))
    assert.deepEqual(await call('create_customer', customer), saved)
    const conflict = await send('tools/call', { name: 'create_customer', arguments: { ...customer, display_name: 'changed' } })
    assert.ok(conflict.error || conflict.result?.isError)
    assert.equal(conflict.result.structuredContent.code, 'agent_request_conflict')
    assert.equal(conflict.result.structuredContent.retryable, false)
    const contact = await call('get_customer', { contact_id: saved.id })
    assert.equal(contact.record.source, 'agent')
    assert.equal(contact.record.record_revision, 1)
    const draftId = 'mcp-draft-' + protocol
    const accountId = 'mcp-account-' + protocol
    const draftDb = new DatabaseSync(path.join(profile, 'data', 'workbench.db'))
    draftDb.prepare('INSERT INTO local_secrets(id,protected) VALUES (?,?)').run(accountId, Buffer.from([0]))
    draftDb.prepare("INSERT INTO email_accounts(id,display_name,email_address,smtp_host,smtp_port,smtp_security,smtp_username,secret_ref) VALUES (?,?,?,'smtp.example.test',465,'tls','fixture',?)")
      .run(accountId, 'Fixture', 'sender-' + protocol + '@example.test', accountId)
    draftDb.prepare("INSERT INTO email_drafts(id,contact_id,account_id,recipient,subject,body_text,attachments_json,state,source,manual_review_required) VALUES (?,?,?,?,?,'fixture','[]','draft','agent',1)")
      .run(draftId, saved.id, accountId, customer.email, 'Returned fixture')
    draftDb.close()
    assert.equal((await call('get_workbench_context')).sender_accounts[0].quota, null)
    const draft = (await call('get_email_draft', { draft_id: draftId })).record
    assert.equal(draft.manual_review_required, true)
    assert.ok((await call('list_email_drafts', { folder: 'returned' })).rows.some(row => row.id === draftId))
    const trash = { request_id: 'trash-' + protocol, draft_id: draftId, expected_revision: draft.revision, expected_epoch: draft.data_epoch, trashed: true }
    await call('set_email_draft_trashed', trash)
    assert.ok((await call('list_email_drafts', { folder: 'trash' })).rows.some(row => row.id === draftId))
    const recycled = (await call('get_email_draft', { draft_id: draftId })).record
    await call('set_email_draft_trashed', { ...trash, request_id: 'restore-' + protocol, expected_revision: recycled.revision, trashed: false })
    await call('set_email_draft_trashed', trash)
    const restored = (await call('get_email_draft', { draft_id: draftId })).record
    assert.equal(restored.trashed_at, null)
    assert.equal(restored.manual_review_required, true)
    const cleanup = new DatabaseSync(path.join(profile, 'data', 'workbench.db'))
    cleanup.prepare('UPDATE email_accounts SET archived_at=unixepoch() WHERE id=?').run(accountId)
    cleanup.close()
    assert.equal((await call('get_customer_company', { contact_id: saved.id })).total, 1)
    const customerEvidence = { request_id: 'customer-evidence-' + protocol, contact_id: saved.id, evidence: {
      subject: 'Formal customer evidence', note: 'An unverified observation',
    } }
    const customerEvidenceSaved = await call('add_contact_evidence', customerEvidence)
    assert.deepEqual(await call('add_contact_evidence', customerEvidence), customerEvidenceSaved)
    const formalEvidence = await call('list_contact_evidence', { contact_id: saved.id })
    assert.equal(formalEvidence.rows[0].id, customerEvidenceSaved.id)
    assert.equal(formalEvidence.rows[0].status, 'pending')
    assert.deepEqual((await call('list_customer_fields')).fields, [])
    assert.equal((await call('get_customer_field_values', { contact_id: saved.id })).record.revision, 1)
    const stateCatalog = await call('get_customer_state_catalog')
    assert.ok(stateCatalog.options.some(item => item.field === 'customer_level' && item.code === 'A' && item.aliases.includes('重点客户')))
    const levels = await call('manage_customer_level_options', { command: { operation: 'list' } })
    assert.ok(['S', 'A', 'B', 'C', 'D'].every(code => levels.options.some(item => item.code === code)))
    const saveLevels = { request_id: 'level-options-' + protocol, command: { operation: 'save', expected_revision: levels.revision,
      expected_epoch: levels.epoch, options: [...levels.options, { code: null, label: 'Agent level ' + protocol, archived: false }] } }
    const savedLevels = await call('manage_customer_level_options', saveLevels)
    assert.deepEqual(await call('manage_customer_level_options', saveLevels), savedLevels)
    assert.ok(savedLevels.options.some(item => item.label === 'Agent level ' + protocol && item.code))
    const lead = await call('create_lead_candidate', {
      request_id: 'lead-' + protocol, display_name: 'MCP candidate ' + protocol,
      source_urls: ['https://example.test/candidate'], research_notes: 'Fixture research',
    })
    assert.ok((await call('list_lead_candidates')).rows.some(row => row.id === lead.id))
    const leadDetail = (await call('get_lead_candidate', { lead_id: lead.id })).record
    assert.equal(leadDetail.input.research_notes, 'Fixture research')
    assert.equal(leadDetail.record_revision, 1)
    const evidence = { request_id: 'evidence-' + protocol, lead_id: lead.id, evidence: {
      subject: 'Independent evidence', url: 'https://example.test/observations', note: 'Preliminary public information', observed_at: 1740000000,
    } }
    const evidenceId = await call('add_lead_evidence', evidence)
    assert.deepEqual(await call('add_lead_evidence', evidence), evidenceId)
    const evidenceList = await call('list_lead_evidence', { lead_id: lead.id })
    assert.equal(evidenceList.total, 2)
    const observed = evidenceList.rows.find(row => row.id === evidenceId.id)
    assert.equal(observed.observed_at, evidence.evidence.observed_at)
    assert.equal(observed.source, 'agent')
    assert.equal(observed.status, 'pending')
    assert.equal(evidenceList.verified, 0)
    const patch = await call('update_customer', {
      request_id: 'patch-' + protocol, contact_id: saved.id, stage: 'won',
      expected_revision: contact.record.record_revision, expected_epoch: contact.record.data_epoch,
      customer_level: '重点客户', sample_status: '样品运输中',
    })
    assert.equal(patch.id, saved.id)
    assert.equal((await call('get_customer', { contact_id: saved.id })).record.input.stage, 'won')
    assert.ok((await call('list_customers', { quick_view: 'worklist' })).rows.some(row => row.id === saved.id))
    assert.ok((await call('query_customer_view', { view_id: 'worklist' })).rows.some(row => row.id === saved.id))
    const current = (await call('get_customer', { contact_id: saved.id })).record
    const correction = await call('suggest_customer_detail', {
      request_id: 'correction-' + protocol, contact_id: saved.id, expected_revision: current.record_revision, expected_epoch: current.data_epoch,
      detail: { type: 'correct_contact_method', method_id: current.input.methods[0].id, value: 'corrected-' + protocol + '@example.test' },
      evidence: { kind: 'research' },
    })
    assert.equal(correction.kind, 'agent_review_pending')
    assert.equal((await call('get_customer', { contact_id: saved.id })).record.input.methods[0].value, customer.email)
    const suggestion = {
      request_id: 'detail-' + protocol, contact_id: saved.id, expected_revision: current.record_revision, expected_epoch: current.data_epoch,
      detail: { type: 'product_interest', product_text: 'DC226', intent_quantity: 5, quantity_is_estimate: true },
      evidence: { kind: 'inferred', url: 'https://example.test/product' },
    }
    const pending = await call('suggest_customer_detail', suggestion)
    assert.equal(pending.kind, 'agent_review_pending')
    assert.equal(pending.count, 1)
    assert.deepEqual(await call('suggest_customer_detail', suggestion), pending)
    assert.deepEqual((await call('get_customer', { contact_id: saved.id })).record.input.interests, [])
    const shouldReview = await call('update_customer', {
      request_id: 'inferred-' + protocol, contact_id: saved.id, stage: 'lost',
      expected_revision: current.record_revision, expected_epoch: current.data_epoch, evidence: { kind: 'inferred' },
    })
    assert.equal(shouldReview.kind, 'agent_review_pending')
    assert.equal((await call('get_customer', { contact_id: saved.id })).record.input.stage, 'won')
    const priority = await call('list_customers', { quick_view: 'priority', level: 'A', sample_status: 'in_transit' })
    assert.ok(!priority.rows.some(row => row.id === saved.id))
    assert.equal((await call('get_customer', { contact_id: saved.id })).record.is_priority, false)
    const summary = (await call('list_customers', { quick_view: 'worklist', level: 'A', sample_status: 'in_transit' })).rows.find(row => row.id === saved.id)
    assert.equal(summary.is_priority, false)
    assert.deepEqual(Object.keys(summary.mail_outreach).sort(), ['address_issue','invalid_address','stale_inbox','status','sync_at'])
    assert.equal(summary.mail_outreach.address_issue,null)
    assert.equal(summary.mail_outreach.invalid_address,false)
    assert.equal(summary.mail_outreach.stale_inbox,false)
    assert.ok(!('input' in summary) && !('custom_values' in summary))
    const views = await call('list_customer_views')
    const priorityView = views.views.find(view => view.id === 'priority')
    assert.equal(priorityView.config.query.quick_view, 'priority')
    const sameView = await call('query_customers', { ...priorityView.config.query,
      filter: { type: 'rule', field: 'stage', operator: 'eq', value: 'won' } })
    assert.ok(!sameView.rows.some(row => row.id === saved.id))
    const stale = await send('tools/call', { name: 'update_customer', arguments: {
      request_id: 'stale-' + protocol, contact_id: saved.id, stage: 'contacted',
      expected_revision: contact.record.record_revision, expected_epoch: contact.record.data_epoch,
    } })
    assert.ok(stale.result?.isError, JSON.stringify(stale))
    assert.match(stale.result.content[0].text, /crm_revision_conflict/)
    assert.deepEqual((await call('get_customer_timeline', { contact_id: saved.id })).rows, [])
    const activity = {
      request_id: 'activity-' + protocol, contact_id: saved.id, event_type: 'note',
      occurred_at: 1700000000, summary: 'Agent fixture follow-up',
    }
    const badFeedback = await send('tools/call', { name: 'add_customer_activity', arguments: {
      ...activity, request_id: 'bad-feedback-' + protocol, customer_feedback: '无新增客户反馈；我方已报价',
    } })
    assert.equal(badFeedback.result?.isError, true)
    assert.match(badFeedback.result.content[0].text, /customer_feedback/)
    const logged = await call('add_customer_activity', activity)
    assert.deepEqual(await call('add_customer_activity', activity), logged)
    const timeline = await call('get_customer_timeline', { contact_id: saved.id })
    assert.equal(timeline.rows.length, 1)
    assert.equal(timeline.rows[0].source, 'agent')
    assert.equal(timeline.rows[0].id, logged.id)
    assert.equal(timeline.rows[0].summary, activity.summary)
    const batch = await call('add_customer_activities_batch', { items: [activity, { ...activity, request_id: 'missing-' + protocol, contact_id: 'missing' }] })
    assert.equal(batch.summary.status,'partial_success')
    assert.equal(batch.rows[0].id, logged.id)
    assert.equal(batch.rows[1].code, 'crm_not_found')
    assert.equal((await call('get_email_statuses', { items: ['missing'] })).rows[0].code, 'mail_not_found')
    const sample = { model: 'DC226', quantity: 2 }
    await call('add_customer_activity', { ...activity, request_id: 'sample-' + protocol, event_type: 'sample', sample })
    const samples = await call('get_customer_timeline', { contact_id: saved.id, event_type: 'sample' })
    assert.deepEqual(samples.rows[0].sample, sample)
    {
      const quoteInput = { contact_id: saved.id, event_type: 'note', occurred_at: activity.occurred_at,
        followup_category: 'FTW:quote:v1', summary: '报价', details: JSON.stringify({
          currency: 'USD', terms: 'FOB', items: [{ model: 'Q-120', unit_price: '3.20' }, { model: 'Q-150', quantity: '400' }],
        }) }
      const offer = { ...quoteInput, request_id: 'quote-' + protocol }
      const firstOffer = await call('add_customer_activity', offer)
      assert.deepEqual(await call('add_customer_activity', offer), firstOffer)
      const quotes = async () => (await call('get_customer_timeline', { contact_id: saved.id, event_type: 'quote_record' })).rows
      const [first] = await quotes()
      assert.equal(first.id, firstOffer.id)
      assert.equal(first.counts_as_contact, false)
      assert.equal(first.source, 'agent')
      assert.match(first.summary, /Q-120/)
      assert.equal((await call('edit_customer_activity', { activity_id: first.id, expected_revision: first.revision, input: quoteInput })).kind,'no_change')
      assert.deepEqual(await quotes(), [first])
      const correction = { activity_id: first.id, expected_revision: first.revision, input: {
        ...quoteInput, details: quoteInput.details.replace('400', '500'),
      } }
      await call('edit_customer_activity', correction)
      const conflict = await send('tools/call', { name: 'edit_customer_activity', arguments: correction })
      assert.match(conflict.result.content[0].text, /crm_revision_conflict/)
      const revised = await call('add_customer_activity', { ...offer, request_id: 'reprice-' + protocol,
        details: correction.input.details.replace('3.20', '3.10') })
      const history = await quotes()
      assert.deepEqual(history.map(row => row.id), [revised.id, first.id])
      assert.equal(JSON.parse(history[1].details).items[1].quantity, '500')
      assert.equal(JSON.parse(history[1].details).items[0].unit_price, '3.20')
      const allEvents = (await call('get_customer_timeline', { contact_id: saved.id })).rows
      assert.equal(allEvents.filter(row => row.id === first.id).length, 1)
    }
    const templates = await call('list_email_templates', { purpose: 'first_outreach' })
    assert.equal(templates.rows[0].id, 'mcp-template-fixture')
    assert.deepEqual((await call('list_email_templates', { archived: true })).rows, [])
    const rendered = await call('render_email_template', { template_id: templates.rows[0].id, contact_id: saved.id })
    assert.equal(rendered.subject, 'Hello ' + customer.display_name)
    assert.deepEqual(rendered.missing, ['country_region'])
    assert.deepEqual((await call('get_pending_approvals')).rows, [])
    assert.deepEqual((await call('list_inbox')).rows, [])
    assert.deepEqual(await call('get_mailbox_sync_status'), { kind: 'sync_status', rows: [] })
    const fakeId = 'mail-discovery-fixture'
    const linkedId = 'mail-linked-fixture'
    const fakeMail = 'discovery@example.test'
    const mailDb = new DatabaseSync(path.join(profile, 'data', 'workbench.db'))
    mailDb.exec("INSERT OR IGNORE INTO local_secrets VALUES ('mail-discovery-fixture',x'00')")
    mailDb.exec("INSERT OR IGNORE INTO email_accounts(id,display_name,email_address,smtp_host,smtp_port,smtp_security,smtp_username,secret_ref,archived_at) VALUES ('mail-discovery-fixture','Fixture','sender@example.test','invalid.example.test',465,'tls','fixture','mail-discovery-fixture',unixepoch())")
    mailDb.prepare("INSERT INTO inbox_messages(id,account_id,thread_id,message_id_header,raw_sha256,sender,subject,body_text,attachment_names,received_at,raw,kind,message_role,match_state) VALUES (?,?,?,?,?,?,'Discovery fixture','Please send details','[]',unixepoch(),x'00','message','correspondence','pending')")
      .run(fakeId,fakeId,'inbox:'+fakeId,fakeId,fakeId,fakeMail)
    mailDb.prepare("INSERT INTO inbox_messages(id,account_id,contact_id,thread_id,message_id_header,raw_sha256,sender,subject,body_text,attachment_names,received_at,raw,kind,message_role,match_state) VALUES (?,?,?,?,?,?,?,'Linked historical fixture','','[]',unixepoch(),x'00','message','correspondence','manual')")
      .run(linkedId,fakeId,saved.id,'inbox:'+linkedId,linkedId,linkedId,'linked@example.test')
    try {
      const queue = await call('list_inbox', { filter: 'discovery' })
      assert.deepEqual(queue.rows.map(row => row.id), [fakeId])
      assert.deepEqual((await call('list_inbox', { filter: 'discovery', keyword: 'absent@example.test' })).rows, [])
      assert.deepEqual((await call('list_inbox', { filter: 'discovery', contact_id: saved.id })).rows, [])
      assert.deepEqual((await call('list_inbox', { filter: 'discovery', contact_id: saved.id, include_linked: true })).rows.map(row => row.id), [linkedId])
      const detail = await call('get_reply_link_candidates', { message_id: fakeId, discovery: true })
      assert.equal(detail.record.target.epoch, queue.epoch)
      const input = { request_id: 'discover-' + protocol, target: detail.record.target, classification: 'business_reply',
        note: 'Requested details', candidate: { display_name: 'Discovery fixture', email: fakeMail } }
      const suggestion = await call('submit_mail_discovery', input)
      assert.ok(suggestion.lead_id)
      assert.deepEqual(await call('submit_mail_discovery', input), suggestion)
      const lead = (await call('get_lead_candidate', { lead_id: suggestion.lead_id })).record
      assert.equal(lead.discovery_message_id, fakeId)
      const promote = await send('tools/call', { name: 'review_lead_candidate', arguments: { request_id: 'promote-mail-'+protocol,
        lead_id: suggestion.lead_id, decision: 'promote', expected: { revision: lead.record_revision, epoch: lead.data_epoch } } })
      assert.ok(promote.error || promote.result?.isError)
      assert.deepEqual((await call('list_inbox', { filter: 'discovery' })).rows, [])
    } finally {
      mailDb.prepare('DELETE FROM inbox_discovery_events WHERE message_id=?').run(fakeId)
      mailDb.prepare('DELETE FROM inbox_discoveries WHERE message_id=?').run(fakeId)
      mailDb.prepare('DELETE FROM inbox_messages WHERE id=?').run(fakeId)
      mailDb.prepare('DELETE FROM inbox_messages WHERE id=?').run(linkedId)
      mailDb.prepare("DELETE FROM lead_candidates WHERE email_normalized=? AND mail_discovery=1").run(fakeMail)
      mailDb.close()
    }
    // Only the isolated fixture simulates a desktop opt-in.
    if (protocol === '2025-11-25') {
      const scratch = new DatabaseSync(path.join(profile, 'data', 'workbench.db'))
      try {
        const deny = async args => {
          const failure = await send('tools/call', {name:'manage_workbench', arguments:args})
          assert.ok(failure.error || failure.result?.isError)
        }
        await deny({operation:'autonomous',enabled:true,request_id:'escalate',reason:'fixture',expected_revision:1})
        scratch.exec("UPDATE workbench_automation SET autonomous=1")
        scratch.prepare("UPDATE email_accounts SET archived_at=NULL WHERE id=?").run(accountId)
        const settings = await call('manage_workbench', {operation:'policy'})
        const update = {operation:'mail', request_id:'quota-update', reason:'fixture',
          command:{action:'set_agent_mail_policy', policy:{...settings.policy, mode:'automatic',
            accounts:[accountId], purposes:['first_outreach'], daily_limit:50}, agent_ids:['local-mcp'],
            account_limits:[{id:accountId, expected_limit:30, daily_limit:40}]}}
        await call('manage_workbench', update)
        const sender = (await call('get_workbench_context')).sender_accounts[0]
        assert.equal(sender.authorized, true)
        assert.equal(sender.quota.account_limit, 40)
        assert.equal(sender.quota.agent_remaining, 50)
        assert.equal(sender.quota.remaining, 40)
        assert.equal(sender.quota.next_release_at, null)
        await deny(update)
        const ids = scratch.prepare("SELECT id FROM contacts WHERE archived_at IS NULL LIMIT 2").all()
        assert.equal(ids.length,2)
        for (const {id} of ids) scratch.prepare("INSERT INTO customer_rest(contact_id,last_outreach) VALUES(?,1)").run(id)
        const manage = async args => (await call('manage_workbench',args)).value
        const list = async () => manage({operation:'sleeping'})
        assert.equal((await list()).length,2)
        const action = {operation:'wake',subject:ids[0].id,expected_revision:1,reason:'Fixture',request_id:'wake-one'}
        assert.equal((await manage(action)).saved,true)
        await deny(action)
        assert.deepEqual((await list()).map(x=>x.id),[ids[1].id])
        // Delivery exceptions are historical jobs. No queued jobs, real credentials or SMTP.
        const seedException = (key, state, task = 'review-task') => {
          scratch.prepare("INSERT INTO email_drafts(id,contact_id,account_id,recipient,subject,body_text,attachments_json,state,source) VALUES (?,?,?,?,?,'fixture','[]',?,'agent')")
            .run(key, saved.id, accountId, customer.email, key, state)
          scratch.prepare("INSERT INTO email_outbox_jobs(id,draft_id,revision,message_id_header,state,policy_revision,agent_id,task_id,request_id,content_sha256,normalized_recipient,outcome) VALUES (?,?,1,?,?,1,'local-mcp',?,?,'fixture',?,?)")
            .run(key, key, key, state, task, key, customer.email, state === 'failed' ? 'smtp_rejected' : null)
        }
        for (let i=0; i<21; i++) seedException('failure-'+i,'failed','old-failures')
        seedException('uncertain','delivery_unknown','uncertain-task')
        seedException('bounce','smtp_accepted')
        scratch.prepare("INSERT INTO inbox_messages(id,account_id,thread_id,message_id_header,raw_sha256,sender,subject,body_text,attachment_names,received_at,raw,kind,message_role,match_state) VALUES ('report',?,'report','report','report','report@example.test','Report','','[]',unixepoch(),x'00','message','correspondence','pending')").run(accountId)
        scratch.exec("INSERT INTO mail_delivery_events(inbox_id,outbox_id,action,status) VALUES ('report','bounce','failed','5.1.1')")
        const folder = async (folder,offset=0) => (await call('list_email_drafts',{folder,offset})).rows
        const readDraft = async draft_id => (await call('get_email_draft',{draft_id})).record
        const mark = (row,action='archive') => ({action,job_id:row.job_id,expected_revision:row.handling_revision,expected_epoch:row.data_epoch})
        const refuse = async args => {
          const reply=await send('tools/call',{name:'update_mail_job',arguments:args})
          assert.equal(reply.result?.isError,true)
        }
        const failures = [...await folder('failed'), ...await folder('failed',20)]
        assert.equal(failures.length,21)
        const first=failures[0]
        await refuse(mark(await readDraft('uncertain')))
        await refuse({...mark(first),expected_epoch:'stale'})
        await refuse({job_id:first.job_id,action:'archive'})
        for (const row of failures) assert.equal((await call('update_mail_job',mark(row))).state,'archived')
        await call('update_mail_job',mark(first))
        assert.equal((await folder('failed')).length,0)
        assert.equal((await folder('handled',20)).length,1)
        const historical=await readDraft(first.id)
        assert.ok(historical.handled_at)
        assert.equal(historical.state,'failed')
        assert.equal(historical.revision,first.revision)
        assert.equal(historical.outcome,'smtp_rejected')
        await refuse({job_id:first.job_id,action:'reopen'})
        const attention=async keyword => (await call('list_agent_runs',{keyword,filter:'attention'})).rows.length
        assert.equal(await attention('old-failures'),0)
        assert.equal(await attention('uncertain-task'),1)
        assert.equal(await attention('review-task'),1)
        await call('update_mail_job',mark((await folder('bounced'))[0]))
        assert.equal(await attention('review-task'),0)
        assert.equal((await folder('bounced')).length,0)
        const summary = await send('tools/call',{name:'get_email_statuses',arguments:{items:[first.id,'bounce']}})
        assert.equal(summary.result.structuredContent.requires_human,false)
        assert.equal(summary.result.structuredContent.delivery.handled,2)
        assert.equal(summary.result.structuredContent.delivery.failed,1)
        assert.equal(summary.result.structuredContent.delivery.bounced,1)
        assert.equal((await call('get_mail_task',{task_id:'review-task'})).rows[0].state,'bounced')
        await call('update_mail_job',mark(historical,'unarchive'))
        await refuse(mark(first))
        assert.equal((await folder('failed')).length,1)
        assert.equal(await attention('old-failures'),1)
        assert.equal(scratch.prepare("SELECT count(*) n FROM audit_logs WHERE operation='archive_mail_job' AND source='agent'").get().n,22)
        assert.equal(scratch.prepare("SELECT count(*) n FROM email_outbox_jobs WHERE state IN ('queued','sending')").get().n,0)
        await call('manage_workbench',{operation:'pause',request_id:'pause-one',reason:'fixture'})
        assert.equal((await manage({operation:'status'})).paused,true)
        await deny({operation:'sleeping'})
        const pausedOpportunity = await send('tools/call', {name:'manage_opportunities', arguments:{command:{action:'list'}}})
        assert.equal(pausedOpportunity.result?.isError,true)
        const pausedOps = await send('tools/call', {name:'manage_customer_operations', arguments:{command:{action:'page',section:'companies'}}})
        assert.equal(pausedOps.result?.isError,true)
        await call('manage_workbench',{operation:'resume',request_id:'resume-one',reason:'fixture'})
        assert.equal((await manage({operation:'status'})).paused,false)
      } finally {scratch.close()}
    }
    const forbidden = await send('tools/call', { name: 'approve_email', arguments: { draft_id: 'fixture' } })
    assert.ok(forbidden.error || forbidden.result?.isError)
    console.log('FTW stdio tool discovery, invocation and approval isolation passed for ' + protocol)
  } finally {
    const done = new Promise(resolve => child.once('exit', resolve))
    reader.close()
    child.stdin.end()
    if (child.exitCode === null) await done
  }
}

const core = spawn(coreExe, ['serve', '--dev-root', profile], { windowsHide: true, stdio: 'ignore' })
try {
  const health = await (async () => {
    for (let attempt = 0; attempt < 40; attempt++) {
      try {
        const { stdout } = await promisify(execFile)(coreExe, ['health', '--dev-root', profile], { windowsHide: true, timeout: 1000 })
        return JSON.parse(stdout)
      } catch {
        await delay(150)
      }
    }
    throw new Error('Core did not start for the isolated MCP fixture')
  })()
  assert.equal(health.schemaVersion, 56)
  await exercise('2025-06-18')
  for (const protocol of ['2025-06-18', '2025-11-25']) {
    const token = randomBytes(32).toString('hex')
    const db = new DatabaseSync(path.join(profile, 'data', 'workbench.db'))
    db.prepare('INSERT INTO mail_agent_clients(id,name,token_digest) VALUES (?,?,?)')
      .run(protocol, 'Fixture ' + protocol, createHash('sha256').update(token).digest())
    db.close()
    await exercise(protocol, token)
  }
} finally {
  core.kill()
}
