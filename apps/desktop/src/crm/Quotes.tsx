import { OpportunityButton } from './OpportunityEntry'
import { useId, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CopyPlus, Plus, Trash2 } from 'lucide-react'
import { usePendingEdit } from '../ui/LeaveGuard'
import { type Activity, dateInput, dateLabel, fromDateInput, request, sourceLabel } from './api'
import { Empty, Field, Pagination, Problem } from './components'
import { blankItem, blankQuote, quoteCategory, quoteProblem, quoteJson, readQuote, type Quote } from './quote'
import './quotes.css'

function number(value: string) {
  if (!value) return '—'
  const [whole, fraction] = value.split('.')
  return BigInt(whole).toLocaleString('en-US') + (fraction ? '.' + fraction : '')
}

export function QuoteDetails({ event }: { event: Activity }) {
  const quote = readQuote(event)
  if (!quote) return <p className="alert warning" role="alert">报价格式异常，原记录已保留，请核对来源。</p>
  return <div className="quote-details">
    <div className="quote-terms"><strong>{quote.currency}</strong>{quote.terms && <span>{quote.terms}</span>}</div>
    <table aria-label="报价明细"><thead><tr><th>型号</th><th>数量</th><th>单价</th></tr></thead>
      <tbody>{quote.items.map((item, index) => <tr key={index}>
        <td>{item.model}</td><td>{number(item.quantity)}</td><td>{number(item.unit_price)}</td>
      </tr>)}</tbody></table>
    {(quote.freight || quote.total) && <div className="quote-totals">
      {quote.freight && <span>运费 {quote.currency} {number(quote.freight)}</span>}
      {quote.total && <strong>报价总额 {quote.currency} {number(quote.total)}</strong>}
    </div>}
    {quote.remarks && <p className="long-text">{quote.remarks}</p>}
  </div>
}

type Editor = { activity?: Activity; copy?: boolean }

export function QuoteRecords({ contactId, archived }: { contactId: string; archived: boolean }) {
  const [offset, setOffset] = useState(0)
  const [editor, edit] = useState<Editor | null>(null)
  const query = useQuery({
    queryKey: ['activities', contactId, 'quote_record', offset],
    queryFn: () => request({ action: 'list_activities', contact_id: contactId, event_type: 'quote_record', offset }, 'activities'),
  })
  const data = query.data
  const editable = !archived && !editor
  return <section className="panel quote-records">
    <div className="section-heading"><h2>报价记录 {data && <small>{offset || data.has_more ? '本页 ' : ''}{data.rows.length} 次</small>}</h2>
      {editable && <button className="button primary" onClick={() => edit({})}><Plus size={15} />新增报价</button>}
    </div>
    {editor && !archived && <QuoteEditor {...editor} contactId={contactId} close={created => { edit(null); if (created) setOffset(0) }} />}
    {query.isPending && <Empty>正在读取报价…</Empty>}
    {query.isError && <Problem error={query.error} />}
    {data && <>
      {!data.rows.length && !editor && <Empty>暂无报价记录</Empty>}
      {data.rows.map((row, index) => <article className="quote-entry" key={row.id}>
        <header><time>{dateLabel(row.occurred_at)}</time>
          {!offset && !index && <span className="quote-latest">最新报价</span>}
          <small>{sourceLabel(row.source)}</small>
          {editable && readQuote(row) && <div className="row-actions">
            <OpportunityButton contact={contactId} origin={{kind:"activity",id:row.id,revision:row.revision}} />
            <button className="text-button" onClick={() => edit({ activity: row, copy: true })}><CopyPlus size={14} />另报新价</button>
            <button className="text-button" onClick={() => edit({ activity: row })}>编辑</button>
          </div>}
        </header>
        <QuoteDetails event={row} />
      </article>)}
      {!editor && <Pagination offset={offset} more={data.has_more} change={setOffset} />}
    </>}
  </section>
}

