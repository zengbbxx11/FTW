import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { request, type CompanyProfile, type Contact } from './api'
import { ConfirmButton, Field, Problem } from './components'

const companyKey = (value: string) => value.replace(/[A-Z]/g, char => char.toLowerCase())

export function AssociationReview({ member, profile, anchor, busy, confirm }: {
  member: Contact; profile: CompanyProfile | null; anchor?: Contact
  busy: boolean; confirm: (branch: string) => void
}) {
  const [draft, setDraft] = useState<string>()
  const current = useQuery({
    queryKey: ['contacts', 'company', member.id, 0],
    queryFn: () => request({ action: 'company_contacts', id: member.id, offset: 0 }, 'company_contacts'),
  })
  const { company_name, country_region, display_name, methods } = member.input
  const email = methods.find(item => item.kind === 'email' && item.is_primary) ?? methods.find(item => item.kind === 'email')
  const owner = current.data?.profile
  const company = profile?.name ?? anchor?.input.company_name ?? ''
  const region = anchor?.input.country_region ?? ''
  const branch = draft ?? current.data?.branch ?? ''
  const match = Boolean(owner && owner.id === profile?.id)
  const conflict = !profile && ((company_name && companyKey(company_name) !== companyKey(company))
    || (country_region && companyKey(country_region) !== companyKey(region)))
  const blocked = member.archived_at !== null ? '该联系人已归档。'
    : anchor?.id === member.id ? '这是当前联系人。'
    : owner && !match ? '已关联其他独立档案。请先核实原归属，不能直接覆盖。'
    : conflict ? '公司名称或地区与目标不一致。请先核实联系人资料。'
    : !profile && company_name && country_region ? '该联系人已在当前公司分组中。' : ''
  const version = [member.id, member.record_revision, member.data_epoch, profile?.id, profile?.revision,
    profile?.epoch, anchor?.record_revision, anchor?.data_epoch, owner?.id, current.data?.branch]
  return <div className="association-review">
    <dl>
      <div><dt>待核对联系人</dt><dd>{display_name}</dd><dd>{email?.value || '未填写邮箱'}</dd></div>
      <div><dt>联系人资料</dt><dd>{company_name || '公司待补充'}</dd><dd>{country_region || '地区待补充'}</dd></div>
      <div><dt>已关联档案</dt><dd>{current.isError ? '读取失败' : !current.data ? '读取中…' : owner?.name || '未关联独立档案'}</dd>
        {current.data?.branch && <dd>{current.data.branch}</dd>}</div>
      <div><dt>{profile ? '目标公司档案' : '目标公司分组'}</dt><dd>{company}</dd>
        <dd>{profile ? '修订 ' + profile.revision : region}</dd></div>
    </dl>
    {current.isError ? <Problem error={current.error} /> : current.data && <>
      <p role="status">{blocked || (match ? '已经关联此档案，可以调整分支。'
        : profile ? '仅建立档案关联，保留联系人原有公司和地区。' : '仅补齐空白的公司或地区，按名称和地区归集。')}</p>
      <div className="row-actions">
        {profile && !blocked && <Field label="联系人分支"><input maxLength={150} disabled={busy} placeholder="可选" value={branch} onChange={event => setDraft(event.target.value)} /></Field>}
        <ConfirmButton key={JSON.stringify(version)} primary disabled={busy || current.isFetching || !!blocked || (match && branch === current.data.branch)}
          label={profile ? `将「${display_name}」关联到「${company}」？分支为${branch.trim() || '未设置'}。`
            : `为「${display_name}」补齐公司或地区，归入「${company} · ${region}」？`}
          onConfirm={() => confirm(branch)}>{match ? '保存分支' : '确认关联'}</ConfirmButton>
      </div>
    </>}
  </div>
}
