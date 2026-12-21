'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { money, type ProductDto } from '@erp/shared';
import { PageHeader } from '@/components/shared/page-header';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { api, ApiError } from '@/lib/api-client';
import { usePriceLevels } from '@/lib/catalog';
import { useClient } from '@/lib/clients';
import { useSale } from '@/lib/sales';
import { useTenantSettings } from '@/lib/settings';
import { useErrorMessage } from '@/lib/use-error-message';
import { type ScreenLine, SaleScreen } from './sale-screen';

/**
 * Loads what the screen needs (and the draft to resume, if any), then mounts it.
 * `clientId` starts a new sale for that client (from a stop of the tournée, phase 16).
 */
export function SaleScreenLoader({
  draftId,
  clientId = null,
}: {
  draftId: string | null;
  clientId?: string | null;
}) {
  const t = useTranslations('sales');
  const errorMessage = useErrorMessage();
  const settings = useTenantSettings();
  const levels = usePriceLevels();
  const draft = useSale(draftId ?? '');
  const client = useClient(draft.data?.client?.id ?? (draftId ? '' : (clientId ?? '')));
  const productIds = [...new Set(draft.data?.lines.map((l) => l.productId) ?? [])];
  const products = useQuery({
    queryKey: ['sale-draft-products', draftId, productIds],
    queryFn: () => Promise.all(productIds.map((id) => api.request<ProductDto>(`/products/${id}`))),
    enabled: draft.data !== undefined,
  });

  // The link names a client that does not exist or that this user may not see. Only before
  // the screen opens: a failed refresh later must not throw away the sale being typed.
  const clientError = !draftId && clientId && !client.data ? client.error : null;
  if (clientError instanceof ApiError && [400, 403, 404].includes(clientError.status)) {
    return (
      <>
        <PageHeader title={t('newTitle')} />
        <Alert variant="destructive">
          <AlertDescription>{t('clientUnavailable')}</AlertDescription>
        </Alert>
        <Button asChild variant="outline" className="mt-4">
          <Link href="/ventes/nouvelle">{t('newWithoutClient')}</Link>
        </Button>
      </>
    );
  }
  const error =
    settings.error ?? levels.error ?? (draftId ? (draft.error ?? products.error) : clientError);
  if (error) {
    return (
      <>
        <PageHeader title={t('newTitle')} />
        <Alert variant="destructive">
          <AlertDescription>{errorMessage(error)}</AlertDescription>
        </Alert>
      </>
    );
  }
  const draftClientId = draft.data?.client?.id ?? (draftId ? undefined : (clientId ?? undefined));
  const ready =
    settings.data &&
    levels.data &&
    // The screen takes its client once, when it mounts: it waits for the one of the link too.
    (!draftClientId || client.data) &&
    (!draftId || (draft.data && products.data));
  if (!ready || !settings.data || !levels.data) {
    return (
      <>
        <PageHeader title={t('newTitle')} />
        <Skeleton className="h-96 w-full" aria-busy />
      </>
    );
  }
  if (draft.data && draft.data.status !== 'DRAFT') {
    return (
      <>
        <PageHeader title={t('draftTitle')} />
        <Alert role="status">
          <AlertDescription>{t('notADraft')}</AlertDescription>
        </Alert>
      </>
    );
  }
  const byId = new Map((products.data ?? []).map((p) => [p.id, p]));
  // Free lines (UG) are not typed: the API gives them again from the promotions.
  const lines: ScreenLine[] = (draft.data?.lines ?? []).flatMap((l) => {
    const product = byId.get(l.productId);
    if (!product || l.isFree) return [];
    const typed = l.listPriceHt === null || l.listPriceHt !== l.unitPriceHt;
    return [
      {
        key: l.id,
        product,
        unitId: l.unitId,
        qty: l.qty,
        price: typed ? l.unitPriceHt : null,
        // A promotion's remise is given again by the API; a typed one stays.
        discount: l.promotion ? '0' : money(l.discountPct).toString(),
        freeQty: null,
      },
    ];
  });
  return (
    <SaleScreen
      key={draft.data ? `${draft.data.id}:${draft.data.version}` : 'new'}
      draft={draft.data ?? null}
      initialLines={lines}
      initialClient={draftClientId ? (client.data ?? null) : null}
      levels={levels.data}
      settings={settings.data}
    />
  );
}
