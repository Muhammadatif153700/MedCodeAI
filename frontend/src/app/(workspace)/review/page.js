import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/surfaces';
import { Coding } from '@/features/coding/coding';

export const metadata = { title: 'Code review' };
export default function Page() {
  return <Suspense fallback={<Skeleton />}><Coding review /></Suspense>;
}
