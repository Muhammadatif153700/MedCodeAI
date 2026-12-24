import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/surfaces';
import { Records } from '@/features/records/records';

export const metadata = { title: 'Medical records' };
export default function Page() {
  return <Suspense fallback={<Skeleton />}><Records /></Suspense>;
}
