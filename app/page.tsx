import { redirect } from 'next/navigation';
import LoginPage from '@/app/login/page';
import { getServerComponentSession } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const session = await getServerComponentSession();

  if (session?.stage === 'authenticated') {
    redirect('/dashboard');
  }

  return <LoginPage />;
}
