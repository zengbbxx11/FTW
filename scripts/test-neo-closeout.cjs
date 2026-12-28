// Run after `npm run build` in apps/desktop. Set FTW_PLAYWRIGHT_MODULE and
// FTW_BROWSER_EXECUTABLE when Playwright and Chromium are installed externally.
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
  } catch {
    response.writeHead(404).end()
  }
})

// Only the injected, in-memory IPC fixture handles requests. No Core or mail server.
function fixtures() {
  localStorage.setItem('ftw.mail.sync-minutes', '0')
  const now = Math.floor(Date.now() / 1000)
  const accounts = ['海外销售', '英国业务'].map((name, i) => ({
    id: 'a' + i, name, email: ['sales', 'uk'][i] + '@forma.example', is_default: !i,
    host: 'smtp.example.test', security: 'tls', port: 465, daily_limit: 15, signature: ''
  }))
  const inbox = accounts.map((item, i) => ({
    account_id: item.id, display_name: item.name, email_address: item.email, username: item.email,
    host: 'imap.example.test', port: 993, last_sync: now - (i ? 43200 : 300), outcome: i ? 'imap_timeout' : 'ok'
  }))
  const mail = ['样品确认', 'PO-2409 · 包装清单'].map((subject, i) => ({
    id: 'm' + i, account_id: 'a0', subject, sender: 'purchasing@example.test', received_at: now,
    message_role: 'correspondence', match_state: 'pending', contact_id: null, contact_name: null, thread_id: null,
    non_customer: false, handling_revision: 1, received: true, body_complete: true, attachments: [], body: 'Please confirm the sample.'
  }))
  const fields = ['采购周期', '样品编号', '原渠道'].map((name, i) => ({
    id: 'f' + i, revision: 1, name, kind: 'text', color: 'gray', agent_access: ['read','write','hidden'][i],
    show_in_details: true, default_value: null, options: [], archived: i === 2
  }))
  const lead = { id: 'lead-1', review_status: 'pending', source: 'manual', created_at: now,
    record_revision: 1, data_epoch: 'test', promoted_contact_id: null, input: { display_name: 'Luca Rossi',
      company_name: 'Forma', email: 'luca@forma.example', website_url: '', country_region: 'Italy',
      business_summary: '采购不锈钢配件', research_notes: '', source_urls: [], confidence: null } }
  const templates = ['展后跟进', '样品寄送通知'].map((name, i) => ({
    id: 't' + i, name, revision: 1, purpose: 'other_business', subject: i ? 'Sample delivery' : 'Trade fair', archived_at: null, body: 'Hello'
  }))
  window.writes = []
  const quotaCase = location.search === '?quota'
  let limit = 15
  window.__TAURI_INTERNALS__ = { invoke: async (channel, { command: c = {} } = {}) => {
    if (channel === 'core_changes') return { epoch: 'test', domains: { mail: 0, contacts: 0 } }
    if (channel === 'check_for_update') return null
    if (channel === 'core_health') return { storageMode: 'portable', processId: 555, schemaVersion: 40, coreVersion: 'fixture', dataRoot: 'isolated', architecture: 'x86_64' }
    if (channel === 'mcp_status') return { protocol: 'fixture', toolCount: 115 }
    if (channel === 'mcp_connection_config') return { command: 'fixture', args: [] }
    const action = c.action
    if (action === 'automation' && c.input.operation === 'status') {
      return { kind: 'automation', value: { autonomous: false, organize: false, revision: 1, sleeping: 0, cleaned: 0 } }
    }
    if (quotaCase && action === 'set_agent_mail_policy') {
      window.writes.push(c)
      limit = c.account_limits[0].daily_limit
      return { kind: 'saved', id: 'profile' }
    }
    if (action === 'mail_analytics') {
      const trend = Array.from({ length: c.days }, (_, i) => ({
        day: new Date(Date.UTC(2026, 11, 15 - c.days + 1 + i)).toISOString().slice(0, 10),
        accepted: 3 + (7 * i % 11), replied: i * 3 % 5
      }))
      const accepted = trend.reduce((n,r) => n + r.accepted, 0)
      const replied = trend.reduce((n,r) => n + r.replied, 0)
      return { kind: 'mail_analytics', data: { trend, days: c.days,
        totals: { accepted, replied, bounced: 3, waiting: accepted - replied - 8, unsynced: 5, failed: 2, unknown: 0, latest_sync: now - 300 },
        sources: [{ source: '行业展会', accepted: 18, replied: 6, bounced: 1 },
          { source: '官网询盘', accepted: accepted - 18, replied: replied - 6, bounced: 2 }] } }
    }
    if (action === 'classify') throw { code: 'conflict' }
    if (action === 'import_contacts' && !c.apply) return { kind: 'import_report', accepted: 1, rejected: 2, applied: false,
      mappings: [{ field: '客户名称', source: 'Name' }, { field: '邮箱', source: 'Email' }], unused_columns: 1,
      issues: [{ row: 2, reason: '邮箱重复' }, { row: 3, reason: '缺少名称' }] }
    if (/^(set_|save_|import_|export_|create_|delete_|sync|test|send)/.test(action)) window.writes.push(action)
    const results = {
      dashboard: { kind: 'dashboard', pending: 0, unmatched: 0, stats: { contacts: 0, smtp_accepted: 0, waiting: 0, replied: 0, sent_contacts: 0 },
        recent: [], issues: [], trend: [], agent: [] },
      queue_summary: { kind: 'queue_summary', queue: 0, accepted: 0, failed: 0, unknown: 0 },
      agent_runs: { kind: 'agent_runs', counts: { all: 0, attention: 0, recorded: 0, active: 0 }, rows: [] },
      audit_workspace: { kind: 'audit_workspace', has_more: false, rows: [{ id: 'audit-lead', entity: 'lead',
        entity_id: lead.id, label: lead.input.display_name, operation: 'create_lead', source: 'manual',
        actor: 'desktop-user', occurred_at: now, target: { record_type: 'lead', id: lead.id } }] },
      customer_quality: { kind: 'customer_quality', rows: [], counts: [], active_customers: 0, has_more: false },
      sample_workspace: { kind: 'sample_workspace', rows: [], counts: [], has_more: false },
      lead_workspace: { kind: 'lead_workspace', rows: [{ ...lead, ...lead.input, evidence_count: 0 }], has_more: false },
      get_lead: { kind: 'lead', record: lead, duplicates: [] },
      list_lead_evidence: { kind: 'lead_evidence', rows: [], total: 0, pending: 0, verified: 0, epoch: 'test', has_more: false },
      list_activities: { kind: 'activities', rows: [], has_more: false },
      get_status_colors: { kind: 'status_colors', colors: {} }, list_fields: { kind: 'fields', fields: fields.filter(r => c.include_archived || !r.archived) },
      customer_level_options: { kind: 'customer_level_options', options: [] },
      list_views: { kind: 'views', views: [] }, state_catalog: { kind: 'state_catalog', options: [] },
      list_contacts: { kind: 'contacts', rows: [], has_more: false }, customer_stats: { kind: 'customer_stats', active: 0, priority: 0, sample: 0, in_progress: 0, won: 0 },
      preview_contacts: { kind: 'contact_preview', total: 0, rows: [] }, reply_updates: { kind: 'reply_updates', count: 0, cursor: 0 },
      accounts: { kind: 'accounts', rows: inbox }, list_accounts: { kind: 'accounts', rows: accounts },
      list: { kind: 'rows', rows: mail.filter(r => r.subject.includes(c.keyword ?? '')), has_more: false },
      get: { kind: 'message', record: mail.find(r => r.id === c.id) }, list_assets: { kind: 'assets', rows: [] },
      list_suppression: { kind: 'suppression', rows: ['@archive.example','sales@north.example'], has_more: false },
      list_templates: { kind: 'templates', rows: templates, has_more: false },
      get_template: { kind: 'template', record: templates.find(row => row.id === c.id) },
      agent_mail_settings: { kind: 'agent_mail_settings', policy: { revision: 2, mode: quotaCase ? 'automatic' : 'manual', accounts: ['a0'], purposes: ['sample_communication'],
        task_limit: 5, daily_limit: quotaCase ? 50 : 10, interval_seconds: 300 }, automatic_available: true,
        quotas: accounts.map((account, i) => ({
          account_id: account.id, account_limit: i ? 15 : limit, account_used: 14, account_queued: 1,
          account_remaining: i ? 0 : limit - 15, account_next_release_at: now + 600,
          agent_used: 7, agent_queued: 1, agent_remaining: quotaCase ? 42 : 2,
          remaining: i ? 0 : limit - 15, next_release_at: now + 600,
        })),
        agents: [{ id: 'local-mcp', name: '本机 Agent', paused: false, revoked: false, automatic: true, last_seen_at: now }] }
    }
    if (results[action]) return results[action]
    throw Error('Unhandled test request ' + channel + ' ' + action)
  } }
}

