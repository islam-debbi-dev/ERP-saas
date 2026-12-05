import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it } from 'vitest';
import ar from '@/messages/ar.json';
import en from '@/messages/en.json';
import fr from '@/messages/fr.json';
import { PostLabel, type PostLabelProps } from './post-label';

const MESSAGES = { ar, fr, en } as const;
afterEach(cleanup);

function show(props: PostLabelProps, locale: keyof typeof MESSAGES = 'ar') {
  return render(
    <div dir={locale === 'ar' ? 'rtl' : 'ltr'} style={{ width: 360 }}>
      <NextIntlClientProvider locale={locale} messages={MESSAGES[locale]}>
        <PostLabel {...props} />
      </NextIntlClientProvider>
    </div>,
  );
}

const CODE40 = 'CAMION-FRIGO-LONG-0123456789-ABCDEFGH-12';
const labels = {
  ar: 'رئيس مصلحة التوزيع بولاية المسيلة الكبرى والجنوب',
  fr: 'Superviseur · M’Sila',
  en: 'Supervisor · M’Sila',
};

describe('PostLabel (QA 41c)', () => {
  it('a 40 character truck code in Arabic stays whole and can wrap', () => {
    expect(CODE40).toHaveLength(40);
    show({ kind: 'vehicle', label: CODE40, holder: 'سالم بن عيسى' });
    const main = screen.getByTestId('post-main');
    expect(main.textContent).toBe(CODE40);
    expect(main.className).toContain('[overflow-wrap:anywhere]');
    expect(main.querySelector('bdi[dir="ltr"]')?.className).toContain('whitespace-normal');
    expect(screen.getByTestId('post-label').className).toContain('min-w-0');
    expect(screen.getByTestId('post-holder').textContent).toBe('سالم بن عيسى');
  });

  it('a long Arabic post name and an Arabic holder are shown as given, vacant too', () => {
    show({ kind: 'post', label: labels.fr, labels, holder: 'محمد' });
    expect(screen.getByTestId('post-main').textContent).toBe(labels.ar);
    cleanup();
    show({ kind: 'post', label: labels.fr, labels, holder: null });
    expect(screen.getByTestId('post-main').textContent).toBe(labels.ar);
    expect(screen.getByTestId('post-holder').textContent).toBe(ar.posts.vacant);
  });

  it('a holder with a very long name wraps instead of being cut', () => {
    const name = 'Abdelkader-Mohamed-Ben-Abdelrahmane-El-Hadj-Ouled-Sidi-Cheikh';
    show({ kind: 'vehicle', label: 'CAM-1', holder: name }, 'fr');
    const holder = screen.getByTestId('post-holder');
    expect(holder.textContent).toBe(name);
    expect(holder.className).toContain('break-words');
    expect(holder.className).not.toMatch(/truncate|text-ellipsis|overflow-hidden/);
  });

  it('a post without the three languages falls back to its label, in every locale', () => {
    for (const locale of ['ar', 'fr', 'en'] as const) {
      show({ kind: 'post', label: 'Poste sans traduction', holder: 'X' }, locale);
      expect(screen.getByTestId('post-main').textContent).toBe('Poste sans traduction');
      cleanup();
    }
  });

  it('a post of one language only (an empty label) does not break the page', () => {
    show({ kind: 'post', label: 'fallback', labels: { ar: '', fr: 'x', en: 'x' }, holder: 'Y' });
    expect(screen.getByTestId('post-label')).toBeTruthy();
  });

  it('a holder row of a truck given an invalid since date prints no broken date', () => {
    show(
      { kind: 'vehicle', label: 'CAM-2', holder: 'Z', since: 'not-a-date', showSince: true },
      'fr',
    );
    expect(screen.getByTestId('post-since').textContent).not.toContain('Invalid');
  });
});
