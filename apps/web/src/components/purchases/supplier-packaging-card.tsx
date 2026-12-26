'use client';

import { PackageOpen, PencilLine, Undo2 } from 'lucide-react';
import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  Feature,
  Permission,
  type SupplierDto,
  type SupplierPackagingBalanceDto,
  type SupplierPackagingEntryDto,
} from '@erp/shared';
import { Amount } from '@/components/shared/amount';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useFeature, usePermission } from '@/lib/auth';
import { usePackagingTypes } from '@/lib/distribution';
import { useSupplierPackaging } from '@/lib/supplier-packaging';
import { useErrorMessage } from '@/lib/use-error-message';
import { cn } from '@/lib/utils';
import { type SupplierPackagingAction, SupplierPackagingDialog } from './supplier-packaging-dialog';

/**
 * Emballages chez nous (phase 49): what we hold of one supplier's packaging, the relevé,
 * and the movements. Counts only. Readable when the module is off.
 */
export function SupplierPackagingCard({ supplier }: { supplier: SupplierDto }) {
  const t = useTranslations('supplierPackaging');
  const errorMessage = useErrorMessage();
  const on = useFeature(Feature.PACKAGING);
  const canReturn = usePermission(Permission.PURCHASES_CREATE);
  const canCorrect = usePermission(Permission.SUPPLIERS_ACCOUNT);
  const data = useSupplierPackaging(supplier.id);
  const types = usePackagingTypes(on && (canReturn || canCorrect));
  const [action, setAction] = useState<SupplierPackagingAction | null>(null);
  const pages = data.data?.pages ?? [];
  const balances = pages[0]?.balances ?? [];
  const entries = pages.flatMap((p) => p.entries);
  // Without the module and without history, nothing to show.
  if (!on && !data.isError && balances.length === 0 && entries.length === 0) return null;

  const live = (types.data ?? []).map((p) => ({ id: p.id, name: p.name }));
  // A type archived since can still be given back or corrected where a count exists.
  const counted = [
    ...live,
    ...balances
      .filter((b) => b.archived)
      .map((b) => ({ id: b.packagingTypeId, name: `${b.name} (${t('archived')})` })),
  ];
  const opened = new Set(balances.filter((b) => b.hasOpening).map((b) => b.packagingTypeId));
  // An archived supplier takes no opening count.
  const openable = supplier.archivedAt === null ? live.filter((p) => !opened.has(p.id)) : [];

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle role="heading" aria-level={2} className="flex items-center gap-2">
          <PackageOpen className="size-5" aria-hidden />
          {t('title')}
        </CardTitle>
        {on ? (
          <div className="flex flex-wrap gap-2">
            {canReturn && counted.length > 0 ? (
              <Button className="min-h-11" onClick={() => setAction('RETURN')}>
                <Undo2 aria-hidden />
                {t('actionRETURN')}
              </Button>
            ) : null}
            {canCorrect && counted.length > 0 ? (
              <Button variant="outline" className="min-h-11" onClick={() => setAction('ADJUST')}>
                <PencilLine aria-hidden />
                {t('actionADJUST')}
              </Button>
            ) : null}
            {canCorrect && openable.length > 0 ? (
              <Button variant="outline" className="min-h-11" onClick={() => setAction('OPENING')}>
                {t('actionOPENING')}
              </Button>
            ) : null}
          </div>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-4">
        {data.isError ? (
          <Alert variant="destructive">
            <AlertDescription>{errorMessage(data.error)}</AlertDescription>
          </Alert>
        ) : data.isPending ? (
          <Skeleton className="h-16 w-full" aria-busy />
        ) : balances.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('empty')}</p>
        ) : (
          <Balances balances={balances} total={pages[0]!.indicativeTotal} />
        )}
        {entries.length > 0 ? (
          <div className="space-y-2">
            <h3 className="text-sm font-medium">{t('history')}</h3>
            <ul aria-label={t('history')} className="divide-y rounded-lg border text-sm">
              {entries.map((e) => (
                <Entry key={e.id} entry={e} />
              ))}
            </ul>
            {data.hasNextPage ? (
              <Button
                variant="outline"
                className="min-h-11 w-full"
                disabled={data.isFetchingNextPage}
                onClick={() => void data.fetchNextPage()}
              >
                {t('loadMore')}
              </Button>
            ) : null}
          </div>
        ) : null}
      </CardContent>
      {action ? (
        <SupplierPackagingDialog
          supplierId={supplier.id}
          action={action}
          types={action === 'OPENING' ? openable : counted}
          onClose={() => setAction(null)}
        />
      ) : null}
    </Card>
  );
}

