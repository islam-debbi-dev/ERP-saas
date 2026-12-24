'use client';

import { ArrowLeft, Warehouse } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Feature, Permission } from '@erp/shared';
import { FeatureGate } from '@/components/shared/feature-gate';
import { PageHeader } from '@/components/shared/page-header';
import { TransfersList } from '@/components/stock/transfers-list';
import { usePermission } from '@/lib/auth';
import { usePendingLoadRequests } from '@/lib/load-requests';
import { cn } from '@/lib/utils';
import { LoadRequestLists } from './load-request-list';

const REQUESTS_TAB = 'demandes';

/** /stock/transferts: the chargements, and the requests the sellers and livreurs send. */
export function TransfersPage() {
  const tab = useSearchParams().get('onglet') === REQUESTS_TAB ? 'requests' : 'loads';
  const canTransfer = usePermission(Permission.STOCK_TRANSFER);
  // Without the permission the list itself says so, with no tab and no call.
  if (tab === 'loads' || !canTransfer) {
    return <TransfersList tabs={canTransfer ? <Tabs current="loads" /> : null} />;
  }
  return (
    <FeatureGate feature={Feature.WAREHOUSES}>
      <Requests />
    </FeatureGate>
  );
}

function Requests() {
  const t = useTranslations('transfers');
  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('subtitle')}
        more={[
          { label: t('warehouses'), icon: Warehouse, href: '/stock/depots' },
          { label: t('back'), icon: ArrowLeft, flipIcon: true, tone: 'ghost', href: '/stock' },
        ]}
      />
      <Tabs current="requests" />
      <LoadRequestLists />
    </>
  );
}

/** Two links, so the tab is in the URL and a link opens it. */
function Tabs({ current }: { current: 'loads' | 'requests' }) {
  const t = useTranslations('loadRequests');
  const pending = usePendingLoadRequests();
  const tabs = [
    { key: 'loads', href: '/stock/transferts', label: t('tabLoads') },
    { key: 'requests', href: `/stock/transferts?onglet=${REQUESTS_TAB}`, label: t('tabRequests') },
  ] as const;
  return (
    <nav
      aria-label={t('tabsLabel')}
      className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1 md:w-96"
    >
      {tabs.map((tab) => (
        <Link
          key={tab.key}
          href={tab.href}
          replace
          aria-current={current === tab.key ? 'page' : undefined}
          className={cn(
            'flex min-h-11 items-center justify-center gap-2 rounded-md px-3 text-sm font-medium text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring',
            current === tab.key && 'bg-background text-foreground shadow-sm',
          )}
        >
          {tab.label}
          {tab.key === 'requests' && pending > 0 ? (
            <>
              <span
                aria-hidden
                className="num flex h-5 min-w-5 items-center justify-center rounded-md bg-destructive px-1 text-xs text-destructive-foreground"
              >
                {pending > 9 ? '9+' : pending}
              </span>
              <span className="sr-only">{t('badge', { count: pending })}</span>
            </>
          ) : null}
        </Link>
      ))}
    </nav>
  );
}
