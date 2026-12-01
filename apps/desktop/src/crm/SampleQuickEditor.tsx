import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Select } from '../ui/Select'
import { Field, Problem } from './components'
import { batchStates, orderCall, orderStates, type Order, type OrderBatch } from './orderApi'

export function sampleSummary(orders: Order[]) {
  const samples = orders.filter(order => order.input.kind === 'sample')
  const active = samples.filter(order => !order.archived_at)
  if (!active.length) return samples.length ? { value: 'archived', label: '样品单已归档' } : null
  const values = [...new Set(active.map(order => order.input.status))]
  const value = values.length === 1 ? values[0] : 'multiple'
  return { value, label: value === 'multiple' ? '多种进度' : orderStates.sample[value] ?? value }
}

export function SampleQuickEditor({ contact, anchor, finish, showOrders }: {
  contact: string; anchor: HTMLElement; finish: (focus?: boolean) => void; showOrders: () => void
}) {
  const query = useQuery({ queryKey: ['orders', contact, true], refetchOnMount: 'always',
    queryFn: () => orderCall({ action: 'list', contact_id: contact, include_archived: true }, 'list') })
  const cache = useQueryClient()
  const [selected, setSelected] = useState('')
  const [choice, setChoice] = useState<{ key: string; value: string; order: Order; batch: OrderBatch | null } | null>(null)
  const popover = useRef<HTMLFormElement>(null)
  useEffect(() => {
    const form = popover.current!
    function place() {
      const rect = anchor.getBoundingClientRect()
      const left = Math.max(10, Math.min(rect.left, window.innerWidth - form.offsetWidth - 10))
      const top = rect.bottom + 8 + form.offsetHeight <= window.innerHeight ? rect.bottom + 6 : Math.max(10, rect.top - form.offsetHeight - 6)
      Object.assign(form.style, { left: `${left}px`, top: `${top}px` })
    }
    form.showPopover(); place()
    const observer = new ResizeObserver(place); observer.observe(form)
    window.addEventListener('resize', place); window.addEventListener('scroll', place, true)
    return () => { observer.disconnect(); window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true) }
  }, [anchor])
  const orders = (query.data?.orders ?? []).filter(order => order.input.kind === 'sample' && !order.archived_at)
  const key = selected || (orders.length === 1 ? `order:${orders[0].input.id}` : '')
  const targets = orders.flatMap(order => [
    { key: `order:${order.input.id}`, label: `${order.input.title} · 整体进度`, status: order.input.status, order, batch: null },
    ...order.batches.map((batch, index) => ({ key: `batch:${batch.input.id}`, label: `${order.input.title} · ${batch.input.reference || `批次 ${index + 1}`}`,
      status: batch.input.status, order, batch })),
  ])
  const target = targets.find(item => item.key === key)
  const value = choice?.key === key ? choice.value : target?.status ?? ''
  const save = useMutation({ mutationFn: async () => {
    if (!choice || choice.key !== key) throw new Error('请选择要修改的样品单或批次。')
    return choice.batch
      ? orderCall({ action: 'save_batch', input: { ...choice.batch.input, status: choice.value } }, 'saved')
      : orderCall({ action: 'save', input: { ...choice.order.input, status: choice.value } }, 'saved')
  }, onSuccess: async () => {
    await Promise.all(['orders', 'contacts', 'contact', 'development-overview', 'dashboard', 'sample-workspace'].map(name => cache.invalidateQueries({ queryKey: [name] })))
    finish()
  } })
  return <form ref={popover} popover="auto" className="cell-editor sample-quick-editor" aria-label="修改样品进度"
    onToggle={event => { if (event.newState === 'closed') finish(false) }}
    onSubmit={event => { event.preventDefault(); if (target && value !== target.status && !query.isFetching) save.mutate() }}>
    {query.isError && <Problem error={query.error} />}
    {query.isPending && <p>正在读取样品单…</p>}
    {query.data && !orders.length && <><p>样品单已归档，恢复后可以修改。</p><button type="button" className="button" onClick={showOrders}>查看归档单据</button></>}
    {orders.length > 0 && <>
      {targets.length > 1 && <Field label="修改哪一项"><Select value={key} onChange={event => { setSelected(event.target.value); setChoice(null); save.reset() }}>
        <option value="">请选择样品单或批次</option>{targets.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
      </Select></Field>}
      {target && <Field label={target.batch ? '这次寄送的进度' : '这笔样品单的进度'}><Select autoFocus statusField={target.batch ? undefined : 'sample'} value={value}
        onChange={event => {
          const next = event.target.value
          setChoice(current => current?.key === key ? { ...current, value: next } : { key, value: next, order: target.order, batch: target.batch })
        }}>
        {Object.entries(target.batch ? batchStates : orderStates.sample).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
      </Select></Field>}
      {target && <small>只修改所选{target.batch ? '批次' : '样品单'}，其他记录不变。</small>}
      {save.isError && <><Problem error={save.error} /><button type="button" className="text-button" onClick={() => { setChoice(null); save.reset(); void query.refetch() }}>刷新后重试</button></>}
      <div className="row-actions"><button className="button primary" disabled={!target || value === target.status || save.isPending || query.isFetching}>保存</button>
        <button type="button" className="button" onClick={() => finish()}>取消</button></div>
    </>}
  </form>
}
