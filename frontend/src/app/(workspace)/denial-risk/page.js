import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/surfaces';
import { DenialRiskWorkbench } from '@/features/denial-risk/denial-risk-workbench';

export const metadata = {
  title: 'Denial risk',
};

export default function DenialRiskPage() {
  return (
    <Suspense fallback={<Skeleton label="Loading denial risk analysis" rows={5} />}>
      <DenialRiskWorkbench />
    </Suspense>
  );
}
