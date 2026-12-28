// Run after the desktop build. All records and IPC responses are synthetic.
// FTW_PLAYWRIGHT_MODULE and FTW_BROWSER_EXECUTABLE may point to local installations.
const assert = require('node:assert/strict')
const { createServer } = require('node:http')
const { readFileSync } = require('node:fs')
const { readFile } = require('node:fs/promises')
const { resolve, extname, sep } = require('node:path')
const { chromium } = require(process.env.FTW_PLAYWRIGHT_MODULE || 'playwright')

const root = resolve(__dirname, '../apps/desktop/dist')
const desktopCsp = JSON.parse(readFileSync(resolve(__dirname, '../apps/desktop/src-tauri/tauri.conf.json'), 'utf8')).app.security.csp
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml' }
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://localhost')
    const route = url.pathname
    if (process.env.FTW_STRICT_CSP || url.searchParams.has('strict_csp')) response.setHeader('Content-Security-Policy', desktopCsp)
    const file = resolve(root, '.' + (route === '/' ? '/index.html' : route))
    if (!file.startsWith(root + sep)) return response.writeHead(404).end()
    response.setHeader('Content-Type', types[extname(file)] ?? 'application/octet-stream')
    response.end(await readFile(file))
  } catch { response.writeHead(404).end() }
})

