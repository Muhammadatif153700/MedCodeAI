import { Reports } from '@/features/reports/reports';
export const metadata = { title: 'Reports' };
export default async function ReportsPage({ searchParams }) {
  const { encounterId } = await searchParams;
  const id = typeof encounterId === 'string' && /^[1-9]\d*$/.test(encounterId) ? encounterId : '';
  return <Reports key={id} initialEncounterId={id} />;
}
