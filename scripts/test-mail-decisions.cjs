// Browser-only UI regression with synthetic IPC. No real mailbox or customer data is used.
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

async function run() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  let browser
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.FTW_BROWSER_EXECUTABLE ? { executablePath: process.env.FTW_BROWSER_EXECUTABLE } : {}) })
    for (const viewport of [{ width: 1366, height: 768 }, { width: 700, height: 600 }]) {
      const page = await browser.newPage({ viewport })
      page.setDefaultTimeout(12000)
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      await page.addInitScript(() => {
        const row = { id: 'draft-1', contact_id: 'contact-1', account_id: 'account-1', recipient: 'customer@example.test',
          sender: 'sender@example.test', subject: '隔离测试邮件', body: '测试正文\n'.repeat(74), state: 'pending_approval', revision: 1,
          source: 'agent', updated_at: 1700000000, approval_expired: false, purpose: '', job_id: null, task_id: null,
          agent_name: null, business_purpose: null, business_purpose_revision: 0, business_purpose_source: null,
          account_active: true, attachments: ['PI.pdf', 'Label.png', 'PI.pdf'].map((filename, index) => ({
            filename, size: 800 + index, sha256: String(index).repeat(64), asset_id: null,
          })), approval_attempt: null, expires_at: null, outcome: null, thread_id: null,
          has_reply: false, data_epoch: 'fixture-epoch', trashed_at: null, manual_review_required: false,
          rejection_reason: null, rejected_at: null, recent_events: [
            { operation: 'request_approval', source: 'agent', created_at: 1700000000 },
            { operation: 'create', source: 'agent', created_at: 1699999800 },
          ] }
        const actions = []
        let version = 0
        window.fixtureActions = actions
        window.isTauri = true
        let maximized = false
        const later = { ...row, id: 'draft-2', subject: 'Packaging details · PO-26084', recipient: 'jane@example.test', body: 'Please verify carton labels.', attachments: [] }
        window.windowActions = []
        window.__TAURI_INTERNALS__ = { transformCallback(handler) { window.closeRequest = handler; return 1 }, metadata: { currentWindow: { label: 'main' } }, invoke: async (channel, payload = {}) => {
          if (channel === 'plugin:event|listen' && payload.event === 'tauri://close-requested') return 1
          if (channel.startsWith('plugin:window|')) {
            const action = channel.split('|')[1]
            window.windowActions.push([action, payload.value])
            if (action === 'is_decorated') return true
            if (action === 'is_maximized') return maximized
            if (action === 'toggle_maximize') maximized = !maximized
            return
          }
          if (channel === 'save_outbound_attachment') { window.fixtureAttachmentIndex = payload.index; return false }
          if (channel === 'core_changes') return { epoch: 'fixture-epoch', domains: { mail: version, contacts: 0 } }
          if (channel === 'check_for_update') return null
          if (channel === 'mcp_connection_config') return { command: 'C:\\fixture\\ftw-mcp.exe', args: [] }
          const command = payload.command ?? {}
          const action = command.action
          actions.push(structuredClone(command))
          if (action === 'list_drafts') {
            const visible = command.folder === 'trash' ? Boolean(row.trashed_at)
              : command.folder === 'returned' ? !row.trashed_at && row.manual_review_required && row.state === 'draft'
                : !row.trashed_at
            const records = visible ? [structuredClone(row)] : []
            if (command.folder === 'drafts') {
              if (row.manual_review_required) records.length = 0
              records.push(later)
            }
            return { kind: 'drafts', rows: records, has_more: false }
          }
          if (action === 'get_draft') return { kind: 'draft', record: structuredClone(command.id === later.id ? later : row) }
          if (action === 'request_approval') {
            if (command.expected.revision !== row.revision || command.expected.data_epoch !== row.data_epoch) throw Error('stale')
            row.recent_events.unshift({ operation: 'request_approval', source: 'manual', created_at: 1700000060 })
            row.state = 'pending_approval'; version++
            return { kind: 'saved', id: row.id }
          }
          if (action === 'reject_draft' || action === 'set_draft_trashed') {
            if (command.expected_revision !== row.revision || command.expected_epoch !== row.data_epoch) throw Error('fixture_revision_conflict')
            if (action === 'reject_draft') { row.manual_review_required = true; row.rejection_reason = command.reason; row.rejected_revision = row.revision; row.rejected_at = 1700000010 }
            else row.trashed_at = command.trashed ? 1700000001 : null
            row.recent_events.unshift({ operation: action === 'reject_draft' ? 'reject' : command.trashed ? 'trash' : 'restore',
              source: 'manual', created_at: 1700000000 + row.revision * 10 })
            row.state = 'draft'; row.revision++; version++
            return { kind: 'saved', id: row.id }
          }
          const fixtures = {
            get_status_colors: { kind: 'status_colors', colors: {} }, list_fields: { kind: 'fields', fields: [] },
            list_views: { kind: 'views', views: [] }, state_catalog: { kind: 'state_catalog', options: [] },
            list_contacts: { kind: 'contacts', rows: [], has_more: false },
            customer_stats: { kind: 'customer_stats', active: 0, priority: 0, sample: 0, in_progress: 0, won: 0 },
            preview_contacts: { kind: 'contact_preview', total: 0, rows: [] }, reply_updates: { kind: 'reply_updates', count: 0, cursor: 0 },
            accounts: { kind: 'accounts', rows: [] }, list: { kind: 'rows', rows: [], has_more: false },
            agent_mail_settings: { kind: 'agent_mail_settings', policy: { mode: 'manual' }, automatic_available: false },
          }
          if (fixtures[action]) return fixtures[action]
          throw Error('Unexpected fixture request ' + channel + ' ' + action)
        } }
      })
      await page.goto('http://127.0.0.1:' + server.address().port)
      await page.locator('.customer-data').waitFor()
      const controls = page.getByRole('group', { name: '窗口控制' })
      const windowButton = name => controls.getByRole('button', { name })
      await windowButton('最大化窗口').click()
      await windowButton('还原窗口').click()
      await windowButton('最大化窗口').waitFor()
      await windowButton('最小化窗口').click()
      assert.ok(await page.evaluate(() => window.windowActions.some(([name, value]) => name === 'set_decorations' && value === false)))
      assert.ok(await page.evaluate(() => window.windowActions.some(([name]) => name === 'minimize')))
      assert.ok(await page.locator('.workspace-topbar').evaluate(el => el.scrollWidth <= el.clientWidth))
      await page.locator('.app-nav button[aria-label="工作台设置"]').click()
      const styles = page.getByRole('group', { name: '窗口标题栏' })
      await styles.getByRole('button', { name: 'Windows 系统' }).click()
      await controls.waitFor({ state: 'hidden' })
      await styles.getByRole('button', { name: '航线一体式' }).click()
      await controls.waitFor()
      if (await page.locator('.app-nav button[aria-label="邮件中心子菜单"]').count()) {
        await page.locator('.app-nav button[aria-label="邮件中心子菜单"]').click()
        await page.locator('.app-nav-popover button').filter({ hasText: '草稿与审批' }).click()
      } else await page.locator('.app-nav button[aria-label="邮件中心"]').click()
      await page.locator('.mail-folders button').filter({ hasText: '草稿与审批' }).click()
      await page.getByRole('button', { name: '展开阅读' }).click()
      await page.locator('.draft-controls').waitFor()
      const flags = page.getByRole('group', { name: '当前修订附件核对' })
      assert.equal(await flags.getByRole('button').count(), 2)
      await flags.getByText('03 · 同名 · 校验值不同').click()
      await page.locator('.attachment-register li:nth-child(3):focus').waitFor()
      assert.equal(await page.locator('.mail-list-pane').isVisible(), false)
      const pager = page.getByRole('navigation', { name: '本页连续阅读' })
      await pager.getByRole('button', { name: '本页下一封' }).click()
      await page.locator('.mail-reader').getByText('Please verify carton labels.').waitFor()
      assert.equal(await page.locator('.mail-list-pane').isVisible(), false)
      assert.ok(await pager.getByRole('button', { name: '本页下一封' }).isDisabled())
      await pager.getByRole('button', { name: /本页 2/ }).click()
      await page.getByLabel('查找本页邮件').fill('customer@')
      await page.getByLabel('查找本页邮件').press('Enter')
      await page.locator('.mail-reader:focus').waitFor()
      await page.keyboard.press('F6')
      await page.locator('[data-mail-row][aria-pressed=true]:focus').waitFor()
      await page.keyboard.press('ArrowDown')
      await page.locator('[data-mail-row]:focus').filter({ hasText: 'Packaging details' }).waitFor()
      await page.keyboard.press('F6')
      await page.locator('.mail-reader:focus').waitFor()
      await page.keyboard.press('Alt+ArrowUp')
      await page.locator('.mail-reader').getByRole('heading', { name: '隔离测试邮件' }).waitFor()
      await page.locator('.mail-list-pane').waitFor()
      const compare = page.getByRole('dialog', { name: '邮件对照阅读' })
      await page.getByRole('button', { name: '对照阅读' }).click()
      await compare.getByText('customer@example.test', { exact: true }).waitFor()
      await compare.getByRole('button', { name: '放大正文' }).click()
      await compare.getByRole('button', { name: '收起信息' }).click()
      assert.equal(await compare.locator('aside').isVisible(), false)
      await compare.getByRole('button', { name: '收发与附件' }).click()
      await page.keyboard.press('Control+f')
      await compare.getByLabel('正文关键词').fill('测试正文')
      await compare.getByLabel('正文关键词').press('Shift+Enter')
      assert.equal(await compare.locator('[role=status]').innerText(), '74 / 74')
      await compare.getByLabel('对照查找附件').fill('pi.pdf')
      assert.equal(await compare.locator('li').count(), 2)
      assert.equal(await compare.getByText('同名文件').count(), 2)
      assert.ok(await compare.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight + 1))
      await compare.getByRole('button', { name: '定位原附件 3' }).click()
      await page.locator('.attachment-register li:nth-child(3):focus').waitFor()
      const fileFind = page.getByRole('searchbox', { name: '查找此邮件附件' })
      await fileFind.fill('pi.')
      await fileFind.press('Shift+Enter')
      await page.keyboard.press('ArrowUp')
      await page.locator('.attachment-register li:first-child:focus').waitFor()
      await page.keyboard.press('Escape')
      assert.ok(await fileFind.evaluate(input => document.activeElement === input))
      assert.equal(await page.locator('.attachment-register li').count(), 3)
      assert.equal(await page.locator('.attachment-register li[data-match]').count(), 2)
      await page.getByRole('button', { name: '定位第 3 件附件' }).click()
      const last = page.locator('.attachment-register li').nth(2)
      assert.ok(await last.evaluate(row => document.activeElement === row))
      await last.getByRole('button', { name: '另存附件' }).click()
      assert.equal(await page.evaluate(() => window.fixtureAttachmentIndex), 2)
      await page.getByRole('button', { name: '返回审核依据' }).click()
      assert.equal(await page.locator('.mail-reading-panel:focus').count(), 1)
      assert.equal(await page.locator('.draft-body').count(), 1)
      await page.getByRole('button', { name: '查找正文' }).click()
      const find = page.getByLabel('正文关键词')
      await find.fill('测试正文')
      await find.press('Shift+Enter')
      assert.equal(await page.locator('.draft-find [role=status]').innerText(), '74 / 74')
      assert.equal(await page.locator('.draft-body .mail-body').textContent(), '测试正文\n'.repeat(74))
      await find.press('Escape')
      await page.getByRole('button', { name: '驳回', exact: true }).click()
      const reason = page.getByLabel('驳回说明（可选）')
      await reason.waitFor()
      assert.ok(await reason.evaluate(field => {
        const rect = field.getBoundingClientRect()
        const reader = field.closest('.mail-reader').getBoundingClientRect()
        return field === document.activeElement && rect.top >= Math.max(0, reader.top) &&
          rect.bottom <= Math.min(window.innerHeight, reader.bottom)
      }), '长邮件的驳回框应立即可见并获得焦点')
      await reason.fill('补'.repeat(667))
      await page.getByText(/2001 \/ 2000 字节/).waitFor()
      assert.equal(await page.getByRole('button', { name: '确认驳回' }).isDisabled(), true)
      await reason.fill('请补充报价')
      await pager.getByRole('button', { name: '本页下一封' }).click()
      await page.locator('.leave-confirm[open]').getByRole('button', { name: '继续编辑' }).click()
      assert.equal(await reason.inputValue(), '请补充报价')
      await page.evaluate(() => window.closeRequest({ event: 'tauri://close-requested', id: 1 }))
      await page.locator('.leave-confirm[open]').getByRole('button', { name: '继续编辑' }).click()
      assert.equal(await page.evaluate(() => window.windowActions.some(([name]) => name === 'destroy')), false)
      await windowButton('关闭窗口').click()
      await page.locator('.leave-confirm[open]').getByRole('button', { name: '继续编辑' }).click()
      assert.equal(await page.evaluate(() => window.windowActions.some(([name]) => name === 'close')), false)
      assert.equal(await reason.inputValue(), '请补充报价')
      await page.getByRole('button', { name: '打开客户' }).click()
      await page.locator('.leave-confirm[open]').getByRole('button', { name: '继续编辑' }).click()
      assert.equal(await reason.inputValue(), '请补充报价')
      await page.getByRole('button', { name: '确认驳回' }).click()
      await page.locator('.draft-review').getByText('请补充报价').waitFor()
      await pager.getByText('不在本页').waitFor()
      const proceed = pager.getByRole('button', { name: '继续下一封' })
      await proceed.waitFor()
      assert.ok(await proceed.evaluate(el => document.activeElement === el))
      await proceed.press('Enter')
      await page.locator('.mail-reading-panel h2').getByText('Packaging details', { exact: false }).waitFor()
      await page.locator('.mail-reader:focus').waitFor()
      assert.equal(await pager.locator('.mail-receipt').count(), 0)
      await page.locator('.mail-folders button').filter({ hasText: '已退回' }).click()
      await page.getByRole('button', { name: '移到回收站' }).click()
      await page.locator('dialog[open]').getByRole('button', { name: '确认', exact: true }).click()
      await pager.getByText('已移入回收站').waitFor()
      await pager.getByRole('button', { name: '返回列表' }).waitFor()
      await page.locator('.mail-folders button').filter({ hasText: '回收站' }).click()
      await page.getByRole('button', { name: '恢复草稿' }).click()
      await pager.getByText('已恢复草稿').waitFor()
      await page.locator('.mail-folders button').filter({ hasText: '已退回' }).click()
      await page.locator('.draft-review').getByText('请补充报价').waitFor()
      const decisions = await page.evaluate(() => window.fixtureActions.filter(action => action.action === 'reject_draft' || action.action === 'set_draft_trashed'))
      assert.deepEqual(decisions.map(action => [action.action, action.expected_revision, action.expected_epoch, action.trashed]), [
        ['reject_draft', 1, 'fixture-epoch', undefined], ['set_draft_trashed', 2, 'fixture-epoch', true],
        ['set_draft_trashed', 3, 'fixture-epoch', false],
      ])
      const review = page.locator('.draft-review')
      await review.getByText('驳回修订 1').waitFor()
      await review.locator('summary').click()
      assert.deepEqual(await review.locator('li strong').allTextContents(), ['恢复草稿', '移入回收站', '驳回', '提交审核', '起草'])
      const capture = async name => {
        if (!process.env.FTW_REVIEW_SHOTS) return
        await page.waitForTimeout(250)
        await page.screenshot({ path: resolve(process.env.FTW_REVIEW_SHOTS, name + '-' + viewport.width + '.png') })
      }
      await capture('history')
      const again = page.getByRole('button', { name: '重新提交审核' })
      await again.click()
      const verify = page.getByRole('dialog', { name: '重新提交前核对' })
      await verify.getByText('请补充报价').waitFor()
      assert.ok(await verify.evaluate(el => el.scrollWidth <= el.clientWidth && el.querySelector('footer').getBoundingClientRect().bottom <= innerHeight))
      await capture('resubmit')
      await page.keyboard.press('Escape')
      assert.equal(await again.evaluate(el => el === document.activeElement), true)
      assert.equal(await page.evaluate(() => window.fixtureActions.some(c => c.action === 'request_approval')), false)
      await again.click()
      await verify.getByText('确认提交修订 4').click()
      await page.getByRole('button', { name: '人工批准' }).waitFor()
      await pager.getByText('已重新提交审核').waitFor()
      await review.getByText('上次驳回').waitFor()
      assert.deepEqual(await page.evaluate(() => window.fixtureActions.filter(c => c.action === 'request_approval').map(c => c.expected)),
        [{ revision: 4, data_epoch: 'fixture-epoch' }])
      assert.equal(await page.evaluate(() => window.fixtureActions.some(c => ['open_approval', 'send_approved'].includes(c.action))), false)
      await page.locator('.app-nav button[aria-label="使用指南"]').click()
      const guide = page.locator('.guide-workspace')
      await guide.getByRole('heading', { name: 'FTW 快速使用指南' }).waitFor()
      const extra = guide.getByText('视图、字段与颜色', { exact: true })
      assert.equal(await extra.locator('..').evaluate(node => node.open), false, '详细说明默认折叠')
      await extra.focus()
      await page.keyboard.press('Enter')
      assert.equal(await extra.locator('..').evaluate(node => node.open), true, '详细说明应支持键盘展开')
      await guide.getByRole('button', { name: '复制完整配置' }).waitFor()
      await windowButton('关闭窗口').click()
      assert.ok(await page.evaluate(() => window.windowActions.some(([name]) => name === 'close')))
      assert.deepEqual(errors, [])
      await page.close()
      console.log(`Mail decisions UI passed at ${viewport.width}x${viewport.height}`)
    }
  } finally { if (browser) await browser.close(); server.close() }
}

run().catch(error => { console.error(error); process.exitCode = 1 })
