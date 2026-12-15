import { useWindowFrame, WindowControls } from './ui/WindowControls'
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import * as Popover from '@radix-ui/react-popover'
import { Accessibility, ArrowLeft, ChevronDown, Monitor, Moon, Sun, PanelLeftClose, PanelLeftOpen, Search, type LucideIcon } from 'lucide-react'
import { HelpTip, IconButton, TooltipProvider } from './ui/WorkbenchUI'

type NavigationChild = { id: string; label: string; icon: LucideIcon; active: boolean }
export type NavigationItem = { kind: string; label: string; active: boolean; icon: LucideIcon; children?: NavigationChild[] }
const WorkspaceSettings = lazy(() => import('./ui/WorkspaceSettings').then(module => ({ default: module.WorkspaceSettings })))
const densityPreference = 'ftw.ui.compact-lists'
const sidebarPreference = 'ftw.navigation.collapsed'
const themePreference = 'ftw.ui.theme'
const motionPreference = 'ftw.ui.reduced-motion'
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
export function AppShell({ navigation, navigate, page, commands, children, back }: {
  back?: { label: string; action: () => void }
  commands: () => void; navigation: NavigationItem[]; navigate: (kind: string, child?: string) => void; page: string; children: ReactNode
}) {
  const frame = useWindowFrame()
  const [dense, setDense] = useState(() => localStorage.getItem(densityPreference) === 'true')
  const [collapsed, setCollapsed] = useState(readSidebarPreference)
  const [reducedMotion, setReducedMotion] = useState(() => localStorage.getItem(motionPreference) === 'true')
  const [dark, setDark] = useState(() => localStorage.getItem(themePreference) === 'dark')
  useLayoutEffect(() => {
    const theme = dark ? 'dark' : 'light'
    document.documentElement.dataset.ftwTheme = theme
    localStorage.setItem(themePreference, theme)
  }, [dark])
  const navRef = useRef<HTMLElement>(null)
  const indicatorRef = useRef<HTMLSpanElement>(null)
  const narrow = useSyncExternalStore(subscribeToWidth, () => compactWidth.matches)
  const isCompact = collapsed ?? narrow
  const activeItem = navigation.find(item => item.active)
  const activeChild = activeItem?.children?.find(item => item.active)
  const activeGroup = navigation.find(item => item.active && item.children)?.kind
  const [expanded, setExpanded] = useState<string | null>(activeGroup ?? null)
  useEffect(() => { setExpanded(activeGroup ?? null) }, [activeGroup])
  useEffect(() => {
    document.documentElement.dataset.ftwMotion = reducedMotion ? 'reduced' : 'system'
    localStorage.setItem(motionPreference, String(reducedMotion))
  }, [reducedMotion])
  useLayoutEffect(() => {
    const nav = navRef.current
    const indicator = indicatorRef.current
    if (!nav || !indicator) return
    const selected = Array.from(nav.querySelectorAll<HTMLElement>('[aria-current="page"], [data-active="true"]'))
      .filter(element => element.getClientRects().length > 0)
      .sort((a, b) => Number(b.hasAttribute('aria-current')) - Number(a.hasAttribute('aria-current')))[0]
    if (!selected) { indicator.style.opacity = '0'; return }
    const update = () => {
      const parent = nav.getBoundingClientRect()
      const target = selected.getBoundingClientRect()
      indicator.style.width = `${target.width}px`
      indicator.style.height = `${target.height}px`
      indicator.style.transform = `translate3d(${target.left - parent.left + nav.scrollLeft}px, ${target.top - parent.top + nav.scrollTop}px, 0)`
      indicator.style.opacity = '1'
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(nav)
    observer.observe(selected)
    return () => observer.disconnect()
  }, [navigation, page, isCompact, expanded])
  function setSidebar(value: boolean | null) {
    if (value === null) localStorage.removeItem(sidebarPreference)
    else localStorage.setItem(sidebarPreference, String(value))
    setCollapsed(value)
  }
  return <TooltipProvider delayDuration={350}>
    <div className="app-shell" data-lists={dense ? 'compact' : 'standard'} data-sidebar={isCompact ? 'collapsed' : 'expanded'}>
      <a className="skip-link" href="#workbench">跳到工作区</a>
      <aside className="app-header" aria-label="FTW">
        <button type="button" className="brand" aria-label="FTW NEO 工作台" onClick={() => navigate('dashboard')}>
          <img className="brand-mark" src="/ftw.svg" alt="" draggable={false} />
          <span className="brand-name">FTW <span>NEO</span></span>
        </button>
        <nav className="app-nav" id="workbench-navigation" aria-label="工作台导航" ref={navRef}>
          <span className="app-nav-indicator" ref={indicatorRef} aria-hidden="true" />
          <span className="sidebar-section-title" aria-hidden="true">工作空间</span>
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
              <button type="button" onClick={() => navigate(kind)} aria-label={label} aria-current={active ? 'page' : undefined}>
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
            aria-controls="workbench-navigation" aria-expanded={!isCompact} onClick={() => setSidebar(!isCompact)}>
            <PanelLeftClose aria-hidden="true" className="sidebar-close-icon" />
            <PanelLeftOpen aria-hidden="true" className="sidebar-open-icon" />
          </IconButton>
        </div>
      </aside>
      <div className="workspace-frame">
        <header className="workspace-topbar" data-tauri-drag-region={frame?.integrated ? "deep" : undefined}>
          <div className="workspace-location" aria-label="当前位置">
            {back ? <button type="button" className="workspace-return" onClick={back.action}><ArrowLeft aria-hidden="true" />{back.label}</button>
              : <span>工作空间</span>}<span aria-hidden="true">/</span><strong>{activeItem?.label ?? '工作台'}</strong>
            {activeChild && <><span aria-hidden="true">/</span><span>{activeChild.label}</span></>}
          </div>
          <div className="workspace-top-actions">
            <button type="button" className="workspace-search" onClick={commands} aria-label="搜索与命令" aria-keyshortcuts="Control+K Control+Shift+K" title="搜索与命令 Ctrl+K · 只查操作 Ctrl+Shift+K">
              <Search aria-hidden="true" /><span>搜索与命令</span><kbd>Ctrl K</kbd>
            </button>
            <IconButton className="theme-toggle" label={dark ? '切换浅色主题' : '切换深色主题'} onClick={() => setDark(value => !value)}>
              {dark ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
            </IconButton>
            <HelpTip label="减少动效（系统设置也会生效）">
              <button type="button" className="motion-toggle" aria-label="减少动效" aria-pressed={reducedMotion}
                onClick={() => setReducedMotion(value => !value)}><Accessibility aria-hidden="true" /><span>减少动效</span></button>
            </HelpTip>
          </div>
          {frame?.integrated && <WindowControls frame={frame} />}
          {frame?.failure && <div className="window-notice" role="alert">{frame.failure}
            <button className="text-button" type="button" onClick={frame.dismiss}>知道了</button></div>}
        </header>
        <main className="workspace" id="workbench" data-page={page} tabIndex={-1}>
          {children}
          {page === 'settings' && <Suspense fallback={<p role="status">正在打开设置…</p>}><WorkspaceSettings frame={frame} dense={dense} setDense={value => {
            setDense(value)
            localStorage.setItem(densityPreference, String(value))
          }} dark={dark} setDark={setDark} reduced={reducedMotion} setReduced={setReducedMotion}
            collapsed={collapsed} setSidebar={setSidebar} navigate={navigate} /></Suspense>}
        </main>
      </div>
    </div>
  </TooltipProvider>
}
