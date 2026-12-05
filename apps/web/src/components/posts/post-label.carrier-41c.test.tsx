import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it } from 'vitest';
import ar from '@/messages/ar.json';
import en from '@/messages/en.json';
import fr from '@/messages/fr.json';
import { formatPostDay, PostLabel, type PostLabelProps } from './post-label';

const MESSAGES = { ar, fr, en } as const;
type Locale = keyof typeof MESSAGES;

afterEach(cleanup);

function show(props: PostLabelProps, locale: Locale = 'fr') {
  return render(
    <NextIntlClientProvider locale={locale} messages={MESSAGES[locale]}>
      <PostLabel {...props} />
    </NextIntlClientProvider>,
  );
}

/** Phase 41c fix task, item 7: one rule for "nobody on it" (carrierHolderState). */
describe('PostLabel: nobody on it', () => {
  it.each([
    ['fr', 'Sans chauffeur'],
    ['en', 'No driver'],
    ['ar', 'بدون سائق'],
  ] as const)('a truck with no driver says its own words in %s, not Poste vacant', (l, text) => {
    show({ kind: 'vehicle', label: 'CAM-1', holder: null }, l);
    const line = screen.getByTestId('post-holder');
    expect(line.textContent).toBe(text);
    expect(line.getAttribute('data-vacant')).toBeNull();
    expect(line.className).not.toContain('text-amber');
  });

  it('the caller may still give its own text for a truck', () => {
    show({ kind: 'vehicle', label: 'CAM-1', holder: null, noHolderText: 'Libre' });
    expect(screen.getByTestId('post-holder').textContent).toBe('Libre');
  });

  it('a vacant post is still amber Poste vacant; a person row has no second line', () => {
    show({ kind: 'post', label: 'P', holder: null });
    expect(screen.getByTestId('post-holder').getAttribute('data-vacant')).toBe('true');
    cleanup();
    show({ kind: 'person', label: 'Karim', holder: null });
    expect(screen.queryByTestId('post-holder')).toBeNull();
  });
});

describe('formatPostDay', () => {
  it('gives the same text on every call, per locale', () => {
    expect(formatPostDay('2027-01-05', 'fr')).toBe(formatPostDay('2027-01-05', 'fr'));
    expect(formatPostDay('2027-01-05', 'fr')).not.toBe(formatPostDay('2027-01-05', 'en'));
  });

  it('builds one Intl.DateTimeFormat per locale', () => {
    const real = Intl.DateTimeFormat;
    let built = 0;
    Intl.DateTimeFormat = new Proxy(real, {
      construct(target, args) {
        built += 1;
        return new target(...(args as ConstructorParameters<typeof real>));
      },
    });
    try {
      for (let i = 0; i < 50; i++)
        formatPostDay(`2027-01-${String((i % 28) + 1).padStart(2, '0')}`, 'es');
    } finally {
      Intl.DateTimeFormat = real;
    }
    expect(built).toBe(1);
  });
});
