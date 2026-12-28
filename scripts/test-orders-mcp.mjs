import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import { createInterface } from 'node:readline'

const executable = path.resolve(process.argv[2] ?? 'target/debug')
const base = path.resolve('.ftw-dev')
await mkdir(base, { recursive: true })
const profile = await mkdtemp(path.join(base, 'order-mcp-fixture-'))
const core = spawn(path.join(executable, 'ftw-core.exe'), ['serve', '--dev-root', profile], { windowsHide: true, stdio: 'ignore' })
const client = spawn(path.join(executable, 'ftw-mcp.exe'), ['--dev-root', profile], { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] })
const lines = createInterface({ input: client.stdout })
const pending = new Map()
let next = 0
lines.on('line', line => {
  const message = JSON.parse(line)
  pending.get(message.id)?.(message)
})
function send(method, params = {}) {
  const id = ++next
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Timed out: ${method}`)) }, 25_000)
    pending.set(id, response => { clearTimeout(timer); pending.delete(id); resolve(response) })
    client.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
  })
}
async function call(name, fields = {}) {
  const response = await send('tools/call', { name, arguments: fields })
  assert.ok(!response.error && !response.result?.isError, JSON.stringify(response))
  const body=JSON.parse(response.result.content[0].text)
  if(name==='manage_customer_order' && body.data.kind==='saved'){
    const receipt=response.result.structuredContent
    assert.equal(receipt.entity_id,body.data.id)
    assert.equal(receipt.entity_version,body.data.revision)
    assert.equal(receipt.action,fields.command.action)
    if(fields.request_id.startsWith('orders-fixture-repeat-'))assert.equal(receipt.status,'no_change')
  }
  return body
}

try {
  const init = await send('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'ftw-orders-fixture', version: '1' } })
  assert.equal(init.result.protocolVersion, '2025-06-18')
  client.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
  const tools = (await send('tools/list')).result.tools
  assert.ok(tools.some(tool => tool.name === 'list_customer_orders'))
  assert.ok(tools.some(tool => tool.name === 'manage_customer_order'))
  assert.match(JSON.stringify(tools.find(tool => tool.name === 'manage_customer_order').inputSchema), /in_transit/)
  const customer = await call('create_customer', { request_id: 'orders-fixture-customer', display_name: 'Isolated order fixture' })
  const command = { action: 'save', input: { contact_id: customer.id, kind: 'sample', title: 'Fixture sample', status: 'planned', items: [
    { model: 'Model A', quantity: '3', unit_price: '0.1' }, { model: 'Model B', quantity: '2', unit_price: '1.25' },
  ] } }
  const saved = await call('manage_customer_order', { request_id: 'orders-fixture-save', command })
  assert.equal(saved.data.kind, 'saved')
  assert.deepEqual(await call('manage_customer_order', { request_id: 'orders-fixture-save', command }), saved)
  const listing = await call('list_customer_orders', { contact_id: customer.id })
  assert.equal(listing.data.orders.length, 1)
  assert.equal(listing.data.orders[0].calculated_total, '2.8')
  assert.equal(listing.data.orders[0].input.title, 'Fixture sample')
  const order = listing.data.orders[0]
  const batch = { action: 'save_batch', input: { order_id: order.input.id, expected_order_revision: order.revision,
    expected_epoch: order.epoch, reference: 'Fixture batch', status: 'in_transit', items: [{ item_id: order.input.items[0].id, quantity: '1' }] } }
  await call('manage_customer_order', { request_id: 'orders-fixture-batch', command: batch })
  const current = (await call('list_customer_orders', { contact_id: customer.id })).data.orders[0]
  assert.equal(current.batches.length, 1)
  assert.equal(current.batches[0].input.reference, 'Fixture batch')
  for (const [action, input] of [['save',current.input],['save_batch',current.batches[0].input]]) {
    await call('manage_customer_order', {request_id:'orders-fixture-repeat-'+action, command:{action,input}})
    const after=(await call('list_customer_orders',{contact_id:customer.id})).data.orders[0]
    assert.equal(after.revision,current.revision)
    assert.equal(after.batches[0].revision,current.batches[0].revision)
  }
  const stale = await send('tools/call', { name: 'manage_customer_order', arguments: {
    request_id: 'orders-fixture-stale', command: { action: 'save', input: { ...order.input, title: 'stale edit' } },
  } })
  assert.ok(stale.result?.isError)
  assert.match(JSON.stringify(stale), /crm_revision_conflict/)
  console.log('Isolated MCP order discovery, creation, retry and shared query passed.')
} finally {
  lines.close()
  client.stdin.end()
  if (client.exitCode === null) await new Promise(resolve => client.once('exit', resolve))
  if (core.exitCode === null) core.kill()
}
