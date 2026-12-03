'use client';

import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  ChevronRight,
  CircleCheck,
  Clock3,
  type LucideIcon,
  TrendingUp,
} from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { KpiState } from '@erp/shared';
import { cn } from '@/lib/utils';

const NBSP = String.fromCharCode(160);

const CHIP_TONES = {
  good: 'border-emerald-600/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
  near: 'border-sky-600/40 bg-sky-500/10 text-sky-800 dark:text-sky-300',
  bad: 'border-red-600/40 bg-red-500/10 text-red-800 dark:text-red-300',
  none: 'bg-muted text-muted-foreground',
} as const;

/** A level in colour, icon and word: never colour alone. */
export function KpiChip({
  tone,
  icon: Icon,
  testId,
  state,
  children,
}: {
  tone: keyof typeof CHIP_TONES;
  icon: LucideIcon;
  testId: string;
  state: string;
  children: ReactNode;
}) {
  return (
    <span
      data-testid={testId}
      data-state={state}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-sm font-semibold whitespace-nowrap',
        CHIP_TONES[tone],
      )}
    >
      <Icon className="size-4 shrink-0" aria-hidden />
      {children}
    </span>
  );
}

/** The state of a figure. Same look wherever a state is shown. */
const STATES = {
  AHEAD: { icon: TrendingUp, tone: 'good', bar: 'bg-emerald-600 dark:bg-emerald-400' },
  ON_TRACK: { icon: CircleCheck, tone: 'near', bar: 'bg-sky-600 dark:bg-sky-400' },
  LATE: { icon: Clock3, tone: 'bad', bar: 'bg-red-600 dark:bg-red-400' },
} as const satisfies Record<
  KpiState,
  { icon: LucideIcon; tone: keyof typeof CHIP_TONES; bar: string }
>;

export function KpiStateBadge({ state }: { state: KpiState }) {
  const t = useTranslations('kpi');
  const { icon, tone } = STATES[state];
  return (
    <KpiChip tone={tone} icon={icon} testId="kpi-state" state={state}>
      {t(`state_${state}`)}
    </KpiChip>
  );
}

/** A number kept left to right inside Arabic text. */
export function Figure({ children }: { children: ReactNode }) {
  return (
    <bdi dir="ltr" className="num font-semibold whitespace-nowrap">
      {children}
    </bdi>
  );
}

/** A label and its figure on one line; the figure goes under the label when it is long. */
export function FigureRow({
  label,
  children,
  testId,
}: {
  label: string;
  children: ReactNode;
  testId: string;
}) {
  return (
    <p
      data-testid={testId}
      className="flex flex-wrap items-baseline justify-between gap-x-3 text-base"
    >
      <span className="text-muted-foreground">{label}</span> <span>{children}</span>
    </p>
  );
}

/** The bar stops at its two ends; the text beside it has the real percent. */
export function KpiBar({
  percent,
  state,
  label,
  text,
}: {
  percent: string;
  state: KpiState | null;
  label: string;
  text: string;
}) {
  const width = Math.max(0, Math.min(100, Number(percent) || 0));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={width}
      aria-valuetext={text}
      className="h-3 w-full overflow-hidden rounded-full bg-muted"
    >
      <div
        className={cn('h-full rounded-full', state ? STATES[state].bar : 'bg-primary')}
        style={{ width: `${width}%` }}
      />
    </div>
  );
}

export const TREND_ICONS = { up: ArrowUpRight, down: ArrowDownRight, flat: ArrowRight } as const;

/**
 * The big number of a card: at least 32 px on a phone; from `md` up its size follows the
 * width of its card. It never breaks in the middle: only the unit may go to the next line.
 */
export function BigNumber({
  number,
  suffix,
  unit,
  hero = false,
}: {
  number: string;
  /** A unit written as part of the number, left to right: DA, t, %. */
  suffix?: string;
  /** A word of the screen's language: caisses, visites. */
  unit?: string;
  hero?: boolean;
}) {
  return (
    <span
      data-testid="kpi-number"
      className={cn(
        'min-w-0 text-[2rem] leading-tight font-bold tracking-tight tabular-nums',
        hero
          ? 'md:text-[length:clamp(2rem,9cqi,3.5rem)]'
          : 'md:text-[length:clamp(1.25rem,10.5cqi,2.25rem)]',
      )}
    >
      <bdi dir="ltr" className="num inline-block max-w-full">
        <span className="whitespace-nowrap">{number}</span>
        {suffix ? (
          <>
            <wbr />
            <span className="text-base font-semibold tracking-normal">
              {NBSP}
              {suffix}
            </span>
          </>
        ) : null}
      </bdi>
      {unit ? (
        <span className="text-base font-semibold tracking-normal">
          {NBSP}
          {unit}
        </span>
      ) : null}
    </span>
  );
}

/**
 * The frame of every figure card: icon and word on top. With a link, the last line is the one
 * link of the card, with a short name, and it is stretched over the whole card.
 */
export function FigureCard({
  icon: Icon,
  label,
  name,
  badge,
  link,
  linkLabel,
  testId,
  attention = false,
  children,
}: {
  icon: LucideIcon;
  label: ReactNode;
  /** What the link is about, for a screen reader: the figure or the person. */
  name: string;
  badge?: ReactNode;
  link: string | null;
  /** What the link says; by default the detail of a KPI page, or the list behind a figure. */
  linkLabel?: string;
  testId: string;
  /** Something waits behind the figure; the words of the card say it too. */
  attention?: boolean;
  children: ReactNode;
}) {
  const t = useTranslations('kpi');
  return (
    <div
      data-testid={testId}
      className={cn(
        'relative flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4 text-start text-card-foreground shadow-sm',
        attention && 'border-amber-500',
        link &&
          'hover:bg-accent active:bg-accent has-[a:focus-visible]:ring-[3px] has-[a:focus-visible]:ring-ring',
      )}
    >
      <div className="@container flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex min-w-0 items-center gap-2 text-base font-semibold">
            <span className="rounded-lg bg-muted p-2">
              <Icon className="size-5" aria-hidden />
            </span>
            <span className="min-w-0 break-words">{label}</span>
          </p>
          {badge}
        </div>
        {children}
      </div>
      {/* Outside the container, so that it stretches over the padding of the card too. */}
      {link ? (
        <Link
          href={link}
          className="flex min-h-11 items-center gap-1 border-t pt-2 text-base font-medium text-primary outline-none after:absolute after:inset-0 after:rounded-xl"
        >
          <span>
            {linkLabel ?? (link.startsWith('/statistiques/kpi/') ? t('openDetail') : t('openList'))}{' '}
            <span className="sr-only">{`: ${name}`}</span>
          </span>
          <ChevronRight className="size-5 rtl:rotate-180" aria-hidden />
        </Link>
      ) : null}
    </div>
  );
}

/** One card per row on a phone, two from `md`, three from `lg`, four on a wide screen. */
export function KpiGrid({ children }: { children: ReactNode }) {
  return (
    <div
      data-testid="kpi-grid"
      className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4"
    >
      {children}
    </div>
  );
}
