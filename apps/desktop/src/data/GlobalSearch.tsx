import { previewKeys } from '../ui/previewKeys'
import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, Search } from 'lucide-react'
import { dateLabel, outreachLabels, request, stages } from '../crm/api'
import { Empty, Pagination } from '../crm/components'
import { DataError } from './DataError'
import { send, type SearchCategory, type SearchHit } from './api'
import { categories, hitKey, icons, MatchText, recordNames, RelatedDestinations, type SearchAction } from './searchDisplay'

function hitTitle(row: SearchHit) { return row.title || '（无主题）' }

export type SearchPosition = { category: SearchCategory; offset: number; selection: string }
export function GlobalSearch({ keyword, setKeyword, focus, initial, open }: {
  initial?: SearchPosition
  keyword: string; setKeyword: (keyword: string) => void; focus: number; open: (hit: SearchHit, position: SearchPosition, action?: SearchAction) => void
}) {
  const inputNode = useRef<HTMLInputElement>(null)
  const [input, setInput] = useState(keyword)
  const [category, setCategory] = useState<SearchCategory>(initial?.category ?? 'all')
  const [offset, setOffset] = useState(initial?.offset ?? 0)
  const [selection, setSelection] = useState(initial?.selection ?? '')
  const results = useRef<HTMLUListElement>(null)
  const restore = useRef(initial?.selection)
  useEffect(() => { inputNode.current?.focus(); inputNode.current?.select() }, [focus])

  const query = useQuery({ queryKey: ['global-search', keyword, category, offset], enabled: Boolean(keyword),
    queryFn: () => send({ action: 'search', keyword, category, offset }, 'search') })
  const rows = query.data?.rows ?? []
  const result = selection ? rows.find(row => hitKey(row) === selection) : rows[0]
  useEffect(() => {
    if (!query.data || !restore.current) return
    if (restore.current === selection) results.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.focus()
    restore.current = undefined
  }, [query.data, selection])
  function visit(row: SearchHit, action?: SearchAction) {
    open(row, { category, offset, selection: hitKey(row) }, action)
  }
  function submit() {
    setKeyword(input.trim())
    setOffset(0)
    setSelection('')
  }

  return <div className="global-search">
    <header className="page-heading"><div><h1>全局搜索</h1><p>查找客户、邮件、跟进记录和关联文件</p></div></header>
    <form className="panel global-search-form" onSubmit={event => { event.preventDefault(); submit() }}>
      <Search aria-hidden="true" /><input ref={inputNode} type="search" aria-label="全局搜索关键词" placeholder="输入客户名称、邮件主题或文件名"
        maxLength={160} value={input} onKeyDown={event => {
          if (event.key !== 'ArrowDown' || event.nativeEvent.isComposing || input.trim() !== keyword) return
          const list = results.current
          const button = list?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]') ?? list?.querySelector('button')
          if (button) { event.preventDefault(); button.focus() }
        }} onChange={event => setInput(event.target.value)} />
      <kbd aria-hidden="true">↓ 进入结果</kbd>
      <button type="submit" className="button primary" disabled={!keyword && !input.trim()}><Search aria-hidden="true" />搜索</button>
    </form>
    {query.isError && <DataError error={query.error} />}
    {!keyword && <section className="panel global-search-start">
      <span className="global-search-start-icon"><Search aria-hidden="true" /></span>
      <h2>从这里查找工作记录</h2>
      <p>输入关键词并按 Enter，在同一个地方查找客户和相关业务信息。</p>
      <div className="row-actions global-search-tabs" role="group" aria-label="预选查找范围">
        {(Object.keys(categories) as SearchCategory[]).map(key => <button type="button" className="button" key={key}
          aria-pressed={key === category} onClick={() => { setCategory(key); inputNode.current?.focus() }}>{categories[key]}</button>)}
      </div>
    </section>}
    {keyword && query.isPending && <section className="panel"><Empty>正在搜索工作台…</Empty></section>}
    {query.data && <>
      <div className="row-actions global-search-tabs" role="group" aria-label="搜索结果类别">
        {(Object.keys(categories) as SearchCategory[]).map(key => <button key={key} type="button" className="button" aria-pressed={category === key}
          onClick={() => { setCategory(key); setOffset(0); setSelection('') }}>{categories[key]} <span>{query.data.counts[key]}</span></button>)}
      </div>
      <div className="global-search-layout" data-preview={Boolean(result)}>
        <section className="panel global-search-results" aria-label="搜索结果">
          <div className="section-heading"><h2>「{keyword}」的搜索结果</h2>
            <small>按相关性排序 · {rows.length ? (offset + 1) + '–' + (offset + rows.length) + ' / ' : ''}{query.data.counts[category]}</small></div>
          {!result && selection && <p role="status" className="review-notice">之前选择的记录已不在本页，请重新选择。</p>}
          {rows.length ? <ul ref={results} onKeyDown={event => {
            if (event.key === 'Escape') { event.preventDefault(); inputNode.current?.focus() }
            else previewKeys(event)
          }}>{rows.map(row => {
            const Icon = icons[row.category]
            return <li key={hitKey(row)}><button type="button" data-preview="" aria-pressed={result === row} onClick={() => setSelection(hitKey(row))}
              onDoubleClick={() => visit(row)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); visit(row) } }}>
              <span className="dashboard-symbol" data-type={row.category}><Icon aria-hidden="true" /></span>
              <span className="search-result-title"><strong><MatchText text={hitTitle(row)} term={keyword} /></strong><small>{recordNames[row.target.record_type]}
                {row.detail && <> · <MatchText text={row.detail} term={keyword} /></>}</small></span>
              {row.occurred_at>0&&<time>{row.category==='customer'?'资料更新 · ':''}{dateLabel(row.occurred_at)}</time>}
            </button></li>
          })}</ul> : <Empty>没有找到和「{keyword}」匹配的{category === 'all' ? '记录' : categories[category]}。</Empty>}
          <Pagination offset={offset} more={query.data.counts[category] > offset + 20} change={next => { setOffset(next); setSelection('') }} />
        </section>
        {result && <Preview key={hitKey(result)} result={result} keyword={keyword} open={action => visit(result, action)} />}
      </div>
    </>}
  </div>
}

