import { notFound } from 'next/navigation';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Blocks } from 'lucide-react';
import { routes } from '@/lib/navigation';
import { Card, EmptyState, StatusBadge } from '@/components/ui/surfaces';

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
    <div className="page-header"><div><p className="eyebrow">WORKSPACE MODULE</p>
      <h1>{item.title}</h1><p className="muted">{item.description}</p></div>
      <StatusBadge tone="warning">In development</StatusBadge>
    </div>
    <Card><EmptyState icon={Blocks} title="This module is being built"
      description={`${item.owner} owns this frontend module. Its business screens are not available in the shared foundation.`} /></Card>
  </>;
}
