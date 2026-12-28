import { dateLabel, methodKinds, addressIssueLabel, outreachLabels, sourceLabel, type Contact, type DevelopmentOverview } from './api'
import {OperationsButton} from './OperationsEntry'
import { CustomerIcon } from './CustomerIcon'
import type { ReactNode } from 'react'

export type OverviewSection = 'basic' | 'channels' | 'interests' | 'orders' | 'activity' | 'mail'

export function ContactOverview({ record, overview, loading, failed, customerSource, sync, open, journey, summary, company, files, copy }: {
  record: Contact; overview?: DevelopmentOverview; loading: boolean; failed: boolean; customerSource: string; sync: string
  journey: ReactNode; summary: ReactNode
  open: (section: OverviewSection) => void; company: () => void; files: () => void; copy: (value: string) => void
}) {
  const { input } = record
  const methods = [...input.methods].sort((a, b) => Number(b.is_primary) - Number(a.is_primary))
    .filter((method, index, sorted) => sorted.findIndex(item => item.kind === method.kind) === index)
  return <div className="contact-home-overview" aria-label="客户总览">
    <div className="contact-home-column panel contact-journey-column">
      <section className="contact-home-card">
        <div className="section-heading"><h2><CustomerIcon name="activity" />客户动态</h2><button type="button" className="text-button" onClick={() => open('activity')}>查看跟进记录 →</button></div>
        {journey}
      </section>
      <section className="contact-home-card">
        <div className="section-heading"><h2><CustomerIcon name="box" />采购需求</h2><button type="button" className="text-button" onClick={() => open('interests')}>查看采购需求 →</button></div>
        {input.main_need ? <p className="long-text">{input.main_need}</p> : <p className="muted">尚未填写主要需求。</p>}
        {input.interests.length > 0 && <ul className="contact-home-interests">{input.interests.slice(0, 3).map((interest, index) =>
          <li key={interest.id ?? index}>{interest.product_text}{interest.intent_quantity !== null ? ` · ${interest.quantity_is_estimate ? '约 ' : ''}${interest.intent_quantity.toLocaleString('zh-CN')} 件` : ''}</li>)}</ul>}
      </section>
      {summary}
      <div className="row-actions"><OperationsButton contact={record.id} section="tracking" label="跟进复盘"/><OperationsButton contact={record.id} section="health" label="资料核对"/></div>
    </div>
    <div className="contact-home-column panel contact-facts-column">
      <section className="contact-home-card">
        <div className="section-heading"><h2><CustomerIcon name="mail" />联系方式</h2><button type="button" className="text-button" onClick={() => open('channels')}>查看联系方式 →</button></div>
        {methods.length ? <ul className="contact-home-methods">{methods.map((method, index) => <li key={method.id ?? index}>
          <span>{methodKinds[method.kind]}</span><strong>{method.value}</strong><button type="button" className="text-button" aria-label={`复制${methodKinds[method.kind]}`} onClick={() => copy(method.value)}><CustomerIcon name="copy" /></button>
        </li>)}</ul> : <p className="muted">尚无联系渠道。</p>}
        <div className="row-actions"><button type="button" className="text-button" onClick={company}><CustomerIcon name="building" />公司联系人</button>
          <button type="button" className="text-button" onClick={files}><CustomerIcon name="note" />客户文件</button></div>
      </section>
      <section className="contact-home-card">
        <div className="section-heading"><h2><CustomerIcon name="send" />邮件开发</h2><button type="button" className="text-button" onClick={() => open('mail')}>查看邮件</button></div>
        {loading && <p className="muted" role="status">正在读取开发概况…</p>}
        {failed && <p className="alert warning" role="status">开发概况暂不可用，请稍后重试。</p>}
        {record.mail_outreach.invalid_address&&<p className="alert warning">{addressIssueLabel(record.mail_outreach.address_issue)}</p>}
        {record.mail_outreach.stale_inbox&&<p className="alert warning">收件同步有缺口，最新回复尚待核实。</p>}
        {overview && <dl className="profile-grid">
          <div><dt>邮件开发状态</dt><dd><span className="customer-status" data-status={overview.mail_outreach.status}>{overview.mail_outreach.status === 'not_started' ? '暂无主动开发记录' : outreachLabels[overview.mail_outreach.status]}</span></dd></div>
          <div><dt>最近发信</dt><dd>{dateLabel(overview.mail_outreach.last_sent_at)}</dd></div>
          <div><dt>最近回复</dt><dd>{dateLabel(overview.mail_outreach.last_reply_at)}</dd></div>
          <div><dt>收件同步</dt><dd>{sync}</dd></div>
          <div><dt>其他渠道往来</dt><dd>{overview.business_relationship.confirmed ? '已确认' : '未确认'}</dd></div>
        </dl>}
      </section>
      <section className="contact-home-card">
        <div className="section-heading"><h2><CustomerIcon name="contact" />客户资料</h2><button type="button" className="text-button" onClick={() => open('basic')}>查看客户资料 →</button></div>
        <dl className="profile-grid">
          <div><dt>客户来源</dt><dd>{customerSource}</dd></div>
          <div><dt>最近联系</dt><dd>{dateLabel(record.effective_last_contact_at)}</dd></div>
          <div><dt>记录来源</dt><dd>{sourceLabel(record.source)}</dd></div>
        </dl>
      </section>
    </div>
  </div>
}
