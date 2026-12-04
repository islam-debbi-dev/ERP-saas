'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CalendarArrowDown, ChartNoAxesCombined, Loader2, Lock, Save } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  type CopyTargetsResultDto,
  Feature,
  isTeamLead,
  type PutTargetsResultDto,
  Role,
  type TransferTargetsResultDto,
} from '@erp/shared';
import { FeatureGate } from '@/components/shared/feature-gate';
import { PageHeader } from '@/components/shared/page-header';
import { StickyActions } from '@/components/shared/sticky-actions';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import { useLeaveGuard } from '@/hooks/use-leave-guard';
import { useIsMobile } from '@/hooks/use-mobile';
import { api, ApiError } from '@/lib/api-client';
import { useAuth, useFeature } from '@/lib/auth';
import { currentMonth, monthShift } from '@/lib/incentives';
import {
  currentValue,
  editKey,
  type Figure,
  liveRemaining,
  objectiveKeys,
  pendingCells,
  putBody,
  topRowOf,
  type RowKey,
  useTargetsGrid,
} from '@/lib/objectives';
import { useSellers } from '@/lib/sales-force';
import { useErrorMessage } from '@/lib/use-error-message';
import { FIGURE_LABEL, type GridState } from './figure-inputs';
import { TargetsDesktopGrid } from './targets-desktop-grid';
import { TargetsPhone } from './targets-phone';
import { TransferTargetsButton, transferredMessage } from './transfer-button';

/** /objectifs: the SVP targets of a month, typed in one grid (a read-only view for a seller). */
export function TargetsPage() {
  return (
    <FeatureGate feature={Feature.INCENTIVES}>
      <Page />
    </FeatureGate>
  );
}

