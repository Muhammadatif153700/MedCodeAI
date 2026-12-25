import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/surfaces';
import { Encounters } from '@/features/encounters/encounters';

export const metadata = { title:'Encounters' };
export default function EncountersPage() {
  return <Suspense fallback={<Skeleton/>}><Encounters/></Suspense>;
}
