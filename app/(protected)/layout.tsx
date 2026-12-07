import { redirect } from 'next/navigation';
import { getServerComponentSession } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

export default async function ProtectedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getServerComponentSession();

  if (!session || session.stage !== 'authenticated') {
    redirect('/login');
  }

  return <>{children}</>;
}
