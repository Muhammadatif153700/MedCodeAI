import { AuthScreen } from '@/features/auth/auth-screen';

export const metadata = { title: 'Request an account' };
export default function RegisterPage() {
  return <AuthScreen mode="register" />;
}
