'use client';

import { Loader2 } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import { toast } from 'sonner';
import {
  type AdminTenantDetail,
  type AdminTenantPartner,
  PARTNER_RATES,
  PARTNER_ROLES,
  type PartnerRole,
  parseDA,
  type SubscriptionPaymentInfo,
} from '@erp/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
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
import { useAssignPartner, useCancelPayment, usePartners } from '@/lib/admin-partners';
import { useErrorMessage } from '@/lib/use-error-message';
import { useIdempotencyKey } from '@/lib/use-idempotency-key';

/** "Name, Apport, 10 %" or "Aucun partenaire". */
export function PartnerSummary({ partner }: { partner: AdminTenantPartner | null | undefined }) {
  const t = useTranslations('partners');
  const format = useFormatter();
  if (!partner) return <>{t('nobody')}</>;
  return (
    <>
      {partner.name} ({partner.code}),{' '}
      {t('cardRole', {
        role: t(`role${partner.role}`),
        rate: format.number(Number(partner.ratePercent)),
      })}
    </>
  );
}

/** The company's partner: who he is, his role and rate; assign, change or remove him. */
export function TenantPartnerCard({ d }: { d: AdminTenantDetail }) {
  const t = useTranslations('partners');
  const [open, setOpen] = useState<'edit' | 'remove' | null>(null);
  const partner = d.partner ?? null;
  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          {t('card')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p data-testid="tenant-partner">
          {partner ? <PartnerSummary partner={partner} /> : t('cardNone')}
        </p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            onClick={() => setOpen('edit')}
          >
            {t(partner ? 'change' : 'assign')}
          </Button>
          {partner ? (
            <Button
              type="button"
              variant="outline"
              className="min-h-11 text-destructive"
              onClick={() => setOpen('remove')}
            >
              {t('remove')}
            </Button>
          ) : null}
        </div>
      </CardContent>
      <AssignDialog
        key={`${partner?.id}:${partner?.role}:${partner?.ratePercent}`}
        d={d}
        mode={open}
        onClose={() => setOpen(null)}
      />
    </Card>
  );
}

