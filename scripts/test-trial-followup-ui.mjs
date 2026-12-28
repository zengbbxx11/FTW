// Optional Playwright check. Called with the isolated Core and MCP from test-operations-mcp.mjs.
// The application shell uses a simulated Tauri bridge. All customer operations go to the test Core.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve, sep } from 'node:path'

function installFixture() {
  localStorage.setItem('ftw.mail.sync-minutes', '0')
  window.__TAURI_INTERNALS__ = {
    invoke: async (channel, { command = {} } = {}) => {
      if (channel === 'core_changes') return { epoch: 'ui-test', domains: { contacts: 0, mail: 0 } }
      if (channel === 'check_for_update') return null
      if (channel.startsWith('plugin:')) return
      if (command.action === 'operations') return window.operations(command.command)
      const fixtures = {
        get_status_colors: { kind: 'status_colors', colors: {} },
        list_fields: { kind: 'fields', fields: [] }, list_views: { kind: 'views', views: [] },
        state_catalog: { kind: 'state_catalog', options: [] },
        list_contacts: { kind: 'contacts', rows: [], has_more: false },
        customer_stats: { kind: 'customer_stats', active: 0, priority: 0, sample: 0, in_progress: 0, won: 0 },
        preview_contacts: { kind: 'contact_preview', total: 0, rows: [] },
        reply_updates: { kind: 'reply_updates', count: 0, cursor: 0 },
        accounts: { kind: 'accounts', rows: [] }, list: { kind: 'rows', rows: [], has_more: false },
      }
      if (fixtures[command.action]) return fixtures[command.action]
      throw Error('Unexpected fixture request ' + channel + ' ' + command.action)
    }
  }
}

