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

async function checkMailDesk(page) {
  await page.evaluate(() => { window.mailDesk = true })
  if (await page.locator('.app-nav button[aria-label="邮件中心子菜单"]').count()) {
    await page.locator('.app-nav button[aria-label="邮件中心子菜单"]').click()
    await page.locator('.app-nav-popover button').filter({hasText:'收件箱'}).click()
  } else await page.locator('.app-nav button[aria-label="邮件中心"]').click()
  const reply = page.getByRole('button', { name: '回复此邮件' })
  await reply.waitFor()
  await page.locator('.mail-list-item').first().focus()
  await page.keyboard.press('/')
  const search = page.getByRole('searchbox', { name: '搜索主题或发件人' })
  assert.equal(await search.evaluate(e => e === document.activeElement), true)
  await page.locator('.mail-address-search').click()
  await page.waitForFunction(() => document.querySelectorAll('[data-mail-row]').length === 4)
  assert.equal(await search.inputValue(), 'elena@forma.example')
  await search.fill('PO-4186')
  await page.waitForFunction(() => document.querySelectorAll('[data-mail-row]').length === 4)
  await search.press('Enter')
  await page.locator('[data-mail-row]:focus').waitFor()
  await page.keyboard.press('End')
  await page.locator('[data-mail-row]:focus').last().waitFor()
  assert.equal(await page.locator('[data-mail-row]').last().getAttribute('aria-pressed'), 'true')
  await page.keyboard.press('Enter')
  await page.locator('.mail-reader:focus').waitFor()
  await page.keyboard.press('/')
  await search.press('Escape')
  await page.waitForFunction(() => document.querySelectorAll('[data-mail-row]').length === 20)
  const divider = page.getByRole('separator', { name: '调整邮件列表宽度' })
  await divider.press('ArrowRight')
  assert.equal(await divider.getAttribute('aria-valuenow'), '34')
  const box = await divider.boundingBox()
  await page.mouse.move(box.x + box.width/2, box.y + 24)
  await page.mouse.down()
  await page.mouse.move(box.x + 85, box.y + 24)
  await page.mouse.up()
  assert.ok(Number(await divider.getAttribute('aria-valuenow')) > 34)
  await divider.press('Enter')
  assert.equal(await divider.getAttribute('aria-valuenow'), '32')
  await search.fill('PO-4186')
  await page.waitForFunction(() => document.querySelectorAll('[data-mail-row]').length === 4)
  await page.locator('[data-mail-row]').nth(2).click()
  await page.locator('.mail-position').filter({ hasText: '3 / 4' }).waitFor()
  await reply.click()
  await page.locator('.mail-compose-form').waitFor()
  await page.getByRole('button', { name: '取消', exact: true }).click()
  await reply.waitFor()
  assert.equal(await search.inputValue(), 'PO-4186')
  assert.equal(await page.locator('[data-mail-row]').nth(2).getAttribute('aria-pressed'), 'true')
  await page.waitForFunction(() => document.activeElement?.textContent.includes('回复此邮件'))
  await page.getByRole('button', { name: '重置筛选' }).click()
  await page.waitForFunction(() => document.querySelectorAll('[data-mail-row]').length === 20)
}

