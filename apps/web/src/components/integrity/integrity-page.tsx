'use client';

import { ShieldAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Permission } from '@erp/shared';
import { PageHeader } from '@/components/shared/page-header';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { usePermission } from '@/lib/auth';
import { useCanExport } from '@/lib/fiscal-export';
import { ArchivesCard } from './archives-card';
import { ClosingsCard } from './closings-card';
import { ExportCard } from './export-card';
import { OpenDaysCard } from './open-days-card';
import { StatusCard } from './status-card';

/** Paramètres > Intégrité des données (phase 45 F3): status, verification, closings; export and archives (F4). */
export function IntegrityPage() {
  const t = useTranslations('integrity');
  const te = useTranslations('errors');
  const allowed = usePermission(Permission.REPORTS_FINANCE);
  const canExport = useCanExport();
  return (
    <>
      <PageHeader title={t('title')} description={t('subtitle')} />
      {allowed ? (
        <>
          <StatusCard />
          {canExport ? <ExportCard /> : null}
          <ClosingsCard />
          <OpenDaysCard />
          {canExport ? <ArchivesCard /> : null}
        </>
      ) : (
        <Alert variant="destructive">
          <ShieldAlert aria-hidden />
          <AlertDescription>{te('FORBIDDEN')}</AlertDescription>
        </Alert>
      )}
    </>
  );
}
