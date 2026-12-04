'use client';

import { Loader2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { ErrorCode, Role, ZoneKind, postLabels, type ZoneDto } from '@erp/shared';
import { formatPostDay, PostLabel } from '@/components/posts/post-label';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import {
  ResponsiveDialog,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from '@/components/ui/responsive-dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiError } from '@/lib/api-client';
import { useErrorMessage } from '@/lib/use-error-message';
import { useUsers } from '@/lib/users';
import { useChangeZoneHolder, useZoneHolders } from '@/lib/zones';

/** Who may hold a post of each kind (the API checks it again). */
const HOLDER_ROLES: Record<ZoneKind, readonly Role[]> = {
  [ZoneKind.AREA]: [Role.AREA_MANAGER],
  [ZoneKind.CITY]: [Role.SUPERVISOR, Role.AREA_MANAGER],
};

interface Props {
  zone: ZoneDto;
  /** The office with the users right sees the change form; a lead reads the history. */
  canChange: boolean;
  onClose: () => void;
}

/**
 * The holders of a post, newest first, from the API history; and "Changer le titulaire"
 * (`POST /field-zones/:id/holder`). The change starts now and never rewrites the history; the
 * team of the post follows. A refusal is shown in words: the person holds another post
 * (POST_ALREADY_HELD), or the role lacks the users right (403).
 */
export function HolderDrawer({ zone, canChange, onClose }: Props) {
  const t = useTranslations('posts');
  const tc = useTranslations('common');
  const tr = useTranslations('roles');
  const locale = useLocale();
  const errorMessage = useErrorMessage();
  const history = useZoneHolders(zone.id);
  const users = useUsers(canChange);
  const change = useChangeZoneHolder(zone.id);
  // One key per version of the form: a retried submit replays, an edited one is a new request.
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [userId, setUserId] = useState(zone.responsible?.id ?? '');
  const [reason, setReason] = useState('');
  const labels = postLabels(zone.kind, zone.name);

  const people = (users.data ?? []).filter(
    (u) => u.active && HOLDER_ROLES[zone.kind].includes(u.role),
  );
  const current = zone.responsible;
  const missing = current && !people.some((u) => u.id === current.id) ? current : null;
  const api = change.error instanceof ApiError ? change.error : null;
  // The users right is told in words; POST_ALREADY_HELD names the other post (errors messages).
  const message = !api
    ? null
    : api.code === ErrorCode.FORBIDDEN || api.status === 403
      ? t('err_FORBIDDEN')
      : errorMessage(api);

  const submit = () => {
    change.mutate(
      { userId: userId || null, reason: reason.trim() || null, idempotencyKey: key },
      {
        onSuccess: (res) => {
          toast.success(
            res.movedUserIds.length > 0
              ? `${t('changed')} · ${t('teamMoved', { count: res.movedUserIds.length })}`
              : t('changed'),
          );
          onClose();
        },
      },
    );
  };

  const rows = history.data ?? [];
  return (
    <ResponsiveDialog open onOpenChange={(o) => !o && onClose()}>
      <ResponsiveDialogContent className="md:max-w-lg" data-testid="holder-drawer">
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>{t('historyFor', { name: zone.name })}</ResponsiveDialogTitle>
          <ResponsiveDialogDescription>{t('changeHelp')}</ResponsiveDialogDescription>
        </ResponsiveDialogHeader>

        <PostLabel
          kind="post"
          label={labels.fr}
          labels={labels}
          holder={zone.responsible?.fullName ?? null}
          since={zone.holderSince}
          showSince
        />

        <section aria-label={t('history')} className="min-w-0">
          {history.isPending ? (
            <div className="space-y-2" aria-busy aria-label={t('historyLoading')}>
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : history.isError ? (
            <p role="alert" className="text-sm text-destructive">
              {errorMessage(history.error)}
            </p>
          ) : rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('historyEmpty')}</p>
          ) : (
            <ol className="divide-y rounded-md border" data-testid="holder-history">
              {rows.map((r) => (
                <li key={r.id} className="space-y-0.5 px-3 py-2" data-testid="holder-history-row">
                  <p dir="auto" className="font-medium break-words">
                    {r.holder ? <bdi>{r.holder.fullName}</bdi> : t('vacant')}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {r.toAt
                      ? t('historyRange', {
                          from: formatPostDay(r.fromAt, locale),
                          to: formatPostDay(r.toAt, locale),
                        })
                      : t('historyFrom', { from: formatPostDay(r.fromAt, locale) })}
                  </p>
                  {r.reason ? (
                    <p className="text-sm text-muted-foreground break-words">
                      {t('historyReason', { reason: r.reason })}
                    </p>
                  ) : null}
                  {r.setBy ? (
                    <p className="text-sm text-muted-foreground">
                      {t('historySetBy', { name: r.setBy.fullName })}
                    </p>
                  ) : null}
                </li>
              ))}
            </ol>
          )}
        </section>

        {canChange ? (
          <form
            id="holder-form"
            noValidate
            className="grid min-w-0 gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="holder-user">{t('newHolder')}</Label>
              <NativeSelect
                id="holder-user"
                value={userId}
                onChange={(e) => {
                  setUserId(e.target.value);
                  setKey(crypto.randomUUID());
                }}
              >
                <option value="">{t('noHolder')}</option>
                {missing ? <option value={missing.id}>{missing.fullName}</option> : null}
                {people.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.fullName} ({tr(u.role)})
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="space-y-2">
              <Label htmlFor="holder-reason">{t('reason')}</Label>
              <Input
                id="holder-reason"
                maxLength={120}
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  setKey(crypto.randomUUID());
                }}
                aria-describedby="holder-reason-hint"
              />
              <p id="holder-reason-hint" className="text-sm text-muted-foreground">
                {t('reasonHelp')}
              </p>
            </div>
            {message ? (
              <Alert variant="destructive" role="alert">
                <AlertDescription>{message}</AlertDescription>
              </Alert>
            ) : null}
          </form>
        ) : null}

        <ResponsiveDialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            {tc('cancel')}
          </Button>
          {canChange ? (
            <Button type="submit" form="holder-form" disabled={change.isPending}>
              {change.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {t('changeHolder')}
            </Button>
          ) : null}
        </ResponsiveDialogFooter>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
