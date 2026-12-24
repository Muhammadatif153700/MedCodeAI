'use client';

import Link from 'next/link';
import { ArrowUpRight, ClipboardList, FlaskConical, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/context/auth-context';
import { groups, roleLabels } from '@/lib/navigation';
import { StatusBadge } from '@/components/ui/surfaces';

export function WorkspaceHome() {
  const { user } = useAuth();
  const links = groups.flatMap(group => group.routes).filter(item => item.href !== '/dashboard' && item.roles.includes(user.role));
  return <>
    <div className="page-header"><div><p className="eyebrow">CLINICAL WORKSPACE</p><h1>Workspace overview</h1>
      <p className="muted">Find the modules available to your MedCodeAI role.</p></div>
      <StatusBadge tone="success">Signed in</StatusBadge>
    </div>
    <section className="workspace-banner">
      <div><p className="eyebrow"><ShieldCheck size={16} aria-hidden="true" /> {roleLabels[user.role]}</p>
        <h2>Welcome, {user.name.split(/\s+/)[0]}.</h2>
        <p>Use the sidebar or module cards to navigate. The clinical dashboard and business screens are in development.</p>
      </div>
      <div className="banner-icon"><ClipboardList size={56} strokeWidth={1.25} aria-hidden="true" /></div>
    </section>
    <div className="workspace-notice"><FlaskConical size={18} aria-hidden="true" />
      <p><strong>Synthetic environment.</strong> Use approved development data only.</p></div>
    <section className="module-directory" aria-labelledby="modules-title">
      <div className="section-heading"><h2 id="modules-title">Your modules</h2><span className="muted">{links.length} available to your role</span></div>
      <div className="module-grid">{links.map(({ href, title, description, icon: Icon }) =>
        <Link className="module-card surface" key={href} href={href}>
          <span className="module-card-top"><span className="icon-tile"><Icon size={20} aria-hidden="true" /></span>
            <ArrowUpRight size={17} aria-hidden="true" /></span>
          <h3>{title}</h3><p className="muted">{description}</p>
          <StatusBadge tone="warning">In development</StatusBadge>
        </Link>)}</div>
    </section>
  </>;
}
