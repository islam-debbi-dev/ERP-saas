'use client';

import {
  ArrowLeft,
  Check,
  CircleSlash,
  ExternalLink,
  Loader2,
  PencilLine,
  ShieldAlert,
  TriangleAlert,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  ErrorCode,
  Feature,
  type LoadRequestDto,
  type LoadRequestLineDto,
  type LoadRequestResultDto,
  type Money,
  parseDA,
  Permission,
  qty,
} from '@erp/shared';
import { EmptyState } from '@/components/shared/empty-state';
import { FeatureGate } from '@/components/shared/feature-gate';
import { PageHeader } from '@/components/shared/page-header';
import { PrintButton } from '@/components/shared/print-button';
import { StickyActions } from '@/components/shared/sticky-actions';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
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
import { Textarea } from '@/components/ui/textarea';
import { api, ApiError } from '@/lib/api-client';
import { usePermission } from '@/lib/auth';
import { useUnitLabel, useUnits } from '@/lib/catalog';
import { loadRequestKeys, useInvalidateLoadRequests, useLoadRequest } from '@/lib/load-requests';
import { formatQty, stockKeys } from '@/lib/stock';
import { useErrorMessage } from '@/lib/use-error-message';
import { cn } from '@/lib/utils';
import { LoadRequestStatusBadge, SentTime, TruckName } from './load-request-bits';

const BACK = '/stock/transferts?onglet=demandes';

/** Stock > Chargements > Demandes > one request. */
export function LoadRequestPage({ id }: { id: string }) {
  return (
    <FeatureGate feature={Feature.WAREHOUSES}>
      <Guard id={id} />
    </FeatureGate>
  );
}

function Guard({ id }: { id: string }) {
  const tn = useTranslations('nav');
  if (!usePermission(Permission.STOCK_TRANSFER)) {
    return (
      <EmptyState
        icon={ShieldAlert}
        title={tn('forbiddenTitle')}
        description={tn('forbiddenBody')}
      />
    );
  }
  return <Request key={id} id={id} />;
}

interface Diff {
  added: Set<string>;
  /** Asked before, by product. */
  changed: Map<string, { qty: string; unitCode: string }>;
  removed: string[];
}

const sameAsked = (a: LoadRequestLineDto, b: LoadRequestLineDto) =>
  a.unitId === b.unitId && qty(a.qty).eq(qty(b.qty));

function diffLines(before: LoadRequestDto, after: LoadRequestDto): Diff {
  const old = new Map(before.lines.map((l) => [l.productId, l]));
  const now = new Set(after.lines.map((l) => l.productId));
  const diff: Diff = { added: new Set(), changed: new Map(), removed: [] };
  for (const line of after.lines) {
    const was = old.get(line.productId);
    if (!was) diff.added.add(line.productId);
    else if (!sameAsked(was, line))
      diff.changed.set(line.productId, { qty: was.qty, unitCode: was.unitCode });
  }
  diff.removed = before.lines.filter((l) => !now.has(l.productId)).map((l) => l.designation);
  return diff;
}

/** The value prefilled in "À charger": the asked quantity, comma decimals, no grouping. */
const asTyped = (value: string) => qty(value).toString().replace('.', ',');

/** A quantity to load: zero or more, three decimals at most. */
function parseLoad(typed: string): Money | null {
  const parsed = parseDA(typed);
  return parsed === null || parsed.isNegative() || parsed.decimalPlaces() > 3 ? null : parsed;
}

/** One key per body: a retry of the same body replays, a changed body is a new attempt. */
function useBodyKey(): (body: unknown) => string {
  const last = useRef<{ body: string; key: string } | null>(null);
  return (body) => {
    const json = JSON.stringify(body);
    if (last.current?.body !== json) last.current = { body: json, key: crypto.randomUUID() };
    return last.current.key;
  };
}

/** The unit's name in the page language, and whether it is counted with decimals. */
function useUnitInfo() {
  const units = useUnits();
  const label = useUnitLabel();
  return {
    name: (code: string) =>
      label({ code, name: units.data?.find((u) => u.code === code)?.name ?? null }),
    decimals: (code: string) => units.data?.find((u) => u.code === code)?.allowsDecimal ?? false,
  };
}

