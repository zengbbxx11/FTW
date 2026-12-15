import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { FileText, Mail, MessageSquare, Send } from 'lucide-react'
import { activityTypes, companyFileTarget, dateLabel, request, type CompanyRelatedRecord, type VisitFiles } from './api'
import { CompanyFind, moveCompanyFocus, useCompanyRows } from './CompanyFind'
import type { VisitPerson } from './CompanyPager'
import { Empty, Pagination, Problem } from './components'

const sources = [
  { key: 'document', label: '客户资料', icon: FileText },
  { key: 'inbox', label: '来信附件', icon: Mail },
  { key: 'outbound', label: '发件附件', icon: Send },
]

function CompanyFile({ item, files }: { item: CompanyRelatedRecord; files: VisitFiles }) {
  const target = companyFileTarget(item)
  const source = sources.find(option => option.key === item.category)
  const Icon = source?.icon ?? FileText
  const location = target && target.origin !== 'document' ? ' · 第 ' + (target.index + 1) + ' 个附件' : ''
  return <li data-origin={item.category}>
    <span className="company-related-icon" aria-hidden="true"><Icon /></span>
    <div>
      {target ? <button className="text-button company-file-title" data-company-record={item.id}
        title={target.origin === 'document' ? '定位客户资料' : '在原邮件中定位附件'}
        onClick={() => files(item.contact_id, target)}>{item.title}</button> : <strong>{item.title}</strong>}
      <small>{item.contact_name} · {source?.label ?? '来源待核对'}{location} · {dateLabel(item.occurred_at)}
        {!target && ' · 无法直接定位'}</small>
    </div>
    <button className="text-button" data-company-record={!target ? item.id : undefined}
      title={'查看 ' + item.contact_name + ' 的全部文件'} onClick={() => files(item.contact_id)}>客户文件</button>
  </li>
}

export function CompanyRelated({ anchor, category, openContact, openActivity, files }: {
  anchor: string; category: 'activities' | 'documents'; openContact: VisitPerson
  openActivity: (contact: string, activity: string) => void; files: VisitFiles
}) {
  const [offset, setOffset] = useState(0)
  const [origin, setOrigin] = useState('')
  const query = useQuery({ queryKey: ['contacts', 'company-records', anchor, category, offset],
    queryFn: () => request({ action: 'company_records', anchor_id: anchor, category, offset }, 'company_records') })
  const documents = category === 'documents'
  const rows = query.data?.rows ?? []
  const { matches, search, resetPerson } = useCompanyRows(rows, row => [dateLabel(row.occurred_at)])
  const shown = origin ? matches.filter(item => item.category === origin) : matches
  return <section className="panel company-related" onKeyDown={moveCompanyFocus}>
    <h2>{documents ? '相关文件' : '沟通记录'}</h2>
    <p className="muted">{documents ? '点击文件名查看客户资料或定位原邮件附件。' : '按已关联联系人汇总，原始记录仍属于各自的联系人。'}</p>
    {query.isError && <Problem error={query.error} />}{query.isPending && <Empty>正在读取…</Empty>}
    {query.data && !rows.length && <Empty>暂无相关记录。</Empty>}
    {rows.length > 0 && <>
      <CompanyFind label={documents ? '本页查找文件' : '本页查找沟通记录'}
        hint={documents ? '联系人、文件名或日期' : '联系人、跟进标题或日期'} {...search} count={shown.length} />
      {documents && <div className="company-file-sources" role="group" aria-label="本页文件来源">
        <button type="button" aria-pressed={!origin} onClick={() => setOrigin('')}>全部 <span>{matches.length}</span></button>
        {sources.map(source => <button type="button" key={source.key} aria-pressed={origin === source.key}
          onClick={() => setOrigin(source.key)}>{source.label} <span>{matches.filter(row => row.category === source.key).length}</span></button>)}
      </div>}
      {!shown.length ? <Empty>本页没有匹配的记录。</Empty> : <ul>{shown.map(item => documents
        ? <CompanyFile key={item.id} item={item} files={files} />
        : <li key={item.id}><span className="company-related-icon" aria-hidden="true"><MessageSquare /></span>
          <div><button data-company-record={item.id} className="text-button" onClick={() => openActivity(item.contact_id, item.id)}>{item.title || '查看跟进'}</button>
            <small>{item.contact_name} · {activityTypes[item.category as keyof typeof activityTypes] ?? item.category} · {dateLabel(item.occurred_at)}</small></div>
          <button className="text-button" onClick={() => openContact(item.contact_id)}>查看联系人</button>
        </li>)}</ul>}
    </>}
    {query.data && <Pagination offset={offset} more={query.data.has_more} change={next => {
      resetPerson(); setOrigin(''); setOffset(next)
    }} />}
  </section>
}
