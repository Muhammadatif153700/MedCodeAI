import { ClinicalDirectory } from '@/features/entities/clinical-directory';

export const metadata = { title: 'Patients' };
export default function PatientsPage() {
  return <ClinicalDirectory kind="patient" />;
}
