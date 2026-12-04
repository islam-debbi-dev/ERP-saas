import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { KpiPageDto } from '@erp/shared';
import ar from '@/messages/ar.json';
import fr from '@/messages/fr.json';
import { KpiBreakdowns } from './kpi-breakdowns';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));
afterEach(cleanup);

const LOCALES = { ar, fr } as const;
const data = { breakdowns: [], card: { measure: 'caTtc', unit: 'DA' } } as unknown as KpiPageDto;

describe('KpiBreakdowns', () => {
  // The URL, so `value`, comes late: the second press must not start from the old tab.
  it.each([
    ['fr', 'ArrowRight', 'ArrowLeft'],
    ['ar', 'ArrowLeft', 'ArrowRight'],
  ] as const)('two quick presses move two tabs (%s)', (locale, next, back) => {
    const onChange = vi.fn();
    render(
      <NextIntlClientProvider locale={locale} messages={LOCALES[locale]}>
        <KpiBreakdowns data={data} value="member" onChange={onChange} />
      </NextIntlClientProvider>,
    );
    const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
    screen.getAllByRole('tab')[0]!.focus();
    press(next);
    press(next);
    // Phase 41b: the tabs start with the truck and the posts.
    expect(onChange.mock.calls).toEqual([['supervisorPost'], ['areaPost']]);
    expect(document.activeElement?.id).toBe('kpi-tab-areaPost');
    press(back);
    press(back);
    press(back);
    expect(onChange).toHaveBeenLastCalledWith('canal');
    expect(document.activeElement?.id).toBe('kpi-tab-canal');
  });
});
