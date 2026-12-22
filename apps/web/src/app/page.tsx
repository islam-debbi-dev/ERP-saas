'use client';

import { BrandSplash } from '@/components/shared/brand-mark';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import { useAuth } from '@/lib/auth';
import { useHomePath } from '@/lib/overview';

/**
 * Where a user lands: the Vue d'ensemble when he sees more than one dépôt (phase 26),
 * else the dashboard. Signed out, the dashboard's layout sends him to the login.
 */
export default function Home() {
  const t = useTranslations('common');
  const { state } = useAuth();
  const home = useHomePath();
  const router = useRouter();

  useEffect(() => {
    if (state.status === 'anonymous') router.replace('/tableau-de-bord');
    else if (home) router.replace(home);
  }, [state.status, home, router]);

  return (
    <BrandSplash label={t('loading')} />
  );
}
