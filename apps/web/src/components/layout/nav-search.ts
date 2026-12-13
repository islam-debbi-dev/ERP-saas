import type { NavItem } from './navigation';

/**
 * Folds what people do not type when they search: case, French accents, Arabic harakat,
 * tatweel and the letter variants (same folds as the commune search in packages/shared).
 */
export function normalizeSearch(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/ـ/g, '')
    .replace(/[ىی]/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ک/g, 'ك')
    .replace(/[ٱأإآ]/g, 'ا')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The items whose label contains the query, in menu order; all of them when it is empty. */
export function filterNavItems(
  items: readonly NavItem[],
  query: string,
  labelOf: (item: NavItem) => string,
): NavItem[] {
  const needle = normalizeSearch(query);
  return items.filter((item) => normalizeSearch(labelOf(item)).includes(needle));
}
