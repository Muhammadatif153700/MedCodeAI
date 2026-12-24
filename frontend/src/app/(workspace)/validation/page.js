import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/surfaces';
import { ValidationWorkbench } from '@/features/validation/validation-workbench';

export const metadata = {
  title: 'Claim validation',
};

export default function ValidationPage() {
  return (
    <Suspense fallback={<Skeleton label="Loading validation workbench" rows={5} />}>
      <ValidationWorkbench />
    </Suspense>
  );
}