function Preview({ result, keyword, open }: { result: SearchHit; keyword: string; open: (action?: SearchAction) => void }) {
  const id = result.target.record_type === 'customer' ? result.target.id : null
  const query = useQuery({ queryKey: ['contact', id], enabled: Boolean(id),
    queryFn: () => request({ action: 'get_contact', id: id! }, 'contact') })
  const contact = query.data?.record
  const label = { customer: '打开客户详情', activity: '打开跟进记录', mail: '打开邮件',
    file: result.target.record_type === 'document' ? '打开客户文件' : '定位邮件附件' }[result.category]
  return <aside className="panel global-search-preview" aria-label="搜索结果快速预览">
    <div className="section-heading"><h2>快速预览</h2><span className="global-search-badge">{recordNames[result.target.record_type]}</span></div>
    <h3><MatchText text={hitTitle(result)} term={keyword} /></h3>
    {id && query.isPending && <p className="muted" role="status">正在读取客户概况…</p>}
    {id && query.isError && <DataError error={query.error} />}
    <dl className="review-properties">
      {contact ? <>
        {contact.input.company_name && <div><dt>公司</dt><dd>{contact.input.company_name}</dd></div>}
        {contact.input.country_region && <div><dt>国家或地区</dt><dd>{contact.input.country_region}</dd></div>}
        <div><dt>客户阶段</dt><dd>{stages[contact.input.stage as keyof typeof stages] ?? contact.input.stage}</dd></div>
        <div><dt>邮件开发状态</dt><dd>{outreachLabels[contact.mail_outreach.status]}</dd></div>
        <div><dt>最近联系</dt><dd>{dateLabel(contact.effective_last_contact_at)}</dd></div>
      </> : result.detail && <div><dt>{result.category === 'mail' ? '邮箱' : '关联资料'}</dt><dd>{result.detail}</dd></div>}
      <div><dt>{result.category === 'customer' ? '更新时间' : '记录时间'}</dt><dd>{dateLabel(result.occurred_at)}</dd></div>
    </dl>
    {result.preview && <p className="global-search-excerpt"><MatchText text={result.preview} term={keyword} /></p>}
    <button type="button" className="button primary" onClick={() => open()}><ArrowRight aria-hidden="true" />{label}</button>
    <RelatedDestinations hit={result} open={open} />
  </aside>
}
