import assert from 'node:assert/strict'
import test from 'node:test'
import { changedQueryKeys } from '../apps/desktop/src/data/changeKeys.ts'

const before = { epoch: 'old', domains: { contacts: 8, activity: 2, leads: 0, mail: 3, configuration: 1 } }

test('uses the previous revision to update exactly the affected views', () => {
  const customerWrite = { ...before, domains: { ...before.domains, contacts: 9 } }
  assert.deepEqual(changedQueryKeys(before, customerWrite), new Set(['contacts', 'contact', 'development-overview', 'contact-history', 'lead', 'sample-workspace', 'customer-files', 'audit', 'dashboard', 'data-overview', 'global-search', 'agent-runs', 'agent-run-mail', 'mail-analytics']))
  assert.deepEqual(changedQueryKeys(customerWrite, customerWrite), new Set())
  const activityWrite = { ...customerWrite, domains: { ...customerWrite.domains, activity: 3 } }
  assert.deepEqual(changedQueryKeys(customerWrite, activityWrite), new Set(['orders', 'contacts', 'contact', 'development-overview', 'activities', 'reply-updates', 'dashboard', 'sample-workspace', 'global-search']))
  const leadWrite = { ...before, domains: { ...before.domains, leads: 1 } }
  assert.deepEqual(changedQueryKeys(before, leadWrite), new Set(['leads', 'lead', 'contact', 'global-search', 'dashboard']))
})

test('refreshes customer worklist after a mail, contact or activity change', () => {
  for (const domain of ['mail', 'contacts', 'activity']) {
    const next = { ...before, domains: { ...before.domains, [domain]: before.domains[domain] + 1 } }
    assert.ok(changedQueryKeys(before, next).has('contacts'), domain)
  }
})

test('refreshes company files after documents or mail assets change', () => {
  for (const domain of ['customer_documents', 'mail_assets']) {
    const next = { ...before, domains: { ...before.domains, [domain]: 1 } }
    assert.ok(changedQueryKeys(before, next).has('contacts'), domain)
  }
})

test('refreshes mail on approval expiration and all profile views on restore', () => {
  const expired = { ...before, domains: { ...before.domains, mail_expiration: 1 } }
  assert.deepEqual(changedQueryKeys(before, expired), new Set(['mail-drafts', 'mail-draft', 'dashboard']))
  const restored = { ...before, epoch: 'restored' }
  const refreshed = changedQueryKeys(before, restored)
  for (const key of ['contacts', 'contact', 'activities', 'inbox', 'mail-draft', 'backups', 'crm-states']) {
    assert.ok(refreshed.has(key), key)
  }
})

test('refreshes external mail and review after a committed mail change', () => {
  const next = { ...before, domains: { ...before.domains, mail: 4 } }
  const refreshed = changedQueryKeys(before, next)
  for (const key of ['agent-mail-settings', 'mail-discovery', 'external-sent', 'external-sent-detail', 'external-sent-status', 'inbox', 'contacts']) {
    assert.ok(refreshed.has(key), key)
  }
})

test('refreshes opportunities and the compact handoff without reloading customer lists', () => {
  const updated = { ...before, domains: { ...before.domains, opportunities: 1 } }
  assert.deepEqual(changedQueryKeys(before, updated), new Set(['opportunities', 'development-overview']))
})

test('operations updates only the matching workspace and reminders', () => {
  assert.deepEqual(changedQueryKeys(before, { ...before, domains: { ...before.domains, operations: 5 } }), new Set(['operations']))
})
