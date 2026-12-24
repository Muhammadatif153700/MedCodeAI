import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/surfaces';
import { ReimbursementWorkbench } from '@/features/reimbursement/reimbursement-workbench';

export const metadata = {
  title: 'Reimbursement',
};

export default function ReimbursementPage() {
  return (
    <Suspense fallback={<Skeleton label="Loading reimbursement estimator" rows={5} />}>
      <ReimbursementWorkbench />
    </Suspense>
  );
}