export async function verifyTrialUI(call, db) {
  const { chromium } = createRequire(import.meta.url)(process.env.FTW_PLAYWRIGHT_MODULE || 'playwright')
  const root = resolve(import.meta.dirname, '../apps/desktop/dist')
  const browser = await chromium.launch({ headless: true, executablePath: process.env.FTW_BROWSER_EXECUTABLE || undefined })
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 800 }, serviceWorkers: 'block' })
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/*', route => {
      const url = new URL(route.request().url())
      const file = resolve(root, '.' + (url.pathname === '/' ? '/index.html' : url.pathname))
      if (url.origin !== 'http://127.0.0.1' || !file.startsWith(root + sep)) return route.abort()
      return route.fulfill({ path: file })
    })
    await page.addInitScript(installFixture)
    await page.goto('http://127.0.0.1/')
    await page.locator('.customer-data').waitFor()
    const calls = []
    await page.exposeFunction('operations', async command => {
      calls.push(command)
      return call('manage_customer_operations', { command })
    })
    const partner = await call('create_customer', { request_id: 'ui-contact-test', display_name: '测试采购员' })
    const second = await call('create_customer', { request_id: 'ui-peer-363', display_name: '测试工程师' })
    db.exec("INSERT INTO crm_company_profiles(id,name) VALUES ('ui-363-company','测试公司')")
    const link = db.prepare("INSERT INTO crm_company_memberships(contact_id,company_id) VALUES (?,'ui-363-company')")
    for (const who of [partner.id, second.id]) link.run(who)

    // Only the first two orders belong to the shared decision. The third is unverified.
    const samples = []
    for (const [contact_id, model, paid] of [
      [partner.id, 'MX1', true], [second.id, 'MX2', true], [partner.id, 'MX3', false],
    ]) {
      const input = {
        kind: 'sample', title: '试样 ' + model, status: 'in_transit', contact_id, currency: 'CNY',
        total_override: '120', items: [{ model }], ...(paid ? { paid_amount: '120', payment_status: 'paid' } : {}),
      }
      const order = await call('manage_customer_order', {
        request_id: 'trial-seed-' + model, command: { action: 'save', input },
      })
      samples.push(order.data)
    }
    const op = async command => (await call('manage_opportunities', { command })).data
    const { epoch } = await op({ action: 'list' })
    const project = await op({
      action: 'save', request_id: 'ui-test-project', expected_epoch: epoch,
      input: {
        contact_id: partner.id, title: '试样', need: '采购连接件', product: 'MX 系列', status: 'testing',
        source: '展会', enterprise_source: '地图搜索', evidence: '采购要求', occurred_at: Math.floor(Date.now() / 1000) - 4000,
        progress: '已寄出', next_step: '核实签收', reason: '', resume_when: '', decision_basis: '', archived: false,
        participants: [second.id], commitments: [],
        links: samples.slice(0, 2).map(({ id, revision }) => ({ kind: 'order', id, revision, scope: 'MX' })),
      },
    })
    const current = async () => (await call('manage_customer_operations', {
      command: { action: 'page', section: 'conversions', filter: { opportunity_id: project.id } },
    })).data.rows[0]
    const r = await current()
    const today = db.prepare("SELECT date('now','localtime') today").get().today
    await call('manage_customer_operations', {
      command: {
        action: 'apply', client: 'Test', request_id: 'seed-review', expected_epoch: epoch, expected_revision: r.revision,
        change: {
          kind: 'trial_check', opportunity_id: r.opportunity_id, opportunity_revision: Number(r.fields.decision_revision),
          phase: 'blocker', waiting: 'customer', observation: '已签收', next_action: '核对测试反馈', review_on: today,
        },
      },
    })
    // The write path rejects past review dates. Simulate the next local day in the fixture only.
    db.prepare("UPDATE ops_trial_checks SET review_on=date('now','localtime','-1 day') WHERE opportunity_id=?").run(project.id)
    const day = (await current()).fields.review_on

    await page.locator('#workbench-navigation').getByRole('button', { name: '客户经营', exact: true }).click()
    const desk = page.locator('dialog.ops')
    const nav = name => desk.locator('nav').getByRole('button', { name, exact: true }).click()
    const press = (where, name) => where.getByRole('button', { name, exact: true }).click()
    const main = desk.locator('main')
    const cards = desk.locator('.ops-card')
    const last = section => calls.filter(c => c.section === section).at(-1)?.filter
    await nav('今日业务')
    await main.locator('select').selectOption('task')
    const card = cards.filter({ hasText: 'MX 系列' })
    await card.getByText('复查已逾期', { exact: true }).waitFor()
    const body = await card.innerText()
    assert(!body.includes('00:00') && body.includes('内部复查 · ' + day) && body.includes('解决障碍') && body.includes('客户反馈'))
    await press(card, '转批量跟进')
    await cards.getByText('核对测试反馈', { exact: true }).waitFor()
    assert.equal(last('conversions').opportunity_id, project.id)
    await press(cards, '本商机样品明细')
    await main.getByText(/当前内部复查按采购决定去重/).waitFor()
    assert.equal(last('sample_sales').opportunity_id, project.id)
    assert.equal(await cards.count(), 2)
    assert.match(await main.innerText(), /到期 1 项（含逾期 1 项）/)
    for (const width of [1366, 700]) {
      await page.setViewportSize({ width, height: 760 })
      assert(await desk.evaluate(d => d.scrollWidth <= d.clientWidth + 1))
      assert(await cards.first().evaluate(d => d.scrollWidth <= d.clientWidth + 1))
    }
    await page.setViewportSize({ width: 1366, height: 800 })
    await press(main, '重置筛选')
    await nav('跟进复盘')
    await cards.getByText('核对测试反馈', { exact: true }).waitFor()
    assert.equal(await cards.count(), 1)
    assert.equal(last('tracking').opportunity_id, project.id)
    await nav('客户优先级')
    await main.getByRole('searchbox').fill('测试采购员')
    await press(cards.filter({ hasText: '测试采购员' }), '样品成交明细')
    await main.getByText(/收款待核实 1/).waitFor()
    assert.equal(last('sample_sales').contact_id, partner.id)
    assert.equal(await cards.count(), 2)
    assert(!((await cards.allInnerTexts()).join(' ')).includes('MX2'))
    await press(main, '该联系人转批量跟进')
    await cards.getByText('核对测试反馈', { exact: true }).waitFor()
    assert.equal(last('conversions').contact_id, partner.id)
    await nav('样品成交')
    await cards.getByText('试样 MX1', { exact: true }).waitFor()
    assert.equal(last('sample_sales').contact_id, partner.id)
    await press(cards.filter({ hasText: '试样 MX1' }), '转批量跟进')
    await cards.getByText('核对测试反馈', { exact: true }).waitFor()
    assert.equal(last('conversions').opportunity_id, project.id)
    await press(cards, '记录转批量跟进')
    await desk.getByLabel('本次核实情况').fill('隔离测试，等待复测资料')
    await desk.getByLabel('下一步具体行动').fill('内部核对试用效果')
    await desk.getByLabel('下次内部复查日').fill('2099-02-01')
    await press(main, '保存记录')
    await cards.getByText('已安排复查', { exact: true }).waitFor()
    const after = await current()
    assert.equal(after.state, 'scheduled')
    assert.equal(after.fields.review_on, '2099-02-01')
    assert.equal(after.fields.waiting, 'customer')
    assert.equal((await call('get_today_work', { opportunity_id: project.id, state: 'task' })).data.rows.length, 0)
    assert.deepEqual(errors, [])
    console.log('Real isolated MCP + production UI via simulated Tauri bridge: agenda, priorities, owner, two orders, one review, detail scope, reset, project, reschedule and readback OK')

  } finally {
    await browser.close()
  }
}