async function fixture(page, testColors = false) {
  await page.addInitScript(testColors => {
    const outreach = { status: 'not_started', last_sent_at: null, last_reply_at: null, outreach_count: 0,
      recent_subject: null, thread_id: null, sync_outcome: null, sync_at: null, outreach_last_sent_at: null,
      outreach_last_reply_at: null, has_unclassified: false, has_unmatched_reply: false,
      outreach_sync_outcome: null, outreach_sync_at: null }
    const names = ['示例客户甲', '示例客户乙', '其他客户丙']
    const records = names.map((name, index) => ({
      id: 'contact-' + index, sample_order_count: 0, bulk_order_count: 0, mail_outreach: { ...outreach },
      record_revision: 1, data_epoch: 'fixture', effective_first_contact_at: null, effective_last_contact_at: null,
      latest_thread_reply_at: null, observed_first_contact_at: null, observed_last_contact_at: null,
      updated_at: 1700000000, archived_at: null, source: 'manual', is_priority: false,
      input: { display_name: name, company_name: '示例公司 ' + index, country_region: '英国', customer_type: '',
        customer_source: 'agent_research', customer_level: testColors ? ['重点客户', 'level-fixture-custom', 'level-fixture-old'][index] : '', stage: 'prospect', first_contact_channel: '', primary_language: '',
        main_need: '隔离测试采购需求', sample_status: '', bulk_order_status: '', first_contact_at: null,
        last_contact_at: null, website_url: '', alibaba_buyer_id: '', notes: '',
        methods: [{ id: 'method-' + index, kind: 'email', value: `fixture${index}@example.test`, label: '', is_primary: true, is_verified: false },
          { id: 'extra-email-' + index, kind: 'email', value: `other${index}@example.test`, label: '', is_primary: false, is_verified: false },
          ...['phone', 'whatsapp', 'linkedin'].map((kind, position) => ({ id: kind + index, kind, value: `${kind}-fixture-${position}`, label: '', is_primary: true, is_verified: false }))],
        interests: [{ id: 'interest-' + index, product_text: '测试产品', intent_quantity: 12, quantity_is_estimate: false, requirement: '' }] },
    }))
    const rows = records.map(record => ({
      id: record.id, display_name: record.input.display_name, company_name: record.input.company_name,
      country_region: record.input.country_region, stage: record.input.stage, customer_level: record.input.customer_level, customer_source: 'agent_research',
      customer_type: '', first_contact_channel: '', last_contact_at: null, sample_status: '', sample_order_count: 0,
      record_revision: 1, data_epoch: 'fixture', primary_interest: '测试产品', mail_outreach: { ...outreach },
      custom_values: [], email: record.input.methods[0].value, archived_at: null, source: 'manual', is_priority: false,
    }))
    const views = [
      { id: 'worklist', name: '客户工作清单', is_default: true, config: { query: { quick_view: 'worklist' }, layout: 'table' } },
      { id: 'all', name: '全部客户', is_default: false, config: { query: { quick_view: '' }, layout: 'table' } },
      { id: 'priority', name: '重点客户', is_default: false, config: { query: { quick_view: 'priority', keyword: '甲', sort: 'name' }, layout: 'table',
        columns: [{ field: 'name', label: '联系人（自定义）', width: 260, hidden: false }] } },
      { id: 'sample', name: '样品客户', is_default: false, config: { query: { quick_view: 'sample' }, layout: 'table' } },
      { id: 'mail_no_reply', name: '已发未见回复', is_default: false, config: { query: { filter: { type: 'rule', field: 'mail_status', operator: 'eq', value: 'sent_no_reply_seen' } } } },
      { id: 'mail_replied', name: '已回复', is_default: false, config: { query: { filter: { type: 'rule', field: 'mail_status', operator: 'eq', value: 'replied' } } } },
      { id: 'mail_bounced', name: '已退信', is_default: false, config: { query: { filter: { type: 'rule', field: 'mail_status', operator: 'eq', value: 'bounced' } } } },
      { id: 'custom-z', name: '自建视图乙', is_default: false, config: { query: { keyword: '乙' } } },
      { id: 'custom-a', name: '自建视图甲', is_default: false, config: { query: { keyword: '甲' } } },
      { id: 'custom-hidden', name: '隐藏的视图', is_default: false, hidden: true, config: {} },
      { id: 'custom-archived', name: '已归档的视图', is_default: false, archived: true, config: {} },
    ].map(view => ({ revision: 1, hidden: false, archived: false, ...view }))
    const counters = []
    let versions = { contacts: 0, mail: 0, activity: 0, orders: 0, crm_views: 0 }
    let extraActivity = false
    let colorFailures = 0
    let colorDelay = 0
    const levelState = { kind: 'customer_level_options', options: ['S', 'A', 'B', 'C', 'D'].map(code => ({ code, label: code, archived: false })), revision: 1, epoch: 'fixture' }
    if (testColors) levelState.options.push(
      { code: 'level-fixture-custom', label: 'E 级', archived: false },
      { code: 'level-fixture-old', label: '历史等级', archived: true },
    )
    if (testColors && !localStorage.getItem('fixture-status-colors')) localStorage.setItem('fixture-status-colors', JSON.stringify({
      'level.A': '#dbeafe', 'level.level-fixture-custom': '#fecaca', 'level.level-fixture-old': '#e9d5ff',
      'stage.prospect': '#fee2e2', 'sample.planned': '#bfdbfe', ...(testColors === 'strict' ? { 'level.S': '#e5484d' } : {}),
    }))
    const quotes = []
    window.fixture = {
      quoteChange() {
        const row = quotes[0]
        row.details = row.details.replace('3.10', '3.05')
        row.revision++
        versions = { ...versions, activity: versions.activity + 1 }
      },
      counters,
      failColorUpdates(count) { colorFailures = count },
      delayColorUpdates(milliseconds) { colorDelay = milliseconds },
      savedColors() { return JSON.parse(localStorage.getItem('fixture-status-colors') || '{}') },
      agentUpdate() { extraActivity = true; versions = { ...versions, contacts: versions.contacts + 1, activity: versions.activity + 1 } },
      archive(id) {
        const index = records.findIndex(record => record.id === id)
        records[index] = { ...records[index], archived_at: 1700000000 }
        versions = { ...versions, contacts: versions.contacts + 1 }
      },
      hideView(id) {
        const index = views.findIndex(view => view.id === id)
        views[index] = { ...views[index], hidden: true, revision: views[index].revision + 1 }
        versions = { ...versions, crm_views: versions.crm_views + 1 }
      },
    }
    window.__TAURI_INTERNALS__ = { invoke: async (channel, payload = {}) => {
      if (channel === 'core_changes') return { epoch: 'fixture', domains: versions }
      if (channel === 'check_for_update') return null
      const command = payload.command ?? {}
      const action = command.action
      counters.push({ channel, action, id: command.id, query: command.query, nested: command.command, key: command.key, color: command.color })
      if (action === 'company_directory' || action === 'company_directory_item') {
        const row = { anchor_id: 'contact-0', profile_id: null, name: 'Nordform Studio', regions: '英国', contacts: 3,
          contacted: 2, last_contact_at: 1797033600, favorite: false, sample_orders: 2, sample_active: 2, bulk_orders: 1, bulk_active: 1,
          recent_activity: null, recent_activity_at: null }
        return action === 'company_directory_item' ? { kind: action, row }
          : { kind: action, rows: [row], total: 1, has_more: false, stats: { all: 1, favorite: 0, sample: 1, bulk: 1 } }
      }
      if (channel === 'data_request' && action === 'search') return {
        kind: 'search', counts: { all: 1, customer: 1, mail: 0, file: 0, activity: 0 },
        rows: [{ category: 'customer', target: { record_type: 'customer', id: 'contact-0' },
          title: '示例客户甲', detail: '示例公司 0', preview: '示例', occurred_at: 1797033600 }],
      }
      if (action === 'get_status_colors') return { kind: 'status_colors', colors: window.fixture.savedColors() }
      if (action === 'update_status_color' || action === 'save_status_colors') {
        if (colorDelay) await new Promise(resolve => setTimeout(resolve, colorDelay))
        if (colorFailures > 0) { colorFailures--; throw Error('fixture_color_save_failed') }
        const colors = action === 'save_status_colors' ? { ...command.colors } : window.fixture.savedColors()
        if (action === 'update_status_color') {
          if (command.color === null) delete colors[command.key]
          else colors[command.key] = command.color
        }
        localStorage.setItem('fixture-status-colors', JSON.stringify(colors))
        return { kind: 'status_colors', colors }
      }
      if (action === 'orders') return { kind: 'orders', data: { kind: 'list', orders: [], unassigned_sample_activities: 0 } }
      if (action === 'list_views') return { kind: 'views', views: structuredClone(views) }
      if (action === 'customer_quality') return { kind: 'customer_quality', counts: [['duplicate', 1]], active_customers: 3,
        rows: [{ category: 'duplicate', contact_id: 'contact-0', other_id: 'contact-1', contact_name: names[0],
          other_name: names[1], detail: 'domain', draft_id: null }], has_more: false }
      if (action === 'list_contacts') {
        const query = command.query || {}
        const matching = rows.filter(row => (!query.keyword || row.display_name.includes(query.keyword)) &&
          (query.quick_view !== 'worklist' || row.id !== 'contact-2'))
        return { kind: 'contacts', rows: matching.slice(query.offset || 0, (query.offset || 0) + (query.page_size || 20)), has_more: false }
      }
      if (action === 'get_contact') return { kind: 'contact', record: records.find(record => record.id === command.id) }
      if (action === 'update_cells' && command.field === 'level') {
        for (const target of command.targets) {
          const index = records.findIndex(record => record.id === target.id)
          if (records[index].record_revision !== target.revision) throw Error('fixture_revision_conflict')
          records[index] = { ...records[index], record_revision: records[index].record_revision + 1,
            input: { ...records[index].input, customer_level: command.value } }
          rows[index] = { ...rows[index], record_revision: records[index].record_revision, customer_level: command.value }
        }
        versions = { ...versions, contacts: versions.contacts + 1 }
        return { kind: 'cells_updated', count: command.targets.length }
      }
      if (action === 'save_view') {
        const input = structuredClone(command.view)
        const index = views.findIndex(view => view.id === input.id)
        if (index < 0) {
          const id = 'created-' + views.length
          views.push({ ...input, id, revision: 1, archived: false })
          return { kind: 'saved', id }
        }
        if (input.expected_revision !== views[index].revision) throw Error('fixture_revision_conflict')
        const id = input.id
        views[index] = { ...views[index], ...input, id, revision: views[index].revision + 1 }
        return { kind: 'saved', id }
      }
      if (action === 'archive_view') {
        const index = views.findIndex(view => view.id === command.id)
        if (command.expected_revision !== views[index].revision) throw Error('fixture_revision_conflict')
        views[index] = { ...views[index], archived: command.archived, revision: views[index].revision + 1 }
        return { kind: 'saved', id: command.id }
      }
      if (action === 'development_overview') {
        const record = records.find(record => record.id === command.id)
        return { kind: 'development_overview', record: { id: record.id, record_revision: 1, data_epoch: 'fixture',
          display_name: record.input.display_name, company_name: record.input.company_name, country_region: '英国', stage: 'prospect',
          customer_level: '', email: record.input.methods[0].value, mail_outreach: { ...outreach },
          business_relationship: { confirmed: false, source: '' }, sample_status: '', main_need: record.input.main_need,
          main_need_truncated: false, product_interests: ['测试产品'], interests_has_more: false,
          activities: extraActivity ? [{ id: 'activity-agent', event_type: 'note', summary: 'Agent 新增的隔离跟进', occurred_at: 1700000000 }] : [],
          related_contacts: [], related_has_more: false } }
      }
      if (action === 'list_activities') return { kind: 'activities', rows: structuredClone(quotes.filter(q =>
        q.contact_id === command.contact_id && (!command.event_type || command.event_type === 'quote_record'))), has_more: false }
      if (['save_activity', 'update_activity'].includes(action) && command.input.followup_category === 'FTW:quote:v1') {
        const old = quotes.find(q => q.id === command.id)
        if (old && old.revision !== command.expected_revision) throw Error('conflict')
        const row = { ...command.input, contact_name: '示例客户乙', source: 'manual', revision: (old?.revision || 0) + 1,
          id: old?.id ?? 'quote-' + quotes.length }
        if (old) Object.assign(old, row)
        else quotes.unshift(row)
        return { kind: 'saved', id: row.id }
      }
      if (action === 'save_activity') { extraActivity = true; return { kind: 'saved', id: 'activity-saved' } }
      if (action === 'set_customer_priority') {
        for (const target of command.targets) {
          const index = records.findIndex(record => record.id === target.id)
          if (records[index].record_revision !== target.revision) throw Error('fixture_revision_conflict')
          records[index] = { ...records[index], is_priority: command.priority, record_revision: records[index].record_revision + 1 }
          rows[index] = { ...rows[index], is_priority: command.priority, record_revision: records[index].record_revision }
        }
        versions = { ...versions, contacts: versions.contacts + 1 }
        return { kind: 'cells_updated', count: command.targets.length }
      }
      if (action === 'customer_level_options') {
        if (command.command.operation === 'save') {
          if (command.command.expected_revision !== levelState.revision) throw Error('fixture_revision_conflict')
          levelState.options = command.command.options.map((item, index) => ({ ...item, code: item.code ?? 'level-fixture-' + index }))
          levelState.revision++
          versions = { ...versions, configuration: (versions.configuration ?? 0) + 1 }
        }
        return structuredClone(levelState)
      }
      if (action === 'state_catalog') return { kind: 'state_catalog', options: [
        { field: 'customer_source', code: 'agent_research', label: 'AI 寻客', aliases: [] },
        ...levelState.options.map(item => ({ field: 'customer_level', ...item, aliases: [item.label.toLowerCase(), ...(item.code === 'A' ? ['重点客户'] : [])] })),
        { field: 'sample_status', code: 'planned', label: '计划中', aliases: [], archived: false },
      ] }
      const fixtures = {
        list_fields: { kind: 'fields', fields: [] },
        customer_stats: { kind: 'customer_stats', active: 3, priority: rows.filter(row => row.is_priority).length, sample: 0, in_progress: 2, won: 0 },
        preview_contacts: { kind: 'contact_preview', total: 2, rows: [] },
        reply_updates: { kind: 'reply_updates', count: 0, cursor: 0 },
        accounts: { kind: 'accounts', rows: [] },
        agent_mail_settings: { kind: 'agent_mail_settings', policy: { mode: 'manual' }, automatic_available: false },
      }
      if (fixtures[action]) return fixtures[action]
      throw Error('Unexpected fixture request ' + channel + ' ' + action)
    } }
  }, testColors)
}

