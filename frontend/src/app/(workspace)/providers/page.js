import { ClinicalDirectory } from '@/features/entities/clinical-directory';

export const metadata = { title: 'Providers' };
export default function ProvidersPage() {
  return <ClinicalDirectory kind="provider" />;
}
