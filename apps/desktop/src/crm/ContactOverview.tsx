import { dateLabel, methodKinds, outreachLabels, sourceLabel, stages, type Contact, type DevelopmentOverview, type StateOption } from './api'
import { CustomerIcon } from './CustomerIcon'
import type { ReactNode } from 'react'
import { CustomerLevel } from './CustomerLevel'

export type OverviewSection = 'basic' | 'channels' | 'interests' | 'orders' | 'activity' | 'mail'

export function ContactOverview({ record, overview, loading, failed, catalog, customerSource, sync, open, journey, summary, company, files, copy }: {
  record: Contact; overview?: DevelopmentOverview; loading: boolean; failed: boolean; catalog: StateOption[]; customerSource: string; sync: string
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
          <div><dt>公司或店铺</dt><dd>{input.company_name ? <button type="button" className="text-button" onClick={company}>{input.company_name}</button> : '—'}</dd></div>
          <div><dt>国家或地区</dt><dd>{input.country_region || '—'}</dd></div>
          <div><dt>客户来源</dt><dd>{customerSource}</dd></div>
          <div><dt>客户阶段</dt><dd><span className="stage-tag" data-stage={input.stage}>{stages[input.stage]}</span></dd></div>
          <div><dt>客户等级</dt><dd>{input.customer_level ? <CustomerLevel value={input.customer_level} catalog={catalog} /> : '—'}</dd></div>
          <div><dt>最近联系</dt><dd>{dateLabel(record.effective_last_contact_at)}</dd></div>
          <div><dt>记录来源</dt><dd>{sourceLabel(record.source)}</dd></div>
        </dl>
      </section>
    </div>
  </div>
}
