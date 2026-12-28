// Only used by test-customer-workspace.cjs in its isolated browser.
const assert = require('node:assert/strict')

async function scenario(page) {
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__
    const invoke = bridge.invoke
    const time = 1797033600
    const activities = [
      ['email_received', '确认首批 120 套交期', 'system', 'Please confirm the dispatch date for the first 120 units.'],
      ['chat', '核对包装与外箱标签', 'manual', '确认标签包含型号、色温和采购单号。'],
      ['sample', '寄出第二批色板', 'manual', '寄送样品用于展厅色温确认。'],
      ['note', '整理展厅项目需求', 'agent', '已整理客户对可调色温和包装的要求。'],
      ['email_sent', '首批交付安排', 'system', 'SMTP 服务器已接受。'],
    ].map(([event_type, summary, source, details], index) => ({
      id: 'event-' + index, contact_id: 'contact-0', contact_name: 'Theo Collins', source, event_type,
      occurred_at: time - [0, 5400, 86400, 259200, 261000][index], revision: 1, summary, details,
      mail_target_id: index === 0 ? 'mid0' : index === 4 ? 'outgoing-0' : undefined,
      channel: index === 1 ? 'WhatsApp' : '', followup_category: '', customer_feedback: index === 1 ? '外箱需要英文版标识。' : '',
      sample: index === 2 ? { model: 'L-07', quantity: 2, batch_ref: 'S-02' } : null,
    }))
    let orders = ['bulk', 'sample'].map((kind, index) => ({
      input: { id: kind, expected_revision: 1, expected_epoch: 'test', notes: '', feedback: '', test_status: '', contact_id: 'contact-0', kind, title: index ? '展厅灯具 · 色板与结构样' : 'PO-26084 · 旋臂壁灯',
        status: index ? 'evaluating' : 'shipping', currency: 'USD', total_override: null, paid_amount: '3456.00',
        payment_status: '已收定金', production_status: '已完成', quality_status: '抽检通过',
        items: [{ id: 'sku', model: 'L-07 / 3000 K', quantity: index ? '2' : '480', unit_price: index ? null : '24.00' },
          ...index ? [] : [{ id: 'shade', model: 'L-07 / 备用灯罩', quantity: '16', unit_price: '0' }]] },
      effective_total: '11520.00', epoch: 'test', revision: 1, archived_at: null, updated_at: time,
      activity_ids: ['event-0', 'event-2'], document_ids: index ? ['doc-0'] : ['doc-0', 'doc-3'], batches: (index ? ['delivered'] : ['delivered', 'in_transit']).map((status, n) => ({
        input: { id: kind + n, notes: '', order_id: kind, expected_order_revision: 1, expected_epoch: 'test', reference: index ? 'S-02' : 'BL-0' + (n + 1), status,
          carrier: 'Example Freight', tracking_number: 'TEST-0120' + n, shipped_at: time - (5 - n * 4) * 86400,
          items: [{ item_id: 'sku', quantity: index ? '2' : n ? '360' : '120' }, ...!index && n ? [{ item_id: 'shade', quantity: '16' }] : []] },
      })),
    }))
    const runs = [
      { state: 'attention', occurred_at: time, record: { run_type: 'mail', agent_name: '本机 Agent', agent_id: 'local',
        task_id: 'followup-26084', jobs: 4, customers: 4, active: 1, accepted: 2, failures: 0, unknown: 1, bounced: 1 } },
      { state: 'recorded', occurred_at: time - 520, record: { run_type: 'request', operation: 'update_customer',
        request_id: 'test-0812', agent_name: '本机 Agent', result: 'saved', entity_id: 'contact-0', requires_human: false } },
    ]
    let cancelled = false
    window.testCalls = []
    bridge.invoke = async (channel, payload) => {
      const command = payload?.command || {}
      const { action } = command
      if (action) window.testCalls.push(command)
      if (channel === 'inbox_request' && action === 'get' && command.id === 'fixture-reply') {
        return { kind: 'message', record: { id: command.id, contact_id: 'contact-0', received: true,
          sender: 'theo@example.test', subject: 'Carton design', received_at: time,
          body_complete: false, body: 'Confirm 120 units.', attachments: [] } }
      }
      if (action === 'locate_activity') {
        const rows = activities.filter(row => row.contact_id === command.contact_id)
        return { kind: 'activity_page', offset: 0, rows: rows.some(row => row.id === command.id) ?
          rows.map(row => window.removeSource && row.id === 'event-0' ? { ...row, mail_target_id: undefined } : row) : [], has_more: false }
      }
      if (action === 'get_activity' || action === 'list_activities') {
        const rows = activities.filter(row => (!command.id || row.id === command.id) && (!command.source || command.source === row.source) &&
          (!command.event_type || command.event_type === row.event_type) && row.summary.includes(command.keyword || ''))
        return { kind: 'activities', rows: rows.map(row => window.removeSource && row.id === 'event-0'
          ? { ...row, mail_target_id: undefined } : row), has_more: false }
      }
      if (action === 'list_agent_changes') {
        const rows = [
          ['main_need', '样品两套', '展厅先试装 8 套暖白灯具', '第一批 120 套，外箱标注色温', 'pending', true],
          ['primary_language', '英语', '英语', '德语', 'pending', false],
          ['notes', '', '外箱印刷英文型号', '外箱印刷英文型号', 'applied', false],
          ['main_need', '壁灯', '暖白壁灯', '样品测试后分批交付', 'kept', false],
        ].map(([field, previous_value, current_value, proposed_value, state, conflict], i) => ({
          id: 'change-' + i, contact_id: 'contact-0', contact_name: 'Theo Collins', field, previous_value,
          current_value, proposed_value, state, conflict, archived: false, created_at: time - i * 6900,
          request_id: i === 1 ? 'test-0812' : 'rfq-26084', evidence_kind: i === 1 ? 'inferred' : 'research',
          evidence_note: '采购计划与样品数量不同，需确认交付范围。', evidence_url: 'https://example.test/orders/26084',
        }))
        return { kind: 'agent_changes', total: 4, pending: 2, conflicts: 1, applied: 1, has_more: false,
          rows: rows.filter(row => !command.scope || (command.scope === 'conflict' ? row.conflict : row.state === command.scope)) }
      }
      if (action === 'contact_history') {
        const rows = [
          ['manual', [['main_need', '样品两套', '展厅先试装 8 套暖白灯具'], ['notes', '', '外箱印刷英文型号']]],
          ['agent', [['primary_language', '', '英语'], ['main_need', '壁灯', '样品两套']]],
          ['manual', [['company_name', 'Nordform', 'Nordform Studio']]],
          ['system', [['archived_at', time - 320000, null]]],
        ].map(([source, fields], i) => ({ source, actor_name: source === 'agent' ? '本机 Agent' : '工作台',
          actor_id: source, revision: 24 - i, occurred_at: time - i * 86400,
          fields: fields.map(([field, before, after]) => ({ field, before, after })) }))
        return { kind: 'contact_history', rows, has_more: false }
      }
      if (action === 'custom_field_history') return { kind: 'custom_field_history', has_more: false,
        rows: [{ revision: 9, field_id: 'showroom', field_name: '展厅采购', source: 'agent', actor_name: '本机 Agent',
          task_id: 'followup-26084', occurred_at: time, before: { type: 'checkbox', value: false }, after: { type: 'checkbox', value: true } }] }
      if (action === 'agent_runs' && command.keyword === 'review-draft') {
        const record = { ...runs[1].record, operation: 'create_customer', result: 'duplicates', entity_id: null,
          request_id: 'review-draft', requires_human: true, review: null, review_epoch: 'mock',
          duplicates: [{ entity: 'contact', id: 'contact-0', display_name: 'Theo Collins', reason: 'domain' }] }
        return { kind: 'agent_runs', counts: { all: 2, attention: 2, recorded: 0, active: 0 },
          rows: [{ ...runs[1], state: 'attention', record }, runs[0]] }
      }
      if (action === 'agent_runs' && ['rfq-26084', 'test-0812'].includes(command.keyword)) {
        const rows = command.keyword === 'test-0812' ? [runs[1]] : ['update_customer', 'update_customer_profile'].map((operation, i) => ({
          ...runs[1], record: { ...runs[1].record, request_id: command.keyword, operation, entity_id: 'contact-' + i },
        }))
        return { kind: 'agent_runs', counts: { all: rows.length, attention: 0, recorded: rows.length, active: 0 },
          rows: command.filter === 'all' || command.filter === 'recorded' ? rows : [] }
      }
      if (channel === 'choose_mail_assets') {
        const local = { id: 'local-file', filename: 'Finish guide.pdf', size: 40960, sha256: 'b'.repeat(64) }
        return [local, local]
      }
      // Simulate a revision conflict without persisting or submitting the edited draft.
      if (action === 'update_draft') throw new Error('approval_snapshot_changed')
      if (action === 'prepare_draft_assets') {
        if (command.id !== 'older' || command.revision !== 1) throw new Error('approval_snapshot_changed')
        return { kind: 'assets', rows: [
          { id: 'asset-0', filename: 'Carton-L07.pdf', size: 185700, sha256: '0'.repeat(64) },
          { id: 'asset-6', filename: 'Packing List BL-02.pdf', size: 236100, sha256: '6'.repeat(64) },
        ] }
      }
      if (action === 'customer_document_asset') {
        if (command.contact_id !== 'contact-0' || !['doc-0', 'doc-8'].includes(command.document_id)) throw new Error('attachment_not_available')
        const index = command.document_id.slice(-1)
        return { kind: 'assets', rows: [{ id: 'asset-' + index, filename: 'Carton-L07.pdf',
          size: 185700 + Number(index) * 8400, sha256: index.repeat(64) }] }
      }
      if (action === 'file_workspace') {
        const names = ['Carton-L07.pdf', 'Carton-L07.pdf', 'Carton-L07.pdf', 'PO-26084 Invoice.pdf',
          'L-07 finish sample.webp', 'Carton-L07.pdf', 'Packing List BL-02.pdf', 'Colour Guide 3000 K.pdf', 'Carton-L07.pdf', 'old-Carton-L07.pdf']
        const rows = names.map((filename, i) => {
          const origin = i === 1 || i === 5 ? 'inbox' : i === 2 || i === 6 ? 'outbound' : 'document'
          return { origin, filename, document_id: origin === 'document' ? 'doc-' + i : null,
            message_id: origin === 'inbox' ? 'mid0' : 'older', index: i === 5 || i === 6 ? 1 : 0,
            contact_id: 'contact-0', contact_name: 'Theo Collins', occurred_at: origin === 'inbox' ? time : time - i * 43500,
            subject: origin === 'document' ? '' : origin === 'outbound' ? '样品包装确认' : 'PO-26084 / Packaging confirmation',
            source: origin === 'document' ? 'manual' : null, content_type: i === 4 ? 'image/webp' : 'application/pdf',
            size: i === 1 || i === 5 ? null : i === 2 ? 185700 : 185700 + i * 8400,
            sha256: origin === 'inbox' ? null : (i === 2 ? '0' : String(i)).repeat(64) }
        }).filter(row => (!command.contact_id || row.contact_id === command.contact_id) &&
          (!command.document_id || row.document_id === command.document_id) &&
          (!command.direction || row.origin === command.direction) &&
          (command.exact_filename ? row.filename === command.keyword :
            [row.filename, row.subject, row.contact_name].some(text => text.toLowerCase().includes(command.keyword.toLowerCase()))))
        return { kind: 'file_workspace', rows: rows.slice(command.offset, command.offset + 20), has_more: false }
      }
      if (action === 'company_records') {
        const files = [
          ['doc-0:document:0', 'Carton-L07.pdf', 'document', { id: 'doc-0', index: 0 }],
          ['inbox-source-row', 'Carton-L07.pdf', 'inbox', { id: 'mid0', index: 1 }],
          ['older:outbound:1', 'Packing List BL-02.pdf', 'outbound'],
          ['doc-3:document:0', 'PO-26084 Invoice.pdf', 'document'],
          ['older:outbound:0', 'Carton-L07.pdf', 'outbound'],
          ['missing:inbox:0', 'Carton-01.pdf', 'document'],
        ]
        return { kind: action, has_more: false, rows: command.category === 'activities' ? [] :
          files.map(([id, title, category, file_source], i) => ({ id, title, category, file_source, occurred_at: time - i * 43500,
            contact_id: i === 5 ? 'contact-1' : 'contact-0', contact_name: i === 5 ? 'Ava Scott' : 'Theo Collins' })) }
      }
      if (channel === 'inbox_request' && action === 'list' && command.contact_id === 'contact-0') {
        return { kind: 'rows', has_more: false, rows: [{ id: 'mid0', contact_id: 'contact-0', contact_name: 'Theo Collins',
          sender: 'theo@example.test', subject: 'PO-26084 / Packaging confirmation', received_at: time, match_state: 'thread' }] }
      }
      if (channel === 'inbox_request' && action === 'thread' && command.id === 'pack-26084') {
        const base = { contact_id: 'contact-0', contact_name: 'Theo Collins', thread_id: command.id, received: true,
          sender: 'theo@example.test', received_at: time - 3600, body_complete: false, match_state: 'thread' }
        return { kind: 'thread', has_more: false, messages: [
          { ...base, id: 'sent-copy', received: false, sender: 'sales@example.test', subject: 'Carton-L07.pdf',
            attachments: [], body: 'Could you confirm the artwork revision?' },
          { ...base, id: 'proof', subject: 'PO-26084 / Carton artwork', body: 'Please use the second layout for the 120-unit shipment.',
            attachments: ['Carton-L07.pdf', 'Packing List.pdf', 'Carton-L07.pdf'] },
          { ...base, id: 'proof-2', subject: 'Earlier packaging', body: 'Previous layout', attachments: ['old-Carton-L07.pdf'] },
        ] }
      }
      if (channel === 'inbox_request' && action === 'get' && command.id === 'mid0') {
        return { kind: 'message', record: { id: command.id, thread_id: 'pack-26084', contact_id: 'contact-0', contact_name: 'Theo Collins', received: true,
          message_role: 'correspondence', non_customer: false, match_state: 'thread',
          sender: 'theo@example.test', subject: 'PO-26084 / Packaging confirmation', received_at: time, body_complete: false,
          body: 'Please review the attached carton layouts.', attachments: ['Carton-L07.pdf', 'Carton-L07.pdf'] } }
      }
      if (action === 'company_contacts') return { kind: 'company_contacts', total: 3, contacted: 2, has_more: false, branch: '', profile: null,
        rows: ['Theo Collins', 'Ava Scott', 'Mia Black'].map((display_name, i) => ({
          id: 'contact-' + i, display_name, stage: 'prospect', mail_status: 'replied', last_contact_at: time,
          country_region: '英国', branch: '', email: display_name.split(' ')[0].toLowerCase() + (i === 2 ? '@studio.test' : '@example.test'),
        })) }
      if (action === 'orders' && ['save', 'save_batch'].includes(command.command.action)) {
        const { input, action: operation } = command.command
        const batch = operation === 'save_batch'
        const order = orders.find(row => row.input.id === (batch ? input.order_id : input.id))
        if (!order || order.revision !== (batch ? input.expected_order_revision : input.expected_revision) ||
          order.epoch !== input.expected_epoch || (batch && !order.batches.some(row => row.input.id === input.id))) {
          throw Error('隔离单据版本或来源不匹配')
        }
        const revision = order.revision + 1
        orders = orders.map(row => row !== order ? row : { ...order, revision,
          input: { ...(batch ? order.input : input), expected_revision: revision },
          batches: order.batches.map(row => ({ ...row, input: {
            ...(batch && row.input.id === input.id ? input : row.input), expected_order_revision: revision,
          } })),
        })
        return { kind: 'orders', data: { kind: 'saved', id: input.id, revision } }
      }
      if (action === 'orders' && command.command.action === 'company_directory') return { kind: 'orders', data: {
        kind: 'directory', has_more: false, rows: [...orders.map(({ input, batches }) => ({
          ...input, contact_name: 'Theo Collins', updated_at: time, batch_count: batches.length,
        })), { id: 'other', title: '布料色板', contact_id: 'contact-1', contact_name: 'Ava Scott', kind: 'sample', status: 'planned', batch_count: 0, updated_at: time }],
      } }
      if (action === 'orders' && command.command.action === 'list') return { kind: 'orders', data: { kind: 'list', orders, unassigned_sample_activities: 0 } }
      if (action === 'orders' && command.command.action === 'migration_report') return { kind: 'orders', data: { kind: 'migration_report', report: {} } }
      if (action === 'agent_runs' && command.keyword === 'followup-26084') {
        const other = { ...runs[0], record: { ...runs[0].record, agent_id: 'fixture-second', agent_name: '另一来源' } }
        return { kind: 'agent_runs', counts: { all: 2, attention: 2, active: 0, recorded: 0 }, rows: [runs[0], other] }
      }
      if (action === 'agent_runs') return { kind: 'agent_runs', counts: { all: 2, attention: 1, recorded: 1, active: 0 },
        rows: runs.filter(row => command.filter === 'all' || command.filter === row.state) }
      if (action === 'update_mail_job') {
        if (command.job_id !== 'job-3' || command.job_action !== 'cancel') throw Error('unexpected_job_action')
        cancelled = true
        runs[0].record.active = 0
        return { kind: 'mail_job_updated', job_id: 'job-3', draft_id: 'draft-3', state: 'cancelled', draft_revision: 6 }
      }
      if (action === 'agent_run_mail') return { kind: 'agent_run_mail', has_more: false,
        rows: ['delivery_unknown', 'smtp_accepted', 'bounced', cancelled ? 'cancelled' : 'queued'].map((state, index) => ({
          id: 'job-' + index, draft_id: index === 0 && command.agent_id === 'local' ? 'older' : 'draft-' + index, contact_id: 'contact-' + index,
          contact_name: ['Theo Collins', '示例客户乙', '其他客户丙', 'Northport Studio'][index],
          subject: ['首批交付安排', '色板包装确认', '展厅灯具规格', '样品寄送 · BL-03'][index], state, purpose: 'other_business',
          handled_at: null, handling_revision: 0, data_epoch: 'fixture-epoch',
          outcome: null, occurred_at: time - index * 300, can_cancel: state === 'queued', can_reopen: false,
        })) }
      if (action === 'agent_mail_settings') return { kind: action, policy: { mode: 'manual' }, automatic_available: false }
      if (action === 'list_accounts') return { kind: 'accounts', rows: [{ name: 'Sales', email: 'sales@example.test', id: 'a', is_default: true }] }
      if (action === 'list_drafts' || action === 'get_draft') {
        const id = command.id || (command.offset ? 'older' : 'newer')
        const record = { id, thread_id: id === 'older' ? 'pack-26084' : null, contact_id: 'contact-0', account_id: 'a', reply_to_inbox_id: id === 'older' ? 'fixture-reply' : null, subject: id === 'older' ? '样品包装确认' : '首批交付安排',
          sender: 'sales@example.test', recipient: 'theo@example.test', updated_at: time, body: 'Isolated draft', state: 'draft', source: 'manual',
          task_id: 'followup-26084', job_id: 'job-0', attachments: [{ filename: 'Carton-L07.pdf', size: 185700, sha256: '0'.repeat(64) },
            { filename: 'Packing List BL-02.pdf', size: 236100, sha256: '6'.repeat(64) }], revision: 1, account_active: true, expires_at: null, approval_attempt: null, trashed_at: null }
        if (id === 'outgoing-0') Object.assign(record, { state: 'smtp_accepted', task_id: null, job_id: null })
        if (id === 'draft-3') Object.assign(record, { revision: 7, task_id: null, job_id: null, subject: '样品寄送 · BL-03',
          body: 'Hi Theo,\nThe revised packing list includes the six cartons for batch BL-03. Please check the delivery address before dispatch.' })
        return action === 'get_draft' ? { kind: 'draft', record } : { kind: 'drafts', rows: [record], has_more: !command.offset }
      }
      const response = await invoke(channel, payload)
      if (action === 'development_overview') {
        response.record.activities = activities
        Object.assign(response.record.mail_outreach, { status: 'replied', last_sent_at: time - 86400,
          last_reply_at: time, sync_outcome: 'ok', sync_at: time + 240 })
      }
      if (action === 'get_contact') {
        const record = structuredClone(response.record)
        record.latest_thread_reply_at = record.effective_last_contact_at = time
        record.sample_order_count = record.bulk_order_count = 1
        Object.assign(record.input, { display_name: 'Theo Collins', company_name: 'Nordform Studio',
          main_need: '旋臂壁灯 480 套，首批 120 套优先交付。外箱标注色温与采购单号。' })
        record.input.methods.find(row => row.kind === 'email').value = 'theo@example.test'
        return { ...response, record }
      }
      return response
    }
  })
}
async function checkWorkspace(page) {
  const section = name => page.locator('.detail-sections').getByRole('button', { name, exact: true }).click()
  const button = name => page.getByRole('button', { name, exact: true }).first()
  const choose = async (name, value) => {
    await page.getByRole('combobox', { name }).click()
    await page.getByRole('option', { name: value, exact: true }).click()
  }
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.locator('.customer-grid tbody tr').first().waitFor()
  await scenario(page)
  const profile = async () => {
    await page.locator('.customer-grid').getByText('示例客户甲', { exact: true }).first().click()
    await page.locator('.contact-journey button').first().waitFor()
  }
  await profile()
  await button('公司联系人').click()
  const personFind = page.getByLabel('本页查找联系人')
  await personFind.fill('EXAMPLE.test')
  assert.equal(await page.locator('[data-company-person]').count(), 2)
  await personFind.press('Enter')
  await page.keyboard.press('ArrowDown')
  assert.equal(await page.locator('[data-company-person]:focus').innerText(), 'Ava Scott')
  const orderFind = page.getByLabel('本页查找单据')
  const batchScope = page.locator('.company-batch-scope')
  await batchScope.getByText('本页匹配 3 单 · 3 批').waitFor()
  await batchScope.getByRole('button', { name: /暂无批次/ }).click()
  assert.deepEqual(await page.locator('[data-company-order]').evaluateAll(rows => rows.map(row => row.dataset.companyOrder)), ['other'])
  await batchScope.getByText('本页匹配 1 单 · 0 批').waitFor()
  await batchScope.getByRole('button', { name: /全部/ }).click()
  await choose('限定本页联系人', 'Ava Scott')
  assert.deepEqual(await page.locator('[data-company-order]').evaluateAll(rows => rows.map(row => row.dataset.companyOrder)), ['other'])
  await orderFind.fill('发货中')
  await page.getByText('本页没有匹配的单据。').waitFor()
  await choose('限定本页联系人', '本页全部联系人')
  await orderFind.press('Enter')
  assert.equal(await page.locator('[data-company-order]').count(), 1)
  assert.equal(await page.locator('[data-company-order]:focus').getAttribute('data-company-order'), 'bulk')
  await batchScope.getByRole('button', { name: /已有批次/ }).click()
  await page.locator('[data-company-order="bulk"]').click()
  await page.locator('.order-focus').getByText(/PO-26084/).waitFor()
  await button('返回公司').click()
  await page.locator('[data-company-order="bulk"]:focus').waitFor()
  await batchScope.locator('[aria-pressed=true]').filter({ hasText: '已有批次' }).waitFor()
  assert.equal(await orderFind.inputValue(), '发货中')
  const ordersAction = page.locator('[data-person-section="orders"]')
  await ordersAction.first().click()
  const currentSection = page.locator('.detail-sections button[aria-pressed=true]')
  await currentSection.filter({ hasText: '样品与订单' }).waitFor()
  await button('下一位公司联系人').click()
  await page.getByRole('navigation', { name: /公司联系人连续浏览/ }).getByText(/2 . 2/).waitFor()
  await currentSection.filter({ hasText: '样品与订单' }).waitFor()
  await button('返回公司').click()
  await page.locator('[data-person-id="contact-1"][data-person-section="orders"]:focus').waitFor()
  assert.equal(await orderFind.inputValue(), '发货中')
  await page.locator('[data-person-section="activity"]').first().click()
  await currentSection.filter({ hasText: '跟进记录' }).waitFor()
  await button('返回公司').click()
  await page.locator('[data-company-person]').first().click()
  await page.getByRole('navigation', { name: /公司联系人连续浏览/ }).getByText(/1 . 2/).waitFor()
  await button('返回公司').click()
  assert.equal(await personFind.inputValue(), 'EXAMPLE.test')
  await button('返回客户管理').click()
  await profile()
  const findMoment = page.getByRole('searchbox', { name: '查找客户动态' })
  const moments = page.locator('.contact-journey button')
  const orderCalls = () => page.evaluate(() => window.testCalls.filter(c => c.action === 'orders' && c.command.action === 'list').length)
  const summaryBulk = page.locator('.order-lane[data-kind=bulk]')
  await summaryBulk.getByText('1 单 · 2 批').waitFor()
  const readsBeforeSummary = await orderCalls()
  await summaryBulk.getByRole('button', { name: /运输中/ }).click()
  await page.locator('.order-batch[data-match=true]').getByText('BL-02', { exact: true }).waitFor()
  assert.equal(await page.locator('.order-card').count(), 1)
  await button('返回单据摘要').click()
  await summaryBulk.locator('button:focus').filter({ hasText: '运输中' }).waitFor()
  await section('基本资料')
  await summaryBulk.locator('.order-recent').click()
  await page.locator('.order-focus').getByText(/PO-26084/).waitFor()
  assert.equal(await orderCalls(), readsBeforeSummary, '打开摘要筛选和最近单据复用档案查询')
  const secondBatch = page.locator('[data-batch-id=bulk1]')
  assert.deepEqual(await secondBatch.locator('dd').allTextContents(), ['× 360', '× 16'])
  await secondBatch.getByRole('button', { name: '编辑批次' }).click()
  await page.locator('.order-editor [data-review=notes]').fill('隔离核对第二批')
  await button('保存批次').click()
  await page.locator('[data-batch-id=bulk1]:focus').getByText('批次已保存').waitFor()
  await secondBatch.getByText('隔离核对第二批').waitFor()
  await page.locator('.order-card').getByRole('button', { name: '编辑', exact: true }).click()
  await page.locator('.order-editor [data-review=notes]').fill('隔离核对订单')
  await button('保存单据').click()
  await page.locator('.order-focus:focus').getByText('单据已保存').waitFor()
  await page.locator('.order-card').getByText('备注：隔离核对订单').waitFor()
  await button('返回单据摘要').click()
  await summaryBulk.locator('.order-recent:focus').waitFor()
  await section('总览')
  const beforeSearch = await orderCalls()
  await button('寄送记录').click()
  await findMoment.fill('备用灯罩')
  assert.equal(await moments.count(), 1)
  assert.match(await moments.innerText(), /BL-02/)
  await findMoment.fill('test-01201')
  assert.equal(await orderCalls(), beforeSearch, '搜索客户动态复用当前客户单据')
  await findMoment.press('ArrowDown')
  await page.locator('.contact-journey button:focus').press('Enter')
  const batchSource = page.locator('.order-batch[data-source-batch]:focus')
  await batchSource.getByText('BL-02', { exact: true }).waitFor()
  await page.keyboard.press('ArrowUp')
  await page.locator('.order-batch:focus').getByText('BL-01', { exact: true }).waitFor()
  await page.keyboard.press('End')
  await batchSource.waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.batch-index button:focus').filter({ hasText: 'BL-02' }).waitFor()
  assert.ok(await button('下一条动态').isDisabled())
  await button('返回客户动态').click()
  assert.equal(await findMoment.inputValue(), 'test-01201')
  await page.locator('.contact-journey button:focus').filter({ hasText: 'BL-02' }).waitFor()
  await button('清除查找').click()
  assert.equal(await moments.count(), 3)
  await moments.first().click()
  await button('下一条动态').click()
  await batchSource.getByText('BL-01', { exact: true }).waitFor()
  await button('下一条动态').click()
  await batchSource.getByText('S-02', { exact: true }).waitFor()
  await button('上一条动态').click()
  await batchSource.getByText('BL-01', { exact: true }).waitFor()
  await button('定位来源批次').click()
  await batchSource.waitFor()
  await page.locator('.order-focus').getByText(/PO-26084/).waitFor()
  assert.equal(await page.locator('.order-card').count(), 1)
  await section('总览')
  await page.locator('.contact-journey button:focus').filter({ hasText: 'BL-01' }).waitFor()
  assert.equal(await button('寄送记录').getAttribute('aria-pressed'), 'true')
  await button('沟通跟进').click()
  await page.locator('.contact-journey button').first().click()
  await page.getByText('Please confirm the dispatch date', { exact: false }).waitFor()
  assert.equal(await page.locator('.followup-list li').count(), 5)
  assert.equal(await button('全部跟进记录').count(), 0)
  assert.equal(await page.locator('.followup-list [aria-pressed="true"]').innerText(), '确认首批 120 套交期')
  await page.locator('.followup-day').nth(2).waitFor()
  assert.equal(await page.locator('.followup-day').count(), 3)
  const timeline = page.locator('.followup-list')
  const reading = page.locator('.followup-detail:visible')
  const checkReader = async (single = false) => {
    const left = await page.locator('.followup-panel:visible').boundingBox()
    const right = await reading.boundingBox()
    if (single) {
      assert(right.y >= left.y + left.height && Math.abs(left.width - right.width) < 2)
      assert(left.height < 220)
    } else {
      assert(left.height <= right.height + 2 && Math.abs(left.y - right.y) < 2, JSON.stringify({left,right}))
      assert(Math.abs(left.width / (left.width + right.width) - .37) < .02)
    }
    assert.equal(await timeline.locator('.followup-content,.followup-edit').count(), 0)
    assert.equal(await reading.locator('.activity-reading h2').innerText(), await timeline.locator('[aria-pressed="true"]').innerText())
    console.log('Reader layout', left.width, right.width, left.height)
  }
  await checkReader()
  const firstEvent = timeline.locator('[data-preview]').first()
  assert.equal(await timeline.locator('[data-kind="linked"]').count(), 2)
  const sourceMail = page.locator('.activity-mail-origin:visible')
  const activityIndex = page.locator('.activity-mail-index:visible')
  await activityIndex.getByText('可查原信 2').waitFor()
  const originalMail = button('打开来信')
  await originalMail.click()
  await sourceMail.getByText('Theo Collins').waitFor()
  await page.locator('.mail-reading-panel h2').filter({ hasText: 'Packaging confirmation' }).waitFor()
  assert.equal(await sourceMail.getAttribute('data-changed'), 'false')
  const originToggle = sourceMail.getByRole('button', { name: '核对关联单据' })
  await originToggle.click()
  const originOrders = page.locator('.mail-origin-orders:visible')
  await originOrders.getByText('匹配 2 单 · 3 批').waitFor()
  const originReads = await orderCalls()
  await originOrders.getByRole('button', { name: /批量订单/ }).first().click()
  await originOrders.getByText('匹配 1 单 · 2 批').waitFor()
  const originSearch = originOrders.getByLabel('查找跟进关联单据')
  await originSearch.fill('test-01201')
  await originOrders.getByText('匹配 1 单 · 1 批').waitFor()
  assert.equal(await orderCalls(), originReads, '邮件中筛选批次复用已读取单据')
  await originSearch.press('Enter')
  await originOrders.locator('.mail-origin-batch:focus').getByText('BL-02').waitFor()
  await page.keyboard.press('ArrowUp')
  await originOrders.locator('.mail-origin-order:focus').waitFor()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await page.locator('.order-batch[data-source-batch]:focus').getByText('BL-02', { exact: true }).waitFor()
  await button('核对来源跟进').click()
  await page.locator('.order-link-column:visible').first().getByText(/来源 · 确认首批/).waitFor()
  await button('返回原邮件').click()
  await originOrders.locator('.mail-origin-batch:focus').waitFor()
  assert.equal(await originSearch.inputValue(), 'test-01201')
  await originSearch.press('Escape')
  assert.equal(await originSearch.inputValue(), '')
  await originOrders.getByText('匹配 1 单 · 2 批').waitFor()
  await page.keyboard.press('Escape')
  await sourceMail.locator('button:focus').waitFor()
  await button('返回沟通时间线').click()
  await reading.locator('.activity-mail-entry button:focus').waitFor()
  await activityIndex.getByText('下一封').click()
  await reading.getByText('首批交付安排').waitFor()
  await button('打开发件记录').click()
  await sourceMail.waitFor()
  await page.locator('.mail-reading-panel h2').filter({ hasText: '首批交付安排' }).waitFor()
  await originToggle.click()
  await page.locator('.mail-origin:visible').getByText('这条跟进尚未关联样品单或订单。').waitFor()
  await button('返回沟通时间线').click()
  await reading.locator('.activity-mail-entry button:focus').waitFor()
  await activityIndex.getByText('上一封').click()
  await reading.getByText('确认首批 120 套交期').waitFor()
  await firstEvent.press('Alt+ArrowDown')
  await timeline.locator('[data-preview]:focus').filter({ hasText: '核对包装' }).waitFor()
  await page.keyboard.press('Alt+ArrowUp')
  await timeline.locator('[data-preview]:focus').filter({ hasText: '确认首批' }).waitFor()
  await firstEvent.press('F6')
  await page.locator('.followup-detail:focus').waitFor()
  await button('下一条关联跟进').click()
  await reading.getByText('寄出第二批色板').waitFor()
  assert.ok(await button('下一条关联跟进').isDisabled())
  await page.keyboard.press('Alt+ArrowUp')
  await reading.getByText('外箱需要英文版标识。').waitFor()
  await button('上一条关联跟进').click()
  await page.keyboard.press('F6')
  await timeline.locator('[data-preview]:focus').filter({ hasText: '确认首批' }).waitFor()
  await firstEvent.press('ArrowDown')
  await timeline.locator('[data-preview]:focus').press('Enter')
  await page.locator('.followup-detail:focus').waitFor()
  await reading.getByText('外箱需要英文版标识。').waitFor()
  assert.equal(await reading.locator('.activity-order').count(), 0)
  await button('下一条').click()
  await reading.getByText('寄出第二批色板').waitFor()
  await button('查阅客户文件').click()
  const reference = page.getByLabel('搜索客户参考文件')
  await reference.fill('Invoice')
  await reading.locator('.activity-files li').filter({ hasText: 'Invoice' }).locator('summary').click()
  await reading.locator('.activity-order').first().click()
  await button('核对来源跟进').click()
  await page.locator('.order-link-column').first().getByText(/来源 · 寄出第二批色板/).waitFor()
  await button('返回原跟进').click()
  await reading.locator('.activity-order:focus').waitFor()
  assert.equal(await reference.inputValue(), 'Invoice')
  assert.equal(await reading.locator('details[open]').count(), 1)
  assert.equal(await reading.locator('.followup-jump').isVisible(), false)
  await reading.press('F6')
  await timeline.locator('[data-preview]:focus').filter({ hasText: '寄出第二批色板' }).waitFor()
  await firstEvent.click()
  await button('查看客户邮件往来 →').click()
  await page.locator('.customer-mail-subject').waitFor()
  await button('返回原跟进').click()
  await reading.locator('button:focus').waitFor()
  await choose('筛选记录来源', 'Agent')
  await page.getByRole('searchbox', { name: '搜索跟进' }).fill('展厅')
  await page.waitForFunction(() => window.testCalls.some(c => c.action === 'list_activities' &&
    c.contact_id === 'contact-0' && c.keyword === '展厅' && c.source === 'agent' && c.offset === 0))
  await page.locator('.followup-list .followup-meta[data-source="agent"]').waitFor()
  assert.equal(await page.locator('.followup-list li').count(), 1)
  const singleList = await page.locator('.followup-panel:visible').boundingBox()
  const singleReader = await reading.boundingBox()
  assert(singleReader.y >= singleList.y + singleList.height - 1 && singleList.height < 220)
  await button('清除筛选').click()
  await timeline.getByText('寄出第二批色板').click()
  await button('查看客户样品与订单 →').click()
  await page.locator('.order-lines').nth(1).waitFor()
  const bulk = page.locator('.order-card[data-kind="bulk"]')
  const initialOrderReads = await orderCalls()
  await page.getByRole('button', { name: /寄送清单 3/ }).click()
  const register = page.getByRole('region', { name: '客户寄送清单' })
  const shipmentSearch = register.getByLabel('查找寄送批次')
  const shipmentRows = register.locator('.shipment-list button')
  const shipmentDetail = register.getByRole('region', { name: '寄送批次核对' })
  await shipmentDetail.getByText('BL-02', { exact: true }).waitFor()
  assert.equal(await shipmentRows.count(), 3)
  await shipmentSearch.fill('备用灯罩')
  assert.equal(await shipmentRows.count(), 1, '型号必须登记在命中的批次里')
  await shipmentSearch.fill('test-0120')
  await register.getByRole('button', { name: /运输中 1/ }).click()
  assert.equal(await shipmentRows.count(), 1)
  await choose('选择同单对照批次', '1 · BL-01 · 已送达')
  assert.deepEqual(await shipmentDetail.locator('td').allTextContents(), ['480', '360', '120', '16', '16', '—'])
  await button('定位原批次').click()
  await bulk.locator('.order-batch[data-source-batch]:focus').getByText('BL-02', { exact: true }).waitFor()
  await button('回到清单').click()
  await register.locator('.shipment-list button:focus').getByText('BL-02', { exact: true }).waitFor()
  assert.equal(await shipmentSearch.inputValue(), 'test-0120')
  assert.equal(await shipmentDetail.locator('td').count(), 6)
  await button('清除寄送筛选').click()
  await shipmentSearch.press('Enter')
  await page.keyboard.press('End')
  await shipmentDetail.getByText('S-02', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  assert.ok(await shipmentSearch.evaluate(el => el === document.activeElement))
  await choose('寄送单据种类', '样品单')
  assert.equal(await shipmentRows.count(), 1)
  assert.equal(await shipmentDetail.getByRole('combobox').count(), 0)
  await shipmentSearch.fill('BL-02')
  await register.getByText('没有符合条件的寄送批次。').waitFor()
  await button('清除寄送筛选').click()
  await page.getByRole('button', { name: /单据明细 2/ }).click()
  assert.equal(await orderCalls(), initialOrderReads, '核对寄送与返回复用已有客户单据')

  const matrix = bulk.locator('.batch-comparison')
  await matrix.getByRole('button', { name: /型号与批次对照/ }).click()
  assert.deepEqual(await matrix.locator('td').allTextContents(), ['480', '120', '360', '16', '—', '16'])
  await matrix.getByLabel('对照表查找型号').fill('l-07 / 3000')
  await matrix.getByLabel('对照表查找批次').fill('TEST-01201')
  assert.deepEqual(await matrix.locator('td').allTextContents(), ['480', '360'])
  await matrix.getByRole('button', { name: /BL-02/ }).click()
  await bulk.locator('.order-batch:focus').getByText('BL-02').waitFor()
  const discardOrder = async () => {
    await page.locator('.order-editor').getByRole('button', { name: '取消' }).click()
    await page.locator('.leave-confirm[open]').getByRole('button', { name: '放弃并离开' }).click()
  }
  await bulk.getByRole('button', { name: '编辑', exact: true }).click()
  const form52 = page.locator('.order-editor')
  const editCell = key => form52.locator('[data-review="' + key + '"]')
  const orderWrites = () => page.evaluate(() => window.testCalls.filter(c =>
    c.action === 'orders' && ['save', 'save_batch'].includes(c.command.action)).length)
  const priorWrites = await orderWrites()
  assert.equal(await form52.locator('.entry-bound').count(), 2)
  await form52.getByText('11520 USD', { exact: true }).waitFor()
  await editCell('quantity-0').fill('0.0001')
  await editCell('price-0').fill('0.0001')
  await form52.getByText('0.00000001 USD', { exact: true }).waitFor()
  await editCell('total_override').fill('12500')
  await form52.getByText('12500 USD', { exact: true }).waitFor()
  await editCell('total_override').fill('')
  await editCell('price-0').fill('24.00')
  await editCell('quantity-0').press('Enter')
  await form52.locator('[data-review="quantity-1"]:focus').waitFor()
  await page.keyboard.press('Shift+Enter')
  await form52.locator('[data-review="quantity-0"]:focus').waitFor()
  await button('添加型号').click()
  await form52.locator('[data-review="model-2"]:focus').waitFor()
  await editCell('model-2').fill('L-08')
  await form52.locator('.entry-gap').click()
  await form52.locator('[data-review="quantity-2"]:focus').waitFor()
  await button('移除第 3 行').click()
  await editCell('paid_amount').fill('4800.00')
  await page.locator('[data-review="quantity-0"]').fill('500')
  await button('核对修改').click()
  const orderReview = page.getByRole('dialog', { name: '定位与核对单据字段' })
  await orderReview.getByText('3456.00').waitFor()
  assert.equal(await orderReview.locator('[data-modified=true]').count(), 2)
  await orderReview.getByLabel('查找字段或内容').fill('500')
  await page.keyboard.press('Enter')
  await page.locator('[data-review="quantity-0"]:focus').waitFor()
  await discardOrder()
  await bulk.locator('button[data-entry]:focus').waitFor()
  await bulk.getByRole('button', { name: '编辑批次' }).last().click()
  const batchFind = form52.getByLabel('查找本批型号')
  await batchFind.fill('L-07')
  await batchFind.press('Enter')
  await form52.locator('[data-review="qty-0"]:focus').waitFor()
  await button('下一个匹配型号').click()
  await form52.locator('[data-review="qty-1"]:focus').waitFor()
  await page.keyboard.press('Escape')
  assert.ok(await batchFind.evaluate(el => document.activeElement === el))
  await editCell('qty-0').fill('0')
  await button('保存批次').click()
  await form52.locator('[data-review="qty-0"][aria-invalid="true"]:focus').waitFor()
  assert.equal(await orderWrites(), priorWrites)
  await editCell('qty-0').fill('1.00001')
  assert.equal(await editCell('qty-0').getAttribute('aria-invalid'), 'true')
  await editCell('qty-0').fill('')
  await button('恢复第 1 行原数量').click()
  assert.equal(await editCell('qty-0').inputValue(), '360')
  assert.equal(await form52.locator('.edit-state').count(), 0)
  await editCell('qty-0').fill('300')
  await button('核对修改').click()
  const batchReview = page.getByRole('dialog', { name: '定位与核对批次字段' })
  await batchReview.getByText('360').waitFor()
  await batchReview.getByText('300', { exact: true }).click()
  await page.locator('[data-review="qty-0"]:focus').waitFor()
  await discardOrder()
  await bulk.locator('.order-batch').last().locator('button[data-entry]:focus').waitFor()
  await page.locator('.order-card[data-kind="sample"]').getByRole('button', { name: '编辑', exact: true }).click()
  await page.locator('[data-review=title]').press('Control+f')
  await orderReview.getByText('客户反馈').click()
  await page.locator('[data-review="feedback"]:focus').waitFor()
  await page.locator('.order-editor').getByRole('button', { name: '取消' }).click()
  await choose('按批次状态查找单据', '含运输中批次')
  assert.equal(await page.locator('.order-card').count(), 1)
  assert.equal(await page.locator('.order-batch').count(), 2)
  assert.equal(await page.locator('.order-batch[data-match="true"]').count(), 1)
  await page.locator('.batch-index button').nth(1).click()
  assert.equal(await page.locator('.order-batch[data-match="true"]:focus').count(), 1)
  const matchedBatch = page.locator('.order-batch[data-match="true"]')
  await matchedBatch.getByRole('button', { name: /核对单据文件/ }).click()
  const trace = page.locator('.order-mail-trace')
  await button('核对同名附件').click()
  await trace.getByText('SHA-256 相同').first().waitFor()
  await button('打开邮件 · 第 1 件').click()
  const mailItem = page.locator('.attachment-register [data-located="true"]:focus')
  await mailItem.waitFor()
  await button('返回单据核对').click()
  await trace.locator('.order-mail-open button:focus').waitFor()
  await trace.getByRole('button', { name: '来信附件' }).click()
  const traceReads = () => page.evaluate(() => window.testCalls.filter(c => c.action === 'file_workspace' &&
    c.exact_filename && c.keyword === 'Carton-L07.pdf' && c.contact_id === 'contact-0').map(c => c.direction))
  await trace.locator('[data-preview]').first().focus()
  const readsAtSelection = await traceReads()
  assert.deepEqual(readsAtSelection.slice(-2), ['outbound', 'inbox'])
  await page.keyboard.press('ArrowDown')
  await trace.locator('[data-preview][aria-pressed="true"]').getByText(/第 2 件/).waitFor()
  assert.equal(await trace.locator('.order-mail-list [data-check="unknown"]').count(), 2)
  assert.deepEqual(await traceReads(), readsAtSelection, '切换核对行不另取附件列表')
  await button('打开邮件 · 第 2 件').click()
  await mailItem.waitFor()
  assert.equal(await mailItem.evaluate(el => [...el.parentElement.children].indexOf(el)), 1)
  await button('返回单据核对').click()
  await trace.locator('.order-mail-open button:focus').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.order-file-actions button:focus').waitFor()
  await button('返回此批次').click()
  await page.locator('.order-batch[data-match="true"]:focus').waitFor()

  await button('单张查看').click()
  await button('返回筛选结果').click()
  await page.locator('.focus-order:focus').waitFor()
  assert.equal(await page.locator('.order-card').count(), 1)
  await page.locator('.order-scope button').filter({ hasText: '样品单' }).click()
  await page.getByText('没有符合筛选条件的单据。').waitFor()
  await button('清除筛选').click()
  await page.locator('.order-card[data-kind="sample"]').waitFor()
  assert.match(await bulk.locator('.order-terms').innerText(), /11520\.00 USD/)
  await page.locator('.order-card[data-kind="bulk"]').getByRole('button', { name: /关联记录与客户文件/ }).click()
  const linkedSearch = page.getByLabel('搜索单据跟进记录')
  await linkedSearch.fill('包装')
  await page.locator('.order-link-column li').filter({ hasText: '核对包装' }).getByText('查看跟进原文 →').click()
  await reading.getByText('外箱需要英文版标识。').waitFor()
  await button('返回单据关联区').click()
  await page.locator('.order-read-activity:focus').waitFor()
  assert.equal(await linkedSearch.inputValue(), '包装')
  await button('返回原跟进').click()
  await reading.locator('button:focus').filter({ hasText: '查看客户样品与订单' }).waitFor()
  assert.equal(await timeline.locator('[aria-pressed="true"]').innerText(), '寄出第二批色板')
  await section('邮件往来')
  await page.locator('.customer-mail-subject').waitFor()
  await button('下一页').click()
  await button('样品包装确认').click()
  await page.locator('.mail-reader').getByText('Isolated draft').waitFor()
  assert.ok(await page.evaluate(() => window.testCalls.some(c => c.action === 'get_draft' && c.id === 'older')))
  await page.locator('.mail-list-pane .mail-list-item[aria-pressed="true"]').filter({ hasText: '样品包装确认' }).waitFor()
  await button('核对任务来源').click()
  await page.getByText('本页多个同编号任务，请逐项核对').waitFor()
  assert.equal(await page.locator('.job-events').count(), 0)
  const taskRows = page.locator('.agent-run-grid tbody tr')
  await taskRows.nth(1).getByRole('button').click()
  await page.getByText('本页没有匹配的邮件明细。').waitFor()
  assert.equal(await page.locator('.job-events li[data-source]').count(), 0)
  await taskRows.first().getByRole('button').click()
  await button('定位原邮件').click()
  await page.locator('.job-events li[data-source] [data-link="draft"]:focus').waitFor()
  const agentSearch = page.getByRole('searchbox', { name: '查找本页执行记录' })
  await agentSearch.fill('首批')
  await button('定位原邮件').click()
  assert.equal(await agentSearch.inputValue(), '首批')
  await agentSearch.fill('色板')
  const sourceJob = page.locator('.job-events [data-job="job-1"]')
  await sourceJob.locator('summary').click()
  await sourceJob.locator('[data-link="draft"]').click()
  await page.getByLabel('任务与当前草稿').getByText('任务明细 job-1').waitFor()
  await button('返回执行明细').click()
  await sourceJob.locator('[data-link="draft"]:focus').waitFor()
  assert.equal(await agentSearch.inputValue(), '色板')
  assert.ok(await sourceJob.locator('details').evaluate(el => el.open))
  await page.getByLabel('发件记录来源').getByText('样品包装确认').waitFor()
  await sourceJob.locator('[data-link="contact"]').click()
  await page.locator('.contact-home-overview').waitFor()
  await button('返回 Agent 任务').click()
  await sourceJob.locator('[data-link="contact"]:focus').waitFor()
  assert.equal(await agentSearch.inputValue(), '色板')
  await button('返回原邮件').click()
  await page.locator('.mail-task-source button:focus').waitFor()
  await page.locator('.mail-list-pane .mail-list-item[aria-pressed="true"]').filter({ hasText: '样品包装确认' }).waitFor()
  await button('打开客户').click()
  await button('返回邮件阅读').click()
  await button('返回客户工作区').click()
  await page.locator('.customer-mail-subject:focus').waitFor()
  await button('样品包装确认').click()
  await button('编辑草稿').click()
  const body = page.locator('.mail-compose-form textarea').first()
  await body.fill('Unsent sample text')
  const delta = page.locator('.draft-delta')
  await delta.locator('summary').click()
  assert.deepEqual(await delta.locator('p').allTextContents(), ['Isolated draft', 'Unsent sample text'])
  await body.fill('Isolated draft')
  assert.equal(await delta.count(), 0)
  await body.fill('Unsent sample text')
  const composeFiles = page.locator('.compose-assets')
  const originalFiles = composeFiles.locator('.draft-attachment')
  const picker = composeFiles.locator('.draft-documents')
  await body.evaluate(el => { el.focus(); el.setSelectionRange(4, 8) })
  assert.equal(await page.locator('.mail-list-pane').isVisible(), false)
  await body.press('F6')
  await page.locator('.mail-list-pane [data-mail-row]:focus').waitFor()
  await button('展开写信').click()
  assert.equal(await page.locator('.mail-list-pane').isVisible(), false)
  await originalFiles.first().getByText('查同名').click()
  const documentSearch = picker.getByRole('searchbox', { name: '搜索客户文件' })
  await picker.getByText('已选 01 ↑').waitFor()
  assert.equal(await documentSearch.inputValue(), 'Carton-L07.pdf')
  assert.equal(await picker.locator('li').count(), 2)
  assert.equal(await page.evaluate(() => window.testCalls.some(c => ['prepare_draft_assets','customer_document_asset'].includes(c.action))), false)
  await documentSearch.press('Enter')
  await picker.locator('button:focus').getByText('已选 01 ↑').waitFor()
  await page.keyboard.press('ArrowDown')
  await picker.locator('button:focus').getByText('替换 01').waitFor()
  await page.keyboard.press('Enter')
  await originalFiles.first().getByText(/客户资料/).waitFor()
  assert.equal(await originalFiles.count(), 2)
  assert.match(await originalFiles.first().innerText(), /8888888888/)
  await picker.getByRole('button', { name: '另行添加' }).click()
  await originalFiles.nth(2).waitFor()
  assert.equal(await originalFiles.getByText('同名 · 校验值不同').count(), 2)
  await button('草稿预览').click()
  await page.locator('.compose-check .compose-file-index button').nth(2).click()
  await page.locator('.draft-attachment:focus').getByText(/0000000000/).waitFor()
  await body.press('Control+s')
  await page.locator('.mail-compose-form [role=alert]').filter({ hasText: '邮件内容已变化' }).waitFor()
  const attempted = await page.evaluate(() => window.testCalls.find(c => c.action === 'update_draft'))
  assert.deepEqual(attempted.asset_ids, ['asset-8', 'asset-6', 'asset-0'])
  assert.equal(attempted.expected_revision, 1)
  assert.equal(attempted.input.replace_attachments, true)
  assert.equal(attempted.input.body, 'Unsent sample text')
  assert.equal(attempted.input.recipient, 'theo@example.test')
  assert.equal(await originalFiles.count(), 3)
  assert.equal(await body.inputValue(), 'Unsent sample text')
  await button('恢复编辑前附件').click()
  assert.equal(await originalFiles.count(), 2)
  assert.match(await originalFiles.first().innerText(), /0000000000/)
  await button('添加本地附件').click()
  await composeFiles.getByText(/跳过重复项 1 件/).waitFor()
  assert.equal(await originalFiles.count(), 3)
  await button('恢复编辑前附件').click()
  await documentSearch.focus()
  await documentSearch.press('Escape')
  await picker.waitFor({ state: 'hidden' })
  await button('返回正文 ↑').click()
  await page.locator('.compose-editor textarea:focus').waitFor()
  assert.deepEqual(await body.evaluate(el => [el.selectionStart, el.selectionEnd]), [4, 8])
  assert.equal(await body.inputValue(), 'Unsent sample text')
  assert.equal(await page.evaluate(() => window.testCalls.some(c => ['request_approval','open_approval','set_asset_access','send_approved'].includes(c.action))), false)
  async function localCommand(label) {
    await page.keyboard.press('Control+Shift+k')
    const panel = page.locator('.command-center')
    await panel.locator('[cmdk-input]').fill(label)
    await panel.locator('[data-local=true] [cmdk-item][aria-selected=true]').filter({ hasText: label }).waitFor()
    await page.keyboard.press('Enter')
    await panel.waitFor({ state: 'hidden' })
  }
  await localCommand('草稿附件')
  await page.locator('.compose-assets:focus').waitFor()
  await localCommand('写信正文')
  await page.locator('.mail-compose-form textarea:focus').waitFor()
  await page.keyboard.press('Control+Shift+k')
  await page.locator('.command-center [cmdk-input]').fill('系统状态')
  await page.keyboard.press('Enter')
  await page.locator('.leave-confirm[open]').getByRole('button', { name: '继续编辑' }).click()
  assert.equal(await body.inputValue(), 'Unsent sample text')
  await button('展开正文').click()
  await page.locator('.compose-jumps').getByRole('button', { name: '对照阅读' }).click()
  const compareDraft = page.getByRole('dialog', { name: '邮件对照阅读' })
  await compareDraft.getByText('Unsent sample text').waitFor()
  await compareDraft.getByRole('button', { name: '继续写信' }).click()
  await page.locator('.compose-editor textarea:focus').waitFor()
  assert.equal(await body.inputValue(), 'Unsent sample text')
  await button('草稿预览').click()
  assert.equal(await page.locator('.compose-check p').innerText(), 'Unsent sample text')
  await button('正文').click()
  await body.press('Control+End')
  await button('查看原信').click()
  const quote = page.getByLabel('原信摘要', { exact: true })
  await quote.focus()
  await quote.press('Control+a')
  await button('引用选段').click()
  assert.equal(await body.inputValue(), 'Unsent sample text\n> Confirm 120 units.\n')
  await body.fill('Unsent sample text')
  await button('收起写信参考').click()
  await button('显示写信参考').click()
  assert.equal(await body.inputValue(), 'Unsent sample text')
  assert.match(await page.locator('.compose-reference').innerText(), /theo@example.test/)
  await page.locator('.theme-toggle').click()
  await page.setViewportSize({ width: 700, height: 600 })
  await page.locator('html[data-ftw-theme=dark] .compose-reference').waitFor()
  assert.ok(await page.locator('.mail-compose-form').evaluate(n => n.scrollWidth <= n.clientWidth + 1))
  await page.setViewportSize({ width: 1440, height: 900 })
  await button('Agent 任务').click()
  const leave = page.getByRole('dialog', { name: '放弃未保存的修改？' })
  await leave.getByText('邮件草稿', { exact: false }).waitFor()
  await leave.getByRole('button', { name: '继续编辑' }).click()
  assert.equal(await body.inputValue(), 'Unsent sample text')
  await button('Agent 任务').click()
  await leave.getByRole('button', { name: '放弃并离开' }).click()
  await page.getByText('有 1 条发送结果未知', { exact: false }).waitFor()
  await button('展开详情').click()
  await page.locator('.agent-run-grid[data-expanded] .ops-detail:focus').waitFor()
  assert.ok(await page.locator('.agent-run-grid .ops-table').isHidden())
  await page.keyboard.press('Alt+ArrowDown')
  await page.locator('.run-source').getByText('复制请求 ID').waitFor()
  await page.keyboard.press('Alt+ArrowUp')
  await page.locator('.job-events').waitFor()
  await page.keyboard.press('F6')
  await page.locator('.agent-run-grid [data-preview]:focus').waitFor()
  await page.keyboard.press('F6')
  await page.locator('.agent-run-grid .ops-detail:focus').waitFor()
  await page.locator('.job-tools').getByRole('button', { name: '处理中' }).click()
  await button('取消发送').click()
  await page.locator('dialog[open]').getByRole('button', { name: '确认', exact: true }).click()
  await page.locator('.job-receipt').getByText('已取消发送 · 修订 6').waitFor()
  await page.locator('.job-events > li').first().waitFor({ state: 'hidden' })
  await button('核对草稿').click()
  await page.locator('.job-context').getByText('取消发送时为修订 6 · 当前修订 7').waitFor()
  await page.locator('.job-context [role=status]').waitFor()
  assert.equal(await page.locator('.mail-list-pane').isVisible(), false)
  await page.locator('.job-context button').press('F6')
  await page.locator('.mail-list-pane:visible').waitFor()
  await button('展开阅读').click()
  await button('返回执行明细').click()
  await page.locator('.job-receipt button:focus').waitFor()
  assert.equal(await page.locator('.job-tools [aria-pressed="true"] span').innerText(), '0')
  assert.equal(await page.locator('.job-tools button').filter({ hasText: '处理中' }).getAttribute('aria-pressed'), 'true')
  await button('清除筛选并定位').click()
  await page.locator('.job-events [data-job="job-3"] [data-link="draft"]:focus').waitFor()
  assert.deepEqual(await page.evaluate(() => window.testCalls.filter(c => ['update_mail_job','send_approved','open_approval'].includes(c.action))),
    [{ action: 'update_mail_job', job_id: 'job-3', job_action: 'cancel', expected_revision: 0, expected_epoch: 'fixture-epoch' }])
  await page.locator('.job-tools').getByRole('button', { name: '需核对' }).click()
  const lookup = page.getByRole('searchbox', { name: '查找本页执行记录' })
  await button('定位首条需核对').click()
  await page.locator('.job-events [data-group="attention"] [data-link="draft"]:focus').waitFor()
  await button('下一条需核对').click()
  await page.locator('[data-job="job-2"] [data-link="draft"]:focus').waitFor()
  assert.ok(await button('下一条需核对').isDisabled())
  await page.keyboard.press('ArrowUp')
  await page.locator('[data-job="job-0"] [data-link="draft"]:focus').waitFor()
  assert.ok(await button('上一条需核对').isDisabled())
  await button('展开详情').click()
  await button('收起详情').waitFor()
  await lookup.fill('首批')
  await page.locator('.job-events').getByRole('button', { name: 'Theo Collins' }).click()
  await page.locator('.contact-home-overview').waitFor()
  await button('返回 Agent 任务').click()
  await lookup.waitFor()
  assert.equal(await lookup.inputValue(), '首批')
  await button('收起详情').click()
  assert.equal(await page.locator('.job-events > li').count(), 1)
  assert.equal(await page.locator('.job-tools [aria-pressed="true"] span').innerText(), '1')
  assert.equal(await page.locator('.job-tools button').filter({ hasText: '需核对' }).getAttribute('aria-pressed'), 'true')
  await page.locator('.agent-filters [data-state="recorded"]').click()
  await page.locator('.run-source').getByText('复制请求 ID').waitFor()
  assert.equal(await page.locator('.agent-run-grid tbody tr').count(), 1)
  await button('打开关联记录').click()
  await page.locator('.contact-home-overview').waitFor()
  await page.setViewportSize({ width: 1366, height: 768 })
  await button('返回 Agent 任务').click()
  await page.locator('.agent-filters [data-state="all"]').click()
  const requestSearch = page.getByLabel('查找 Agent 记录')
  await requestSearch.fill('review-draft')
  await page.getByLabel('处理说明').fill('需确认是否属于同一公司')
  await button('下一项').click()
  await leave.getByRole('button', { name: '继续编辑' }).click()
  assert.equal(await page.getByLabel('处理说明').inputValue(), '需确认是否属于同一公司')
  await button('查看 Agent 数据变更').click()
  await leave.getByRole('button', { name: '放弃并离开' }).click()
  await page.locator('.agent-change-detail .alert').waitFor()
  assert.equal(await button('采纳建议').isDisabled(), true)
  await button('在本页查找此编号').click()
  assert.equal(await page.locator('.agent-change-list tbody tr').count(), 3)
  await localCommand('查找 MCP 请求')
  await page.getByText('本页有多个同编号请求，请逐条核对').waitFor()
  assert.equal(await page.locator('.agent-run-grid .ops-detail').count(), 0)
  await page.getByText('编号一致 · 需核对对象').waitFor()
  await page.locator('.agent-run-grid tbody tr').filter({ hasText: '编号与客户一致' }).locator('button').click()
  await localCommand('客户变更历史')
  const revisions = page.locator('.contact-history')
  await revisions.locator('.revision-detail').getByText('展厅先试装 8 套暖白灯具').waitFor()
  const fields = page.getByLabel('查找本页变更')
  await fields.fill('英语')
  await revisions.locator('.revision-list button').first().press('Enter')
  await revisions.locator('.revision-detail:focus').waitFor()
  await button('自定义字段记录').click()
  await revisions.getByText('followup-26084').waitFor()
  assert.equal(await revisions.locator('.revision-field p').last().innerText(), '是')
  await button('内置字段').click()
  assert.equal(await fields.inputValue(), '英语')
  await button('返回 Agent 任务').click()
  await page.locator('.agent-run-grid [data-preview]:focus').waitFor()
  await button('返回字段核对').click()
  await page.locator('.agent-change-list [data-preview]:focus').waitFor()
  assert.equal(await page.getByLabel('查找本页字段变更').inputValue(), 'rfq-26084')
  assert.deepEqual(await page.evaluate(() => window.testCalls.filter(x =>
    ['resolve_agent_change', 'update_agent_run_review', 'update_mail_job', 'send_approved', 'open_approval'].includes(x.action))),
    [{ action: 'update_mail_job', job_id: 'job-3', job_action: 'cancel', expected_revision: 0, expected_epoch: 'fixture-epoch' }])
  await button('客户附件').click()
  const files = page.locator('.file-workspace')
  const search = files.getByLabel('搜索客户附件')
  await files.getByRole('button', { name: '客户资料', exact: true }).click()
  await search.fill('Carton')
  await button('关联样品与订单 ＋').click()
  const batchQuery = files.getByLabel('查找关联单据和寄送批次')
  await batchQuery.waitFor()
  const initialRequests = await orderCalls()
  assert.equal(await files.locator('.file-batch').count(), 3)
  await batchQuery.fill('备用灯罩')
  assert.equal(await files.locator('.file-batch').count(), 1, '仅显示登记该型号的批次')
  await files.locator('.file-shipment-line').filter({ hasText: '备用灯罩' }).getByText('× 16').waitFor()
  await choose('关联单据批次状态', '已送达')
  await files.getByText('关联单据中没有匹配的记录。').waitFor()
  await choose('关联单据批次状态', '运输中')
  await batchQuery.fill('test-01201')
  assert.equal(await files.locator('.file-batch').count(), 1)
  assert.equal(await orderCalls(), initialRequests, '文件侧栏筛选应复用已读取的客户单据')
  await batchQuery.press('Enter')
  await page.keyboard.press('ArrowDown')
  await files.locator('.file-batch:focus').getByText('BL-02', { exact: true }).waitFor()
  await page.keyboard.press('Enter')
  await page.locator('.order-batch[data-source-batch]:focus').getByText('BL-02', { exact: true }).waitFor()
  await page.locator('.order-batch[data-source-batch]').getByRole('button', { name: /核对单据文件/ }).click()
  await button('核对同名附件').click()
  await button('打开邮件 · 第 1 件').click()
  await mailItem.waitFor()
  await button('返回单据核对').click()
  await button('返回此批次').click()
  await page.locator('.order-batch[data-source-batch]:focus').waitFor()

  await button('核对来源文件').waitFor()
  await button('返回客户附件').click()
  await files.locator('.file-batch:focus').getByText('BL-02', { exact: true }).waitFor()
  assert.equal(await batchQuery.inputValue(), 'test-01201')
  await files.getByRole('combobox', { name: '关联单据批次状态' }).filter({ hasText: '运输中' }).waitFor()
  assert.equal(await search.inputValue(), 'Carton')
  await page.keyboard.press('Escape')
  assert.ok(await batchQuery.evaluate(el => document.activeElement === el))
  await batchQuery.fill('无匹配批次')
  await files.getByText('关联单据中没有匹配的记录。').waitFor()
  await files.locator('.file-orders').getByText('清除查找').click()
  await files.locator('.file-order').first().click()
  await button('核对来源文件').click()
  const docs = page.locator('.order-link-column').last()
  await docs.getByText('来源 · Carton-L07.pdf', { exact: false }).waitFor()
  await docs.getByRole('button', { name: '设为对照基准' }).click()
  await docs.getByText('下一项').click()
  await docs.locator('.file-evidence').getByText('SHA-256 不同').waitFor()
  await docs.getByRole('button', { name: '结束对照' }).click()
  await docs.getByText('PO-26084 Invoice.pdf', { exact: false }).waitFor()
  await docs.getByText('返回全部').click()
  await docs.getByLabel('搜索单据客户文件').fill('Invoice')
  await page.waitForFunction(() => document.querySelectorAll('.order-link-column:last-child li').length === 1 &&
    document.querySelector('.order-link-column:last-child li').textContent.includes('Invoice'))
  await docs.getByText('来源文件', { exact: true }).click()
  await docs.getByText('返回全部').click()
  assert.equal(await docs.getByLabel('搜索单据客户文件').inputValue(), 'Invoice')
  await button('返回客户附件').click()
  await files.locator('.file-order:focus').getByText(/PO-26084/).waitFor()
  assert.equal(await search.inputValue(), 'Carton')
  await button('按文件名查找往来').click()
  await files.locator('.file-reference').getByText('原文件', { exact: true }).waitFor()
  await files.getByRole('button', { name: '完整同名', pressed: true }).waitFor()
  assert.equal(await files.locator('[data-preview]').count(), 5)
  assert.equal(await files.locator('.file-verdict[data-check=different]').count(), 1)
  const pageChecks = files.getByRole('navigation', { name: '本页对照定位' })
  const fileReads = () => page.evaluate(() => window.testCalls.filter(c => c.action === 'file_workspace').length)
  const beforeChecks = await fileReads()
  await pageChecks.getByRole('button', { name: /校验值不同/ }).click()
  await files.locator('.file-reference').getByText('SHA-256 不同').waitFor()
  const unknown = pageChecks.getByRole('button', { name: /缺少校验值/ })
  await unknown.click()
  await files.locator('.file-heading').getByText(/第 1 件/).waitFor()
  await unknown.click()
  await files.locator('.file-heading').getByText(/第 2 件/).waitFor()
  assert.equal(await fileReads(), beforeChecks, '本页对照定位不重复读取附件')
  await files.getByRole('button', { name: '关键词', exact: true }).click()
  await files.getByText('old-Carton-L07.pdf', { exact: false }).first().waitFor()
  await files.getByRole('button', { name: '完整同名' }).click()
  await page.waitForFunction(() => document.querySelectorAll('.file-workspace [data-preview]').length === 5)
  await button('下一件文件').click()
  await files.locator('.file-reference').getByText(/缺少校验值/).waitFor()
  await button('下一件文件').click()
  await files.locator('.file-reference').getByText('SHA-256 相同').waitFor()
  await button('打开关联邮件').click()
  await page.locator('.attachment-register [data-located="true"]:focus').waitFor()
  await button('返回客户附件').click()
  await files.locator('.file-reference').getByText('SHA-256 相同').waitFor()
  await button('返回原文件').click()
  await files.locator('[data-preview]:focus').waitFor()
  assert.equal(await search.inputValue(), 'Carton')
  assert.equal(await files.locator('.account-settings-tabs [aria-pressed="true"]').innerText(), '客户资料')
  assert.equal(await files.locator('.file-order').count(), 2)
  assert.equal(await page.evaluate(() => window.testCalls.some(x => x.command?.action === 'set_link')), false)
  await button('客户管理').click()
  await button('公司管理').click()
  await button('进入公司档案').click()
  await page.locator('.company-record-tabs').getByText('相关文件').click()
  const related = page.locator('.company-related')
  const fileQuery = related.getByLabel('本页查找文件')
  await fileQuery.waitFor()
  assert.equal(await related.locator('.company-file-title').count(), 5, '来源不一致时仅保留客户文件入口')
  await choose('限定本页联系人', 'Theo Collins')
  await fileQuery.fill('carton')
  assert.equal(await related.locator('.company-file-title').count(), 3)
  const sourceTabs = related.getByRole('group', { name: '本页文件来源' })
  for (const [label, key] of [['客户资料', 'doc-0:document:0'], ['发件附件', 'older:outbound:0'], ['来信附件', 'inbox-source-row']]) {
    await sourceTabs.getByRole('button', { name: label + ' 1' }).click()
    await fileQuery.press('Enter')
    assert.equal(await related.locator('[data-company-record]:focus').getAttribute('data-company-record'), key)
    await page.keyboard.press('Enter')
    if (label === '客户资料') {
      await page.locator('.file-workspace').getByText('定位文件', { exact: true }).waitFor()
      await page.locator('.file-workspace [data-preview]').waitFor()
      assert.ok(await page.evaluate(() => window.testCalls.some(c =>
        c.action === 'file_workspace' && c.document_id === 'doc-0' && c.contact_id === 'contact-0')))
      await button('关联样品与订单 ＋').click()
      await files.locator('.file-batch').filter({ hasText: 'S-02' }).click()
      await page.locator('.order-card[data-kind="sample"] .order-batch[data-source-batch]:focus').waitFor()
      await button('返回客户附件').click()
      await files.locator('.file-batch:focus').filter({ hasText: 'S-02' }).waitFor()
    } else {
      const located = page.locator('.attachment-register [data-located="true"]:focus')
      await located.waitFor()
      assert.match(await located.innerText(), /Carton-L07/)
      const originalIndex = label === '来信附件' ? 1 : 0
      const rowIndex = row => [...row.parentElement.children].indexOf(row)
      assert.equal(await located.evaluate(rowIndex), originalIndex)
      const starts = await page.locator('.attachment-register .attachment-number').evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().left))
      assert.ok(Math.max(...starts) - Math.min(...starts) < 1, '标记不应改变附件编号的对齐')
      const context = page.getByRole('group', { name: '附件所属邮件' })
      await context.getByText('查看客户').click()
      await button('返回原邮件').click()
      await context.getByText('查看往来').click()
      const same = page.getByRole('button', { name: '本页同名来信 · 1' })
      await same.waitFor()
      const reads = () => page.evaluate(() => window.testCalls.filter(c => c.action === 'thread').length)
      const before = await reads()
      const query = page.getByLabel('查找本页会话内容')
      await query.fill('carton')
      await same.click()
      assert.equal(await query.inputValue(), 'carton')
      assert.equal(await page.locator('.thread-index button').count(), 1, '主题同名和文件名子串不能算同名附件')
      await button('定位第 3 件').click()
      assert.equal(await page.locator('.thread-layout .attachment-register li:focus').evaluate(rowIndex), 2)
      assert.equal(await reads(), before, '同名查找与定位不重新读取会话')
      await button(label === '来信附件' ? '返回来源附件 ↑' : '返回邮件详情').click()
      await located.waitFor()
      assert.equal(await located.evaluate(rowIndex), originalIndex)
    }
    assert.equal(await page.getByText(/Unexpected fixture request/).count(), 0)
    await button('返回公司工作区').click()
    await related.locator('[data-company-record]:focus').waitFor()
    assert.equal(await related.locator('[data-company-record]:focus').getAttribute('data-company-record'), key)
    assert.equal(await fileQuery.inputValue(), 'carton')
    assert.equal(await related.locator('.company-file-title').count(), 1)
  }
  await button('跟进记录').click()
  const findActivity = page.getByRole('searchbox', { name: '搜索跟进' })
  await choose('筛选记录来源', '系统')
  await findActivity.fill('确认首批')
  await page.locator('.followup-list [data-preview]').filter({ hasText: '确认首批' }).waitFor()
  await page.locator('.followup-layout[data-single="true"]').waitFor()
  await checkReader(true)
  await reading.locator('.activity-order').first().click()
  await button('返回跟进记录').click()
  assert.equal(await findActivity.inputValue(), '确认首批')
  await reading.getByText('确认首批 120 套交期').waitFor()
  await page.setViewportSize({width:700,height:650})
  await reading.locator('.followup-jump').waitFor()
  await reading.locator('.followup-jump').click()
  await timeline.locator('[data-preview]:focus').waitFor()
  await page.setViewportSize({width:1440,height:900})
  await page.waitForFunction(() => window.testCalls.some(c => c.action === 'list_activities' &&
    c.contact_id === null && c.keyword === '确认首批' && c.source === 'system'))
  await originalMail.click()
  await sourceMail.waitFor()
  await page.evaluate(() => { window.removeSource = true })
  await originToggle.click()
  await page.getByText('来源跟进或邮件关联已变化，请返回时间线重新核对。').waitFor()
  assert.equal(await originOrders.count(), 0)
  await button('返回沟通时间线').click()
  await page.getByText('暂无可核对的原信关联').waitFor()
  await page.locator('.activity-mail-change').waitFor()
  assert.equal(await originalMail.count(), 0)
  assert.equal(await findActivity.inputValue(), '确认首批')
  await page.getByRole('combobox', { name: '筛选记录来源' }).filter({ hasText: '系统' }).waitFor()
  assert.deepEqual(errors, [])
  console.log('NEO profile, timeline, orders, draft context and Agent checks passed')
}
module.exports = { scenario, checkWorkspace }