export function QuoteEditor({ contactId, activity, copy, close }: Editor & { contactId: string; close: (created?: boolean) => void }) {
  const listId = useId()
  const cache = useQueryClient()
  const existing = copy ? undefined : activity
  const [initial] = useState(() => activity ? readQuote(activity) : blankQuote())
  const [quote, setQuote] = useState<Quote>(() => initial ?? blankQuote())
  const [originalTime] = useState(() => existing?.occurred_at ?? Math.floor(Date.now() / 1000))
  const [when, setWhen] = useState(dateInput(originalTime))
  const [error, setError] = useState('')
  const dirty = initial !== quote || when !== dateInput(originalTime)
  const save = useMutation({
    mutationFn: async (asNew: boolean) => {
      const occurred = asNew && existing ? Math.floor(Date.now() / 1000)
        : when === dateInput(originalTime) ? originalTime : fromDateInput(when)
      if (occurred == null || !Number.isFinite(occurred)) throw Error('请选择报价时间。')
      const input = {
        contact_id: contactId, occurred_at: occurred, event_type: 'note' as const, followup_category: quoteCategory,
        summary: '报价', details: quoteJson(quote), channel: '', customer_feedback: '', counts_as_contact: false,
      }
      return existing && !asNew
        ? request({ action: 'update_activity', id: existing.id, expected_revision: existing.revision, input }, 'saved')
        : request({ action: 'save_activity', id: null, input }, 'saved')
    },
    onSuccess: async (_, asNew) => {
      await Promise.all([['activities'], ['contact', contactId], ['development-overview', contactId], ['global-search']]
        .map(queryKey => cache.invalidateQueries({ queryKey })))
      close(!existing || asNew)
    },
  })
  const leave = usePendingEdit('报价记录', dirty, save.isPending)
  const submit = (asNew: boolean) => {
    const problem = quoteProblem(quote)
    setError(problem)
    if (!problem && !save.isPending) save.mutate(asNew)
  }
  function change(patch: Partial<Quote>) { setQuote(prev => ({ ...prev, ...patch })); setError('') }
  const add = () => change({ items: [...quote.items, blankItem()] })
  if (!initial) return <div role="alert">报价格式异常，原记录已保留。<button className="button" onClick={() => close()}>关闭</button></div>
  return <form className="quote-editor" onSubmit={e => { e.preventDefault(); submit(false) }}>
    <fieldset disabled={save.isPending}>
      <legend>{existing ? '编辑报价' : copy ? '另报新价' : '新增报价'}{activity && ' · ' + activity.contact_name}</legend>
      <div className="quote-fields">
        <Field label="报价时间"><input required type="datetime-local" value={when} onChange={e => setWhen(e.target.value)} /></Field>
        <Field label="币种"><input required list={listId + '-currency'} value={quote.currency} onChange={e => change({ currency: e.target.value.toUpperCase() })} /></Field>
        <Field label="贸易条款"><input list={listId + '-terms'} placeholder="FOB / DDP" value={quote.terms} onChange={e => change({ terms: e.target.value })} /></Field>
      </div>
      <datalist id={listId + '-currency'}>{['USD','EUR','CNY','GBP','JPY','HKD','AUD','CAD'].map(v => <option value={v} key={v} />)}</datalist>
      <datalist id={listId + '-terms'}>{['FOB','DDP','EXW','CIF','CFR','FCA','DAP'].map(v => <option value={v} key={v} />)}</datalist>
      <div className="quote-line" aria-hidden="true"><span>型号 *</span><span>数量</span><span>单价</span></div>
      {quote.items.map((item, i) => <div className="quote-line" key={i}>
        {(['model','quantity','unit_price'] as const).map((key, j) => <input key={key}
          aria-label={'第' + (i + 1) + '行' + ['型号','数量','单价'][j]} required={!j} autoFocus={!i && !j}
          inputMode={j ? 'decimal' : 'text'} value={item[key]}
          onChange={e => change({ items: quote.items.map((row, n) => n === i ? { ...row, [key]: e.target.value } : row) })}
          onKeyDown={e => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
            e.preventDefault()
            const form = e.currentTarget.form
            const next = i * 3 + j + (e.shiftKey ? -1 : 1)
            if (next === quote.items.length * 3) add()
            requestAnimationFrame(() => form?.querySelectorAll<HTMLInputElement>('.quote-line input')[next]?.focus())
          }} />)}
        <button type="button" className="text-button" aria-label={'删除第' + (i + 1) + '行'} disabled={quote.items.length === 1}
          onClick={() => change({ items: quote.items.filter((_, n) => i !== n) })}><Trash2 size={15} /></button>
      </div>)}
      <button type="button" className="text-button" onClick={add}><Plus size={14} />添加型号</button>
      <div className="quote-fields">
        <Field label="运费"><input inputMode="decimal" value={quote.freight} onChange={e => change({ freight: e.target.value })} /></Field>
        <Field label="报价总额"><input inputMode="decimal" placeholder="手工填写" value={quote.total} onChange={e => change({ total: e.target.value })} /></Field>
      </div>
      <Field label="备注"><textarea rows={2} value={quote.remarks} onChange={e => change({ remarks: e.target.value })} /></Field>
      {existing && <p className="alert warning">保存修改会更新原报价。若是重新定价，请另存为今天的新报价，保留旧价。</p>}
      {error && <p role="alert" className="alert error">{error}</p>}
      {save.isError && <Problem error={save.error} />}
      <div className="row-actions">
        {existing && <button type="button" className="button" onClick={() => submit(true)}>另存为新报价</button>}
        <button className="button primary" type="submit" disabled={!!existing && !dirty}>{save.isPending ? '保存中…' : existing ? '保存修改' : '保存报价'}</button>
        <button className="button" type="button" onClick={() => leave(() => close())}>取消</button>
      </div>
    </fieldset>
  </form>
}