async function run() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  let browser
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.FTW_BROWSER_EXECUTABLE ? { executablePath: process.env.FTW_BROWSER_EXECUTABLE } : {}) })
    {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
      page.setDefaultTimeout(8000)
      await fixture(page)
      await page.goto('http://127.0.0.1:' + server.address().port + '/?strict_csp=1')
      await require('./neo-workspace-cases.cjs').checkWorkspace(page)
      await page.close()
    }
    {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
      page.setDefaultTimeout(8000)
      await fixture(page)
      await page.goto('http://127.0.0.1:' + server.address().port + '/?strict_csp=1')
      const quick = page.locator('.contact-drawer[open]')
      const grip = quick.getByRole('separator', { name: '调整客户详情宽度' })
      await grip.press('Home')
      assert.equal(await grip.getAttribute('aria-valuenow'), '340')
      await page.getByRole('button', { name: '收起快捷资料' }).click()
      await quick.waitFor({ state: 'hidden' })
      await page.getByRole('button', { name: '展开快捷资料' }).click()
      await quick.waitFor()
      await page.getByRole('button', { name: '工作清单范围' }).click()
      await page.getByText('工作清单显示重点客户', { exact: false }).waitFor()
      await page.keyboard.press('Escape')
      await page.locator('.theme-toggle').click()
      await page.reload()
      await page.locator('html[data-ftw-theme=dark] .contact-drawer[open]').waitFor()
      assert.equal(await grip.getAttribute('aria-valuenow'), '340')
      await page.locator('.workspace-search').click()
      await page.locator('[cmdk-input]').waitFor()
      await page.keyboard.press('Escape')
      await page.locator('.workspace-search:focus').waitFor()
      const commands = page.locator('.command-center')
      const commandInput = commands.locator('[cmdk-input]')
      const searchCalls = () => page.evaluate(() => window.fixture.counters.filter(item => item.action === 'search').length)
      const before = await searchCalls()
      await page.keyboard.press('Control+Shift+k')
      await commands.locator('[data-local=true]').getByText('打开客户主页').waitFor()
      await commands.locator('.command-groups').getByText('邮件中心').click()
      await commandInput.fill('邮件 失败')
      await commands.locator('[cmdk-item][aria-selected=true]').filter({ hasText: '发送失败' }).waitFor()
      await page.waitForTimeout(310)
      assert.equal(await searchCalls(), before, '只查操作不应触发业务检索')
      assert.equal(await commands.locator('[cmdk-item]').count(), 1)
      await page.keyboard.press('Escape')
      await page.keyboard.press('Control+k')
      await page.locator('[cmdk-input]').fill('示例')
      await page.keyboard.press('Control+2')
      await page.locator('.command-preview').getByText('示例公司 0').waitFor()
      await page.keyboard.press('F6')
      await commands.locator('.search-related button:focus').waitFor()
      await page.keyboard.press('F6')
      await commands.locator('[cmdk-input]:focus').waitFor()
      await page.locator('[cmdk-item][aria-selected=true]').filter({ hasText: '示例客户甲' }).waitFor()
      await page.keyboard.press('ArrowDown')
      await page.locator('[cmdk-item][aria-selected=true]').filter({ hasText: '完整搜索' }).waitFor()
      await page.keyboard.press('ArrowUp')
      await page.keyboard.press('Enter')
      await page.locator('.customer-profile-heading').filter({ hasText: '示例客户甲' }).waitFor()
      const identity = page.locator('.customer-profile-heading .customer-identity')
      assert.equal(await identity.locator('.stage-tag').count(), 1)
      assert.equal(await identity.getByRole('button', { name: /客户优先级|^P[0-4]\s*·/ }).count(), 0)
      await page.keyboard.press('Control+k')
      await commandInput.waitFor()
      await page.keyboard.press('Control+6')
      await commandInput.fill('采购需求')
      await page.keyboard.press('Enter')
      await page.locator('.detail-sections button[aria-pressed=true]:focus').filter({ hasText: '采购需求' }).waitFor()
      await page.getByRole('button', { name: '返回搜索结果' }).click()
      await page.locator('.global-search-results button[aria-pressed="true"]:focus').waitFor()
      assert.match(await page.locator('.global-search-tabs button[aria-pressed="true"]').innerText(), /客户/)
      await page.keyboard.press('Escape')
      await page.locator('.global-search-form input:focus').waitFor()
      await page.keyboard.press('Control+k')
      await commandInput.waitFor()
      assert.equal(await commands.locator('[data-local=true]').count(), 0, '离开档案应移除客户专属命令')
      await commandInput.fill('示例')
      await commands.locator('.command-preview h3').waitFor()
      await page.keyboard.press('Control+Enter')
      await page.locator('.global-search-results button[aria-pressed=true]:focus').waitFor()
      await page.keyboard.press('Control+k')
      await commandInput.fill('示例')
      await commands.locator('.search-related').getByText('跟进记录').click()
      await page.locator('.detail-sections button[aria-pressed=true]').filter({ hasText: '跟进记录' }).waitFor()
      await page.close()
      console.log('NEO command, focus, theme and quick panel checks passed')
    }
    {
      const page = await browser.newPage({ viewport: { width: 1500, height: 900 } })
      page.setDefaultTimeout(10000)
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      await fixture(page, 'strict')
      await page.goto('http://127.0.0.1:' + server.address().port + '/?strict_csp=1')
      const row = page.locator('.customer-grid tbody tr').filter({ hasText: '示例客户甲' })
      const grade = row.locator('td[data-field="level"] .customer-status')
      await grade.waitFor()
      const { levelColorPair } = await import('../apps/desktop/src/ui/colors.ts')
      const rgb = hex => 'rgb(' + [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16)).join(', ') + ')'
      const style = locator => locator.evaluate(element => ({ text: getComputedStyle(element).color, background: getComputedStyle(element).backgroundColor }))
      const expectedStyle = value => { const pair = levelColorPair(value); return { text: rgb(pair.text), background: rgb(pair.background) } }
      assert.deepEqual(await style(grade), expectedStyle('#dbeafe'), '旧 A 等级别名在生产 CSP 下应保持颜色')
      const gradeButton = row.locator('td[data-field="level"] .grid-cell-button')
      const stageButton = row.locator('td[data-field="stage"] .grid-cell-button')
      const measure = button => button.evaluate(node => {
        const box = node.getBoundingClientRect()
        const cell = node.parentElement.getBoundingClientRect()
        const text = document.createRange()
        text.selectNodeContents(node.querySelector('.customer-status'))
        const glyph = text.getBoundingClientRect()
        const center = rect => rect.left + rect.width / 2
        return { width: box.width, offset: Math.abs(center(box) - center(glyph)), placement: Math.abs(center(cell) - center(box)) }
      })
      for (const control of [gradeButton, stageButton]) {
        const { offset, placement } = await measure(control)
        assert.ok(offset <= 1 && placement <= 1, '文字、按钮与表格列的中心应一致')
      }
      assert.ok((await measure(gradeButton)).width <= 60, '单字母等级按钮保持紧凑')
      assert.deepEqual(await style(gradeButton), await style(grade), '等级底色覆盖整块表格按钮')
      assert.equal((await style(stageButton)).background, rgb('#fee2e2'), '客户阶段按钮使用独立配色')
      assert.notEqual(expectedStyle('#e5484d').background, expectedStyle('#fee2e2').background)
      const custom = page.locator('.customer-grid tbody tr').filter({ hasText: '示例客户乙' }).locator('.customer-status[data-value="level-fixture-custom"]')
      assert.deepEqual(await style(custom), expectedStyle('#fecaca'), '自定义等级在生产 CSP 下应保持颜色')
      await grade.click()
      const editor = page.locator('.cell-editor[popover]')
      await editor.getByRole('combobox').click()
      const choice = page.locator('.ftw-select-popup [role="option"]').filter({ hasText: /^S$/ }).locator('.customer-status')
      await choice.waitFor()
      assert.deepEqual(await style(choice), expectedStyle('#e5484d'), '生产 CSP 下，等级下拉的 S 应显示保存的红色')
      assert.deepEqual(await style(choice.locator('xpath=ancestor::*[@role="option"]')), expectedStyle('#e5484d'))
      await choice.click()
      assert.deepEqual(await style(editor.getByRole('combobox')), expectedStyle('#e5484d'), '更改后整个选择框应即时变色')
      await editor.getByRole('button', { name: '保存', exact: true }).click()
      await row.locator('.customer-status[data-status="level"][data-value="S"]').waitFor()
      assert.deepEqual(await style(grade), expectedStyle('#e5484d'), '修改等级为 S 后，客户列表应显示红色')
      await page.getByRole('button', { name: '示例客户甲', exact: true }).click()
      const header = page.locator('.customer-profile-heading .customer-status[data-status="level"]')
      const overview = page.locator('.contact-home-overview')
      await overview.waitFor()
      assert.deepEqual(await style(header), await style(grade), '客户详情标题应显示同一 S 级颜色')
      assert.equal(await overview.locator('.customer-status[data-status="level"]').count(), 0, '总览不重复展示标题区的客户等级')
      await page.getByRole('button', { name: '编辑资料', exact: true }).first().click()
      const fullEditor = page.getByRole('dialog', { name: '编辑客户' })
      await fullEditor.waitFor()
      await page.keyboard.press('Control+k')
      assert.equal(await page.locator('[cmdk-input]').count(), 0, '编辑时不叠加命令面板')
      const levelControl = fullEditor.locator('.field').filter({ hasText: '客户等级' }).getByRole('combobox')
      assert.deepEqual(await style(levelControl.locator('.customer-status')), expectedStyle('#e5484d'), '客户资料编辑应显示同一 S 级颜色')
      assert.deepEqual(await style(levelControl), expectedStyle('#e5484d'), '完整编辑器的等级按钮应与快捷编辑一致')
      await levelControl.click()
      assert.deepEqual(await style(fullEditor.locator('.ftw-select-popup .customer-status[data-value="S"]')), expectedStyle('#e5484d'), '编辑资料的下拉选项应显示同一 S 级颜色')
      await fullEditor.locator('.ftw-select-popup .customer-status[data-value="S"]').click()
      await fullEditor.getByRole('button', { name: '取消', exact: true }).click()
      await page.getByRole('button', { name: '返回客户列表' }).click()
      await page.getByRole('button', { name: '状态颜色', exact: true }).click()
      const panel = page.getByRole('dialog', { name: '状态颜色', exact: true })
      const item = code => panel.locator(`.status-color-items .customer-status[data-value="${code}"]`)
      for (const [code, value] of Object.entries({ S: '#e5484d', A: '#dbeafe', B: 'blue', C: 'gray', D: 'gray', 'level-fixture-custom': '#fecaca', 'level-fixture-old': '#e9d5ff' })) {
        const tag = panel.locator(`.status-color-items .customer-status[data-status="level"][data-value="${code}"]`)
        assert.deepEqual(await style(tag), expectedStyle(value), `${code} 等级在生产 CSP 下应使用正确颜色`)
      }
      await panel.getByRole('group', { name: '状态项目' }).getByRole('button', { name: 'S', exact: true }).click()
      const blue = panel.getByRole('button', { name: '蓝 · 鲜明', exact: true })
      const blueHex = await blue.evaluate(element => '#' + element.style.backgroundColor.match(/\d+/g).map(v => Number(v).toString(16).padStart(2, '0')).join(''))
      await blue.click()
      await page.waitForFunction(value => window.fixture.savedColors()['level.S'] === value, blueHex)
      assert.deepEqual(await style(grade), expectedStyle(blueHex), '生产 CSP 下重新选色应立即更新客户列表')
      assert.deepEqual(await style(gradeButton), expectedStyle(blueHex))
      assert.deepEqual(await style(item('S').locator('..')), expectedStyle(blueHex))
      assert.equal((await style(stageButton)).background, rgb('#fee2e2'))
      await panel.getByRole('button', { name: '关闭', exact: true }).click()
      await page.reload()
      await page.getByRole('button', { name: '状态颜色', exact: true }).click()
      await page.getByRole('dialog', { name: '状态颜色', exact: true }).locator('.status-color-items .customer-status[data-value="S"]').waitFor()
      assert.deepEqual(await style(item('S')), expectedStyle(blueHex), '生产 CSP 下重新打开后应恢复保存的 S 级颜色')
      assert.deepEqual(errors, [])
      await page.close()
      console.log('Strict desktop CSP: saved S grade color and switching grades passed')
    }
    if (process.env.FTW_STATUS_CSP_ONLY) return
    if (!process.env.FTW_STATUS_COLOR_ONLY) {
    for (const viewport of [{ width: 1920, height: 1040 }, { width: 1366, height: 768 }, { width: 920, height: 690 }, { width: 700, height: 600 }]) {
      const page = await browser.newPage({ viewport })
      page.setDefaultTimeout(10000)
      const errors = []
      page.on('pageerror', error => { errors.push(error.message); console.error('Browser error:', error.message) })
      await fixture(page)
      await page.goto('http://127.0.0.1:' + server.address().port)
      await page.locator('.customer-data').waitFor()
      await page.getByRole('button', { name: '示例客户甲', exact: true }).waitFor()
      await page.getByRole('button', { name: '属性与列设置' }).click()
      await page.getByRole('button', { name: '恢复默认列布局' }).waitFor()
      await page.keyboard.press('Escape')
      const findCell = page.getByRole('searchbox', { name: '查找本页单元格' })
      const gridBody = page.locator('.customer-grid')
      await page.keyboard.press('Control+g')
      await findCell.fill('示例')
      await page.locator('.grid-find-steps [role=status]').getByText('1 / 2').waitFor()
      await findCell.press('Enter')
      await gridBody.locator('[data-customer-id="contact-1"] [data-match=current]').waitFor()
      await findCell.press('Shift+Enter')
      await gridBody.locator('[data-customer-id="contact-0"] [data-match=current]').waitFor()
      await findCell.fill('英国')
      await findCell.press('Control+Enter')
      await gridBody.locator('td[data-field=country] [data-grid-value]:focus').waitFor()
      await page.keyboard.press('Control+End')
      await gridBody.locator('tr:last-child td[data-field] [data-grid-value]:focus').waitFor()
      await page.keyboard.press('Control+Home')
      await gridBody.locator('tbody tr:first-child .customer-name:focus').waitFor()
      await page.keyboard.press('PageDown')
      await gridBody.locator('tbody tr:last-child .customer-name:focus').waitFor()
      await page.keyboard.press('PageUp')
      await gridBody.locator('tbody tr:first-child .customer-name:focus').waitFor()
      if (viewport.width <= 800 || viewport.height <= 680) {
        await page.getByRole('button', { name: '展开工具栏' }).click()
      } else {
        await page.getByRole('button', { name: '专注表格' }).click()
        await page.getByRole('button', { name: '展开工具栏' }).click()
      }
      await page.keyboard.press('Control+f')
      await page.locator('.customer-search input:focus').waitFor()
      assert.equal(await page.getByLabel('搜索客户', { exact: true }).inputValue(), '')
      await gridBody.locator('tbody tr:first-child .customer-name').focus()
      const quick = page.locator('.contact-drawer')
      if (viewport.width >= 1440) {
        await quick.locator('h2').filter({ hasText: '示例客户甲' }).waitFor()
        assert.equal(await quick.evaluate(element => element.matches(':modal')), false, '宽屏工作清单应并排显示')
        if (process.env.FTW_CUSTOMER_TEST_SCREENSHOTS) { await page.waitForTimeout(250); await page.screenshot({ path: resolve(process.env.FTW_CUSTOMER_TEST_SCREENSHOTS, 'worklist.png') }) }
        const fetched = await page.evaluate(() => window.fixture.counters.filter(item => item.action === 'get_contact').map(item => item.id))
        assert.deepEqual([...new Set(fetched)], ['contact-0'], '列表只应读取当前选中客户的详情')
        const grip = quick.getByRole('separator', { name: '调整客户详情宽度' })
        const previousWidth = Number(await grip.getAttribute('aria-valuenow'))
        await grip.focus()
        await page.keyboard.press('ArrowLeft')
        assert.equal(Number(await grip.getAttribute('aria-valuenow')), previousWidth + 16, '键盘应能调整快捷区宽度')
        assert.equal(Number(await page.evaluate(() => localStorage.getItem('ftw-customer-quick-width'))), previousWidth + 16, '快捷区宽度应保留')
        await quick.getByRole('button', { name: '下一位客户' }).click()
        await quick.locator('h2').filter({ hasText: '示例客户乙' }).waitFor()
        await quick.getByRole('button', { name: '上一位客户' }).click()
        await quick.locator('h2').filter({ hasText: '示例客户甲' }).waitFor()
        await quick.getByRole('button', { name: '新增跟进' }).click()
        const followup = page.getByRole('dialog', { name: '新增客户跟进' })
        await followup.getByLabel('摘要（必填）').fill('尚未保存的隔离跟进')
        await page.evaluate(() => window.fixture.agentUpdate())
        await page.waitForTimeout(2300)
        assert.equal(await followup.getByLabel('摘要（必填）').inputValue(), '尚未保存的隔离跟进', '后台刷新不可丢失编辑内容')
        await followup.getByRole('button', { name: '保存跟进' }).click()
        await followup.waitFor({ state: 'hidden' })
        assert.ok(await page.evaluate(() => window.fixture.counters.some(item => item.action === 'save_activity')), '快捷新增跟进应提交 Core')
        await page.setViewportSize({ width: 920, height: 690 })
        await page.waitForFunction(() => document.querySelector('.contact-drawer')?.matches(':modal'))
        await quick.locator('h2').filter({ hasText: '示例客户甲' }).waitFor()
        await page.setViewportSize(viewport)
        await page.waitForFunction(() => { const dialog = document.querySelector('.contact-drawer'); return dialog?.open && !dialog.matches(':modal') })
        await quick.locator('h2').filter({ hasText: '示例客户甲' }).waitFor()
        await quick.getByRole('button', { name: '编辑资料' }).click()
        const editor = page.getByRole('dialog', { name: '编辑客户' })
        const nameInput = editor.getByPlaceholder('联系人姓名，也可先填写公司称呼')
        await nameInput.fill('尚未保存的客户称呼')
        await editor.getByRole('button', { name: '添加电话' }).click()
        await editor.getByRole('button', { name: '展开全部' }).click()
        await editor.getByRole('button', { name: '添加产品' }).click()
        await editor.getByRole('button', { name: '收起选填分区' }).click()
        await editor.getByRole('button', { name: '核对修改' }).click()
        const review = page.getByRole('dialog', { name: '定位与核对客户字段' })
        await review.getByText('尚未保存的客户称呼', { exact: true }).last().waitFor()
        assert.equal(await review.locator('[data-change="新增"]').count(), 2)
        await review.getByRole('searchbox').fill('型号待填写')
        await review.getByRole('searchbox').press('Enter')
        await editor.locator('[data-editor-group=interests] input[data-required-field]:focus').waitFor()
        await page.keyboard.press('Control+f')
        await review.getByRole('searchbox').fill('主要需求')
        await review.getByRole('searchbox').press('ArrowDown')
        await review.locator('.contact-review-list button:focus').press('Enter')
        await editor.locator('.edit-main_need textarea:focus').waitFor()
        await page.keyboard.press('Control+f')
        await review.waitFor()
        await page.keyboard.press('Escape')
        await review.waitFor({ state: 'hidden' })
        assert.equal(await nameInput.inputValue(), '尚未保存的客户称呼')
        await editor.getByRole('button', { name: '收起选填分区' }).click()
        await editor.locator('.editor-gaps button').filter({ hasText: '产品型号或品类' }).click()
        assert.ok(await editor.locator('[data-editor-group="interests"] input[data-required-field]').last()
          .evaluate(input => input === document.activeElement), '定位应展开并聚焦产品空行')
        await page.keyboard.press('Control+k')
        assert.equal(await nameInput.inputValue(), '尚未保存的客户称呼', '全局搜索快捷键不可丢失编辑中的资料')
        await editor.getByRole('button', { name: '取消' }).click()
        const discard = page.getByRole('dialog', { name: '放弃客户编辑' })
        await discard.getByRole('button', { name: '继续编辑' }).click()
        assert.equal(await nameInput.inputValue(), '尚未保存的客户称呼', '选择继续编辑应保留未保存资料')
        await editor.getByRole('button', { name: '取消' }).click()
        await discard.getByRole('button', { name: '放弃修改' }).click()
        await editor.waitFor({ state: 'hidden' })
      } else {
        assert.equal(await quick.evaluate(element => element.open), false, '窄屏不自动遮挡客户表格')
        await page.getByRole('button', { name: '快速查看 示例客户甲' }).click()
        await quick.locator('h2').filter({ hasText: '示例客户甲' }).waitFor()
        assert.equal(await quick.evaluate(element => element.matches(':modal')), true, '窄屏快捷查看应使用弹层')
        await quick.getByRole('button', { name: '关闭快捷查看' }).click()
      }

      const search = page.getByPlaceholder('搜索姓名、公司、邮箱或产品')
      await search.fill('示例')
      await page.getByRole('button', { name: '示例客户乙', exact: true }).waitFor()
      await page.getByRole('button', { name: '示例客户乙', exact: true }).click()
      await page.locator('.contact-home-overview').waitFor()
      assert.match(await page.locator('.contact-home-overview').innerText(), /AI 寻客/, '客户来源应使用用户可读标签')
      if (viewport.width >= 1440 && process.env.FTW_CUSTOMER_TEST_SCREENSHOTS) await page.screenshot({ path: resolve(process.env.FTW_CUSTOMER_TEST_SCREENSHOTS, 'customer-home.png') })
      assert.match(await page.locator('.contact-home-overview').innerText(), /隔离测试采购需求/)
      const channels = page.locator('.contact-home-methods')
      for (const value of ['phone-fixture-0', 'whatsapp-fixture-1', 'linkedin-fixture-2']) assert.match(await channels.innerText(), new RegExp(value))
      assert.equal(await channels.locator('li').count(), 4, '总览优先显示各渠道而非多个同类邮箱')
      for (const label of ['查看客户资料 →', '查看采购需求 →', '查看跟进记录 →', '查看联系方式 →', '查看样品与订单 →']) {
        assert.equal(await page.getByRole('button', { name: label, exact: true }).count(), 1, '入口应说明目的地')
      }
      const section = name => page.locator('.detail-sections').getByRole('button', { name, exact: true }).click()
      await section('报价记录')
      const panel = page.locator('.quote-records')
      const quoteButton = name => panel.getByRole('button', { name, exact: true }).first().click()
      await quoteButton('新增报价')
      await panel.getByLabel('第1行型号').fill('AX-120')
      await panel.getByLabel('第1行数量').fill('500')
      await panel.getByLabel('第1行单价').fill('3.20')
      await panel.getByLabel('第1行单价').press('Enter')
      await panel.getByLabel('第2行型号').fill('AX-150')
      await panel.getByLabel('贸易条款').fill('FOB')
      await panel.getByLabel('运费').fill('120')
      await quoteButton('保存报价')
      await panel.getByText('AX-150').waitFor()
      await quoteButton('另报新价')
      await panel.getByLabel('第1行单价').fill('3.10')
      await quoteButton('保存报价')
      await panel.getByText('3.10').waitFor()
      assert.equal(await panel.locator('.quote-entry').count(), 2)
      await page.evaluate(() => window.fixture.quoteChange())
      await panel.getByText('3.05').waitFor({ timeout: 8000 })
      assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      if (process.env.FTW_CUSTOMER_TEST_SCREENSHOTS) await panel.screenshot({ path: resolve(process.env.FTW_CUSTOMER_TEST_SCREENSHOTS, 'quotes-' + viewport.width + '.png') })
      await section('跟进记录')
      await page.getByRole('button', { name: '编辑报价' }).first().click()
      await page.locator('.quote-editor').getByLabel('第1行数量').fill('600')
      await page.getByRole('button', { name: '保存修改' }).click()
      await page.locator('.quote-editor').waitFor({ state: 'hidden' })
      await section('报价记录')
      await panel.getByText('600').waitFor()
      assert.equal(await panel.locator('.quote-entry').count(), 2)
      await section('总览')
      await page.getByRole('button', { name: '查看联系方式 →', exact: true }).click()
      assert.match(await page.locator('.workspace').innerText(), /linkedin-fixture-2/)
      await page.getByRole('button', { name: '总览', exact: true }).click()
      await page.getByRole('button', { name: '基本资料', exact: true }).click()
      await page.getByRole('button', { name: '联系渠道', exact: true }).click()
      assert.match(await page.locator('.workspace').innerText(), /fixture1@example\.test/)
      await page.getByRole('button', { name: '总览', exact: true }).click()
      await page.evaluate(() => window.fixture.agentUpdate())
      await page.locator('.contact-home-overview').getByText('Agent 新增的隔离跟进').waitFor({ timeout: 8000 })
      await page.getByRole('button', { name: '返回客户列表' }).click()
      assert.equal(await search.inputValue(), '示例', '返回应保留搜索条件')
      if (viewport.width >= 1440) await quick.locator('h2').filter({ hasText: '示例客户乙' }).waitFor()
      await page.getByRole('button', { name: /选择客户视图/ }).click()
      const menu = page.getByRole('dialog', { name: '保存的客户视图' })
      const menuBounds = await menu.boundingBox()
      assert.ok(menuBounds.x >= 0 && menuBounds.x + menuBounds.width <= viewport.width, '视图菜单应留在窗口内')
      await menu.getByRole('button', { name: '全部客户', exact: true }).click()
      await page.getByRole('button', { name: '其他客户丙', exact: true }).waitFor()
      assert.equal(await quick.evaluate(element => element.open), false, '全部客户默认应保留完整表格')
      await page.getByRole('button', { name: '快速查看 其他客户丙' }).click()
      await quick.locator('h2').filter({ hasText: '其他客户丙' }).waitFor()
      await page.evaluate(() => window.fixture.archive('contact-2'))
      await quick.getByText('已归档').waitFor({ timeout: 8000 })
      assert.equal(await quick.getByRole('button', { name: '写邮件' }).count(), 0, '归档客户不能从快捷区发邮件')
      assert.equal(await quick.getByRole('button', { name: '新增跟进' }).count(), 0, '归档客户不能新增跟进')
      await quick.getByRole('button', { name: '关闭快捷查看' }).click()
      assert.deepEqual(errors, [])
      await page.close()
      console.log(`Customer workspace passed at ${viewport.width}x${viewport.height}`)
    }
    {
      const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, reducedMotion: 'reduce' })
      page.setDefaultTimeout(10000)
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      await fixture(page)
      await page.goto('http://127.0.0.1:' + server.address().port)
      await page.getByRole('button', { name: '示例客户甲', exact: true }).waitFor()
      const trigger = page.getByRole('button', { name: /选择客户视图/ })
      const search = page.getByPlaceholder('搜索姓名、公司、邮箱或产品')
      await search.fill('示例')
      await page.getByRole('button', { name: '核对更改' }).click()
      const compare = page.getByRole('dialog', { name: '核对视图更改' })
      assert.match(await compare.innerText(), /搜索 示例/)
      await compare.getByRole('button', { name: '恢复已保存视图' }).click()
      assert.equal(await search.inputValue(), '')
      await page.getByRole('button', { name: '高级筛选', exact: true }).click()
      await page.getByRole('button', { name: '添加条件', exact: true }).click()
      const condition = page.locator('.r3-advanced input').first()
      await condition.fill('示例')
      await page.locator('.filter-reading').filter({ hasText: '客户姓名 包含 示例' }).waitFor()
      await page.setViewportSize({ width: 700, height: 600 })
      await page.locator('.contact-drawer').waitFor({ state: 'hidden' })
      assert.equal(await condition.inputValue(), '示例')
      await page.getByRole('button', { name: '还原条件' }).click()
      assert.equal(await condition.count(), 0)
      await page.locator('.r3-advanced').getByRole('button', { name: '关闭' }).click()
      await page.setViewportSize({ width: 1600, height: 900 })
      await page.getByRole('button', { name: '属性与列设置' }).click()
      await page.getByLabel('查找客户列').fill('邮件开发')
      assert.equal(await page.locator('.column-config-rows li').count(), 1)
      await page.getByRole('button', { name: '显示全部', exact: true }).click()
      await page.keyboard.press('Escape')
      await trigger.focus()
      await page.keyboard.press('Enter')
      const menu = page.getByRole('dialog', { name: '保存的客户视图' })
      await menu.getByRole('heading', { name: '基础视图' }).waitFor()
      assert.equal(await page.evaluate(() => Boolean(document.activeElement?.closest('.customer-view-popover'))), true, '键盘打开视图菜单后焦点应进入菜单')
      assert.equal(await menu.evaluate(element => getComputedStyle(element).animationName), 'none', '减少动效设置应禁用菜单动画')
      await menu.getByRole('heading', { name: '邮件开发' }).waitFor()
      await menu.getByRole('heading', { name: '我的视图' }).waitFor()
      if (process.env.FTW_CUSTOMER_TEST_SCREENSHOTS) await page.screenshot({ path: resolve(process.env.FTW_CUSTOMER_TEST_SCREENSHOTS, 'grouped-views.png') })
      assert.equal(await menu.getByRole('button', { name: '隐藏的视图' }).count(), 0)
      assert.equal(await menu.getByRole('button', { name: '已归档的视图' }).count(), 0)
      const mine = await menu.getByRole('region', { name: '我的视图' }).innerText()
      assert.ok(mine.indexOf('自建视图乙') < mine.indexOf('自建视图甲'), '用户视图保留原有相对顺序')
      await menu.getByRole('button', { name: '重点客户', exact: true }).click()
      await page.waitForFunction(() => document.querySelector('input[aria-label="搜索客户"]')?.value === '甲')
      await page.getByText(/从旧版升级时，原重点客户保留为 A 级/).waitFor()
      assert.match(await trigger.getAttribute('aria-label'), /当前视图：重点客户/)
      await page.getByText('联系人（自定义）', { exact: true }).waitFor()
      await page.locator('.customer-metric[data-metric="priority"]').click()
      await page.waitForFunction(() => document.querySelector('input[aria-label="搜索客户"]')?.value === '')
      await page.waitForFunction(() => {
        const query = window.fixture.counters.filter(item => item.action === 'list_contacts').at(-1)?.query
        return query?.quick_view === 'priority' && query.keyword === '' && query.sort === 'name'
      })
      assert.match(await trigger.getAttribute('aria-label'), /快捷分类：重点客户/)
      await page.getByRole('button', { name: '保存当前视图' }).waitFor()
      assert.equal(await page.evaluate(() => window.fixture.counters.filter(item => item.action === 'save_view').length), 0, '快捷分类不能自动覆盖已保存视图')
      await trigger.click()
      assert.equal(await menu.getByRole('button', { name: '重点客户', exact: true }).getAttribute('aria-pressed'), 'false', '快捷分类不应冒充已保存视图')
      await menu.getByRole('button', { name: '重点客户', exact: true }).click()
      await page.waitForFunction(() => document.querySelector('input[aria-label="搜索客户"]')?.value === '甲')
      assert.equal(await page.getByRole('button', { name: '保存当前视图' }).count(), 0)
      await trigger.click()
      await menu.getByRole('button', { name: '已回复', exact: true }).click()
      await page.waitForFunction(() => {
        const query = window.fixture.counters.filter(item => item.action === 'list_contacts').at(-1)?.query
        return query?.filter?.field === 'mail_status' && query.filter.value === 'replied'
      })
      assert.match(await trigger.getAttribute('aria-label'), /当前视图：已回复/)
      await trigger.click()
      await menu.getByRole('button', { name: '重点客户', exact: true }).click()
      await page.waitForFunction(() => document.querySelector('input[aria-label="搜索客户"]')?.value === '甲')
      await page.locator('.customer-metric[data-metric="in_progress"]').click()
      assert.match(await trigger.getAttribute('aria-label'), /快捷分类：跟进中/)
      await page.getByText('布局仅本次', { exact: true }).waitFor()
      await search.fill('乙')
      assert.match(await trigger.getAttribute('aria-label'), /临时视图：跟进中/)
      await page.getByRole('button', { name: '属性与列设置' }).click()
      await page.getByRole('textbox', { name: '客户姓名显示名称' }).fill('仅本次显示')
      await page.keyboard.press('Escape')
      await page.getByText('仅本次显示', { exact: true }).waitFor()
      await page.waitForTimeout(700)
      assert.equal(await page.evaluate(() => window.fixture.counters.filter(item => item.action === 'save_view').length), 0, '临时分类的布局不能写回之前的保存视图')
      await trigger.click()
      await menu.getByRole('button', { name: '重点客户', exact: true }).click()
      await page.waitForFunction(() => document.querySelector('input[aria-label="搜索客户"]')?.value === '甲')
      await page.getByText('联系人（自定义）', { exact: true }).waitFor()
      await search.fill('乙')
      await page.getByRole('button', { name: '保存当前视图' }).click()
      await page.waitForFunction(() => !document.querySelector('.customer-view-dirty'))
      await page.locator('.customer-metric[data-metric="priority"]').click()
      await page.waitForFunction(() => document.querySelector('input[aria-label="搜索客户"]')?.value === '')
      await trigger.click()
      await menu.getByRole('button', { name: '重点客户', exact: true }).click()
      await page.waitForFunction(() => document.querySelector('input[aria-label="搜索客户"]')?.value === '乙')
      await page.getByText('联系人（自定义）', { exact: true }).waitFor()
      await page.getByRole('button', { name: '新建视图' }).click()
      const editor = page.getByRole('region', { name: '客户视图编辑器' })
      await editor.getByLabel('视图名称').fill('新建隔离视图')
      await editor.getByRole('button', { name: '保存视图', exact: true }).click()
      await editor.waitFor({ state: 'hidden' })
      assert.match(await trigger.getAttribute('aria-label'), /当前视图：新建隔离视图/)
      await page.getByRole('button', { name: '管理视图' }).click()
      const manager = page.locator('.saved-view-manager')
      await manager.locator('li > div > strong').filter({ hasText: '隐藏的视图' }).waitFor()
      await manager.locator('li > div > strong').filter({ hasText: '已归档的视图' }).waitFor()
      const hidden = manager.locator('li').filter({ hasText: '隐藏的视图' })
      await hidden.getByRole('button', { name: '打开', exact: true }).click()
      await trigger.click()
      await menu.getByRole('button', { name: '隐藏的视图 已隐藏', exact: true }).waitFor()
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: '管理视图' }).click()
      const archived = manager.locator('li').filter({ hasText: '已归档的视图' })
      await archived.getByRole('button', { name: '恢复', exact: true }).click()
      await page.getByRole('button', { name: '管理视图' }).click()
      await trigger.click()
      await menu.getByRole('button', { name: '已归档的视图', exact: true }).waitFor()
      await page.keyboard.press('Escape')
      await page.locator('.app-nav').getByRole('button', { name: '全部联系人', exact: true }).click()
      await page.waitForFunction(() => document.querySelector('input[aria-label="搜索客户"]')?.value === '')
      assert.match(await trigger.getAttribute('aria-label'), /快捷分类：全部联系人/)
      const reads = await page.evaluate(() => window.fixture.counters.filter(item => item.action === 'list_views').length)
      await page.evaluate(() => window.fixture.hideView('all'))
      await page.waitForFunction(previous => window.fixture.counters.filter(item => item.action === 'list_views').length > previous, reads, { timeout: 8000 })
      await trigger.click()
      await menu.getByRole('button', { name: '全部客户 已隐藏', exact: true }).waitFor()
      await page.keyboard.press('Escape')
      await page.locator('.app-nav').getByRole('button', { name: '全部联系人', exact: true }).click()
      await search.fill('乙')
      assert.match(await trigger.getAttribute('aria-label'), /临时视图：全部联系人/, '隐藏的内置视图在筛选后仍应标明临时范围')
      assert.deepEqual(errors, [])
      await page.close()
      console.log('Grouped views, saved filters, quick categories, creation, restore and navigation passed')
    }
    {
      const page = await browser.newPage({ viewport: { width: 1500, height: 900 } })
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      await fixture(page)
      await page.goto('http://127.0.0.1:' + server.address().port)
      await page.getByRole('button', { name: '标记重点 示例客户甲' }).click()
      await page.getByRole('button', { name: '取消重点 示例客户甲' }).waitFor()
      await page.getByRole('checkbox', { name: '选择 示例客户甲' }).check()
      await page.getByRole('checkbox', { name: '选择 示例客户乙' }).check()
      await page.getByRole('button', { name: '标记重点', exact: true }).click()
      const preview = page.getByRole('table', { name: '客户核对明细' })
      assert.equal(await preview.locator('tbody tr').count(), 2)
      await page.getByRole('dialog').filter({ hasText: '将选中的 2 位客户标记为重点' }).getByRole('button', { name: '确认', exact: true }).click()
      await page.getByRole('button', { name: '取消重点 示例客户乙' }).waitFor()
      const grid = page.locator('.customer-grid')
      const previousLeft = await grid.evaluate(node => {
        node.scrollLeft = 145
        const left = node.scrollLeft
        node.querySelector('.customer-name').click()
        return left
      })
      await page.getByRole('button', { name: '已标记重点' }).click()
      await page.getByRole('button', { name: '标记重点', exact: true }).waitFor()
      await page.getByRole('button', { name: '返回客户列表' }).click()
      await grid.locator('.customer-name:focus').waitFor()
      assert.equal(await grid.evaluate(node => node.scrollLeft), previousLeft)
      await page.getByRole('button', { name: '更多客户操作' }).click()
      await page.getByText('客户查重与合并', { exact: true }).click()
      await page.getByRole('button', { name: '只看差异' }).click()
      assert.equal(await page.locator('.merge-comparison tr[data-different="false"]').count(), 0)
      await page.getByRole('radio', { name: /保留记录 A/ }).check()
      await page.getByRole('button', { name: '查看合并预览' }).click()
      await page.locator('.merge-preview:focus').waitFor()
      await page.getByRole('radio', { name: /保留记录 B/ }).check()
      assert.equal(await page.locator('.merge-preview').count(), 0)
      await page.reload()
      await page.getByRole('button', { name: '属性与列设置' }).click()
      await page.getByRole('button', { name: '字段与属性' }).click()
      await page.getByRole('button', { name: '管理等级选项' }).click()
      await page.getByRole('button', { name: '添加等级' }).click()
      await page.getByLabel('等级名称 6').fill('E')
      await page.getByRole('button', { name: '保存等级' }).click()
      await page.getByText('S · A · B · C · D · E', { exact: true }).waitFor()
      assert.deepEqual(errors, [])
      await page.close()
      console.log('Customer level options and manual priority controls passed')
    }
    }
    {
      const page = await browser.newPage({ viewport: { width: 1500, height: 900 } })
      page.setDefaultTimeout(10000)
      const errors = []
      page.on('pageerror', error => { errors.push(error.message); console.error('Browser error:', error.message) })
      await fixture(page, true)
      await page.goto('http://127.0.0.1:' + server.address().port)
      const grade = page.locator('.customer-data .customer-status[data-status="level"][data-value="A"]').first()
      await grade.waitFor()
      const style = locator => locator.evaluate(element => ({ text: getComputedStyle(element).color, background: getComputedStyle(element).backgroundColor }))
      const before = await style(grade)
      await page.getByRole('button', { name: '状态颜色', exact: true }).click()
      let dialog = page.getByRole('dialog', { name: '状态颜色', exact: true })
      await dialog.getByRole('group', { name: '状态项目' }).getByRole('button', { name: 'A', exact: true }).click()
      if (process.env.FTW_CUSTOMER_TEST_SCREENSHOTS) await page.screenshot({ path: resolve(process.env.FTW_CUSTOMER_TEST_SCREENSHOTS, 'status-colors.png') })
      await page.evaluate(() => window.fixture.delayColorUpdates(180))
      const red = dialog.getByRole('button', { name: '红 · 鲜明', exact: true })
      await red.click()
      await dialog.getByText('保存中…').waitFor()
      const redStyle = await style(grade)
      assert.notEqual(redStyle.text, before.text, '选择等级颜色后列表文字应立即改变')
      assert.notEqual(redStyle.background, before.background, '选择等级颜色后列表背景应立即改变')
      await dialog.getByRole('button', { name: '蓝 · 柔和', exact: true }).click()
      const last = dialog.getByRole('button', { name: '绿 · 鲜明', exact: true })
      const lastHex = await last.evaluate(element => '#' + element.style.backgroundColor.match(/\d+/g).map(v => Number(v).toString(16).padStart(2, '0')).join(''))
      await last.click()
      await page.waitForFunction(hex => window.fixture.savedColors()['level.A'] === hex, lastHex)
      await dialog.getByText('已保存', { exact: true }).waitFor()
      const after = await style(grade)
      const saved = await page.evaluate(() => window.fixture.savedColors())
      assert.equal(saved['stage.prospect'], '#fee2e2', '单项更新不应覆盖客户阶段')
      assert.equal(saved['sample.planned'], '#bfdbfe', '单项更新不应覆盖样品进度')
      assert.equal(saved['level.level-fixture-custom'], '#fecaca', '单项更新不应覆盖其他等级')
      assert.notEqual(after.text, redStyle.text, '连续选择应保留最后一种文字颜色')
      await dialog.getByRole('button', { name: '关闭', exact: true }).click()
      await page.getByRole('button', { name: '示例客户甲', exact: true }).click()
      const header = page.locator('.customer-profile-heading .customer-status[data-status="level"]')
      const overview = page.locator('.contact-home-overview')
      await overview.waitFor()
      assert.deepEqual(await style(header), after, '详情标题应与列表使用相同等级颜色')
      assert.equal(await overview.locator('.customer-status[data-status="level"]').count(), 0, '总览不重复展示标题区的客户等级')
      await page.getByRole('button', { name: '编辑资料', exact: true }).first().click()
      const editor = page.getByRole('dialog', { name: '编辑客户' })
      const levelControl = editor.locator('.field').filter({ hasText: '客户等级' }).getByRole('combobox')
      await levelControl.waitFor()
      assert.deepEqual(await style(levelControl.locator('.customer-status')), after, '编辑资料的等级应使用相同颜色')
      await levelControl.click()
      const choice = editor.locator('.ftw-select-popup .customer-status[data-status="level"][data-value="A"]')
      await choice.waitFor()
      assert.deepEqual(await style(choice), after, '等级下拉选项应使用相同颜色')
      await choice.click()
      await editor.getByRole('button', { name: '取消', exact: true }).click()
      await page.getByRole('button', { name: '返回客户列表' }).click()
      await page.getByRole('button', { name: '状态颜色', exact: true }).click()
      dialog = page.getByRole('dialog', { name: '状态颜色', exact: true })
      await dialog.getByRole('group', { name: '状态项目' }).getByRole('button', { name: '历史等级 已停用' }).waitFor()
      const custom = dialog.getByRole('group', { name: '状态项目' }).getByRole('button', { name: 'E 级', exact: true })
      await custom.click()
      const customRow = page.locator('.customer-data .customer-status[data-status="level"][data-value="level-fixture-custom"]').first()
      const customBefore = await style(customRow)
      const customCode = dialog.getByRole('textbox', { name: 'E 级颜色代码' })
      await customCode.fill('#12')
      await customCode.blur()
      assert.equal(await page.evaluate(() => window.fixture.savedColors()['level.level-fixture-custom']), '#fecaca', '无效颜色代码不能保存')
      await customCode.fill('#336699')
      await page.waitForFunction(() => window.fixture.savedColors()['level.level-fixture-custom'] === '#336699')
      assert.notEqual((await style(customRow)).text, customBefore.text, '自定义等级的列表文字应更新')
      await page.evaluate(() => window.fixture.failColorUpdates(1))
      await dialog.getByRole('button', { name: '紫 · 柔和', exact: true }).click()
      await dialog.getByText('颜色未保存，请重试或恢复已保存颜色。').waitFor()
      assert.equal(await page.evaluate(() => window.fixture.savedColors()['level.level-fixture-custom']), '#336699', '失败不能声称已持久化')
      await dialog.getByRole('button', { name: '重试', exact: true }).click()
      await dialog.getByText('已保存', { exact: true }).waitFor()
      assert.notEqual(await page.evaluate(() => window.fixture.savedColors()['level.level-fixture-custom']), '#336699', '重试应保存待处理颜色')
      await page.evaluate(() => window.fixture.failColorUpdates(1))
      await dialog.getByRole('button', { name: '红 · 柔和', exact: true }).click()
      await dialog.getByText('颜色未保存，请重试或恢复已保存颜色。').waitFor()
      const committed = await page.evaluate(() => window.fixture.savedColors()['level.level-fixture-custom'])
      await dialog.getByRole('button', { name: '恢复已保存颜色' }).click()
      await dialog.getByText('已保存', { exact: true }).waitFor()
      assert.equal(await page.evaluate(() => window.fixture.savedColors()['level.level-fixture-custom']), committed, '放弃失败修改应恢复已保存颜色')
      await page.evaluate(() => window.fixture.failColorUpdates(1))
      await dialog.getByRole('button', { name: '黄 · 鲜明', exact: true }).click()
      await dialog.getByText('颜色未保存，请重试或恢复已保存颜色。').waitFor()
      await dialog.getByRole('button', { name: '关闭', exact: true }).click()
      const notice = page.getByRole('alert').filter({ hasText: '状态颜色未保存。' })
      await notice.waitFor()
      await notice.getByRole('button', { name: '重试', exact: true }).click()
      await page.waitForFunction(previous => window.fixture.savedColors()['level.level-fixture-custom'] !== previous, committed)
      await page.getByRole('button', { name: '状态颜色', exact: true }).click()
      dialog = page.getByRole('dialog', { name: '状态颜色', exact: true })
      await dialog.getByRole('group', { name: '状态项目' }).getByRole('button', { name: '历史等级 已停用' }).click()
      const archived = dialog.locator('.status-color-items .customer-status[data-value="level-fixture-old"]')
      const oldStyle = await style(archived)
      await dialog.getByRole('button', { name: '青绿 · 鲜明', exact: true }).click()
      await page.waitForFunction(() => window.fixture.savedColors()['level.level-fixture-old'] !== '#e9d5ff')
      assert.notEqual((await style(archived)).text, oldStyle.text, '已停用等级应可显示并调整历史颜色')
      await custom.click()
      await dialog.getByRole('button', { name: '恢复当前默认' }).click()
      await page.waitForFunction(() => !('level.level-fixture-custom' in window.fixture.savedColors()))
      assert.equal(await page.evaluate(() => window.fixture.savedColors()['level.A']), lastHex, '恢复单项不应改变其他颜色')
      await dialog.getByRole('button', { name: '客户阶段', exact: true }).click()
      await dialog.getByRole('group', { name: '状态项目' }).getByRole('button', { name: '待开发', exact: true }).click()
      const stage = dialog.locator('.status-color-items .customer-status[data-stage="prospect"]')
      assert.deepEqual(await style(stage.locator('..')), await style(stage), '阶段设置项按钮与预览一致')
      assert.equal((await style(stage)).background, 'rgb(254, 226, 226)', '已有客户阶段颜色应保持原来的背景')
      await dialog.getByRole('button', { name: '恢复当前默认' }).click()
      await page.waitForFunction(() => !('stage.prospect' in window.fixture.savedColors()))
      await dialog.getByRole('button', { name: '样品进度', exact: true }).click()
      await dialog.getByRole('group', { name: '状态项目' }).getByRole('button', { name: '计划中', exact: true }).click()
      const sample = dialog.locator('.status-color-items .customer-status[data-value="planned"]')
      assert.equal((await style(sample)).background, 'rgb(191, 219, 254)', '已有样品进度颜色应保持原来的背景')
      await dialog.getByRole('button', { name: '恢复当前默认' }).click()
      await page.waitForFunction(() => !('sample.planned' in window.fixture.savedColors()))
      await dialog.getByRole('button', { name: '关闭', exact: true }).click()
      await page.reload()
      await page.getByRole('button', { name: '示例客户甲', exact: true }).waitFor()
      assert.deepEqual(await style(grade), after, '重新打开后等级颜色应保持')
      await page.getByRole('button', { name: '状态颜色', exact: true }).click()
      dialog = page.getByRole('dialog', { name: '状态颜色', exact: true })
      await dialog.getByRole('button', { name: '恢复全部默认' }).click()
      let confirmation = page.getByRole('dialog').filter({ hasText: '已保存的颜色设置将被清除' })
      await confirmation.getByRole('button', { name: '取消', exact: true }).click()
      assert.equal(await page.evaluate(() => window.fixture.savedColors()['level.A']), lastHex, '取消全部恢复应保留现有设置')
      await dialog.getByRole('button', { name: '恢复全部默认' }).click()
      confirmation = page.getByRole('dialog').filter({ hasText: '已保存的颜色设置将被清除' })
      await confirmation.getByRole('button', { name: '确认', exact: true }).click()
      await page.waitForFunction(() => Object.keys(window.fixture.savedColors()).length === 0)
      await dialog.getByText('已保存', { exact: true }).waitFor()
      assert.deepEqual(errors, [])
      await page.close()
      console.log('Status colors: instant preview, serial saves, aliases, editor, failure, retry, persistence and reset passed')
    }
    for (const viewport of [{ width: 1366, height: 768 }, { width: 920, height: 690 }, { width: 700, height: 600 }, { width: 480, height: 500 }]) {
      const page = await browser.newPage({ viewport, reducedMotion: 'reduce' })
      await fixture(page, true)
      await page.goto('http://127.0.0.1:' + server.address().port)
      const trigger = page.getByRole('button', { name: '状态颜色', exact: true })
      await trigger.focus()
      await page.keyboard.press('Enter')
      const dialog = page.getByRole('dialog', { name: '状态颜色', exact: true })
      await dialog.getByRole('group', { name: '状态项目' }).waitFor()
      const bounds = await dialog.boundingBox(), footer = await dialog.locator('.status-color-footer').boundingBox()
      assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= viewport.width && bounds.y + bounds.height <= viewport.height, '面板应留在窗口内')
      assert.ok(Math.abs(bounds.x - (viewport.width - bounds.width) / 2) < 2 && Math.abs(bounds.y - (viewport.height - bounds.height) / 2) < 2, '面板应居中显示')
      assert.ok(footer.y >= bounds.y && footer.y + footer.height <= bounds.y + bounds.height + 1, '底部操作应始终可见')
      const swatch = dialog.getByRole('button', { name: '灰 · 柔和', exact: true })
      await swatch.focus()
      await page.keyboard.press('ArrowRight')
      assert.equal(await dialog.getByRole('button', { name: '石板 · 柔和', exact: true }).evaluate(element => element === document.activeElement), true, '方向键应移动颜色焦点')
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(await trigger.evaluate(element => element === document.activeElement), true, '关闭面板应将焦点还给入口')
      await page.close()
      console.log(`Status color dialog bounds and keyboard passed at ${viewport.width}x${viewport.height}`)
    }
  } finally {
    await browser?.close()
    server.close()
  }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
