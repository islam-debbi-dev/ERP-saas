'use client';

import { useTranslations } from 'next-intl';
import type { FiscalBreakDto } from '@erp/shared';
import { shortHash } from '@/lib/fiscal';

/** Hashes are shortened to 8 characters; anything else (a day, a count) is shown as is. */
const short = (v: string | null) => {
  if (v === null) return '';
  if (/^[0-9a-f]{64}$/.test(v)) return shortHash(v);
  return v;
};

/**
 * Only short machine values (a hash, a seq, a day, a key id) are shown. Closing totals (JSON)
 * and the API's English explanation of a field mismatch stay out of the page: the translated
 * break type already says what is wrong, and the full values are in the API answer and the CLI.
 */
const isShortValue = (v: string | null) =>
  v === null || /^[0-9a-f]{64}$/.test(v) || /^[\w.:-]{1,40}$/.test(v);

/** The breaks of a verification: type, chain, seq, and expected against stored. */
export function BreakList({ breaks }: { breaks: FiscalBreakDto[] }) {
  const t = useTranslations('integrity');
  return (
    <ul className="space-y-2">
      {breaks.map((b, i) => (
        <li
          key={`${b.type}-${b.chain}-${b.seq}-${b.ref}-${i}`}
          className="space-y-0.5 rounded-md border border-destructive/40 bg-destructive/5 p-2 text-sm"
        >
          <p className="font-medium text-destructive">{t(`breakType.${b.type}`)}</p>
          <p className="break-all text-xs text-muted-foreground">
            {[
              b.chain ? t('breakChain', { chain: `\u2066${b.chain}\u2069` }) : null,
              b.seq !== null ? t('breakSeq', { seq: b.seq }) : null,
              b.ref ? t('breakRef', { ref: `\u2066${b.ref}\u2069` }) : null,
            ]
              .filter(Boolean)
              .join(' | ')}
          </p>
          {(b.expected !== null || b.stored !== null) &&
          isShortValue(b.expected) &&
          isShortValue(b.stored) ? (
            <p className="break-all font-mono text-xs">
              {t('expected')}: <bdi dir="ltr">{short(b.expected)}</bdi> | {t('stored')}:{' '}
              <bdi dir="ltr">{short(b.stored)}</bdi>
            </p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
