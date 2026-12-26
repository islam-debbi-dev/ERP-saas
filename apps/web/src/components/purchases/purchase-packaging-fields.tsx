'use client';

import { PackageOpen } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { type PurchaseDto, Role } from '@erp/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/lib/auth';
import { usePackagingTypes } from '@/lib/distribution';
import { useErrorMessage } from '@/lib/use-error-message';

/** The API's limits (purchasePackagingSchema). */
export const MAX_PACKAGING = 100_000;
export const MAX_PACKAGING_ROWS = 20;

/** "Palettes / emballages reçus" on a BR draft: one whole count per packaging type. */
export function PurchasePackagingFields({
  saved,
  values,
  onChange,
  tooMany,
}: {
  /** What the draft holds: a type archived since keeps its row, or saving would drop it. */
  saved: PurchaseDto['packagingReceived'];
  values: Record<string, string>;
  onChange: (packagingTypeId: string, value: string) => void;
  tooMany: boolean;
}) {
  const t = useTranslations('supplierPackaging');
  const errorMessage = useErrorMessage();
  const role = useAuth().state.user?.role;
  const types = usePackagingTypes();
  const live = types.data ?? [];
  const liveIds = new Set(live.map((p) => p.id));
  const rows = [
    ...live.map((p) => ({ id: p.id, name: p.name, archived: false })),
    ...(types.data ? saved.filter((s) => !liveIds.has(s.packagingTypeId)) : []).map((s) => ({
      id: s.packagingTypeId,
      name: s.name,
      archived: true,
    })),
  ];

  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2} className="flex items-center gap-2">
          <PackageOpen className="size-5" aria-hidden />
          {t('received')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {types.isError ? (
          <Alert variant="destructive">
            <AlertDescription>{errorMessage(types.error)}</AlertDescription>
          </Alert>
        ) : types.isPending ? (
          <Skeleton className="h-11 w-full" aria-busy />
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t('noTypes')}
            {role === Role.OWNER || role === Role.MANAGER ? (
              <>
                {' '}
                <Link
                  href="/produits/emballages"
                  className="inline-block py-2 font-medium text-foreground underline underline-offset-4"
                >
                  {t('createTypes')}
                </Link>
              </>
            ) : null}
          </p>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {rows.map((r) => {
              const value = values[r.id] ?? '';
              return (
                <li key={r.id} className="flex items-center justify-between gap-3">
                  <label htmlFor={`pallet-${r.id}`} className="min-w-0 text-sm break-words">
                    <bdi className="font-medium">{r.name}</bdi>
                    {r.archived ? (
                      <Badge variant="outline" className="ms-2">
                        {t('archived')}
                      </Badge>
                    ) : null}
                  </label>
                  <Input
                    id={`pallet-${r.id}`}
                    dir="ltr"
                    inputMode="numeric"
                    placeholder="0"
                    className="num h-11 w-28 shrink-0"
                    aria-invalid={Number(value) > MAX_PACKAGING ? true : undefined}
                    value={value}
                    onChange={(e) => onChange(r.id, e.target.value.replace(/\D/g, ''))}
                  />
                </li>
              );
            })}
          </ul>
        )}
        {tooMany ? (
          <p role="alert" className="text-sm text-destructive">
            {t('tooMany', { max: MAX_PACKAGING_ROWS })}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
