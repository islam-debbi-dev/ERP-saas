'use client';

import { CircleCheck, CircleSlash, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import {
  type AdminTenantDetail,
  type Feature,
  FEATURES,
  type SubscriptionPreview,
  type UpdateSubscriptionInput,
} from '@erp/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { useSubscriptionPreview, useUpdateSubscription } from '@/lib/admin';
import { useErrorMessage } from '@/lib/use-error-message';
import { OfferPreviewDialog } from './offer-preview-dialog';

type ModuleState = 'edition' | 'on' | 'off';

/**
 * Each module follows the edition, or is forced on or off for this company (grants and
 * revokes, kept across an edition change). Saving goes through the preview, which counts
 * the rows of a module taken away.
 */
export function ModulesCard({ d }: { d: AdminTenantDetail }) {
  const t = useTranslations('admin');
  const tf = useTranslations('features');
  const errorMessage = useErrorMessage();
  const preview = useSubscriptionPreview(d.id);
  const update = useUpdateSubscription(d.id);
  const stored = (f: Feature): ModuleState =>
    d.featureGrants.includes(f) ? 'on' : d.featureRevokes.includes(f) ? 'off' : 'edition';
  const [states, setStates] = useState(
    () => Object.fromEntries(FEATURES.map((f) => [f, stored(f)])) as Record<Feature, ModuleState>,
  );
  const [pending, setPending] = useState<{
    body: UpdateSubscriptionInput;
    preview: SubscriptionPreview;
  } | null>(null);
  const dirty = FEATURES.some((f) => states[f] !== stored(f));
  const onError = (err: unknown) => toast.error(errorMessage(err));

  const review = () => {
    const body = {
      featureGrants: FEATURES.filter((f) => states[f] === 'on'),
      featureRevokes: FEATURES.filter((f) => states[f] === 'off'),
    };
    preview.mutate(body, {
      onSuccess: (result) => setPending({ body, preview: result }),
      onError,
    });
  };

  return (
    <Card data-testid="modules-card">
      <CardHeader className="gap-1.5">
        <CardTitle role="heading" aria-level={2}>
          {t('modules')}
        </CardTitle>
        <p className="text-sm text-muted-foreground">{t('modulesHelp')}</p>
      </CardHeader>
      <CardContent className="space-y-4">
        <ul className="grid gap-x-6 md:grid-cols-2">
          {FEATURES.map((f) => {
            const id = `module-${f}`;
            const on =
              states[f] === 'on' || (states[f] === 'edition' && d.edition.features.includes(f));
            return (
              <li key={f} className="space-y-1.5 border-b py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label htmlFor={id} className="leading-snug">
                    {tf(`feature${f}`)}
                  </Label>
                  <span
                    className="inline-flex items-center gap-1 text-xs text-muted-foreground"
                    data-testid="module-effective"
                  >
                    {on ? (
                      <CircleCheck className="size-3.5 text-primary" aria-hidden />
                    ) : (
                      <CircleSlash className="size-3.5" aria-hidden />
                    )}
                    {t(on ? 'effectiveOn' : 'effectiveOff')}
                  </span>
                </div>
                <NativeSelect
                  id={id}
                  value={states[f]}
                  onChange={(e) => setStates((s) => ({ ...s, [f]: e.target.value as ModuleState }))}
                >
                  <option value="edition">{t('stateEdition')}</option>
                  <option value="on">{t('stateOn')}</option>
                  <option value="off">{t('stateOff')}</option>
                </NativeSelect>
              </li>
            );
          })}
        </ul>
        <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="ghost"
            className="min-h-11"
            disabled={FEATURES.every((f) => states[f] === 'edition')}
            onClick={() =>
              setStates(
                Object.fromEntries(FEATURES.map((f) => [f, 'edition'])) as Record<
                  Feature,
                  ModuleState
                >,
              )
            }
          >
            {t('resetModules')}
          </Button>
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            disabled={!dirty || preview.isPending}
            onClick={review}
            data-testid="modules-review"
          >
            {preview.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
            {t('saveModules')}
          </Button>
        </div>
      </CardContent>
      <OfferPreviewDialog
        preview={pending?.preview ?? null}
        pending={update.isPending}
        onClose={() => setPending(null)}
        onConfirm={() => {
          if (!pending) return;
          update.mutate(pending.body, {
            onSuccess: () => {
              toast.success(t('saved'));
              setPending(null);
            },
            onError,
          });
        }}
      />
    </Card>
  );
}
