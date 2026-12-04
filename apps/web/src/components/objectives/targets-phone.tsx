'use client';

import { ArrowLeft, ChevronDown, ChevronRight, UserRound, UserX, Users } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import type { TargetsGridDto, TargetsRowDto } from '@erp/shared';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { type ColumnNode, columnTree, figuresOf, rowKeyOf, topRowOf } from '@/lib/objectives';
import { cn } from '@/lib/utils';
import { CarrierNote, RowHead } from './carrier-note';
import { FIGURE_LABEL, FigureInput, type GridState, Remaining } from './figure-inputs';

interface Pick {
  key: string;
  name: string;
  detail: string;
  received: boolean;
  /** The first pick of the "Sans superviseur" group carries its heading. */
  groupStart: boolean;
  /** The grid line (null for the received / company line): its truck or post note. */
  row: TargetsRowDto | null;
}

/** Phone: pick one person, then the total and the families as cards with products inside. */
export function TargetsPhone({ grid, state }: { grid: TargetsGridDto; state: GridState }) {
  const t = useTranslations('objectives');
  const tRoles = useTranslations('roles');
  const tree = useMemo(() => columnTree(grid.columns), [grid.columns]);
  const topKey = topRowOf(grid);
  const picks: Pick[] = [
    ...(topKey
      ? [
          {
            key: topKey,
            name: t(grid.lead ? 'received' : 'companyTarget'),
            detail: grid.lead ? grid.lead.fullName : t('teamAll'),
            received: true,
            groupStart: false,
            row: null,
          },
        ]
      : []),
    ...grid.rows.map((r, i) => ({
      key: rowKeyOf(r),
      name: r.fullName,
      detail: r.team ? t('team') : tRoles(r.role),
      received: false,
      groupStart: r.group !== null && grid.rows[i - 1]?.group !== r.group,
      row: r,
    })),
  ];
  // A grid with a single row (a seller reading himself) opens it at once.
  const only = picks.length === 1 ? picks[0] : undefined;
  const [chosen, setChosen] = useState<string | null>(null);
  const current = only ?? picks.find((p) => p.key === chosen) ?? null;

  if (!current) {
    return (
      <ul className="space-y-2" data-testid="phone-members">
        {picks.map((p) => (
          <li key={p.key}>
            {p.groupStart ? (
              <div className="mb-2 mt-4 px-1" data-testid="group-no-supervisor">
                <p className="flex items-center gap-2 text-base font-semibold">
                  <UserX className="size-5 shrink-0" aria-hidden />
                  {t('noSupervisor')}
                </p>
                <p className="text-sm text-muted-foreground">{t('noSupervisorHelp')}</p>
              </div>
            ) : null}
            <button
              type="button"
              data-testid={`pick-${p.key}`}
              onClick={() => setChosen(p.key)}
              className="flex min-h-16 w-full items-center gap-3 rounded-xl border bg-card p-3 text-start outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              {p.received ? (
                <Users className="size-6 shrink-0 text-primary" aria-hidden />
              ) : (
                <UserRound className="size-6 shrink-0 text-primary" aria-hidden />
              )}
              <span className="min-w-0 flex-1">
                {p.row ? (
                  <RowHead row={p.row} className="text-base font-semibold" />
                ) : (
                  <span className="block truncate text-base font-semibold">{p.name}</span>
                )}
                <span className="block truncate text-sm text-muted-foreground">{p.detail}</span>
                {p.row ? <CarrierNote row={p.row} className="mt-0.5" /> : null}
              </span>
              <ChevronRight
                className="size-5 shrink-0 text-muted-foreground rtl:rotate-180"
                aria-hidden
              />
            </button>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="space-y-3" data-testid="phone-member">
      {only ? null : (
        <Button
          type="button"
          variant="outline"
          onClick={() => setChosen(null)}
          data-testid="phone-back"
        >
          <ArrowLeft className="rtl:rotate-180" aria-hidden />
          {t('changePerson')}
        </Button>
      )}
      <div className="px-1">
        {current.row ? (
          <RowHead row={current.row} className="text-lg font-semibold" />
        ) : (
          <p className="text-lg font-semibold">{current.name}</p>
        )}
        <p className="text-sm text-muted-foreground">{current.detail}</p>
        {current.row ? <CarrierNote row={current.row} className="mt-1" /> : null}
      </div>
      {tree.total ? (
        <ColumnCard
          node={{ col: tree.total, children: [] }}
          rowKey={current.key}
          rowName={current.name}
          state={state}
          showRemaining={topKey !== null}
        />
      ) : null}
      {tree.roots.map((n) => (
        <ColumnCard
          key={n.col.key}
          node={n}
          rowKey={current.key}
          rowName={current.name}
          state={state}
          showRemaining={topKey !== null}
        />
      ))}
    </div>
  );
}

function ColumnCard({
  node,
  rowKey,
  rowName,
  state,
  showRemaining,
  nested = false,
}: {
  node: ColumnNode;
  rowKey: string;
  rowName: string;
  state: GridState;
  showRemaining: boolean;
  nested?: boolean;
}) {
  const t = useTranslations('objectives');
  const [open, setOpen] = useState(false);
  const col = node.col;
  // The API gives the whole figure column no label: it reads "Total".
  const label = col.kind === 'TOTAL' ? t('total') : col.label;
  const hasChildren = node.children.length > 0;
  const body = (
    <div className="grid grid-cols-2 gap-3">
      {figuresOf(col).map((fig) => (
        <div key={fig} className="space-y-1">
          <p className="text-sm font-medium">{t(FIGURE_LABEL[fig])}</p>
          <FigureInput
            testId={`cell-${rowKey}-${col.key}-${fig}`}
            label={`${rowName}, ${label}, ${t(FIGURE_LABEL[fig])}`}
            value={state.valueOf(rowKey, col.key, fig)}
            fig={fig}
            editable={state.editable}
            problem={state.problemOf(rowKey, col.key, fig)}
            onChange={(v) => state.onEdit(rowKey, col.key, fig, v)}
            className="h-12"
          />
          {showRemaining ? (
            <p className="text-sm text-muted-foreground">
              <span className="block">{t('remaining')}</span>
              <Remaining
                testId={`remaining-${col.key}-${fig}`}
                value={state.remainingOf(col.key, fig)}
                fig={fig}
                withUnit={false}
              />
            </p>
          ) : null}
        </div>
      ))}
    </div>
  );
  return (
    <Card
      className={cn('gap-3 p-3', nested && 'border-dashed shadow-none')}
      data-testid={`card-${col.key}`}
    >
      {hasChildren ? (
        <button
          type="button"
          aria-expanded={open}
          data-testid={`toggle-${col.key}`}
          aria-label={t(open ? 'collapse' : 'expand', { label })}
          onClick={() => setOpen((o) => !o)}
          className="flex min-h-11 w-full items-center gap-2 text-start text-base font-semibold outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          {open ? (
            <ChevronDown className="size-5 shrink-0" aria-hidden />
          ) : (
            <ChevronRight className="size-5 shrink-0 rtl:rotate-180" aria-hidden />
          )}
          <span className="min-w-0 flex-1 break-words">{label}</span>
          <span className="text-sm font-normal text-muted-foreground">
            {t('productsCount', { count: node.children.length })}
          </span>
        </button>
      ) : (
        <p className="break-words text-base font-semibold">{label}</p>
      )}
      {body}
      {hasChildren && open ? (
        <div className="space-y-3 border-t pt-3">
          {node.children.map((c) => (
            <ColumnCard
              key={c.col.key}
              node={c}
              rowKey={rowKey}
              rowName={rowName}
              state={state}
              showRemaining={showRemaining}
              nested
            />
          ))}
        </div>
      ) : null}
    </Card>
  );
}
