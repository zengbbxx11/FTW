import type { WindowFrame } from './WindowControls'
import { useState } from 'react'
import { Accessibility, Activity, ArrowUpRight, Bot, ChevronRight, ClipboardList, DatabaseBackup, FilePenLine, Inbox, Mail, Monitor, Moon, PanelLeft, Search, ShieldBan, ShieldCheck, Sun, type LucideIcon } from 'lucide-react'
import './settings.css'

type Destination = [string, string, LucideIcon, string, string?]
const groups: { title: string; items: Destination[] }[] = [
  { title: '邮件与沟通', items: [
    ['发件账户', 'SMTP、默认发件人和签名', Mail, 'mail', 'accounts'],
    ['收件设置', 'IMAP 与收件账户', Inbox, 'mail', 'imap'],
    ['邮件模板', '撰写模板与邮件用途', FilePenLine, 'mail', 'templates'],
    ['拒发名单', '查看与管理拒发地址', ShieldBan, 'mail', 'suppression'],
  ] },
  { title: 'Agent 协作', items: [
    ['Agent 发信权限', '人工审批、持续授权及发送限制', ShieldCheck, 'mail', 'agent'],
    ['Agent 数据变更', '核对资料变更与建议', Bot, 'data', 'agent-changes'],
  ] },
  { title: '数据与系统', items: [
    ['备份与恢复', '查找与校验本地快照', DatabaseBackup, 'data', 'backup'],
    ['操作审计', '追溯操作者、任务和关联对象', ClipboardList, 'data', 'audit'],
    ['系统状态', '服务检测、程序更新与故障报告', Activity, 'system'],
  ] },
]
export function WorkspaceSettings({ frame, navigate, dense, setDense, dark, setDark, reduced, setReduced, collapsed, setSidebar }: {
  frame: WindowFrame
  navigate: (kind: string, child?: string) => void
  dense: boolean; setDense: (value: boolean) => void
  dark: boolean; setDark: (dark: boolean) => void
  reduced: boolean; setReduced: (value: boolean) => void
  collapsed: boolean | null; setSidebar: (value: boolean | null) => void
}) {
  const [search, setSearch] = useState('')
  const term = search.trim().toLowerCase()
  const visible = groups.map(group => ({ ...group, items: group.items.filter(([name, note]) =>
    [group.title, name, note].join(' ').toLowerCase().includes(term)) })).filter(group => group.items.length)
  return <div className="settings-workspace">
    <header className="page-heading"><div><h1>工作台设置</h1><p>外观偏好、邮箱、Agent 权限与数据保护</p></div>
      <button type="button" className="button" onClick={() => navigate('system')}><Activity />系统状态</button>
    </header>
    <div className="settings-layout">
      <section className="panel settings-directory" aria-label="设置入口">
        <label className="followup-search"><Search aria-hidden="true" />
          <input type="search" placeholder="查找邮箱、授权、备份等入口" aria-label="查找设置入口" value={search}
            onChange={event => setSearch(event.target.value)} onKeyDown={event => {
              if (event.nativeEvent.isComposing) return
              if (event.key === 'Escape') setSearch('')
              const first = visible[0]?.items[0]
              if (event.key === 'Enter' && term && first) navigate(first[3], first[4])
            }} />
        </label>
        {!visible.length && <p role="status" className="muted">没有匹配的入口。<button className="text-button" onClick={() => setSearch('')}>清除搜索</button></p>}
        {visible.map(group => <section key={group.title}><h2>{group.title}</h2>
          {group.items.map(([name, note, Icon, kind, child]) =>
            <button type="button" className="settings-link" key={name} onClick={() => navigate(kind, child)}>
              <Icon aria-hidden="true" /><strong>{name}</strong><span>{note}</span><ChevronRight aria-hidden="true" />
            </button>)}
        </section>)}
      </section>
      <aside className="panel settings-preferences">
        <h2><Monitor />显示与交互</h2>
        <p className="muted">仅保存到本机，修改后立即生效。</p>
        <div role="group" aria-label="主题" className="settings-themes">
          {[false, true].map(value => <button type="button" key={String(value)} data-night={value} aria-pressed={dark === value} onClick={() => setDark(value)}>
            <span className="theme-sample" aria-hidden="true"><i /><i /><i /></span>
            {value ? <><Moon />深色</> : <><Sun />浅色</>}
          </button>)}
        </div>
        {frame && <>
          <h3><Monitor />窗口标题栏</h3>
          <div role="group" aria-label="窗口标题栏" className="settings-segments">
            {[true, false].map(value => <button type="button" key={String(value)} aria-pressed={frame.integrated === value}
              disabled={frame.busy} onClick={() => void frame.changeStyle(value)}>{value ? '航线一体式' : 'Windows 系统'}</button>)}
          </div>
          <small>一体式可拖动顶栏空白处，双击最大化或还原。需要系统窗口菜单时可切回 Windows。</small>
        </>}
        <h3><PanelLeft />导航侧栏</h3>
        <div role="group" aria-label="导航侧栏" className="settings-segments">
          {([['随窗口', null], ['展开', false], ['折叠', true]] as const).map(([label, value]) =>
            <button type="button" key={label} aria-pressed={collapsed === value} onClick={() => setSidebar(value)}>{label}</button>)}
        </div>
        <h3>业务列表密度</h3>
        <div role="group" aria-label="业务列表密度" className="settings-segments">
          {[false, true].map(value => <button type="button" key={String(value)} aria-pressed={dense === value}
            onClick={() => setDense(value)}>{value ? '紧凑' : '标准'}</button>)}
        </div>
        <p className="muted">用于公司表格、候选、搜索、邮件及审计等列表。客户表格沿用每个视图的行高。</p>
        <label className="settings-motion"><Accessibility />减少动效<input type="checkbox" checked={reduced} onChange={e => setReduced(e.target.checked)} /></label>
        <p className="muted">同时遵循 Windows 的减少动态效果偏好。</p>
        <div className="settings-keys"><h3>常用快捷键</h3>
          <p>搜索与命令<kbd>Ctrl K</kbd></p><p>客户列表内搜索<kbd>Ctrl F</kbd></p>
          <p>邮件、跟进或 Agent 列表与详情切换<kbd>F6</kbd></p><p>本页切换邮件、跟进或 Agent 任务<kbd>Alt ↑ / ↓</kbd></p>
          <p>列表预览（含候选与跟进）<kbd>↑ ↓</kbd></p><p>当前列表首尾<kbd>Home / End</kbd></p><p>打开选中搜索结果<kbd>Enter</kbd></p>
          <button className="text-button" onClick={() => navigate('guide')}>使用指南 <ArrowUpRight /></button>
        </div>
      </aside>
    </div>
  </div>
}
