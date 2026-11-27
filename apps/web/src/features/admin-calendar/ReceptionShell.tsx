import { useEffect, useState } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import { NavLink } from 'react-router'
import { Button, Dialog, SiteFooter, SkipToContent, Wordmark } from '../../shared/ui'

type NavigationItem = { label: string; to: string }

interface ReceptionShellProps {
  title: string
  home: string
  items: NavigationItem[]
  email: string
  signingOut: boolean
  onSignOut: () => void
  children: ReactNode
}

export function ReceptionShell({ title, home, items, email, signingOut, onSignOut, children }: ReceptionShellProps) {
  const [menuOpen, setMenuOpen] = useState(false)

  useEffect(() => {
    if (!menuOpen) return
    const desktop = window.matchMedia('(min-width: 56rem)')
    function closeOnDesktop() {
      if (desktop.matches) setMenuOpen(false)
    }
    desktop.addEventListener('change', closeOnDesktop)
    return () => desktop.removeEventListener('change', closeOnDesktop)
  }, [menuOpen])

  function navigateToSection(event: MouseEvent<HTMLAnchorElement>) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    setMenuOpen(false)
    requestAnimationFrame(() => {
      window.scrollTo(0, 0)
      document.getElementById('contenido')?.focus({ preventScroll: true })
    })
  }

  return (
    <div className="workspace">
      <SkipToContent />
      <header className="workspace-header">
        <div className="workspace-header-inner">
          <Wordmark to={home} onClick={navigateToSection} />
          <Button variant="plain" className="workspace-menu" aria-haspopup="dialog" aria-expanded={menuOpen}
            onClick={() => setMenuOpen(true)}>
            <span className="workspace-menu-icon" aria-hidden="true" />
            Menú
          </Button>
        </div>
      </header>
      <aside className="workspace-sidebar" aria-label={title}>
        <p className="workspace-title">{title}</p>
        <WorkspaceNavigation title={title} items={items} onNavigate={navigateToSection} />
        <WorkspaceAccount email={email} busy={signingOut} onSignOut={onSignOut} />
      </aside>
      <div className="workspace-content">
        {children}
        <SiteFooter />
      </div>
      {menuOpen && <Dialog title={title} className="workspace-drawer" dismissOnBackdrop
        onDismiss={() => setMenuOpen(false)}>
        <Button variant="plain" className="workspace-close-menu" data-initial-focus
          onClick={() => setMenuOpen(false)}>Cerrar menú</Button>
        <div className="workspace-drawer-body">
          <WorkspaceNavigation title={title} items={items} onNavigate={navigateToSection} />
          <WorkspaceAccount email={email} busy={signingOut} onSignOut={() => {
            setMenuOpen(false)
            onSignOut()
          }} />
        </div>
      </Dialog>}
    </div>
  )
}

function WorkspaceNavigation({ title, items, onNavigate }: {
  title: string
  items: NavigationItem[]
  onNavigate: (event: MouseEvent<HTMLAnchorElement>) => void
}) {
  if (!items.length) return null

  return (
    <nav className="workspace-navigation" aria-label={title}>
      <ul>{items.map(({ label, to }) => (
        <li key={label}>
          <NavLink className="workspace-nav-link" to={to} end onClick={onNavigate}>{label}</NavLink>
        </li>
      ))}</ul>
    </nav>
  )
}

function WorkspaceAccount({ email, busy, onSignOut }: { email: string; busy: boolean; onSignOut: () => void }) {
  return (
    <div className="workspace-account">
      <p>{email}</p>
      <Button className="workspace-sign-out" variant="plain" busy={busy} onClick={onSignOut}>Cerrar sesión</Button>
    </div>
  )
}
