'use client';

import Link from 'next/link';
import { ChevronRight, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/context/auth-context';
import { groups, roleLabels } from '@/lib/navigation';
import { ContextDrawer, PageHeader } from '@/components/layout/workbench';
import { BentoGrid, Card, StatusBadge } from '@/components/ui/surfaces';

export function WorkspaceHome() {
  const { user } = useAuth();
  const sections = groups.map(group => ({
    ...group, routes: group.routes.filter(item => item.href !== '/dashboard' && item.roles.includes(user.role)),
  })).filter(group => group.routes.length);
  return <>
    <PageHeader title="Coding & Claim Validation Workbench"
      description={`${roleLabels[user.role]} · Dashboard and clinical modules in development`}>
      <ContextDrawer title="Context Panel">
        <section><h3><ShieldCheck size={18}/> Workspace access</h3>
          <p>{user.name} · {roleLabels[user.role]}</p>
          <Link href="/profile">View profile</Link>
        </section>
        <h3>Clinical context</h3>
        <p>No encounter selected. Use approved synthetic data only.</p>
      </ContextDrawer>
    </PageHeader>
    <BentoGrid className="directory">
      {sections.map(({title, routes}) => <Card key={title}>
        <div className="group-title"><h2>{title}</h2><StatusBadge tone="warning">In development</StatusBadge></div>
        {routes.map(({href, title, icon: Icon, description}) =>
          <Link key={href} href={href} className="module-link">
            <span className="icon-tile"><Icon size={19}/></span>
            <span><strong>{title}</strong><small>{description}</small></span>
            <ChevronRight size={16}/>
          </Link>)}
      </Card>)}
    </BentoGrid>
  </>;
}
