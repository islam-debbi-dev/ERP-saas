'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { PageHeader } from '@/components/shared/page-header';
import { Card, CardContent } from '@/components/ui/card';
import { api } from '@/lib/api-client';

/** Paramètres > À propos: the product and the server version printed on each document. */
export function AboutPage() {
  const t = useTranslations('about');
  const health = useQuery({
    queryKey: ['health'],
    queryFn: () => api.request<{ status: string; db: string; version: string }>('/health'),
    staleTime: 60_000,
  });
  const version = health.data?.version ?? (health.isError ? t('unknown') : '…');
  return (
    <>
      <PageHeader title={t('title')} description={t('subtitle')} />
      <Card className="py-4">
        <CardContent className="space-y-4">
          <dl className="grid gap-3 sm:grid-cols-2">
            <div>
              <dt className="text-xs text-muted-foreground">{t('product')}</dt>
              <dd className="text-lg font-semibold">{t('productName')}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{t('serverVersion')}</dt>
              <dd dir="ltr" className="num break-all text-start text-lg font-semibold">
                {version}
              </dd>
            </div>
          </dl>
          <p className="text-sm text-muted-foreground">{t('printed')}</p>
        </CardContent>
      </Card>
    </>
  );
}
