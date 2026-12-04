'use client';

import { ArrowRightLeft, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { TransferTargetsResultDto } from '@erp/shared';
import { Button } from '@/components/ui/button';

/** The counts the toast gives after a transfer. */
export function transferredMessage(res: TransferTargetsResultDto) {
  return { moved: res.moved, skipped: res.skipped, withoutCarrier: res.withoutCarrier };
}

/**
 * "Transférer les objectifs du mois vers les postes" (phase 41a, OWNER and MANAGER): asks
 * first, then moves the current month's person targets to the trucks and posts.
 */
export function TransferTargetsButton({
  pending,
  onTransfer,
}: {
  pending: boolean;
  onTransfer: () => void;
}) {
  const t = useTranslations('objectives');
  return (
    <div>
      <Button
        variant="outline"
        data-testid="transfer-targets"
        disabled={pending}
        onClick={() => {
          if (window.confirm(t('transferConfirm'))) onTransfer();
        }}
        className="h-auto min-h-9 whitespace-normal text-start"
      >
        {pending ? (
          <Loader2 className="animate-spin" aria-hidden />
        ) : (
          <ArrowRightLeft className="rtl:rotate-180" aria-hidden />
        )}
        {t('transfer')}
      </Button>
      <p data-testid="transfer-help" className="mt-1 text-sm text-muted-foreground">
        {t('transferHelp')}
      </p>
    </div>
  );
}