function Request({ id }: { id: string }) {
  const t = useTranslations('loadRequests');
  const format = useFormatter();
  const errorMessage = useErrorMessage();
  const query = useLoadRequest(id);
  const data = query.data;

  // What was on screen first and last: an edit by the requester is shown line by line, and
  // what the magasinier typed stays on the lines that did not move.
  const [seen, setSeen] = useState<{ first: LoadRequestDto; last: LoadRequestDto } | null>(null);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState(false);
  const [refusing, setRefusing] = useState(false);
  const [notPending, setNotPending] = useState(false);

  if (data && data !== seen?.last) {
    if (seen && data.version !== seen.last.version) {
      const moved = diffLines(seen.last, data).changed;
      const kept = new Set(data.lines.map((l) => l.productId));
      setTyped((values) =>
        Object.fromEntries(Object.entries(values).filter(([p]) => kept.has(p) && !moved.has(p))),
      );
      // Nobody confirms lines they have not seen.
      setConfirming(false);
      setRefusing(false);
    }
    setSeen({ first: seen?.first ?? data, last: data });
  }

  const back = {
    label: t('back'),
    icon: ArrowLeft,
    flipIcon: true,
    tone: 'ghost' as const,
    href: BACK,
  };

  if (!data) {
    return (
      <>
        <PageHeader title={t('title')} more={[back]} />
        {query.isError ? (
          <Alert variant="destructive">
            <AlertDescription>{errorMessage(query.error)}</AlertDescription>
          </Alert>
        ) : (
          <div className="space-y-2" aria-busy>
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
          </div>
        )}
      </>
    );
  }

  const changes = seen && data.version !== seen.first.version ? diffLines(seen.first, data) : null;
  const when = (at: string) =>
    format.dateTime(new Date(at), { dateStyle: 'medium', timeStyle: 'short' });

  return (
    <>
      <PageHeader title={t('title')} more={[back]} />

      <Card className="gap-1 px-4 py-3 text-sm">
        <div className="flex items-start justify-between gap-3">
          <p className="min-w-0 text-base font-semibold break-words">
            <TruckName truck={data.truck} />
          </p>
          <LoadRequestStatusBadge status={data.status} />
        </div>
        <p className="text-muted-foreground">
          <bdi>{data.requester.fullName}</bdi> · <bdi>{data.warehouse.name}</bdi>
        </p>
        <SentTime at={data.createdAt} className="text-muted-foreground" />
        {data.note ? (
          <div className="mt-2 rounded-md bg-muted px-3 py-2 break-words">
            <p className="font-medium">{t('note')}</p>
            <p>
              <bdi>{data.note}</bdi>
            </p>
          </div>
        ) : null}
      </Card>

      {notPending ? (
        <Alert role="alert">
          <TriangleAlert aria-hidden />
          <AlertDescription>{t('notPending')}</AlertDescription>
        </Alert>
      ) : null}

      {data.status === 'PENDING' && changes ? (
        <Alert role="alert" className="border-amber-600/50 bg-amber-500/10">
          <PencilLine aria-hidden />
          <AlertTitle>{t('changedTitle')}</AlertTitle>
          <AlertDescription className="text-foreground">
            <p>{t('changedBody')}</p>
            {changes.removed.length > 0 ? (
              <ul>
                {changes.removed.map((name) => (
                  <li key={name}>{t('removed', { name })}</li>
                ))}
              </ul>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}

      {data.status === 'REFUSED' && data.decidedAt ? (
        <Alert role="status">
          <X aria-hidden />
          <AlertTitle>{t('refusedOn', { date: when(data.decidedAt) })}</AlertTitle>
          <AlertDescription>
            {data.refuseReason ? t('reasonWas', { reason: data.refuseReason }) : t('noReason')}
          </AlertDescription>
        </Alert>
      ) : null}
      {data.status === 'CANCELLED' && data.cancelledAt ? (
        <Alert role="status">
          <CircleSlash aria-hidden />
          <AlertTitle>{t('cancelledOn', { date: when(data.cancelledAt) })}</AlertTitle>
        </Alert>
      ) : null}

      {data.status === 'PENDING' ? (
        <Pending
          request={data}
          changes={changes}
          typed={typed}
          setTyped={setTyped}
          confirming={confirming}
          setConfirming={setConfirming}
          refusing={refusing}
          setRefusing={setRefusing}
          onNotPending={() => setNotPending(true)}
        />
      ) : data.status === 'ACCEPTED' ? (
        <Accepted request={data} />
      ) : (
        <Asked request={data} />
      )}
    </>
  );
}

function ProductName({ line }: { line: LoadRequestLineDto }) {
  return (
    <div className="min-w-0">
      <p className="font-medium break-words">
        <bdi>{line.designation}</bdi>
      </p>
      <p className="text-xs text-muted-foreground">
        <bdi dir="ltr">{line.reference}</bdi>
      </p>
    </div>
  );
}

function Figure({ label, value, unit }: { label: string; value: string; unit: string }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="font-medium">
        <bdi dir="ltr" className="num">
          {value}
        </bdi>{' '}
        {unit}
      </p>
    </div>
  );
}

function Pending({
  request,
  changes,
  typed,
  setTyped,
  confirming,
  setConfirming,
  refusing,
  setRefusing,
  onNotPending,
}: {
  request: LoadRequestDto;
  changes: Diff | null;
  typed: Record<string, string>;
  setTyped: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  confirming: boolean;
  setConfirming: (open: boolean) => void;
  refusing: boolean;
  setRefusing: (open: boolean) => void;
  onNotPending: () => void;
}) {
  const t = useTranslations('loadRequests');
  const tt = useTranslations('transfers');
  const tc = useTranslations('common');
  const errorMessage = useErrorMessage();
  const unit = useUnitInfo();
  const queryClient = useQueryClient();
  const invalidate = useInvalidateLoadRequests();
  const keyFor = useBodyKey();
  const [reason, setReason] = useState('');
  const [shortOf, setShortOf] = useState<string | null>(null);

  const rows = request.lines.map((line) => {
    const value = typed[line.productId] ?? asTyped(line.qty);
    const load = parseLoad(value);
    const factor = qty(line.factorToBase);
    const inStock = qty(line.available);
    const stock = inStock.isNegative() ? qty('0') : inStock;
    // What can really be loaded, in the asked unit: rounded down, never below zero.
    const loadable = stock
      .dividedBy(factor)
      .toDecimalPlaces(unit.decimals(line.unitCode) ? 3 : 0, 1 /* round down */);
    return {
      line,
      value,
      load,
      loadable,
      over: load !== null && load.times(factor).gt(stock),
    };
  });
  const invalid = rows.some((r) => r.load === null);
  const loaded = rows.filter((r) => r.load?.gt(0)).length;
  const skipped = rows.length - loaded;
  const nothing = !invalid && loaded === 0;

  /** The request is no longer what is on screen: fetch it again. */
  const failed = (err: unknown) => {
    const code = err instanceof ApiError ? err.code : '';
    if (code === ErrorCode.LOAD_REQUEST_NOT_PENDING) onNotPending();
    if (code === ErrorCode.LOAD_REQUEST_CHANGED || code === ErrorCode.LOAD_REQUEST_NOT_PENDING) {
      toast.error(errorMessage(err));
      invalidate();
      return;
    }
    if (code === ErrorCode.STOCK_INSUFFICIENT) {
      const details = (err as ApiError).details as { productId?: string } | undefined;
      const name = request.lines.find((l) => l.productId === details?.productId)?.designation;
      if (name) {
        setShortOf(name);
        toast.error(t('insufficient', { name }));
        invalidate();
        return;
      }
    }
    toast.error(errorMessage(err));
  };

  const accept = useMutation({
    mutationFn: () => {
      const body = {
        version: request.version,
        lines: rows.map((r) => ({ productId: r.line.productId, qty: r.load!.toString() })),
      };
      return api.request<LoadRequestResultDto>(`/load-requests/${request.id}/accept`, {
        method: 'POST',
        body,
        idempotencyKey: keyFor({ action: 'accept', ...body }),
      });
    },
    onMutate: () => setShortOf(null),
    onSuccess: (res) => {
      queryClient.setQueryData(loadRequestKeys.detail(request.id), res.request);
      invalidate();
      void queryClient.invalidateQueries({ queryKey: stockKeys.all });
      void queryClient.invalidateQueries({ queryKey: stockKeys.transfers });
      toast.success(t('accepted'));
      if (res.warnings.length > 0)
        toast.warning(tt('negativeWarning', { count: res.warnings.length }));
    },
    onError: failed,
  });

  const refuse = useMutation({
    mutationFn: () => {
      const body = { version: request.version, reason: reason.trim() || undefined };
      return api.request<LoadRequestDto>(`/load-requests/${request.id}/refuse`, {
        method: 'POST',
        body,
        idempotencyKey: keyFor({ action: 'refuse', ...body }),
      });
    },
    onSuccess: (res) => {
      setRefusing(false);
      queryClient.setQueryData(loadRequestKeys.detail(request.id), res);
      invalidate();
      toast.success(t('refused'));
    },
    onError: (err) => {
      setRefusing(false);
      failed(err);
    },
  });

  const busy = accept.isPending || refuse.isPending;

  return (
    <>
      <ul className="divide-y rounded-lg border bg-card">
        {rows.map(({ line, value, load, loadable, over }) => {
          const was = changes?.changed.get(line.productId);
          const added = changes?.added.has(line.productId) ?? false;
          const inputId = `load-${line.productId}`;
          const unitName = unit.name(line.unitCode);
          return (
            <li
              key={line.productId}
              data-testid="request-line"
              data-over={over || undefined}
              data-changed={was || added ? true : undefined}
              className={cn(
                'space-y-3 p-4 first:rounded-t-lg last:rounded-b-lg',
                (was || added) && 'border-s-4 border-s-amber-600 bg-amber-500/10',
              )}
            >
              <div className="grid grid-cols-3 gap-3 md:grid-cols-[minmax(0,1fr)_9rem_9rem_10rem] md:items-start">
                <div className="col-span-3 md:col-span-1">
                  <ProductName line={line} />
                  {added || was ? (
                    <p className="mt-1 flex items-start gap-1.5 text-sm font-medium">
                      <PencilLine className="mt-0.5 size-4 shrink-0" aria-hidden />
                      <span>
                        {was ? (
                          <>
                            {t('wasChanged')}{' '}
                            <bdi dir="ltr" className="num">
                              {formatQty(was.qty)}
                            </bdi>{' '}
                            {unit.name(was.unitCode)}{' '}
                            <span className="rtl-flip inline-block">→</span>{' '}
                            <bdi dir="ltr" className="num">
                              {formatQty(line.qty)}
                            </bdi>{' '}
                            {unitName}
                          </>
                        ) : (
                          t('newLine')
                        )}
                      </span>
                    </p>
                  ) : null}
                </div>
                <Figure label={t('asked')} value={formatQty(line.qty)} unit={unitName} />
                <Figure
                  label={t('available')}
                  value={formatQty(loadable.toString())}
                  unit={unitName}
                />
                <div className="min-w-0">
                  <Label htmlFor={inputId} className="text-xs font-normal text-muted-foreground">
                    {t('toLoad')}
                    <span className="sr-only">
                      {' '}
                      {line.designation} ({unitName})
                    </span>
                  </Label>
                  <Input
                    id={inputId}
                    dir="ltr"
                    inputMode="decimal"
                    enterKeyHint="done"
                    className="num h-11 text-base"
                    value={value}
                    disabled={busy}
                    aria-invalid={load === null || undefined}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) =>
                      setTyped((values) => ({ ...values, [line.productId]: e.target.value }))
                    }
                  />
                </div>
              </div>
              {load === null ? (
                <p className="text-sm text-destructive" role="alert">
                  {t('invalidQty')}
                </p>
              ) : null}
              {over ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-600/50 bg-amber-500/10 px-3 py-2">
                  <p className="flex items-center gap-2 text-sm font-medium">
                    <TriangleAlert
                      className="size-4 shrink-0 text-amber-700 dark:text-amber-400"
                      aria-hidden
                    />
                    {t('overStock')}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11"
                    disabled={busy}
                    onClick={() =>
                      setTyped((values) => ({
                        ...values,
                        [line.productId]: asTyped(loadable.toString()),
                      }))
                    }
                  >
                    {t('useAvailable')}
                  </Button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>

      {shortOf ? (
        <Alert variant="destructive">
          <TriangleAlert aria-hidden />
          <AlertDescription>{t('insufficient', { name: shortOf })}</AlertDescription>
        </Alert>
      ) : null}

      <StickyActions className="md:sticky md:bottom-0 md:z-20 md:-mx-4 md:border-t md:bg-background/95 md:px-4 md:py-3 md:backdrop-blur lg:-mx-6 lg:px-6">
        {nothing ? (
          <p className="basis-full text-sm font-medium md:text-end" role="status">
            {t('allZero')}
          </p>
        ) : null}
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          disabled={busy}
          onClick={() => setRefusing(true)}
        >
          <X aria-hidden />
          {t('refuse')}
        </Button>
        <Button
          type="button"
          className="min-h-11 max-md:!flex-[2]"
          disabled={busy || invalid || nothing}
          onClick={() => setConfirming(true)}
        >
          {accept.isPending ? (
            <Loader2 className="animate-spin" aria-hidden />
          ) : (
            <Check aria-hidden />
          )}
          {t('accept')}
        </Button>
      </StickyActions>

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('acceptTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('acceptBody', {
                truck: request.truck.code ?? request.truck.name,
                count: loaded,
              })}
              {skipped > 0 ? ` ${t('acceptSkipped', { count: skipped })}` : ''}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tc('cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => accept.mutate()}>{t('accept')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <ResponsiveDialog open={refusing} onOpenChange={setRefusing}>
        <ResponsiveDialogContent>
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              refuse.mutate();
            }}
          >
            <ResponsiveDialogHeader>
              <ResponsiveDialogTitle>{t('refuseTitle')}</ResponsiveDialogTitle>
              <ResponsiveDialogDescription>{t('refuseBody')}</ResponsiveDialogDescription>
            </ResponsiveDialogHeader>
            <div className="space-y-2">
              <Label htmlFor="refuse-reason">{t('refuseReason')}</Label>
              <Textarea
                id="refuse-reason"
                value={reason}
                maxLength={255}
                className="text-base"
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
            <ResponsiveDialogFooter>
              <Button type="button" variant="ghost" onClick={() => setRefusing(false)}>
                {tc('cancel')}
              </Button>
              <Button type="submit" variant="destructive" disabled={busy}>
                {refuse.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
                {t('refuse')}
              </Button>
            </ResponsiveDialogFooter>
          </form>
        </ResponsiveDialogContent>
      </ResponsiveDialog>
    </>
  );
}

/** Asked and loaded side by side, and the chargement it made. */
function Accepted({ request }: { request: LoadRequestDto }) {
  const t = useTranslations('loadRequests');
  const unit = useUnitInfo();
  const transfer = request.transfer;
  return (
    <>
      {transfer?.status === 'CANCELLED' ? (
        <Alert variant="destructive">
          <CircleSlash aria-hidden />
          <AlertDescription>{t('transferCancelled')}</AlertDescription>
        </Alert>
      ) : null}
      <ul className="divide-y rounded-lg border bg-card">
        {request.lines.map((line) => {
          const loaded = qty(line.loadedQty ?? '0');
          const changed = !loaded.eq(qty(line.qty));
          const unitName = unit.name(line.unitCode);
          return (
            <li
              key={line.productId}
              data-testid="request-line"
              data-changed={changed || undefined}
              className={cn(
                'grid grid-cols-2 gap-3 p-4 first:rounded-t-lg last:rounded-b-lg md:grid-cols-[minmax(0,1fr)_9rem_9rem]',
                changed && 'border-s-4 border-s-amber-600 bg-amber-500/10',
              )}
            >
              <div className="col-span-2 md:col-span-1">
                <ProductName line={line} />
                {changed ? (
                  <p className="mt-1 flex items-center gap-1.5 text-sm font-medium">
                    <PencilLine className="size-4 shrink-0" aria-hidden />
                    {t('lineChanged')}
                  </p>
                ) : null}
              </div>
              <Figure label={t('asked')} value={formatQty(line.qty)} unit={unitName} />
              {loaded.isZero() ? (
                <div>
                  <p className="text-xs text-muted-foreground">{t('loaded')}</p>
                  <p className="font-semibold">{t('notLoaded')}</p>
                </div>
              ) : (
                <Figure label={t('loaded')} value={formatQty(loaded.toString())} unit={unitName} />
              )}
            </li>
          );
        })}
      </ul>
      {transfer ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline" className="min-h-11">
            <Link href={`/stock/transferts/${transfer.id}`}>
              <ExternalLink aria-hidden />
              {t('openTransfer')}
              {transfer.number ? <bdi dir="ltr">{transfer.number}</bdi> : null}
            </Link>
          </Button>
          <PrintButton
            path={`/documents/TR/${transfer.id}/pdf`}
            fileName={transfer.number ?? undefined}
          />
        </div>
      ) : null}
    </>
  );
}

/** A refused or cancelled request: what was asked. */
function Asked({ request }: { request: LoadRequestDto }) {
  const t = useTranslations('loadRequests');
  const unit = useUnitInfo();
  return (
    <ul className="divide-y rounded-lg border bg-card">
      {request.lines.map((line) => (
        <li
          key={line.productId}
          data-testid="request-line"
          className="flex items-center justify-between gap-3 p-4"
        >
          <ProductName line={line} />
          <div className="shrink-0 text-end">
            <Figure
              label={t('asked')}
              value={formatQty(line.qty)}
              unit={unit.name(line.unitCode)}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}
