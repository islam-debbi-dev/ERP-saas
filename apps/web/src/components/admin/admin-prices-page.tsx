'use client';

import { Loader2, Pencil } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import { toast } from 'sonner';
import {
  computeYearlyPrice,
  formatDA,
  type PackageGrid,
  type PackageGridInput,
  packageGridSchema,
  type PackagePriceDto,
  PRICE_EXAMPLE_QUANTITIES,
  toMoneyString,
} from '@erp/shared';
import { Amount, ltr } from '@/components/shared/amount';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  ResponsiveDialog,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from '@/components/ui/responsive-dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { useAdminAuth, usePackagePrices, useUpdatePackagePrice } from '@/lib/admin';
import { useErrorMessage } from '@/lib/use-error-message';

const PRICES = [
  'baseYearlyPrice',
  'vehicleYearlyPrice',
  'extraOfficeUserYearlyPrice',
  'extraWarehouseYearlyPrice',
] as const;
const COUNTS = [
  'includedWarehouses',
  'includedOfficeUsers',
  'includedVehicles',
  'fieldUsersPerVehicle',
  'aiQuestionsPerMonth',
] as const;

/** "1 dépôt, 3 utilisateurs, 4 camions = 112 000 DA / an", from the shared function. */
function Example({ grid }: { grid: PackageGrid }) {
  const t = useTranslations('admin');
  const total = toMoneyString(computeYearlyPrice(grid, PRICE_EXAMPLE_QUANTITIES).total);
  return (
    <p className="rounded-lg bg-muted p-3 text-sm" data-testid="price-example">
      {t.rich('priceExample', {
        ...PRICE_EXAMPLE_QUANTITIES,
        total: () => ltr(formatDA(total)),
      })}
    </p>
  );
}

/** The price grid of each edition. A change never touches a company's stored price. */
export function AdminPricesPage() {
  const t = useTranslations('admin');
  const tf = useTranslations('features');
  const format = useFormatter();
  const errorMessage = useErrorMessage();
  const { state } = useAdminAuth();
  const prices = usePackagePrices(state.status === 'authenticated');
  const [editing, setEditing] = useState<PackagePriceDto | null>(null);

  return (
    <>
      <PageHeader title={t('prices')} description={t('pricesHelp')} />
      {prices.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(prices.error)}
        </p>
      ) : !prices.data ? (
        <div className="grid gap-4 md:grid-cols-2" aria-busy>
          <Skeleton className="h-72 w-full" />
          <Skeleton className="h-72 w-full" />
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {prices.data.map((p) => (
            <Card key={p.edition} data-testid="price-card">
              <CardHeader className="gap-1">
                <CardTitle role="heading" aria-level={2} className="text-lg">
                  {tf(`edition${p.edition}`)}
                </CardTitle>
                <p className="text-sm text-muted-foreground">
                  {t('olderPriceCompanies', { count: p.companiesOnOlderPrice })}
                </p>
              </CardHeader>
              <CardContent className="space-y-3">
                <dl className="divide-y text-sm">
                  {[...PRICES, ...COUNTS].map((key) => (
                    <div key={key} className="flex justify-between gap-3 py-1.5">
                      <dt className="min-w-0 text-muted-foreground">{t(`grid.${key}`)}</dt>
                      <dd className="num font-medium">
                        {(PRICES as readonly string[]).includes(key) ? (
                          <Amount value={p.grid[key]} />
                        ) : (
                          format.number(Number(p.grid[key]))
                        )}
                      </dd>
                    </div>
                  ))}
                </dl>
                <Example grid={p.grid} />
                <Button variant="outline" className="min-h-11 w-full" onClick={() => setEditing(p)}>
                  <Pencil aria-hidden />
                  {t('editGrid')}
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
      <GridDialog key={editing?.edition ?? ''} price={editing} onClose={() => setEditing(null)} />
    </>
  );
}

type Draft = Record<keyof PackageGridInput, string>;

const toDraft = (grid: PackageGridInput) =>
  Object.fromEntries(Object.entries(grid).map(([k, v]) => [k, String(v)])) as Draft;

/** The typed grid as the API takes it; counts are integers. */
function parseDraft(draft: Draft) {
  return packageGridSchema.safeParse({
    ...draft,
    ...Object.fromEntries(
      COUNTS.map((k) => [k, /^\d+$/.test(draft[k].trim()) ? Number(draft[k]) : NaN]),
    ),
  });
}

function GridDialog({ price, onClose }: { price: PackagePriceDto | null; onClose: () => void }) {
  const t = useTranslations('admin');
  const tf = useTranslations('features');
  const errorMessage = useErrorMessage();
  const update = useUpdatePackagePrice();
  const [draft, setDraft] = useState<Draft | null>(price ? toDraft(price.grid) : null);
  const parsed = draft ? parseDraft(draft) : null;
  const invalid = new Set(
    parsed?.success === false ? parsed.error.issues.map((i) => i.path[0]) : [],
  );

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!price || !parsed?.success) return;
    update.mutate(
      { edition: price.edition, grid: parsed.data },
      {
        onSuccess: () => {
          toast.success(t('pricesSaved'));
          onClose();
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  return (
    <ResponsiveDialog open={price !== null} onOpenChange={(open) => (open ? null : onClose())}>
      <ResponsiveDialogContent className="md:max-w-2xl">
        {price && draft ? (
          <form className="grid gap-4" onSubmit={submit}>
            <ResponsiveDialogHeader>
              <ResponsiveDialogTitle>
                {t('editGridTitle', { edition: tf(`edition${price.edition}`) })}
              </ResponsiveDialogTitle>
              <ResponsiveDialogDescription>{t('editGridHelp')}</ResponsiveDialogDescription>
            </ResponsiveDialogHeader>
            <div className="grid gap-3 sm:grid-cols-2">
              {[...PRICES, ...COUNTS].map((key) => (
                <div key={key} className="space-y-1.5">
                  <Label htmlFor={`grid-${key}`}>{t(`grid.${key}`)}</Label>
                  <Input
                    id={`grid-${key}`}
                    inputMode={(PRICES as readonly string[]).includes(key) ? 'decimal' : 'numeric'}
                    dir="ltr"
                    className="num"
                    value={draft[key]}
                    onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
                    aria-invalid={invalid.has(key) || undefined}
                  />
                </div>
              ))}
            </div>
            {parsed?.success ? <Example grid={parsed.data} /> : null}
            <ResponsiveDialogFooter>
              <Button type="button" variant="ghost" onClick={onClose}>
                {t('cancel')}
              </Button>
              <Button type="submit" disabled={!parsed?.success || update.isPending}>
                {update.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
                {t('saveGrid')}
              </Button>
            </ResponsiveDialogFooter>
          </form>
        ) : null}
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
