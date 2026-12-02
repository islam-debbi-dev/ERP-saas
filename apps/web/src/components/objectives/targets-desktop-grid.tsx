'use client';

import { ChevronDown, ChevronRight, UserX } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Fragment, useMemo, useState } from 'react';
import type { TargetsGridDto } from '@erp/shared';
import { type ColumnNode, columnTree, rowKeyOf, visibleColumns } from '@/lib/objectives';
import { cn } from '@/lib/utils';
import { FigureInput, type GridState, Remaining } from './figure-inputs';

/** The SVP sheet: one row per member, the total and the families (open them for products). */
export function TargetsDesktopGrid({ grid, state }: { grid: TargetsGridDto; state: GridState }) {
  const t = useTranslations('objectives');
  const tRoles = useTranslations('roles');
  const tree = useMemo(() => columnTree(grid.columns), [grid.columns]);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const shown = useMemo(() => {
    const list: { node: ColumnNode; depth: number }[] = [];
    if (tree.total) list.push({ node: { col: tree.total, children: [] }, depth: 0 });
    list.push(...visibleColumns(tree.roots, open));
    return list;
  }, [tree, open]);
  // The API gives the total column no label: it is "Total" in the user's language.
  const labelOf = (col: ColumnNode['col']) => (col.kind === 'TOTAL' ? t('total') : col.label);
  const lead = grid.lead;
  const leadKey = lead ? (`t:${lead.id}` as const) : null;

  const toggle = (key: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  const cell = (
    rowKey: string,
    rowName: string,
    colKey: string,
    colLabel: string,
    editable: boolean,
  ) => (
    <div className="flex w-36 flex-col gap-1">
      <FigureInput
        testId={`cell-${rowKey}-${colKey}-C`}
        label={`${rowName}, ${colLabel}, ${t('caisses')}`}
        placeholder={t('unitCaisses')}
        value={state.valueOf(rowKey, colKey, 'C')}
        fig="C"
        editable={editable}
        problem={state.problemOf(rowKey, colKey, 'C')}
        onChange={(v) => state.onEdit(rowKey, colKey, 'C', v)}
      />
      <FigureInput
        testId={`cell-${rowKey}-${colKey}-D`}
        label={`${rowName}, ${colLabel}, ${t('da')}`}
        placeholder={t('unitDa')}
        value={state.valueOf(rowKey, colKey, 'D')}
        fig="D"
        editable={editable}
        problem={state.problemOf(rowKey, colKey, 'D')}
        onChange={(v) => state.onEdit(rowKey, colKey, 'D', v)}
      />
    </div>
  );

  const sticky = 'sticky start-0 z-10 bg-background';
  return (
    <div
      className="overflow-x-auto rounded-xl border"
      data-scroll-x
      data-testid="targets-table-wrap"
    >
      <table className="w-max min-w-full border-collapse text-sm" data-testid="targets-table">
        <thead>
          <tr className="border-b bg-muted/50">
            <th
              scope="col"
              className={cn(sticky, 'min-w-44 bg-muted p-3 text-start font-semibold')}
            >
              {t('member')}
            </th>
            {shown.map(({ node, depth }) => {
              const isOpen = open.has(node.col.key);
              return (
                <th
                  key={node.col.key}
                  scope="col"
                  className={cn(
                    'min-w-40 p-3 text-start align-bottom font-semibold',
                    depth > 0 && 'bg-muted/60',
                  )}
                >
                  {node.children.length > 0 ? (
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      data-testid={`toggle-${node.col.key}`}
                      aria-label={t(isOpen ? 'collapse' : 'expand', { label: labelOf(node.col) })}
                      onClick={() => toggle(node.col.key)}
                      className="-ms-1 flex min-h-11 items-center gap-1 rounded-md px-1 text-start font-semibold hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
                    >
                      {isOpen ? (
                        <ChevronDown className="size-4 shrink-0" aria-hidden />
                      ) : (
                        <ChevronRight className="size-4 shrink-0 rtl:rotate-180" aria-hidden />
                      )}
                      <span>{labelOf(node.col)}</span>
                    </button>
                  ) : (
                    <span className={cn('block', depth > 0 && 'ps-2 font-medium')}>
                      {labelOf(node.col)}
                    </span>
                  )}
                  <span className="block text-sm font-normal text-muted-foreground">
                    {t('unitCaisses')} / {t('unitDa')}
                  </span>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {lead && leadKey ? (
            <tr className="border-b bg-primary/5" data-testid="row-received">
              <th
                scope="row"
                className={cn(sticky, 'bg-primary/5 p-3 text-start align-top font-semibold')}
              >
                <span className="block">{t('received')}</span>
                <span className="block text-sm font-normal text-muted-foreground">
                  {lead.fullName}
                </span>
              </th>
              {shown.map(({ node }) => (
                <td key={node.col.key} className="p-3 align-top">
                  {cell(leadKey, t('received'), node.col.key, labelOf(node.col), state.editable)}
                </td>
              ))}
            </tr>
          ) : null}
          {grid.rows.map((r, i) => {
            const rk = rowKeyOf(r);
            const groupStarts = r.group !== null && grid.rows[i - 1]?.group !== r.group;
            return (
              <Fragment key={rk}>
                {groupStarts ? (
                  <tr className="border-b bg-muted/60" data-testid="group-no-supervisor">
                    <th
                      scope="rowgroup"
                      colSpan={shown.length + 1}
                      className="p-3 text-start font-semibold"
                    >
                      {/* Kept in view while the sheet scrolls sideways. */}
                      <div className="sticky start-3 w-fit">
                        <span className="flex items-center gap-2">
                          <UserX className="size-5 shrink-0" aria-hidden />
                          {t('noSupervisor')}
                        </span>
                        <span className="block text-sm font-normal text-muted-foreground">
                          {t('noSupervisorHelp')}
                        </span>
                      </div>
                    </th>
                  </tr>
                ) : null}
                <tr className="border-b" data-testid={`row-${rk}`}>
                  <th scope="row" className={cn(sticky, 'p-3 text-start align-top font-medium')}>
                    <span className="block max-w-56 truncate" title={r.fullName}>
                      {r.fullName}
                    </span>
                    <span className="block text-sm font-normal text-muted-foreground">
                      {r.team ? t('team') : tRoles(r.role)}
                    </span>
                  </th>
                  {shown.map(({ node }) => (
                    <td key={node.col.key} className="p-3 align-top">
                      {cell(rk, r.fullName, node.col.key, labelOf(node.col), state.editable)}
                    </td>
                  ))}
                </tr>
              </Fragment>
            );
          })}
        </tbody>
        {lead ? (
          <tfoot>
            <tr className="bg-muted/40" data-testid="row-remaining">
              <th
                scope="row"
                className={cn(sticky, 'bg-muted p-3 text-start align-top font-semibold')}
              >
                {t('remaining')}
              </th>
              {shown.map(({ node }) => (
                <td key={node.col.key} className="p-3 align-top">
                  <div className="flex w-36 flex-col gap-1">
                    <Remaining
                      testId={`remaining-${node.col.key}-C`}
                      value={state.remainingOf(node.col.key, 'C')}
                      fig="C"
                    />
                    <Remaining
                      testId={`remaining-${node.col.key}-D`}
                      value={state.remainingOf(node.col.key, 'D')}
                      fig="D"
                    />
                  </div>
                </td>
              ))}
            </tr>
          </tfoot>
        ) : null}
      </table>
    </div>
  );
}
