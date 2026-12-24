import Link from 'next/link';
import { FileQuestion, ShieldOff } from 'lucide-react';
import { Card, EmptyState } from '@/components/ui/surfaces';

export function AccessDenied() {
  return <>
    <h1>Access denied</h1>
    <Card><EmptyState title="Your role can’t open this module"
      description="If you need access to this workflow, ask an administrator to review your role."
      icon={ShieldOff} action={<Link className="button button-primary" href="/dashboard">Back to workspace</Link>} /></Card>
  </>;
}

export function MissingPage() {
  return <Card><EmptyState title="Page not found" description="This address doesn’t match an available MedCodeAI page."
    icon={FileQuestion} action={<Link className="button button-primary" href="/dashboard">Open workspace</Link>} /></Card>;
}
