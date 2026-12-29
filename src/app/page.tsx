'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { BrandLoader } from '@/components/ui/BrandLoader';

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
    <BrandLoader
      title="AUTOWORKFLOW™"
      subtitle="Launching Partner Operations Portal..."
      fullScreen
      size="lg"
    />
  );
}
