// Run after the desktop build. All records and IPC responses are synthetic.
// FTW_PLAYWRIGHT_MODULE and FTW_BROWSER_EXECUTABLE may point to local installations.
const assert = require('node:assert/strict')
const { createServer } = require('node:http')
const { readFile } = require('node:fs/promises')
const { resolve, extname, sep } = require('node:path')
const { chromium } = require(process.env.FTW_PLAYWRIGHT_MODULE || 'playwright')

const root = resolve(__dirname, '../apps/desktop/dist')
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml' }
const server = createServer(async (request, response) => {
  try {
    const route = new URL(request.url, 'http://localhost').pathname
    const file = resolve(root, '.' + (route === '/' ? '/index.html' : route))
    if (!file.startsWith(root + sep)) return response.writeHead(404).end()
    response.setHeader('Content-Type', types[extname(file)] ?? 'application/octet-stream')
    response.end(await readFile(file))
  } catch { response.writeHead(404).end() }
})

async function fixture(page) {
  await page.addInitScript(() => {
    const outreach = { status: 'not_started', last_sent_at: null, last_reply_at: null, outreach_count: 0,
      recent_subject: null, thread_id: null, sync_outcome: null, sync_at: null, outreach_last_sent_at: null,
      outreach_last_reply_at: null, has_unclassified: false, has_unmatched_reply: false,
      outreach_sync_outcome: null, outreach_sync_at: null }
    const names = ['示例客户甲', '示例客户乙', '其他客户丙']
    const records = names.map((name, index) => ({
      id: 'contact-' + index, sample_order_count: 0, bulk_order_count: 0, mail_outreach: { ...outreach },
      record_revision: 1, data_epoch: 'fixture', effective_first_contact_at: null, effective_last_contact_at: null,
      latest_thread_reply_at: null, observed_first_contact_at: null, observed_last_contact_at: null,
      updated_at: 1700000000, archived_at: null, source: 'manual',
      input: { display_name: name, company_name: '示例公司 ' + index, country_region: '英国', customer_type: '',
        customer_source: 'agent_research', customer_level: '', stage: 'prospect', first_contact_channel: '', primary_language: '',
        main_need: '隔离测试采购需求', sample_status: '', bulk_order_status: '', first_contact_at: null,
        last_contact_at: null, website_url: '', alibaba_buyer_id: '', notes: '',
        methods: [{ id: 'method-' + index, kind: 'email', value: `fixture${index}@example.test`, label: '', is_primary: true, is_verified: false }],
        interests: [{ id: 'interest-' + index, product_text: '测试产品', intent_quantity: 12, quantity_is_estimate: false, requirement: '' }] },
    }))
    const rows = records.map(record => ({
      id: record.id, display_name: record.input.display_name, company_name: record.input.company_name,
      country_region: record.input.country_region, stage: record.input.stage, customer_level: '', customer_source: 'agent_research',
      customer_type: '', first_contact_channel: '', last_contact_at: null, sample_status: '', sample_order_count: 0,
      record_revision: 1, data_epoch: 'fixture', primary_interest: '测试产品', mail_outreach: { ...outreach },
      custom_values: [], email: record.input.methods[0].value, archived_at: null, source: 'manual',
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
    window.fixture = {
      counters,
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
      counters.push({ channel, action, id: command.id, query: command.query, nested: command.command })
      if (action === 'orders') return { kind: 'orders', data: { kind: 'list', orders: [], unassigned_sample_activities: 0 } }
      if (action === 'list_views') return { kind: 'views', views: structuredClone(views) }
      if (action === 'list_contacts') {
        const query = command.query || {}
        const matching = rows.filter(row => (!query.keyword || row.display_name.includes(query.keyword)) &&
          (query.quick_view !== 'worklist' || row.id !== 'contact-2'))
        return { kind: 'contacts', rows: matching.slice(query.offset || 0, (query.offset || 0) + (query.page_size || 20)), has_more: false }
      }
      if (action === 'get_contact') return { kind: 'contact', record: records.find(record => record.id === command.id) }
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
      if (action === 'list_activities') return { kind: 'activities', rows: [], has_more: false }
      if (action === 'save_activity') { extraActivity = true; return { kind: 'saved', id: 'activity-saved' } }
      const fixtures = {
        get_status_colors: { kind: 'status_colors', colors: {} }, list_fields: { kind: 'fields', fields: [] },
        state_catalog: { kind: 'state_catalog', options: [
          { field: 'customer_source', code: 'agent_research', label: 'AI 寻客', aliases: [] },
        ] },
        customer_stats: { kind: 'customer_stats', active: 3, priority: 2, sample: 0, in_progress: 2, won: 0 },
        preview_contacts: { kind: 'contact_preview', total: 2, rows: [] },
        reply_updates: { kind: 'reply_updates', count: 0, cursor: 0 },
        accounts: { kind: 'accounts', rows: [] },
        agent_mail_settings: { kind: 'agent_mail_settings', policy: { mode: 'manual' }, automatic_available: false },
      }
      if (fixtures[action]) return fixtures[action]
      throw Error('Unexpected fixture request ' + channel + ' ' + action)
    } }
  })
}

async function run() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  let browser
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.FTW_BROWSER_EXECUTABLE ? { executablePath: process.env.FTW_BROWSER_EXECUTABLE } : {}) })
    for (const viewport of [{ width: 1920, height: 1040 }, { width: 1366, height: 768 }, { width: 920, height: 690 }, { width: 700, height: 600 }]) {
      const page = await browser.newPage({ viewport })
      page.setDefaultTimeout(10000)
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      await fixture(page)
      await page.goto('http://127.0.0.1:' + server.address().port)
      await page.locator('.customer-data').waitFor()
      await page.getByRole('button', { name: '示例客户甲', exact: true }).waitFor()
      await page.getByRole('button', { name: '属性与列设置' }).click()
      await page.getByRole('button', { name: '恢复默认列布局' }).waitFor()
      await page.keyboard.press('Escape')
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
  } finally {
    await browser?.close()
    server.close()
  }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
