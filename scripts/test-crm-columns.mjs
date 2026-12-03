import assert from 'node:assert/strict'
import { availableColumns, columnsWithDefaults, initialColumnsForView } from '../apps/desktop/src/crm/viewTypes.ts'

const available = availableColumns([])
for (const view of ['worklist', 'all']) {
  const columns = initialColumnsForView(view)
  for (const field of ['name', 'customer_source', 'mail_status', 'email']) {
    assert.equal(columns.find(column => column.field === field)?.hidden, false, `${view}: ${field}`)
  }
  assert.ok(columns.filter(column => column.field.startsWith('mail_') && column.field !== 'mail_status').every(column => column.hidden))
}

const saved = [
  { field: 'name', label: '联系人', width: 251, hidden: false },
  { field: 'mail_status', label: null, width: 154, hidden: true },
  { field: 'last_contact', label: null, width: 116, hidden: false },
]
const restored = columnsWithDefaults(saved, available, true)
assert.equal(restored.find(column => column.field === 'customer_source').hidden, false)
assert.equal(restored.find(column => column.field === 'mail_status').hidden, true)
assert.equal(restored.find(column => column.field === 'name').width, 251)
assert.equal(restored.find(column => column.field === 'mail_status').width, 154)
assert.deepEqual(saved.map(column => column.field), ['name', 'mail_status', 'last_contact'])
assert.equal(columnsWithDefaults(saved, available).find(column => column.field === 'customer_source').hidden, true)
console.log('CRM default columns and saved view preferences passed.')
