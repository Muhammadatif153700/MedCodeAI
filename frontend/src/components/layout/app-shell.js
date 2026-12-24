'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, LogOut, Menu, ShieldCheck, UserRound, X } from 'lucide-react';
import { useAuth } from '@/context/auth-context';
import { groups, roleLabels, routeFor } from '@/lib/navigation';
import { Brand } from './brand';
import { ThemeSwitch } from './theme-switch';
import { Dialog } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/surfaces';
import { AccessDenied } from './route-message';

function Navigation({ role, pathname, onNavigate }) {
  return <nav aria-label="Workspace modules" className="module-nav">
    {groups.map(group => {
      const items = group.routes.filter(item => item.roles.includes(role));
      if (!items.length) return null;
      return <section key={group.title}>
        <h2>{group.title}</h2>
        {items.map(({ href, icon: Icon, title }) => <Link key={href} href={href} onClick={onNavigate}
          aria-current={routeFor(pathname)?.href === href ? 'page' : undefined}>
          <Icon size={18} aria-hidden="true" />{title}
        </Link>)}
      </section>;
    })}
  </nav>;
}

function ProfileMenu({ user, onLogout }) {
  const ref = useRef(null);
  useEffect(() => {
    const details = ref.current;
    function close(event) { if (!details.contains(event.target)) details.open = false; }
    document.addEventListener('pointerdown', close);
    document.addEventListener('focusin', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('focusin', close);
    };
  }, []);
  const initials = user.name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase();
  return <details className="profile-menu" ref={ref} onKeyDown={event => {
    if (event.key === 'Escape') {
      ref.current.open = false;
      ref.current.querySelector('summary').focus();
    }
  }}>
    <summary><span className="avatar" aria-hidden="true">{initials}</span>
      <span className="profile-label"><strong>{user.name}</strong><small>{roleLabels[user.role]}</small></span>
      <ChevronDown size={15} aria-hidden="true" />
      <span className="sr-only"> Account options</span>
    </summary>
    <div className="profile-popover">
      <Link href="/profile" onClick={() => { ref.current.open = false; }}><UserRound size={17} aria-hidden="true" /> Profile</Link>
      <button type="button" onClick={onLogout}><LogOut size={17} aria-hidden="true" /> Sign out</button>
    </div>
  </details>;
}

export function AppShell({ children }) {
  const { user, logout, api } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const checkedPath = useRef(pathname);
  const [navPath, setNavPath] = useState(null);
  const item = routeFor(pathname);
  const mobileOpen = navPath === pathname;
  useEffect(() => { if (!user) router.replace('/login'); }, [router, user]);
  // Detect revoked sessions even when navigating between unfinished modules.
  useEffect(() => {
    if (!user || checkedPath.current === pathname) return;
    const controller = new AbortController();
    api('/auth/me', { signal: controller.signal }).then(
      () => { checkedPath.current = pathname; },
      () => { /* The auth provider handles invalid sessions; transient outages keep the current view. */ },
    );
    return () => controller.abort();
  }, [api, pathname, user]);
  if (!user) return <main className="guard"><Skeleton label="Opening sign in" /></main>;
  return <div className="app-shell">
    <a className="skip-link" href="#content">Skip to main content</a>
    <aside className="sidebar">
      <Link href="/dashboard" className="sidebar-brand" aria-label="MedCodeAI dashboard"><Brand /></Link>
      <Navigation role={user.role} pathname={pathname} />
      <div className="sidebar-foot"><ShieldCheck size={17} aria-hidden="true" /> Synthetic workspace</div>
    </aside>
    <Dialog open={mobileOpen} onClose={() => setNavPath(null)} title="Workspace navigation" className="mobile-drawer">
      <button type="button" className="icon-button drawer-close" aria-label="Close navigation" onClick={() => setNavPath(null)}><X size={22} /></button>
      <Navigation role={user.role} pathname={pathname} onNavigate={() => setNavPath(null)} />
    </Dialog>
    <div className="app-body">
      <header className="topbar">
        <button type="button" className="icon-button mobile-toggle" aria-label="Open navigation"
          aria-haspopup="dialog" onClick={() => setNavPath(pathname)}><Menu size={23} /></button>
        <nav aria-label="Breadcrumb" className="breadcrumbs">
          {item?.href === '/dashboard' ? <span>Workspace</span> : <Link href="/dashboard">Workspace</Link>}
          <ChevronRight size={14} aria-hidden="true" /><span aria-current="page">{item?.title || 'Page'}</span>
        </nav>
        <div className="top-actions"><ThemeSwitch /><ProfileMenu user={user} onLogout={() => logout()} /></div>
      </header>
      <main id="content" tabIndex={-1} className="main-content">
        {item && !item.roles.includes(user.role) ? <AccessDenied /> : children}
      </main>
    </div>
  </div>;
}
