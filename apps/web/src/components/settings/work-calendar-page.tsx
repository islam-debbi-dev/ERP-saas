'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Ban,
  BriefcaseBusiness,
  CalendarClock,
  CalendarPlus,
  Loader2,
  Save,
  Trash2,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  type CreateHolidayInput,
  type HolidayDto,
  type HolidayList,
  Permission,
  type WorkCalendarDto,
} from '@erp/shared';
import { PageHeader } from '@/components/shared/page-header';
import { StickyActions } from '@/components/shared/sticky-actions';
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
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api-client';
import { usePermission } from '@/lib/auth';
import { currentMonth } from '@/lib/incentives';
import { useErrorMessage } from '@/lib/use-error-message';
import { cn } from '@/lib/utils';

const calendarKey = ['settings', 'work-calendar'] as const;
const holidaysKey = ['settings', 'holidays'] as const;
const WEEK = [1, 2, 3, 4, 5, 6, 7] as const;

/** Paramètres > Calendrier de travail: the weekly rest days and the company's holidays. */
export function WorkCalendarPage() {
  const t = useTranslations('workCalendar');
  const editor = usePermission(Permission.SETTINGS_EDIT);
  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('subtitle')}
        more={[
          { label: t('back'), icon: ArrowLeft, flipIcon: true, tone: 'ghost', href: '/parametres' },
        ]}
      />
      {editor ? (
        <>
          <WeekCard />
          <HolidaysCard />
        </>
      ) : (
        <Alert role="status">
          <AlertDescription>{t('noAccess')}</AlertDescription>
        </Alert>
      )}
    </>
  );
}

