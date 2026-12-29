'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { ChevronLeft, ChevronRight, House, LogOut, Menu, UserRound, X } from 'lucide-react';
import { useAuth } from '@/context/auth-context';
import { selectRailCollapsed, toggleRail } from '@/store/workspace-slice';
import { groups, roleLabels, routeFor, routes } from '@/lib/navigation';
import { ThemeSwitch } from './theme-switch';
import { Dialog } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/surfaces';
import { AccessDenied } from './route-message';
import { BrandSymbol } from './brand';
import { markIntroSeen } from '@/lib/intro-session';
import { SplashScreen } from '@/components/landing/splash-screen';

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
    <summary title="Account options"><span className="avatar" aria-hidden="true">{initials}</span>
      <span className="sr-only"> Account options</span>
    </summary>
    <div className="profile-popover">
      <strong>{user.name}</strong><small>{roleLabels[user.role]}</small>
      <ThemeSwitch />
      <Link href="/" onClick={() => { ref.current.open = false; }}><House size={17} aria-hidden="true" /> Project home</Link>
      <Link href="/profile" onClick={() => { ref.current.open = false; }}><UserRound size={17} aria-hidden="true" /> Profile</Link>
      <button type="button" onClick={onLogout}><LogOut size={17} aria-hidden="true" /> Sign out</button>
    </div>
  </details>;
}

export function AppShell({ children }) {
  const { user, signOut, api } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const checkedPath = useRef(pathname);
  const [signingOut, setSigningOut] = useState(false);
  const dispatch = useDispatch();
  const collapsed = useSelector(selectRailCollapsed);
  const [navPath, setNavPath] = useState(null);
  const item = routeFor(pathname);
  const mobileOpen = navPath === pathname;
  useEffect(() => { if (!user && !signingOut) router.replace('/login'); }, [router, signingOut, user]);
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
  if (!user) return <main className="guard"><Skeleton label={signingOut ? 'Opening project home' : 'Opening sign in'} /></main>;
  const shortcuts = ['/dashboard','/records','/coding','/validation','/payers','/reports']
    .map(routeFor).filter(route => route.roles.includes(user.role));
  if (item && !shortcuts.includes(item) && item.roles.includes(user.role)) shortcuts.splice(1, 1, item);
  const openMenu = () => setNavPath(pathname);
  function handleSignOut() {
    setSigningOut(true);
    markIntroSeen();
    void signOut();
    router.replace('/');
  }
  return <div className={`app-shell ${collapsed ? 'collapsed' : ''}`}>
    <SplashScreen scope="workspace" />
    <svg className="canopy" aria-hidden="true" viewBox="0 0 1440 540" preserveAspectRatio="none">
      <defs><linearGradient id="teal" x2="100%" y2="55%"><stop stopColor="var(--deep)"/><stop offset="1" stopColor="var(--teal)"/></linearGradient></defs>
      <path fill="url(#teal)" d="M0 0H1440V415C1180 510 938 220 588 300S230 461 0 510Z"/>
    </svg>
    <a className="skip-link" href="#content">Skip to main content</a>
    <aside className="spine" aria-label="Workspace shortcuts">
      <Link href="/dashboard" title="MedCodeAI dashboard" aria-label="MedCodeAI dashboard"><BrandSymbol size={21} /></Link>
      <span className="track" aria-hidden="true"/>
      <button aria-label={collapsed ? 'Expand rail' : 'Collapse rail'} title={collapsed ? 'Expand rail' : 'Collapse rail'} aria-expanded={!collapsed} onClick={() => dispatch(toggleRail())}>
        {collapsed ? <ChevronRight size={18}/> : <ChevronLeft size={18}/>}
      </button>
    </aside>
    <Dialog open={mobileOpen} onClose={() => setNavPath(null)} title="Workspace navigation" className="mobile-drawer">
      <button type="button" className="icon-button drawer-close" aria-label="Close navigation" onClick={() => setNavPath(null)}><X size={22} /></button>
      <Navigation role={user.role} pathname={pathname} onNavigate={() => setNavPath(null)} />
    </Dialog>
    <div className="app-body">
      <header className="topbar">
        <button type="button" className="brand-mark" title="All modules" aria-label="Open navigation"
           aria-haspopup="dialog" onClick={openMenu}><BrandSymbol size={21} /><Menu size={19} /></button>
        <nav aria-label="Quick navigation" className="quick-nav">
          {shortcuts.map(({href, title, icon: Icon}) => <Link href={href} key={href} aria-label={title}
            aria-current={item?.href === href ? 'page' : undefined}><Icon size={18}/><span>{title}</span></Link>)}
        </nav>
        <nav aria-label="Breadcrumb" className="sr-only">
          {item?.href === '/dashboard' ? <span>Workspace</span> : <Link href="/dashboard">Workspace</Link>}
          <ChevronRight size={14} aria-hidden="true" /><span aria-current="page">{item?.title || 'Page'}</span>
        </nav>
        <ProfileMenu user={user} onLogout={handleSignOut} />
      </header>
      <main id="content" tabIndex={-1} className="main-content">
        {item && !item.roles.includes(user.role) ? <AccessDenied /> : children}
      </main>
    </div>
  </div>;
}
