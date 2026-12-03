import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Save } from 'lucide-react'
import { request, type CompanyDetails, type CompanyProfile, type CompanyProfileInput } from './api'
import { Field, Problem } from './components'

export const emptyCompanyDetails: CompanyDetails = {
  brand: '', country_region: '', company_type: '', description: '', main_products: '', sales_channels: '',
  markets: '', cooperation: '', tags: [], research_url: '', favorite: false,
}

export function CompanyRecordEditor({ profile, details = emptyCompanyDetails, cancel, saved }: {
  profile?: CompanyProfile; details?: CompanyDetails; cancel: () => void; saved: (id: string) => void
}) {
  const [input, setInput] = useState<CompanyProfileInput>(profile
    ? { name: profile.name, website: profile.website, notes: profile.notes, aliases: profile.aliases }
    : { name: '', website: '', notes: '', aliases: [] })
  const [extra, setExtra] = useState<CompanyDetails>({ ...emptyCompanyDetails, ...details })
  const [aliases, setAliases] = useState(input.aliases.join('\n'))
  const [tags, setTags] = useState(extra.tags.join('，'))
  const cache = useQueryClient()
  const mutation = useMutation({
    mutationFn: () => request({ action: 'save_company_record',
      profile: profile ? { id: profile.id, revision: profile.revision, epoch: profile.epoch } : null,
      input: { ...input, aliases: aliases.split('\n').map(value => value.trim()).filter(Boolean) },
      details: { ...extra, tags: tags.split(/[,，\n]/).map(value => value.trim()).filter(Boolean) } }, 'saved'),
    onSuccess: async result => {
      await Promise.all(['contacts', 'dashboard', 'audit'].map(key => cache.invalidateQueries({ queryKey: [key] })))
      saved(result.id)
    },
  })
  function field(key: keyof CompanyDetails, value: string) { setExtra(current => ({ ...current, [key]: value })) }
  return <form className="company-record-editor" onSubmit={event => { event.preventDefault(); mutation.mutate() }}>
    <div className="company-form-heading"><div><button type="button" className="text-button back-link" onClick={cancel}><ArrowLeft />返回</button>
      <h1>{profile ? '编辑公司档案' : '新建公司档案'}</h1><p>只有公司名称必填，联系人可以稍后添加。</p></div>
      <button className="button primary" type="submit" disabled={mutation.isPending}><Save />保存公司</button></div>
    {mutation.isError && <Problem error={mutation.error} />}
    <section className="panel company-form-section"><h2>基本资料</h2><div className="company-form-grid">
      <Field label="公司名称 *"><input required autoFocus maxLength={300} value={input.name} onChange={event => setInput({ ...input, name: event.target.value })} /></Field>
      <Field label="品牌名称"><input maxLength={300} value={extra.brand} onChange={event => field('brand', event.target.value)} /></Field>
      <Field label="国家或地区"><input maxLength={300} value={extra.country_region} onChange={event => field('country_region', event.target.value)} /></Field>
      <Field label="企业类型"><input maxLength={300} placeholder="例如进口商、分销商" value={extra.company_type} onChange={event => field('company_type', event.target.value)} /></Field>
      <Field label="公司官网"><input type="url" maxLength={1000} placeholder="https://" value={input.website} onChange={event => setInput({ ...input, website: event.target.value })} /></Field>
      <Field label="企业标签"><input placeholder="多个标签用逗号分隔" value={tags} onChange={event => setTags(event.target.value)} /></Field>
      <label className="company-favorite-check"><input type="checkbox" checked={extra.favorite} onChange={event => setExtra({ ...extra, favorite: event.target.checked })} />收藏这家公司</label>
    </div></section>
    <section className="panel company-form-section"><h2>经营与合作</h2><div className="company-form-grid">
      <Field label="主营产品"><input maxLength={2000} value={extra.main_products} onChange={event => field('main_products', event.target.value)} /></Field>
      <Field label="销售渠道"><input maxLength={2000} value={extra.sales_channels} onChange={event => field('sales_channels', event.target.value)} /></Field>
      <Field label="主要市场"><input maxLength={2000} value={extra.markets} onChange={event => field('markets', event.target.value)} /></Field>
      <Field label="潜在合作方向"><input maxLength={2000} value={extra.cooperation} onChange={event => field('cooperation', event.target.value)} /></Field>
      <div className="company-form-wide"><Field label="公司简介"><textarea rows={3} maxLength={4000} value={extra.description} onChange={event => field('description', event.target.value)} /></Field></div>
    </div></section>
    <details className="panel company-form-section"><summary>别名、调查与备注</summary><div className="company-form-grid">
      <Field label="公司别名（每行一个）"><textarea rows={3} value={aliases} onChange={event => setAliases(event.target.value)} /></Field>
      <Field label="资料来源网址"><input type="url" maxLength={1000} placeholder="https://" value={extra.research_url} onChange={event => field('research_url', event.target.value)} /></Field>
      <div className="company-form-wide"><Field label="公司调查与备注"><textarea rows={4} maxLength={4000} value={input.notes} onChange={event => setInput({ ...input, notes: event.target.value })} /></Field></div>
    </div></details>
    <div className="row-actions"><button type="button" className="button" onClick={cancel}>取消</button><button type="submit" className="button primary" disabled={mutation.isPending}><Save />保存公司</button></div>
  </form>
}
