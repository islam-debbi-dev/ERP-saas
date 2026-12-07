import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl/server', () => ({
  getTranslations: () => Promise.resolve((key: string) => key),
  getLocale: () => Promise.resolve('fr'),
  getMessages: () => Promise.resolve({}),
}));
vi.mock('next/font/google', () => ({
  Cairo: () => ({ variable: 'x' }),
  Inter: () => ({ variable: 'y' }),
}));
vi.mock('./globals.css', () => ({}));
vi.mock('./providers', () => ({ Providers: () => null }));

import robots from './robots';

describe('noindex', () => {
  it('robots.txt disallows every path for every agent, with no sitemap', () => {
    const r = robots();
    expect(r.rules).toEqual({ userAgent: '*', disallow: '/' });
    expect(r.sitemap).toBeUndefined();
  });

  it('the root layout metadata sets robots index false and follow false', async () => {
    const { generateMetadata } = await import('./layout');
    const m = await generateMetadata();
    expect(m.robots).toMatchObject({ index: false, follow: false });
    expect(m.title).toBeDefined();
    expect(m.description).toBeDefined();
  });
});