function WeekCard() {
  const t = useTranslations('workCalendar');
  const locale = useLocale();
  const errorMessage = useErrorMessage();
  const queryClient = useQueryClient();
  const calendar = useQuery({
    queryKey: calendarKey,
    queryFn: ({ signal }) => api.request<WorkCalendarDto>('/settings/work-calendar', { signal }),
  });
  const [draft, setDraft] = useState<number[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // The toggles edit the calendar of tomorrow: a change saved today starts then.
  const pending = calendar.data?.pending ?? null;
  const saved = pending?.weeklyOffDays ?? calendar.data?.weeklyOffDays ?? [];
  const off = draft ?? saved;
  const dirty = draft !== null && draft.slice().sort().join() !== saved.slice().sort().join();

  const dayName = useMemo(() => {
    const f = new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' });
    // 2024-01-01 is a Monday (ISO 1).
    return (iso: number) => f.format(new Date(Date.UTC(2024, 0, iso)));
  }, [locale]);
  const dateLabel = useMemo(() => {
    const f = new Intl.DateTimeFormat(locale, {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      timeZone: 'UTC',
    });
    return (day: string) => f.format(new Date(`${day}T00:00:00Z`));
  }, [locale]);
  const daysLabel = (days: number[]) =>
    days.length === 0 ? t('noOffDay') : days.map((d) => dayName(d)).join(', ');

  const toggle = (iso: number) => {
    setProblem(null);
    setDraft(off.includes(iso) ? off.filter((d) => d !== iso) : [...off, iso]);
  };

  const save = useMutation({
    mutationFn: () =>
      api.request<WorkCalendarDto>('/settings/work-calendar', {
        method: 'PUT',
        body: { weeklyOffDays: off },
      }),
    onSuccess: (data) => {
      queryClient.setQueryData(calendarKey, data);
      setDraft(null);
      setProblem(null);
      toast.success(
        data.pending
          ? t('appliedFromTomorrow', { date: dateLabel(data.pending.validFrom) })
          : t('saved'),
      );
    },
    onError: (err) => setProblem(errorMessage(err)),
  });

  const allOff = off.length >= 7;

  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          {t('weekTitle')}
        </CardTitle>
        <CardDescription>{t('weekHelp')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {calendar.isPending ? (
          <Skeleton className="h-40 w-full" aria-busy />
        ) : calendar.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(calendar.error)}
          </p>
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
            {WEEK.map((iso) => {
              const isOff = off.includes(iso);
              return (
                <li key={iso}>
                  <button
                    type="button"
                    aria-pressed={!isOff}
                    data-testid={`weekday-${iso}`}
                    data-off={isOff}
                    onClick={() => toggle(iso)}
                    className={cn(
                      'flex min-h-20 w-full flex-col items-center justify-center gap-1 rounded-xl border-2 px-2 py-3 text-base font-semibold outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50',
                      isOff
                        ? 'border-dashed border-muted-foreground/50 bg-muted text-muted-foreground'
                        : 'border-primary bg-primary/10 text-foreground',
                    )}
                  >
                    {isOff ? (
                      <Ban className="size-6" aria-hidden />
                    ) : (
                      <BriefcaseBusiness className="size-6" aria-hidden />
                    )}
                    <span>{dayName(iso)}</span>
                    <span className="text-sm font-normal">{isOff ? t('off') : t('worked')}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {pending ? (
          <Alert role="status" data-testid="calendar-pending">
            <CalendarClock aria-hidden />
            <AlertDescription>
              <p className="font-semibold text-foreground">
                {t('appliedFromTomorrow', { date: dateLabel(pending.validFrom) })}
              </p>
              <p>
                {t('pendingBody', {
                  date: dateLabel(pending.validFrom),
                  next: daysLabel(pending.weeklyOffDays),
                  current: daysLabel(calendar.data?.weeklyOffDays ?? []),
                })}
              </p>
            </AlertDescription>
          </Alert>
        ) : null}
        {allOff ? (
          <p role="alert" className="text-sm text-destructive">
            {t('allOff')}
          </p>
        ) : null}
        {problem ? (
          <p role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        ) : null}
        <StickyActions className="md:justify-start">
          <Button
            data-testid="calendar-save"
            disabled={!dirty || allOff || save.isPending}
            onClick={() => save.mutate()}
          >
            {save.isPending ? (
              <Loader2 className="animate-spin" aria-hidden />
            ) : (
              <Save aria-hidden />
            )}
            {t('save')}
          </Button>
        </StickyActions>
      </CardContent>
    </Card>
  );
}

function HolidaysCard() {
  const t = useTranslations('workCalendar');
  const locale = useLocale();
  const errorMessage = useErrorMessage();
  const queryClient = useQueryClient();
  const [year, setYear] = useState(() => currentMonth().slice(0, 4));
  const [date, setDate] = useState('');
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [removing, setRemoving] = useState<HolidayDto | null>(null);

  const list = useQuery({
    queryKey: holidaysKey,
    queryFn: ({ signal }) => api.request<HolidayList>('/settings/holidays', { signal }),
  });
  const years = useMemo(() => {
    const now = Number(currentMonth().slice(0, 4));
    const set = new Set<number>([now - 1, now, now + 1]);
    for (const h of list.data?.items ?? []) set.add(Number(h.date.slice(0, 4)));
    return [...set].sort();
  }, [list.data]);
  const shown = (list.data?.items ?? [])
    .filter((h) => h.date.startsWith(year))
    .sort((a, b) => a.date.localeCompare(b.date));
  const fmt = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        weekday: 'short',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      }),
    [locale],
  );

  const add = useMutation({
    mutationFn: (body: CreateHolidayInput) =>
      api.request<HolidayDto>('/settings/holidays', { method: 'POST', body }),
    onSuccess: (h) => {
      void queryClient.invalidateQueries({ queryKey: holidaysKey });
      setDate('');
      setName('');
      setProblem(null);
      setYear(h.date.slice(0, 4));
      toast.success(t('holidayAdded'));
    },
    onError: (err) => setProblem(errorMessage(err)),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api.request<void>(`/settings/holidays/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: holidaysKey });
      setRemoving(null);
      toast.success(t('holidayRemoved'));
    },
    onError: (err) => {
      setRemoving(null);
      toast.error(errorMessage(err));
    },
  });

  const canAdd = /^\d{4}-\d{2}-\d{2}$/.test(date) && name.trim() !== '' && !add.isPending;

  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          {t('holidaysTitle')}
        </CardTitle>
        <CardDescription>{t('holidaysHelp')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form
          className="grid gap-3 sm:grid-cols-[12rem_minmax(0,1fr)_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            if (canAdd) add.mutate({ date, name: name.trim() });
          }}
        >
          <div className="space-y-1">
            <Label htmlFor="holiday-date">{t('date')}</Label>
            <Input
              id="holiday-date"
              type="date"
              dir="ltr"
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                setProblem(null);
              }}
              aria-invalid={problem ? true : undefined}
              aria-describedby={problem ? 'holiday-problem' : undefined}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="holiday-name">{t('holidayName')}</Label>
            <Input
              id="holiday-name"
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <Button type="submit" disabled={!canAdd}>
            {add.isPending ? (
              <Loader2 className="animate-spin" aria-hidden />
            ) : (
              <CalendarPlus aria-hidden />
            )}
            {t('addHoliday')}
          </Button>
        </form>
        {problem ? (
          <p id="holiday-problem" role="alert" className="text-sm font-medium text-destructive">
            {problem}
          </p>
        ) : null}

        <div className="max-w-48 space-y-1">
          <Label htmlFor="holiday-year">{t('year')}</Label>
          <NativeSelect id="holiday-year" value={year} onChange={(e) => setYear(e.target.value)}>
            {years.map((y) => (
              <option key={y} value={String(y)}>
                {y}
              </option>
            ))}
          </NativeSelect>
        </div>

        {list.isPending ? (
          <Skeleton className="h-16 w-full" aria-busy />
        ) : list.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(list.error)}
          </p>
        ) : shown.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('noHolidays', { year })}</p>
        ) : (
          <ul className="divide-y rounded-lg border" data-testid="holiday-list">
            {shown.map((h) => (
              <li key={h.id} className="flex items-center justify-between gap-3 p-3">
                <div className="min-w-0">
                  <p className="truncate text-base font-medium" title={h.name}>
                    {h.name}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    <bdi>{fmt.format(new Date(`${h.date}T00:00:00Z`))}</bdi>
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setRemoving(h)}
                  aria-label={t('removeHolidayLabel', { name: h.name })}
                >
                  <Trash2 aria-hidden />
                  <span className="max-sm:sr-only">{t('remove')}</span>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>

      <AlertDialog open={removing !== null} onOpenChange={(o) => !o && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('removeTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {removing ? t('removeBody', { name: removing.name, date: removing.date }) : ''}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction
              disabled={remove.isPending}
              onClick={(e) => {
                e.preventDefault();
                if (removing) remove.mutate(removing.id);
              }}
            >
              {t('remove')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