async function run() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  let browser
  try {
    const executablePath = process.env.FTW_BROWSER_EXECUTABLE
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) })
    for (const viewport of [{ width: 1280, height: 800 }, { width: 1920, height: 1040 }, { width: 1366, height: 768 },
      { width: 920, height: 690 }, { width: 700, height: 600 }]) {
      const page = await browser.newPage({ viewport })
      page.setDefaultTimeout(12000)
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      await page.addInitScript(() => {
        const row = { id: 'mail-1', account_id: 'account-1', contact_id: null, contact_name: null,
          thread_id: 'inbox:mail-1', sender: 'visit@example.test', subject: '隔离询盘', received_at: 1700001000,
          kind: 'message', received: true, message_role: 'correspondence', match_state: 'pending',
          body_complete: true, download_outcome: null, non_customer: false, handling_revision: 1 }
        const account = { account_id: 'account-1', display_name: '测试账户', email_address: 'sender@example.test',
          host: 'imap.example.test', port: 993, username: 'fixture', last_sync: Math.floor(Date.now() / 1000), outcome: 'ok' }
        const target = { message_id: row.id, epoch: 'fixture', handling_revision: 1, revision: 1 }
        const lead = { display_name: '隔离访客', company_name: 'Sample Company', country_region: '', website_url: '',
          business_summary: '询问产品', research_notes: '', source_urls: [] }
        const rows = Array.from({ length: 20 }, (_, i) => ({ ...row, id: 'mail-' + (i + 1), subject: '隔离询盘 ' + (i + 1) }))
        const options = Array.from({ length: 12 }, (_, i) => ({ field: 'customer_source', code: 'source-' + i,
          label: '来源选项' + i, aliases: [] }))
        window.__TAURI_INTERNALS__ = { invoke: async (channel, payload = {}) => {
          if (channel === 'core_changes') return { epoch: 'fixture', domains: { mail: 0, contacts: 0 } }
          if (channel === 'check_for_update') return null
          const action = payload.command?.action
          if (window.mailDesk) {
            const mail = rows.map((item, i) => ({ ...item, contact_id: 'crm', match_state: 'thread',
              contact_name: 'Elena', sender: i % 5 ? item.sender : 'elena@forma.example',
              subject: i % 5 ? item.subject : 'PO-4186 · ' + i }))
            const contact = { id: 'crm', input: { methods: [{ kind: 'email', value: mail[0].sender }],
              display_name: 'Elena', company_name: 'Forma', stage: 'sample' }, latest_thread_reply_at: row.received_at,
              mail_outreach: { status: 'not_started' } }
            if (action === 'list') return { kind: 'rows', rows: mail.filter(item =>
              [item.subject, item.sender].some(value => value.includes(payload.command.keyword))), has_more: false }
            if (action === 'get') return { kind: 'message', record: { ...mail.find(item => item.id === payload.command.id),
              body: 'Please confirm the dispatch date.', attachments: ['PO-4186.pdf'] } }
            if (action === 'get_contact') return { kind: 'contact', record: contact }
            if (action === 'list_accounts') return { kind: 'accounts', rows: [{ id: row.account_id, name: 'Sales', email: account.email_address, is_default: true }] }
            if (action === 'reply_purpose_suggestion') return { kind: 'purpose_suggestion', purpose: null }
            if (action === 'development_overview') return { kind: 'development_overview', record: { ...contact, activities: [], related_contacts: [] } }
          }
          const fixtures = {
            get_status_colors: { kind: 'status_colors', colors: {} },
            list_fields: { kind: 'fields', fields: [] }, list_views: { kind: 'views', views: [] },
            state_catalog: { kind: 'state_catalog', options },
            list_contacts: { kind: 'contacts', rows: [], has_more: false },
            customer_stats: { kind: 'customer_stats', active: 0, priority: 0, sample: 0, in_progress: 0, won: 0 },
            preview_contacts: { kind: 'contact_preview', total: 0, rows: [] },
            reply_updates: { kind: 'reply_updates', count: 0, cursor: 0 },
            accounts: { kind: 'accounts', rows: [account] },
            agent_mail_settings: { kind: 'agent_mail_settings', policy: { mode: 'manual' }, automatic_available: false },
            list: { kind: 'rows', rows, has_more: false },
            get: { kind: 'message', record: { ...row, body: '请提供样品资料。', attachments: [] } },
            thread: { kind: 'thread', has_more: false, messages: [
              { ...row, id: 'mail-a', subject: '样品寄送 · 交期', body: 'First message', attachments: ['PI.pdf', 'Order.pdf'] },
              { ...row, id: 'mail-b', subject: '确认包装', body: 'Second message', attachments: [] },
              { ...row, id: 'mail-c', subject: '样品寄送 · 物流', body: 'Third message', attachments: ['Tracking.pdf'] },
            ] },
            discovery_detail: { kind: 'discovery_record', record: { target, state: 'pending', classification: 'business_reply',
              note: '询盘', contact_id: null, lead_id: 'lead-1', external_sent_id: null, sent: [], contacts: [], proposed: lead } },
          }
          if (fixtures[action]) return fixtures[action]
          throw Error('Unexpected fixture request ' + channel + ' ' + action)
        } }
      })
      await page.goto('http://127.0.0.1:' + server.address().port)
      await page.locator('.customer-data').waitFor()
      if (viewport.width === 1280) {
        await checkMailDesk(page)
        assert.deepEqual(errors, [])
        await page.close()
        console.log('Mail search, divider, keyboard and reply return passed')
        continue
      }
      if (await page.locator('.app-nav button[aria-label="邮件中心子菜单"]').count()) {
        await page.locator('.app-nav button[aria-label="邮件中心子菜单"]').click()
        await page.locator('.app-nav-popover button').filter({ hasText: '客户来信待核对' }).click()
      } else {
        await page.locator('.app-nav button[aria-label="邮件中心"]').click()
        await page.locator('.mail-folders button').filter({ hasText: '客户来信待核对' }).click()
      }
      await page.getByText('Agent 提交的客户资料').waitFor()
      if (viewport.width === 1366 || viewport.width === 700) {
        await page.getByRole('button', { name: '打开完整会话' }).click()
        await page.getByRole('button', { name: /查看同一会话/ }).click()
        await page.getByLabel('查找本页会话内容').fill('样品寄送')
        await page.getByRole('button', { name: '连续对照' }).click()
        const comparison = page.getByRole('dialog', { name: '邮件对照阅读' })
        await comparison.getByText('First message').waitFor()
        await comparison.getByLabel('对照查找附件').fill('PI.pdf')
        await comparison.getByRole('button', { name: '对照下一封' }).click()
        await comparison.getByText('Third message').waitFor()
        await comparison.getByText('Tracking.pdf').waitFor()
        await page.keyboard.press('Alt+ArrowUp')
        await comparison.getByText('First message').waitFor()
        assert.equal(await comparison.getByLabel('对照查找附件').inputValue(), '')
        await comparison.getByRole('button', { name: '对照下一封' }).click()
        await comparison.getByRole('button', { name: '定位原附件 1' }).click()
        await page.locator('.thread-layout li:focus').filter({ hasText: 'Tracking.pdf' }).waitFor()
        await page.getByRole('button', { name: '返回邮件详情' }).click()
      }
      await page.getByRole('button', { name: '从邮件建档' }).click()
      await page.getByRole('button', { name: '添加电话', exact: true }).click()
      await page.getByRole('button', { name: '添加领英', exact: true }).click()
      assert.equal(await page.locator('.field').filter({ hasText: '渠道类型' }).last().locator('.ftw-select-trigger').innerText(), '领英')

      const source = page.locator('.field').filter({ hasText: '客户来源' }).locator('.ftw-select-trigger')
      await source.click()
      await page.getByPlaceholder('搜索选项…').fill('来源选项11')
      await page.getByRole('option', { name: '来源选项11', exact: true }).click()
      assert.match(await source.innerText(), /来源选项11/, '可搜索下拉框应正常选择')

      const channel = page.locator('.field').filter({ hasText: '渠道类型' }).last().locator('.ftw-select-trigger')
      await channel.click()
      await page.getByRole('option', { name: 'WhatsApp', exact: true }).click()
      assert.match(await channel.innerText(), /WhatsApp/, '选择渠道后应更新可见选项')
      await page.waitForTimeout(250) // Let the select's closing animation release its scroll lock.
      await channel.focus()
      await page.keyboard.press('Enter')
      await page.getByRole('option', { name: 'WhatsApp', exact: true }).waitFor()
      await page.waitForTimeout(200)
      await page.keyboard.press('Home')
      await page.waitForTimeout(100)
      await page.keyboard.press('ArrowDown')
      await page.waitForTimeout(100)
      await page.keyboard.press('Enter')
      assert.match(await channel.innerText(), /电话/, '下拉框应支持键盘选择')
      await page.waitForTimeout(250)

      await page.evaluate(() => window.scrollTo(0, 10000))
      const layout = await page.evaluate(() => ({
        scrollY, documentHeight: document.documentElement.scrollHeight, innerHeight,
        shellTop: document.querySelector('.app-shell').getBoundingClientRect().top,
      }))
      assert.equal(layout.scrollY, 0, `${viewport.width}px: 文档本身不应滚动`)
      assert.ok(layout.documentHeight <= layout.innerHeight + 1, `${viewport.width}px: 页面不应出现多余高度`)
      assert.equal(layout.shellTop, 0, `${viewport.width}px: 工作台不应移出视口`)

      if (viewport.width >= 920) {
        const reader = page.locator('.mail-reader')
        const list = page.locator('.mail-list-scroll')
        await list.evaluate(element => { element.scrollTop = 0 })
        const listBox = await list.boundingBox()
        await page.mouse.move(listBox.x + listBox.width / 2, listBox.y + Math.min(60, listBox.height / 2))
        await page.mouse.wheel(0, 700)
        await page.waitForTimeout(100)
        assert.ok(await list.evaluate(element => element.scrollTop > 0), `${viewport.width}px: 邮件列表仍应滚动`)
        await reader.evaluate(element => { element.scrollTop = 0 })
        const box = await reader.boundingBox()
        await page.mouse.move(box.x + box.width - 30, box.y + Math.min(100, box.height / 2))
        await page.mouse.wheel(0, 1100)
        await page.waitForTimeout(100)
        assert.ok(await reader.evaluate(element => element.scrollTop > 0), `${viewport.width}px: 客户表单仍应滚动`)
        assert.equal(await page.evaluate(() => scrollY), 0, `${viewport.width}px: 表单滚动不应拖动工作台`)
      }
      await page.getByRole('button', { name: '保存客户' }).scrollIntoViewIfNeeded()
      assert.equal(await page.evaluate(() => scrollY), 0, `${viewport.width}px: 聚焦操作不应拖动工作台`)
      assert.deepEqual(errors, [])
      await page.close()
      console.log(`Mail review scroll passed at ${viewport.width}x${viewport.height}`)
    }
  } finally {
    await browser?.close()
    server.close()
  }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