function AssignDialog({
  d,
  mode,
  onClose,
}: {
  d: AdminTenantDetail;
  mode: 'edit' | 'remove' | null;
  onClose: () => void;
}) {
  const t = useTranslations('partners');
  const format = useFormatter();
  const errorMessage = useErrorMessage();
  const partners = usePartners(mode === 'edit');
  const assign = useAssignPartner(d.id);
  const current = d.partner ?? null;
  const [partnerId, setPartnerId] = useState(current?.id ?? '');
  const [role, setRole] = useState<PartnerRole>(current?.role ?? 'APPORT');
  const [rate, setRate] = useState('');
  const [reason, setReason] = useState('');
  const removing = mode === 'remove';
  const rateValue = rate.trim().replace(',', '.');
  const parsedRate = rateValue === '' ? null : parseDA(rateValue);
  const rateOk =
    rateValue === '' || (parsedRate !== null && parsedRate.gte(0) && parsedRate.lte(50));
  const picked = (partners.data ?? []).find((p) => p.id === partnerId);
  const valid = removing || (partnerId !== '' && rateOk);
  const afterRate = rateValue === '' ? PARTNER_RATES[role] : rateValue;
  const after: AdminTenantPartner | null = removing
    ? null
    : picked
      ? { id: picked.id, code: picked.code, name: picked.fullName, role, ratePercent: afterRate }
      : null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid || assign.isPending) return;
    assign.mutate(
      removing
        ? { partnerId: null, role: 'APPORT', ...(reason.trim() ? { reason: reason.trim() } : {}) }
        : {
            partnerId,
            role,
            ...(rateValue === '' ? {} : { ratePercent: rateValue }),
            ...(reason.trim() ? { reason: reason.trim() } : {}),
          },
      {
        onSuccess: () => {
          toast.success(t(removing ? 'removed' : 'assigned'));
          setReason('');
          setRate('');
          onClose();
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  return (
    <ResponsiveDialog open={mode !== null} onOpenChange={(o) => (o ? null : onClose())}>
      <ResponsiveDialogContent className="md:max-w-lg">
        <form className="grid gap-4" onSubmit={submit}>
          <ResponsiveDialogHeader>
            <ResponsiveDialogTitle>{t('assignTitle')}</ResponsiveDialogTitle>
            <ResponsiveDialogDescription>
              {d.name}. {t('assignHelp')}
            </ResponsiveDialogDescription>
          </ResponsiveDialogHeader>
          {removing ? null : (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="assign-partner">{t('partnerField')}</Label>
                <NativeSelect
                  id="assign-partner"
                  value={partnerId}
                  onChange={(e) => setPartnerId(e.target.value)}
                >
                  <option value="" disabled>
                    {t('assign')}
                  </option>
                  {(partners.data ?? [])
                    .filter((p) => p.status === 'ACTIVE' || p.id === current?.id)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.fullName} ({p.code})
                      </option>
                    ))}
                </NativeSelect>
              </div>
              <div className="space-y-2">
                <Label htmlFor="assign-role">{t('roleField')}</Label>
                <NativeSelect
                  id="assign-role"
                  value={role}
                  onChange={(e) => setRole(e.target.value as PartnerRole)}
                >
                  {PARTNER_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {t('roleOption', {
                        role: t(`role${r}`),
                        rate: format.number(Number(PARTNER_RATES[r])),
                      })}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <div className="space-y-2">
                <Label htmlFor="assign-rate">{t('rateField')}</Label>
                <Input
                  id="assign-rate"
                  inputMode="decimal"
                  dir="ltr"
                  className="num"
                  placeholder={PARTNER_RATES[role]}
                  value={rate}
                  onChange={(e) => setRate(e.target.value)}
                  aria-invalid={rateOk ? undefined : true}
                  aria-describedby="assign-rate-help"
                />
                <p id="assign-rate-help" className="text-xs text-muted-foreground">
                  {t('rateHelp')}
                </p>
              </div>
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="assign-reason">{t('reasonField')}</Label>
            <Input
              id="assign-reason"
              maxLength={200}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          <dl
            className="grid gap-1 rounded-md border bg-muted/40 p-3 text-sm"
            data-testid="assign-diff"
          >
            <div className="flex gap-2">
              <dt className="font-medium">{t('before')}</dt>
              <dd className="min-w-0">
                <PartnerSummary partner={current} />
              </dd>
            </div>
            <div className="flex gap-2">
              <dt className="font-medium">{t('after')}</dt>
              <dd className="min-w-0">
                <PartnerSummary partner={after} />
              </dd>
            </div>
          </dl>
          <ResponsiveDialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('cancel')}
            </Button>
            <Button
              type="submit"
              variant={removing ? 'destructive' : 'default'}
              disabled={!valid || assign.isPending}
            >
              {assign.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {t('confirm')}
            </Button>
          </ResponsiveDialogFooter>
        </form>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

/** Cancel a recorded payment: a reason is required; the API decides whether it is allowed. */
export function CancelPaymentDialog({
  tenantId,
  payment,
  onClose,
}: {
  tenantId: string;
  payment: SubscriptionPaymentInfo | null;
  onClose: () => void;
}) {
  const t = useTranslations('admin');
  const errorMessage = useErrorMessage();
  const key = useIdempotencyKey(payment !== null);
  const cancel = useCancelPayment(tenantId);
  const [reason, setReason] = useState('');
  const valid = reason.trim().length >= 3;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!payment || !valid || cancel.isPending) return;
    cancel.mutate(
      { paymentId: payment.id, key, body: { reason: reason.trim() } },
      {
        onSuccess: () => {
          toast.success(t('paymentCancelledToast'));
          setReason('');
          onClose();
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };
  return (
    <ResponsiveDialog open={payment !== null} onOpenChange={(o) => (o ? null : onClose())}>
      <ResponsiveDialogContent className="md:max-w-md">
        <form className="grid gap-4" onSubmit={submit}>
          <ResponsiveDialogHeader>
            <ResponsiveDialogTitle>{t('cancelPaymentTitle')}</ResponsiveDialogTitle>
            <ResponsiveDialogDescription>{t('cancelPaymentHelp')}</ResponsiveDialogDescription>
          </ResponsiveDialogHeader>
          <div className="space-y-2">
            <Label htmlFor="cancel-reason">{t('cancelReason')}</Label>
            <Input
              id="cancel-reason"
              maxLength={200}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          <ResponsiveDialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('keep')}
            </Button>
            <Button type="submit" variant="destructive" disabled={!valid || cancel.isPending}>
              {cancel.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {t('confirmCancel')}
            </Button>
          </ResponsiveDialogFooter>
        </form>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
