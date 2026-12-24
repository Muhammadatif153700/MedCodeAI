import { Brand } from '@/components/layout/brand';
import { MissingPage } from '@/components/layout/route-message';

export default function NotFound() {
  return <main className="standalone"><Brand /><MissingPage /></main>;
}
