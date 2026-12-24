import { notFound } from 'next/navigation';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Blocks } from 'lucide-react';
import { routes } from '@/lib/navigation';
import { Card, EmptyState, StatusBadge } from '@/components/ui/surfaces';
import { ContextDrawer, PageHeader } from '@/components/layout/workbench';

const panels = {
  records: 'Payer snapshot', coding: 'Why this code?', review: 'Clinical evidence',
  validation: 'Validation findings', 'denial-risk': 'Risk guidance', payers: 'Payer rules',
  reports: 'Report actions',
};

// Reject unknown slugs before streaming the protected layout.
export const dynamicParams = false;
export function generateStaticParams() {
  const workspace = join(process.cwd(), 'src/app/(workspace)');
  return routes.map(item => ({ module: item.href.slice(1) }))
    .filter(({ module }) => !['js', 'jsx'].some(ext =>
      existsSync(join(workspace, module, `page.${ext}`))));
}

export async function generateMetadata({ params }) {
  const { module } = await params;
  return { title: routes.find(route => route.href === `/${module}`)?.title || 'Page not found' };
}

export default async function ModulePlaceholder({ params }) {
  const { module } = await params;
  const item = routes.find(route => route.href === `/${module}`);
  if (!item) notFound();
  return <>
    <PageHeader title={item.title} description={item.description}>
      <ContextDrawer key={module} title={panels[module] || 'Module details'} defaultOpen={['records','coding','payers','reports'].includes(module)}>
        <section><h3>{item.title}</h3><p>{item.description}</p></section>
        <p>{panels[module] || 'Module details'} will be available when this workflow is connected.</p>
      </ContextDrawer>
    </PageHeader>
    <Card><EmptyState icon={Blocks} title="This module is being built" action={<StatusBadge tone="warning">In development</StatusBadge>}
      description={`${item.owner} owns this frontend module. Its business screens are not available in the shared foundation.`} /></Card>
  </>;
}
