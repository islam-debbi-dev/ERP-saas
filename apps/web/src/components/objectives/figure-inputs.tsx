'use client';

import { TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Input } from '@/components/ui/input';
import { DECIMALS, type Figure, formatFigure } from '@/lib/objectives';
import { cn } from '@/lib/utils';

/** The message keys of a figure: its name, and its unit next to a number. */
export const FIGURE_LABEL = { C: 'caisses', D: 'da', N: 'nbBl' } as const;
export const FIGURE_UNIT = { C: 'unitCaisses', D: 'unitDa', N: 'unitBl' } as const;

/** The shared props of the desktop grid and the phone cards. */
export interface GridState {
  editable: boolean;
  /** Value to show for a cell (typed, else saved). */
  valueOf: (row: string, col: string, fig: Figure) => string;
  /** Live "reste à répartir" of a column. */
  remainingOf: (col: string, fig: Figure) => string | null;
  onEdit: (row: string, col: string, fig: Figure, value: string) => void;
  /** Message of a cell the server or the form refused. */
  problemOf: (row: string, col: string, fig: Figure) => string | null;
}

/** One number box (caisses, DA or Nb BL). Read only: plain text, so nothing looks editable. */
export function FigureInput({
  testId,
  label,
  placeholder,
  value,
  fig,
  editable,
  problem,
  onChange,
  className,
}: {
  testId: string;
  label: string;
  placeholder?: string;
  value: string;
  fig: Figure;
  editable: boolean;
  problem: string | null;
  onChange: (v: string) => void;
  className?: string;
}) {
  if (!editable) {
    return (
      <span
        data-testid={testId}
        className={cn('block text-end text-base font-medium tabular-nums', className)}
      >
        <bdi dir="ltr" className="num whitespace-nowrap">
          {formatFigure(value === '' ? null : value, DECIMALS[fig])}
        </bdi>
      </span>
    );
  }
  return (
    <>
      <Input
        data-testid={testId}
        aria-label={label}
        aria-invalid={problem ? true : undefined}
        title={problem ?? undefined}
        inputMode={fig === 'N' ? 'numeric' : 'decimal'}
        dir="ltr"
        autoComplete="off"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cn('text-end text-base tabular-nums md:text-sm', className)}
      />
      {problem ? (
        <span
          role="alert"
          className="flex items-center gap-1 text-sm font-medium text-destructive"
          data-testid={`${testId}-problem`}
        >
          <TriangleAlert className="size-4 shrink-0" aria-hidden />
          {problem}
        </span>
      ) : null}
    </>
  );
}

/** "Reste à répartir": a number, and the word "dépassé" when the team gave more than it got. */
export function Remaining({
  value,
  fig,
  testId,
  withUnit = true,
}: {
  value: string | null;
  fig: Figure;
  testId: string;
  withUnit?: boolean;
}) {
  const t = useTranslations('objectives');
  if (value === null) {
    return (
      <span data-testid={testId} className="text-sm text-muted-foreground">
        -
      </span>
    );
  }
  const over = value.startsWith('-');
  const shown = formatFigure(over ? value.slice(1) : value, DECIMALS[fig]);
  return (
    <span
      data-testid={testId}
      data-over={over ? 'true' : 'false'}
      className={cn(
        'inline-flex flex-wrap items-center justify-end gap-x-1 text-sm font-medium',
        over && 'text-destructive',
      )}
    >
      {over ? <TriangleAlert className="size-4 shrink-0" aria-hidden /> : null}
      <bdi dir="ltr" className="num whitespace-nowrap">
        {shown}
      </bdi>
      {withUnit ? <span className="font-normal">{t(FIGURE_UNIT[fig])}</span> : null}
      {over ? <span>{t('over')}</span> : null}
    </span>
  );
}