function Page() {
  const t = useTranslations('objectives');
  const tc = useTranslations('common');
  const errorMessage = useErrorMessage();
  const queryClient = useQueryClient();
  const isMobile = useIsMobile();
  const { state: auth } = useAuth();
  const role = auth.status === 'authenticated' ? auth.user.role : null;
  const statsOn = useFeature(Feature.DISTRIBUTION_STATS);
  const picksTeam = role === Role.OWNER || role === Role.MANAGER || role === Role.AREA_MANAGER;
  const sellers = useSellers();
  const leads = (sellers.data ?? []).filter((u) => isTeamLead(u.role));

  const [period, setPeriod] = useState(currentMonth);
  const [teamOf, setTeamOf] = useState<string | null>(null);
  const grid = useTargetsGrid(period, teamOf);
  const data = grid.data;

  // What was typed, on top of what is saved. Dropped when the month or the team changes.
  const ctx = `${period}|${teamOf ?? ''}`;
  const [typed, setTyped] = useState<{ ctx: string; map: Map<string, string> }>({
    ctx,
    map: new Map(),
  });
  const edits = useMemo(
    () => (typed.ctx === ctx ? typed.map : new Map<string, string>()),
    [typed, ctx],
  );
  const [refused, setRefused] = useState<{ ctx: string; map: Map<string, string> }>({
    ctx,
    map: new Map(),
  });
  const refusedMap = refused.ctx === ctx ? refused.map : new Map<string, string>();

  const pending = useMemo(() => (data ? pendingCells(data, edits) : []), [data, edits]);
  const invalid = pending.some((c) => !c.valid);
  const dirty = pending.length > 0;
  useLeaveGuard(dirty, tc('leaveUnsaved'));

  const confirmDrop = (): boolean => !dirty || window.confirm(tc('leaveUnsaved'));

  const onEdit = (row: string, col: string, fig: Figure, value: string) => {
    const k = editKey(row as RowKey, col, fig);
    setTyped({ ctx, map: new Map(edits).set(k, value) });
    if (refusedMap.has(k)) {
      const next = new Map(refusedMap);
      next.delete(k);
      setRefused({ ctx, map: next });
    }
  };

  const cellName = (key: string): string => {
    const [row, colKey, fig] = key.split('|') as [RowKey, string, Figure];
    const who =
      data && row === topRowOf(data)
        ? t(data.lead ? 'received' : 'companyTarget')
        : (data?.rows.find((r) => (r.team ? `t:${r.id}` : `u:${r.id}`) === row)?.fullName ?? '');
    const col = data?.columns.find((c) => c.key === colKey)?.label ?? '';
    return `${who}, ${col}, ${t(FIGURE_LABEL[fig])}`;
  };

  const gridState: GridState | null = data
    ? {
        editable: data.canEdit,
        valueOf: (row, col, fig) => currentValue(data, edits, row as RowKey, col, fig),
        remainingOf: (col, fig) => liveRemaining(data, edits, col, fig),
        onEdit,
        problemOf: (row, col, fig) => {
          const k = editKey(row as RowKey, col, fig);
          const wrong = pending.find((c) => c.key === k && !c.valid);
          if (wrong) return t('invalidCell');
          return refusedMap.get(k) ?? null;
        },
      }
    : null;

  const save = useMutation({
    mutationFn: () =>
      api.request<PutTargetsResultDto>(`/targets?period=${period}`, {
        method: 'PUT',
        body: putBody(pending),
      }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: objectiveKeys.all });
      void queryClient.invalidateQueries({ queryKey: ['incentives'] });
      setTyped({ ctx, map: new Map() });
      setRefused({ ctx, map: new Map() });
      toast.success(t('saved', { count: res.created + res.updated + res.removed }));
    },
    onError: (err) => {
      // All or nothing: nothing was saved, the typed values stay. Name the refused cells.
      const map = new Map<string, string>();
      if (err instanceof ApiError && err.code === 'VALIDATION_FAILED') {
        const issues = (err.details as { issues?: { path?: string }[] } | undefined)?.issues ?? [];
        for (const issue of issues) {
          const m = /^cells\.(\d+)/.exec(issue.path ?? '');
          const cell = m ? pending[Number(m[1])] : undefined;
          if (cell) map.set(cell.key, t('refusedCell'));
        }
      }
      setRefused({ ctx, map });
      toast.error(errorMessage(err));
    },
  });

  const copy = useMutation({
    mutationFn: () =>
      api.request<CopyTargetsResultDto>('/targets/copy', {
        method: 'POST',
        body: { from: monthShift(period, -1), to: period, ...(teamOf ? { teamOf } : {}) },
      }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: objectiveKeys.all });
      toast.success(t('copied', { copied: res.copied, skipped: res.skipped }));
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  // Phase 41a, OWNER and MANAGER: the current month's person targets to the trucks and posts.
  const transfer = useMutation({
    mutationFn: () =>
      api.request<TransferTargetsResultDto>('/targets/transfer', { method: 'POST', body: {} }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: objectiveKeys.all });
      toast.success(t('transferred', transferredMessage(res)));
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
  const office = role === Role.OWNER || role === Role.MANAGER;

  const failed = [...refusedMap.keys()];
  const canEdit = data?.canEdit === true;

  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('subtitle')}
        actions={
          statsOn ? (
            <Button asChild variant="outline">
              <Link href="/objectifs/suivi">
                <ChartNoAxesCombined aria-hidden />
                {t('trackLink')}
              </Link>
            </Button>
          ) : null
        }
      />

      <Card className="grid gap-3 p-4 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="objectives-month">{t('month')}</Label>
          <Input
            id="objectives-month"
            type="month"
            value={period}
            onChange={(e) => {
              if (e.target.value && confirmDrop()) setPeriod(e.target.value);
            }}
          />
        </div>
        {picksTeam ? (
          <div className="space-y-1">
            <Label htmlFor="objectives-team">{t('teamPicker')}</Label>
            <NativeSelect
              id="objectives-team"
              value={teamOf ?? ''}
              onChange={(e) => {
                if (confirmDrop()) setTeamOf(e.target.value || null);
              }}
            >
              <option value="">{t('teamAll')}</option>
              {leads.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.fullName}
                </option>
              ))}
            </NativeSelect>
          </div>
        ) : null}
        {canEdit ? (
          <div className="sm:col-span-2">
            <Button
              variant="outline"
              data-testid="copy-last-month"
              disabled={copy.isPending}
              onClick={() => copy.mutate()}
            >
              {copy.isPending ? (
                <Loader2 className="animate-spin" aria-hidden />
              ) : (
                <CalendarArrowDown aria-hidden />
              )}
              {t('copyLastMonth')}
            </Button>
            <p className="mt-1 text-sm text-muted-foreground">{t('copyHelp')}</p>
          </div>
        ) : null}
        {canEdit && office && period === currentMonth() ? (
          <div className="sm:col-span-2">
            <TransferTargetsButton
              pending={transfer.isPending}
              onTransfer={() => {
                if (confirmDrop()) transfer.mutate();
              }}
            />
          </div>
        ) : null}
      </Card>

      {data && !data.canEdit ? (
        <Alert role="status" data-testid="read-only">
          <Lock aria-hidden />
          <AlertDescription>{t('readOnly')}</AlertDescription>
        </Alert>
      ) : null}

      {failed.length > 0 ? (
        <Alert variant="destructive" role="alert" data-testid="save-refused">
          <AlertDescription>
            <p className="font-medium">{t('refusedTitle')}</p>
            <ul className="list-disc ps-5">
              {failed.map((k) => (
                <li key={k}>{cellName(k)}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}

      {grid.isPending ? (
        <div className="space-y-2" aria-busy>
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : grid.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(grid.error)}
        </p>
      ) : data && gridState ? (
        data.rows.length === 0 && !topRowOf(data) ? (
          <p className="text-sm text-muted-foreground">{t('noRows')}</p>
        ) : isMobile ? (
          <TargetsPhone grid={data} state={gridState} />
        ) : (
          <TargetsDesktopGrid grid={data} state={gridState} />
        )
      ) : null}

      {canEdit ? (
        <StickyActions>
          <Button
            data-testid="save-targets"
            disabled={!dirty || invalid || save.isPending}
            onClick={() => save.mutate()}
          >
            {save.isPending ? (
              <Loader2 className="animate-spin" aria-hidden />
            ) : (
              <Save aria-hidden />
            )}
            {dirty ? t('saveAllCount', { count: pending.length }) : t('saveAll')}
          </Button>
        </StickyActions>
      ) : null}
    </>
  );
}
