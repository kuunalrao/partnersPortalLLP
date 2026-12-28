'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';

export default function HomeRedirectPage() {
  const router = useRouter();
  const { user, role, loading, isHQ } = useAuth();

  useEffect(() => {
    if (loading) return;
    if (!user || !role) {
      router.replace('/login');
      return;
    }
    router.replace(isHQ ? '/hq/dashboard' : '/portal/dashboard');
  }, [loading, user, role, isHQ, router]);

  return (
    <div className="min-h-screen bg-canvas flex items-center justify-center">
      <p className="text-sm font-medium text-slate-500">Routing to AUTOWORKFLOW Partner Portal...</p>
    </div>
  );
}
