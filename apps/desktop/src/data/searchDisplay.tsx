import { FileText, History, Mail, Package, UserRound, MessageSquareText } from 'lucide-react'
import type { SearchHit } from './api'

export const categories = { all: '全部结果', customer: '客户', mail: '邮件', activity: '跟进记录', file: '文件' } as const
export const icons = { customer: UserRound, mail: Mail, activity: History, file: FileText }
export const recordNames = {
  customer: '客户档案', activity: '跟进记录', inbox: '收件箱', draft: '发件记录',
  document: '客户资料', inbox_attachment: '来信附件', outbound_attachment: '发件附件',
}

export function hitKey({ target }: SearchHit) {
  return [target.record_type, target.id, 'index' in target ? target.index : ''].join(':')
}

export function MatchText({ text, term }: { text: string; term: string }) {
  if (!term) return text
  const pattern = new RegExp('(' + term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi')
  return <>{text.split(pattern).map((part, index) => index % 2 ? <mark key={index}>{part}</mark> : part)}</>
}

export type SearchAction = 'files' | 'history' | 'orders' | 'changes' | 'activity' | 'customer' | 'message'

export function RelatedDestinations({ hit, open }: { hit: SearchHit; open: (action: SearchAction) => void }) {
  const kind = hit.target.record_type
  if (kind === 'customer') return <div className="search-related">
    <button type="button" className="text-button" onClick={() => open('history')}><Mail aria-hidden="true" />客户来信</button>
    <button type="button" className="text-button" onClick={() => open('orders')}><Package aria-hidden="true" />样品与订单</button>
    <button type="button" className="text-button" onClick={() => open('files')}><FileText aria-hidden="true" />客户文件</button>
    <button type="button" className="text-button" onClick={() => open('activity')}><MessageSquareText aria-hidden="true" />跟进记录</button>
    <button type="button" className="text-button" onClick={() => open('changes')}><History aria-hidden="true" />变更历史</button>
  </div>
  if (kind === 'document') return <div className="search-related">
    <button type="button" className="text-button" onClick={() => open('customer')}><UserRound aria-hidden="true" />关联客户</button>
  </div>
  if (kind === 'inbox_attachment' || kind === 'outbound_attachment') return <div className="search-related">
    <button type="button" className="text-button" onClick={() => open('message')}><Mail aria-hidden="true" />来源邮件</button>
  </div>
  return null
}
