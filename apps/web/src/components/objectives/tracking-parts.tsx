'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { money, type ObjectiveLineDto } from '@erp/shared';
import { Amount } from '@/components/shared/amount';
import { Card } from '@/components/ui/card';
import { useIsMobile } from '@/hooks/use-mobile';
import { formatFigure } from '@/lib/objectives';
import { cn } from '@/lib/utils';

/** A number kept left-to-right inside Arabic text. */
export function Num({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <bdi dir="ltr" className={cn('num whitespace-nowrap', className)}>
      {children}
    </bdi>
  );
}

const NBSP = String.fromCharCode(160);

export const pct = (v: string | null | undefined): string =>
  v === null || v === undefined ? '-' : `${formatFigure(v, 1)}${NBSP}%`;

/** A small "estimé" word next to a figure that rests on an estimate. */
export function Estimated() {
  const t = useTranslations('objectives');
  return <span className="ms-1 text-sm font-normal text-muted-foreground">{t('estimated')}</span>;
}

/** The figures a row can show: caisses, DA and Nb BL. */
export type FigureKind = 'caisses' | 'da' | 'factures';

export function figureValue(kind: FigureKind, v: string | null): ReactNode {
  if (v === null) return <span className="text-muted-foreground">-</span>;
  return kind === 'da' ? (
    <Amount value={v} />
  ) : (
    <Num>{formatFigure(v, kind === 'caisses' ? 3 : 2)}</Num>
  );
}

/** Réalisé / objectif / % of one figure, as it reads in a table cell. */
export function LineCells({ kind, line }: { kind: FigureKind; line: ObjectiveLineDto }) {
  return (
    <>
      {figureValue(kind, line.realisation)}
      {line.estimated ? <Estimated /> : null}
    </>
  );
}

export interface Col<R> {
  id: string;
  header: string;
  cell: (row: R) => ReactNode;
  /** The first line of a phone card. */
  title?: boolean;
  end?: boolean;
}

/**
 * A table from `md` up, one full-width card per row on a phone (docs/ui.md rule 2). Labels
 * on the cards are 14 px, never smaller.
 */
export function FigTable<R>({
  cols,
  rows,
  rowKey,
  testId,
  actions,
}: {
  cols: Col<R>[];
  rows: R[];
  rowKey: (r: R) => string;
  testId: string;
  actions?: (r: R) => ReactNode;
}) {
  const isMobile = useIsMobile();
  if (isMobile) {
    const title = cols.find((c) => c.title) ?? cols[0];
    const rest = cols.filter((c) => c !== title);
    return (
      <ul className="space-y-2" data-testid={testId}>
        {rows.map((r) => (
          <li key={rowKey(r)}>
            <Card className="gap-2 p-3">
              <div className="break-words text-base font-semibold">{title?.cell(r)}</div>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
                {rest.map((c) => (
                  <div key={c.id} className="min-w-0">
                    <dt className="text-sm text-muted-foreground">{c.header}</dt>
                    <dd className="text-base font-medium tabular-nums">{c.cell(r)}</dd>
                  </div>
                ))}
              </dl>
              {actions ? <div className="flex justify-end">{actions(r)}</div> : null}
            </Card>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <div className="overflow-x-auto rounded-xl border" data-scroll-x>
      <table className="w-full min-w-max border-collapse text-sm" data-testid={testId}>
        <thead>
          <tr className="border-b bg-muted/50">
            {cols.map((c) => (
              <th
                key={c.id}
                scope="col"
                className={cn('p-3 font-semibold', c.end ? 'text-end' : 'text-start')}
              >
                {c.header}
              </th>
            ))}
            {actions ? <th scope="col" className="p-3" /> : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={rowKey(r)} className="border-b last:border-0">
              {cols.map((c) => (
                <td
                  key={c.id}
                  className={cn('p-3 align-middle tabular-nums', c.end ? 'text-end' : 'text-start')}
                >
                  {c.cell(r)}
                </td>
              ))}
              {actions ? <td className="p-3 text-end">{actions(r)}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Lowest % first; a row with no % (no objectif) goes last. */
export function byPercentAsc<R>(
  rows: readonly R[],
  percent: (r: R) => string | null,
  tie: (r: R) => string | null = () => null,
): R[] {
  const key = (v: string | null) => (v === null ? Number.POSITIVE_INFINITY : Number(v));
  return [...rows].sort((a, b) => key(percent(a)) - key(percent(b)) || key(tie(a)) - key(tie(b)));
}

/** Change from `previous` to `current`, in percent with one decimal; null when previous is 0. */
export function changePercent(current: string, previous: string): string | null {
  const p = money(previous);
  if (p.isZero()) return null;
  return money(current).minus(p).div(p).times(100).toFixed(1);
}

export { NBSP };
