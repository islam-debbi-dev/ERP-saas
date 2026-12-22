'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { Building2, KeyRound, Loader2, LockKeyhole, Mail, Ship, Store, Truck, UserRound } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { type z } from 'zod';
import {
  ACTIVITIES,
  type Activity,
  type ReferralInfoDto,
  type RegisterInput,
  registerSchema,
} from '@erp/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { referralCode } from '@/lib/referral';
import { useErrorMessage } from '@/lib/use-error-message';
import { AuthCard } from './auth-card';
import { IconField, PasswordField } from './form-bits';

const ACTIVITY_ICONS: Record<Activity, LucideIcon> = {
  GROSSISTE: Store,
  IMPORTATEUR: Ship,
  DISTRIBUTEUR: Truck,
};

export function RegisterForm() {
  const t = useTranslations();
  const errorMessage = useErrorMessage();
  const { register: registerCompany } = useAuth();
  const router = useRouter();
  const ref = useSearchParams().get('ref');
  // Keep the partner code as soon as the page opens, so it survives a reload.
  useEffect(() => {
    referralCode(ref);
  }, [ref]);
  // Who recommended the company. The code is read inside the query, which only runs in the
  // browser (sessionStorage). Any failure shows nothing: sign-up works the same.
  const referral = useQuery({
    queryKey: ['referral', ref],
    queryFn: () => {
      const code = referralCode(ref);
      return code
        ? api.request<ReferralInfoDto>(`/auth/referrals/${encodeURIComponent(code)}`)
        : null;
    },
    retry: false,
  });
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<z.input<typeof registerSchema>, unknown, RegisterInput>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      companyName: '',
      fullName: '',
      email: '',
      password: '',
      activity: 'GROSSISTE',
      signupCode: '',
    },
  });
  const { errors, isSubmitting } = form.formState;

  // The platform owner can share /inscription?code=... so the access code is filled in.
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get('code');
    if (code) form.setValue('signupCode', code);
  }, [form]);

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      const partnerCode = referralCode(ref);
      await registerCompany(partnerCode ? { ...values, partnerCode } : values);
      router.replace('/tableau-de-bord');
    } catch (err) {
      setFormError(errorMessage(err));
    }
  });

  return (
    <AuthCard title={t('auth.registerTitle')} description={t('auth.registerDescription')}>
      <form onSubmit={(e) => void onSubmit(e)} className="space-y-4" noValidate>
        {referral.data ? (
          <p className="break-words rounded-md border bg-primary/5 p-3 text-start text-sm font-medium">
            {t.rich('auth.recommendedBy', {
              name: referral.data.name,
              bdi: (chunks) => <bdi>{chunks}</bdi>,
            })}
          </p>
        ) : null}
        {formError ? (
          <Alert variant="destructive">
            <AlertDescription>{formError}</AlertDescription>
          </Alert>
        ) : null}
        <IconField
          id="companyName"
          label={t('auth.companyName')}
          icon={Building2}
          autoComplete="organization"
          autoFocus
          hint={t('auth.companyNameHint')}
          error={errors.companyName && t('validation.tooShort')}
          {...form.register('companyName')}
        />
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t('auth.activity')}</legend>
          <p className="text-xs text-muted-foreground">{t('auth.activityHint')}</p>
          <div className="grid gap-2">
            {ACTIVITIES.map((a) => {
              const Icon = ACTIVITY_ICONS[a];
              return (
                <label
                  key={a}
                  className="flex min-h-11 cursor-pointer items-start gap-3 rounded-md border p-3 text-start transition-colors hover:bg-accent/50 has-[:checked]:border-primary has-[:checked]:bg-primary/5 has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50"
                >
                  <input
                    type="radio"
                    value={a}
                    className="mt-1 size-4 shrink-0 accent-primary"
                    {...form.register('activity')}
                  />
                  <Icon className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 space-y-0.5">
                    <span className="block text-sm font-medium">{t(`features.activity${a}`)}</span>
                    <span className="block text-xs text-muted-foreground">
                      {t(`features.activity${a}Help`)}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
        <IconField
          id="fullName"
          label={t('auth.fullName')}
          icon={UserRound}
          autoComplete="name"
          error={errors.fullName && t('validation.tooShort')}
          {...form.register('fullName')}
        />
        <IconField
          id="email"
          label={t('auth.email')}
          icon={Mail}
          type="email"
          inputMode="email"
          autoComplete="email"
          dir="ltr"
          placeholder={t('auth.emailPlaceholder')}
          error={errors.email && t('validation.email')}
          {...form.register('email')}
        />
        <PasswordField
          id="password"
          label={t('auth.password')}
          icon={LockKeyhole}
          autoComplete="new-password"
          hint={t('auth.passwordHint')}
          error={errors.password && t('validation.passwordMin')}
          {...form.register('password')}
        />
        <PasswordField
          id="signupCode"
          label={t('auth.signupCode')}
          icon={KeyRound}
          autoComplete="off"
          hint={t('auth.signupCodeHint')}
          {...form.register('signupCode')}
        />
        <Button type="submit" className="w-full gap-2" disabled={isSubmitting}>
          {isSubmitting ? (
            <Loader2 className="animate-spin" aria-hidden />
          ) : (
            <Building2 aria-hidden />
          )}
          {isSubmitting ? t('auth.registering') : t('auth.register')}
        </Button>
        <p className="text-center text-sm text-muted-foreground">
          {t('auth.haveAccount')}{' '}
          <Link
            href="/login"
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            {t('auth.goToLogin')}
          </Link>
        </p>
      </form>
    </AuthCard>
  );
}
