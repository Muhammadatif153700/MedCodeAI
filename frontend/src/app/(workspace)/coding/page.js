import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/surfaces';
import { Coding } from '@/features/coding/coding';

export const metadata = { title: 'Coding analysis' };
export default function Page() {
  return <Suspense fallback={<Skeleton />}><Coding /></Suspense>;
}
