import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it } from 'vitest';
import ar from '@/messages/ar.json';
import en from '@/messages/en.json';
import fr from '@/messages/fr.json';
import { formatPostDay, holderSince, PostLabel, type PostLabelProps } from './post-label';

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

const labels = {
  ar: 'مشرف · مسيلة',
  fr: 'Superviseur · M’Sila',
  en: 'Supervisor · M’Sila',
};

describe('PostLabel', () => {
  it('leads with the post in the page language and the holder small under it', () => {
    show({ kind: 'post', label: labels.fr, labels, holder: 'Karim B.' }, 'en');
    expect(screen.getByTestId('post-main').textContent).toBe(labels.en);
    expect(screen.getByTestId('post-holder').textContent).toBe('Karim B.');
    expect(screen.getByTestId('post-holder').className).toContain('text-muted-foreground');
    expect(screen.getByTestId('post-holder').getAttribute('data-vacant')).toBeNull();
  });

  it('says Poste vacant in the warning colour when a post has no holder', () => {
    show({ kind: 'post', label: labels.fr, labels, holder: null });
    const vacant = screen.getByTestId('post-holder');
    expect(vacant.textContent).toBe('Poste vacant');
    expect(vacant.getAttribute('data-vacant')).toBe('true');
    expect(vacant.className).toContain('text-amber-700');
  });

  it('says it in Arabic too, right to left', () => {
    show({ kind: 'post', label: labels.fr, labels, holder: null }, 'ar');
    expect(screen.getByTestId('post-main').textContent).toBe(labels.ar);
    expect(screen.getByTestId('post-holder').textContent).toBe(ar.posts.vacant);
  });

  it('keeps a long truck code whole: it wraps, it is never cut, it stays left to right', () => {
    const code = 'VAN-28 MXT 01 CAMION-LONG-ABCDEFGHIJKLMNOP';
    show({ kind: 'vehicle', label: code, holder: 'Ali M.' }, 'ar');
    const main = screen.getByTestId('post-main');
    expect(main.textContent).toBe(code);
    expect(main.className).not.toMatch(/truncate|text-ellipsis|overflow-hidden/);
    expect(main.className).toContain('break-words');
    const ltr = main.querySelector('bdi[dir="ltr"]');
    expect(ltr?.textContent).toBe(code);
    expect(ltr?.className).not.toContain('truncate');
    expect(screen.getByTestId('post-holder').textContent).toBe('Ali M.');
  });

  it('a truck nobody drives is not a vacant post', () => {
    show({ kind: 'vehicle', label: 'CAM-1', holder: null });
    // 41c fix task: the shared rule gives a truck "Sans chauffeur", never the amber "Poste vacant".
    const line = screen.getByTestId('post-holder');
    expect(line.textContent).toBe('Sans chauffeur');
    expect(line.getAttribute('data-vacant')).toBeNull();
  });

  it('puts "depuis le" of the open holding in the tooltip', () => {
    show({
      kind: 'post',
      label: labels.fr,
      labels,
      holder: 'Karim B.',
      holders: [
        { name: 'Sami R.', from: '2027-01-01', to: '2027-02-09' },
        { name: 'Karim B.', from: '2027-02-10', to: null },
      ],
    });
    expect(screen.getByTestId('post-holder').getAttribute('title')).toBe(
      `Depuis le ${formatPostDay('2027-02-10', 'fr')}`,
    );
    expect(screen.queryByTestId('post-since')).toBeNull();
  });

  it('shows it as a line when asked, from an explicit date', () => {
    show({
      kind: 'post',
      label: labels.fr,
      labels,
      holder: 'Karim B.',
      since: '2027-02-10T08:00:00.000Z',
      showSince: true,
    });
    expect(screen.getByTestId('post-since').textContent).toContain('2027');
  });

  it('has no tooltip and no since line when the API gives no start', () => {
    show({ kind: 'post', label: labels.fr, labels, holder: 'Karim B.', showSince: true });
    expect(screen.getByTestId('post-holder').getAttribute('title')).toBeNull();
    expect(screen.queryByTestId('post-since')).toBeNull();
  });
});

describe('holderSince', () => {
  it('is the last open holding, an explicit date wins, none gives null', () => {
    expect(holderSince([{ name: 'A', from: '2027-01-01', to: '2027-02-01' }])).toBeNull();
    expect(
      holderSince([
        { name: 'A', from: '2027-01-01', to: null },
        { name: 'B', from: '2027-03-01', to: null },
      ]),
    ).toBe('2027-03-01');
    expect(holderSince([], '2027-05-05')).toBe('2027-05-05');
    expect(holderSince(null)).toBeNull();
  });
});