async function run() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  let browser
  const errors = []
  try {
    browser = await chromium.launch({ headless: true, executablePath: process.env.FTW_BROWSER_EXECUTABLE || undefined })
    const page = await browser.newPage({ viewport: { width: 1366, height: 800 } })
    page.setDefaultTimeout(5500)
    page.on('pageerror', error => { errors.push(error.message); console.error(error.message) })
    await page.addInitScript(fixtures)
    const quotas = process.argv.includes('--quota')
    await page.goto('http://127.0.0.1:' + server.address().port + (quotas ? '/?quota' : '/'))
    await page.locator('.customer-data').waitFor()
    const button = name => page.getByRole('button', { name, exact: true })
    const click = name => button(name).click()
    const nav = name => page.locator('.app-nav').getByRole('button', { name, exact: true }).click()
    const snap = async name => {
      await page.waitForTimeout(180)
      if (process.env.FTW_REVIEW_DIR) await page.screenshot({ path: resolve(process.env.FTW_REVIEW_DIR, name + '.png') })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, name)
    }
    await nav('邮件中心')
    if (quotas) {
      await page.locator('.mail-folders button[aria-haspopup=menu]').last().click()
      await page.getByRole('menuitem', { name: '发件账户' }).click()
      await click('编辑签名')
      assert.equal(await page.locator('.account-signature input[type=number]').count(), 0)
      await click('前往 Agent 发信权限管理发送额度')
      await page.getByText('Agent 实际可入队 0 封').waitFor()
      await page.getByText(/下次释放/).first().waitFor()
      const account = page.getByLabel('sales@forma.example 账户总上限')
      await click('将账户上限同步为 50 封')
      assert.equal(await account.inputValue(), '50')
      assert.equal(await page.getByLabel('uk@forma.example 账户总上限').inputValue(), '15')
      await click('撤销本次修改')
      assert.equal(await account.inputValue(), '15')
      await page.setViewportSize({ width: 920, height: 690 })
      await snap('quota')
      await click('将账户上限同步为 50 封')
      await click('保存发送权限')
      await page.getByText('Agent 实际可入队 35 封').waitFor()
      const writes = await page.evaluate(() => window.writes)
      assert.equal(writes.length, 1)
      assert.deepEqual(writes[0].account_limits, [{ id: 'a0', expected_limit: 15, daily_limit: 50 }])
      assert.deepEqual(errors, [])
      console.log('Quota navigation, usage, per-account sync, reset and single save passed')
      return
    }
    const search = page.getByLabel('搜索主题或发件人')
    await search.fill('PO-2409')
    await page.locator('.mail-reading-panel h2').filter({ hasText: 'PO-2409' }).waitFor()
    await click('效果分析')
    await page.getByLabel('统计范围').first().click()
    await page.getByRole('option', { name: '最近 7 天' }).click()
    await page.getByLabel('包含历史未分类邮件').check()
    await page.getByLabel('逐日查看趋势').press('ArrowLeft')
    await page.getByText('2026-12-14', { exact: true }).waitFor()
    await snap('analytics')
    await page.locator('.theme-toggle').click()
    await page.setViewportSize({ width: 920, height: 690 })
    await snap('analytics-dark')
    await page.setViewportSize({ width: 1366, height: 800 })
    await page.locator('.theme-toggle').click()
    await page.locator('.analytics-mailboxes button').filter({ hasText: '英国业务' }).click()
    await page.locator('.account-address').filter({ hasText: 'uk@forma.example' }).waitFor()
    await snap('account')
    await click('返回效果分析')
    await page.getByText('2026-12-14', { exact: true }).waitFor()
    assert.ok(await page.getByLabel('包含历史未分类邮件').isChecked())
    await click('返回原邮件工作区')
    assert.equal(await search.inputValue(), 'PO-2409')
    await page.locator('.mail-list-scroll input[type=checkbox]').first().check()
    await click('标记非客户')
    await page.getByText(/核对本次请求/).click()
    await page.locator('.mail-classify-failure button').filter({ hasText: 'PO-2409' }).waitFor()
    console.log('Analysis, targeted IMAP, return and failed batch passed')
    await click('管理权限')
    await page.locator('.agent-mode-option').filter({ hasText: '持续授权' }).click()
    await page.locator('.policy-review').filter({ hasText: 'sales@forma.example' }).waitFor()
    await page.locator('.policy-review').scrollIntoViewIfNeeded()
    await snap('policy')
    await click('撤销本次修改')
    await page.locator('.policy-review').waitFor({ state: 'detached' })
    await click('查看拒发名单')
    await page.getByLabel('查找本页拒发地址或域名').fill('north')
    assert.equal(await page.locator('.mail-main .record-list li').count(), 1)
    await page.locator('.mail-folders button[aria-haspopup=menu]').last().click()
    await page.getByRole('menuitem', { name: '邮件模板' }).click()
    await page.getByLabel('本页模板名或主题').fill('Sample')
    assert.equal(await page.locator('.template-list-row').count(), 1)
    console.log('Policy preview, suppression and templates passed')
    await nav('数据与审计')
    await page.locator('.app-nav button').filter({hasText:'客户 CSV'}).click()
    await page.locator('.data-csv-inputs input[type=file]').setInputFiles({
      name:'test.csv', mimeType:'text/csv', buffer:Buffer.from('Name,Email\nElena,elena@forma.example') })
    await click('预览导入')
    await page.getByText('邮箱重复', { exact: false }).waitFor()
    await page.getByLabel('在已列出的问题中查记录号或原因').fill('名称')
    assert.equal(await page.locator('.data-import-issues li').count(), 1)
    await page.locator('.data-csv-export .text-button').click()
    assert.ok(await button('生成 CSV').isDisabled())
    await click('全选字段')
    await snap('csv')
    await page.setViewportSize({ width: 700, height: 600 })
    await snap('csv-small')
    await page.setViewportSize({ width: 1366, height: 800 })
    console.log('Import review and export selection passed')
    await nav('系统状态')
    await page.locator('.system-jumps button').filter({hasText:'软件更新'}).click()
    await page.locator('#system-updates:focus').waitFor()
    await snap('system')
    await nav('使用指南')
    await click('打开软件更新')
    await page.locator('#system-updates:focus').waitFor()
    await nav('客户管理')
    await click('属性与列设置')
    await click('字段与属性')
    await page.getByLabel('查找字段名或类型').fill('采购')
    assert.equal(await page.locator('.field-manager-list li').count(),1)
    assert.ok(await button('上移 采购周期').isDisabled())
    await snap('fields')
    console.log('System, guide and fields passed')
    await click('清除筛选')
    await page.getByLabel('按 Agent 权限筛选').click()
    await page.getByRole('option', {name: 'Agent 可读写', exact: true}).click()
    await page.locator('.field-manager-list').getByText('样品编号').waitFor()
    await click('返回客户')
    for (const [menu, title] of [['客户数据质量', '客户数据质量检查'], ['历史样品跟进', '样品与订单']]) {
      await click('更多客户操作')
      await page.getByRole('menuitem', { name: menu }).click()
      await page.getByRole('heading', { name: title, exact: true }).waitFor()
      await nav('客户管理')
    }
    await button('新增客户').first().click()
    await page.getByRole('heading', { name: '新增客户', exact: true }).waitFor()
    await nav('数据与审计')
    await page.locator('.app-nav button').filter({hasText:'操作审计'}).click()
    await click('打开关联记录')
    await click('返回候选列表')
    await click('打开Luca Rossi的调查证据')
    await page.getByRole('heading', { name: '客户尽调与证据' }).waitFor()
    await click('返回候选列表')
    await click('新增候选客户')
    await page.getByRole('heading', { name: '新增候选客户', exact: true }).waitFor()
    for (const [name,title] of [['跟进记录','跟进记录'], ['工作台','今日工作'], ['Agent 任务','Agent 开发任务中心'],
      ['全局搜索','全局搜索'], ['工作台设置','工作台设置']]) {
      await nav(name)
      await page.getByRole('heading', { name: title, exact: true }).waitFor()
      await snap(name)
    }
    console.log('Customer quality, samples, editors, leads, timeline, dashboard, Agent, search and settings rendered')
    assert.deepEqual(errors, [])
    assert.deepEqual(await page.evaluate(() => window.writes), [])
  } finally {
    await browser?.close()
    server.close()
  }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