function Balances({ balances, total }: { balances: SupplierPackagingBalanceDto[]; total: string }) {
  const t = useTranslations('supplierPackaging');
  const priced = balances.some((b) => b.indicativeValue !== null);
  return (
    <div className="space-y-2">
      <ul className="divide-y rounded-lg border">
        {balances.map((b) => (
          <li key={b.packagingTypeId} className="flex items-start justify-between gap-3 p-3">
            <div className="min-w-0 space-y-1">
              <p className="flex flex-wrap items-center gap-2 font-medium break-words">
                <bdi>{b.name}</bdi>
                {b.archived ? <Badge variant="outline">{t('archived')}</Badge> : null}
              </p>
              {b.indicativeValue !== null && b.balance !== 0 ? (
                <p className="text-xs text-muted-foreground">
                  {t('indicative')} <Amount value={b.indicativeValue} />
                </p>
              ) : null}
              {b.balance < 0 && !b.hasOpening ? (
                <p className="text-xs text-muted-foreground">{t('openingMissing')}</p>
              ) : null}
            </div>
            <p
              className={cn('shrink-0 text-end', b.balance < 0 && 'text-destructive')}
              data-testid="packaging-balance"
            >
              <span className="num block text-2xl font-semibold" dir="ltr">
                {Math.abs(b.balance)}
              </span>
              <span className="block text-xs">
                {b.balance > 0 ? t('toReturn') : b.balance < 0 ? t('overReturned') : t('settled')}
              </span>
            </p>
          </li>
        ))}
      </ul>
      {priced ? (
        <p className="flex justify-between gap-3 text-sm">
          <span className="text-muted-foreground">{t('indicativeTotal')}</span>
          <Amount value={total} />
        </p>
      ) : null}
    </div>
  );
}

function Entry({ entry: e }: { entry: SupplierPackagingEntryDto }) {
  const t = useTranslations('supplierPackaging');
  const format = useFormatter();
  const canSeeBr = usePermission(Permission.PURCHASES_VIEW);
  const count = Math.abs(e.qty);
  // Only a BR has a number to show; the label of a manual entry only repeats its type.
  const br = e.refType === 'Purchase' ? e.label : '';
  return (
    <li className="flex items-start justify-between gap-3 px-3 py-2">
      <div className="min-w-0">
        <p className="break-words">
          {t(`entry${e.type}`)} · <bdi>{e.packagingName}</bdi>
        </p>
        <p className="text-xs break-words text-muted-foreground">
          {format.dateTime(new Date(e.createdAt), { dateStyle: 'medium', timeStyle: 'short' })}
          {br ? (
            <>
              {' · '}
              {canSeeBr && e.refId ? (
                <Link
                  href={`/achats/${e.refId}`}
                  className="whitespace-nowrap underline underline-offset-4"
                >
                  <bdi dir="ltr">{br}</bdi>
                </Link>
              ) : (
                <bdi dir="ltr">{br}</bdi>
              )}
            </>
          ) : null}
          {e.note ? <> · {e.note}</> : null}
        </p>
      </div>
      <div className="shrink-0 text-end">
        <p className="num font-medium whitespace-nowrap">
          {/* Only a BR receives and only a return gives back: the rest is a signed count. */}
          {e.type === 'RECEIPT' ? (
            t('in', { count })
          ) : e.type === 'RETURN' ? (
            t('givenBack', { count })
          ) : (
            <bdi dir="ltr">{e.qty > 0 ? `+${e.qty}` : e.qty}</bdi>
          )}
        </p>
        <p className="text-xs text-muted-foreground">
          {e.balanceAfter < 0
            ? t('afterOver', { count: -e.balanceAfter })
            : t('after', { count: e.balanceAfter })}
        </p>
      </div>
    </li>
  );
}
