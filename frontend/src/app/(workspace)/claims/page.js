import { Claims } from '@/features/claims/claims';
export const metadata = { title: 'Claims' };
export default async function ClaimsPage({ searchParams }) {
  const { encounterId } = await searchParams;
  const id = typeof encounterId === 'string' && /^[1-9]\d*$/.test(encounterId) ? encounterId : '';
  return <Claims key={id} initialEncounterId={id} />;
}
