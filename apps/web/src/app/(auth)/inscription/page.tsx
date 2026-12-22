import type { Metadata } from 'next';
import { Suspense } from 'react';
import { getTranslations } from 'next-intl/server';
import { RegisterForm } from '@/components/auth/register-form';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('auth');
  return { title: t('registerTitle') };
}

export default function RegisterPage() {
  // The form reads `?ref=` from the URL.
  return (
    <Suspense>
      <RegisterForm />
    </Suspense>
  );
}
