'use client';

import { Check, Copy } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { ltr } from '@/components/shared/amount';
import { Button } from '@/components/ui/button';
import { formatDA, money } from '@erp/shared';

/**
 * The partner account in one sentence. The balance is signed: positive means the partner
 * owes Debvora, negative means Debvora owes him.
 */
export function PartnerBalanceText({ balance }: { balance: string }) {
  const t = useTranslations('partners');
  const value = money(balance);
  if (value.isZero()) return <span>{t('balanceZero')}</span>;
  const amount = formatDA(value.abs().toFixed(2));
  return <span>{t.rich(value.gt(0) ? 'balanceOwes' : 'balanceOwed', { amount, amt: ltr })}</span>;
}

/** The referral link of a partner, on this site. */
export function referralLink(origin: string, code: string): string {
  return `${origin}/inscription?ref=${encodeURIComponent(code)}`;
}

/** A link in a box, with a button that copies it. */
export function CopyLink({ label, value }: { label: string; value: string }) {
  const t = useTranslations('partners');
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error(t('copyFailed'));
    }
  };
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium">{label}</p>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <code
          dir="ltr"
          className="min-w-0 flex-1 rounded-md border bg-muted/50 px-3 py-2 text-start text-xs break-all"
        >
          {value}
        </code>
        <Button type="button" variant="outline" className="min-h-11" onClick={() => void copy()}>
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
          {copied ? t('copied') : t('copy')}
        </Button>
      </div>
    </div>
  );
}
