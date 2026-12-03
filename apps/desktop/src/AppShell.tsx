import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import * as Popover from '@radix-ui/react-popover'
import { ChevronDown, Monitor, PanelLeftClose, PanelLeftOpen, type LucideIcon } from 'lucide-react'
import { HelpTip, IconButton, TooltipProvider } from './ui/WorkbenchUI'

type NavigationChild = { id: string; label: string; icon: LucideIcon; active: boolean }
export type NavigationItem = { kind: string; label: string; active: boolean; icon: LucideIcon; children?: NavigationChild[] }
const sidebarPreference = 'ftw.navigation.collapsed'
const compactWidth = window.matchMedia('(max-width: 1100px)')

function subscribeToWidth(onChange: () => void) {
  compactWidth.addEventListener('change', onChange)
  return () => compactWidth.removeEventListener('change', onChange)
}

function readSidebarPreference() {
  const saved = localStorage.getItem(sidebarPreference)
  return saved === null ? null : saved === 'true'
}

// Header/content/footer composition adapted from Shadcn Admin's AppSidebar.
export function AppShell({ navigation, navigate, page, children }: {
  navigation: NavigationItem[]; navigate: (kind: string, child?: string) => void; page: string; children: ReactNode
}) {
  const [collapsed, setCollapsed] = useState(readSidebarPreference)
  const narrow = useSyncExternalStore(subscribeToWidth, () => compactWidth.matches)
  const isCompact = collapsed ?? narrow
  const activeGroup = navigation.find(item => item.active && item.children)?.kind
  const [expanded, setExpanded] = useState<string | null>(activeGroup ?? null)
  useEffect(() => { if (activeGroup) setExpanded(activeGroup) }, [activeGroup])
  function toggle() {
    localStorage.setItem(sidebarPreference, String(!isCompact))
    setCollapsed(!isCompact)
  }
  return <TooltipProvider delayDuration={350}>
    <div className="app-shell" data-sidebar={isCompact ? 'collapsed' : 'expanded'}>
      <a className="skip-link" href="#workbench">跳到工作区</a>
      <aside className="app-header" aria-label="FTW">
        <div className="brand"><div className="brand-mark" aria-hidden="true">F</div>
          <div className="brand-name">FTW <span>外贸智能工作台</span></div>
        </div>
        <nav className="app-nav" id="workbench-navigation" aria-label="工作台导航">
          {navigation.map(({ kind, label, active, icon: Icon, children: items }) => {
            if (isCompact && items?.length) return <Popover.Root key={kind}>
              <Popover.Trigger asChild><button type="button" className="app-nav-compact-group" data-active={active} aria-label={`${label}子菜单`}>
                <Icon aria-hidden="true" strokeWidth={1.75} /><span>{label}</span>
              </button></Popover.Trigger>
              <Popover.Portal><Popover.Content side="right" align="start" sideOffset={8} className="ftw-popup app-nav-popover" aria-label={`${label}导航`}>
                <strong>{label}</strong>{items.map(({ id, label: childLabel, icon: ChildIcon, active: childActive }) =>
                  <Popover.Close asChild key={id}><button type="button" aria-current={childActive ? 'page' : undefined} onClick={() => navigate(kind, id)}>
                    <ChildIcon aria-hidden="true" /><span>{childLabel}</span>
                  </button></Popover.Close>)}
              </Popover.Content></Popover.Portal>
            </Popover.Root>
            if (!items?.length) return <HelpTip key={kind} label={label} side="right">
              <button type="button" onClick={() => navigate(kind)} aria-label={label} aria-current={active ? 'page' : undefined}
                aria-keyshortcuts={kind === 'search' ? 'Control+K' : undefined}>
                <Icon aria-hidden="true" strokeWidth={1.75} /><span>{label}</span>
              </button>
            </HelpTip>
            const open = expanded === kind
            return <div className="app-nav-group" key={kind}>
              <div className="app-nav-parent" data-active={active}>
                <button type="button" className="app-nav-parent-link" onClick={() => { setExpanded(kind); navigate(kind) }} aria-label={label}>
                  <Icon aria-hidden="true" strokeWidth={1.75} /><span>{label}</span>
                </button>
                <button type="button" className="app-nav-expand" aria-label={`${open ? '收起' : '展开'}${label}`} aria-expanded={open}
                  aria-controls={`nav-group-${kind}`} onClick={() => setExpanded(open ? null : kind)}><ChevronDown aria-hidden="true" /></button>
              </div>
              <div className="app-nav-children" id={`nav-group-${kind}`} hidden={!open}>
                {items.map(({ id, label: childLabel, icon: ChildIcon, active: childActive }) =>
                  <button type="button" key={id} aria-current={childActive ? 'page' : undefined} onClick={() => navigate(kind, id)}>
                    <ChildIcon aria-hidden="true" /><span>{childLabel}</span>
                  </button>)}
              </div>
            </div>
          })}
        </nav>
        <div className="sidebar-footer">
          <div className="sidebar-profile"><span className="sidebar-profile-icon"><Monitor aria-hidden="true" /></span>
            <span>本地工作空间</span></div>
          <IconButton className="sidebar-toggle" label={isCompact ? '展开侧栏' : '折叠侧栏'}
            aria-controls="workbench-navigation" aria-expanded={!isCompact} onClick={toggle}>
            <PanelLeftClose aria-hidden="true" className="sidebar-close-icon" />
            <PanelLeftOpen aria-hidden="true" className="sidebar-open-icon" />
          </IconButton>
        </div>
      </aside>
      <main className="workspace" id="workbench" data-page={page} tabIndex={-1}>{children}</main>
    </div>
  </TooltipProvider>
}
