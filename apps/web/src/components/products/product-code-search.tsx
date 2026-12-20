'use client';

import type { ProductDto, ProductPage } from '@erp/shared';
import { Loader2, ScanBarcode } from 'lucide-react';
import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/api-client';
import { findProductByCode } from '@/lib/catalog';
import { useErrorMessage } from '@/lib/use-error-message';
import { cn } from '@/lib/utils';

interface Props {
  id: string;
  label: string;
  placeholder: string;
  /** Label of the results list (screen readers). */
  resultsLabel: string;
  hint?: string;
  /** Narrows the name search to the products of one dépôt. */
  warehouseId?: string | null;
  notFound: (code: string) => string;
  /** `typedCode` is the scanned barcode or reference; `''` for a pick made from a name. */
  onPick: (product: ProductDto, typedCode: string) => void;
  disabled?: boolean;
  autoFocus?: boolean;
  inputRef?: React.Ref<HTMLInputElement>;
}

/**
 * The product field of the "add a product" screens: a barcode or reference adds the product at
 * once, a name shows up to 8 matches to pick from (same behaviour as Ventes).
 */
export function ProductCodeSearch({
  id,
  label,
  placeholder,
  resultsLabel,
  hint,
  warehouseId,
  notFound,
  onPick,
  disabled,
  autoFocus,
  inputRef,
}: Props) {
  const errorMessage = useErrorMessage();
  const [code, setCode] = useState('');
  const [results, setResults] = useState<ProductDto[] | null>(null);
  const [resultIndex, setResultIndex] = useState(0);
  const [looking, setLooking] = useState(false);
  // Guards a second Enter while the first lookup is still running.
  const busy = useRef(false);
  const own = useRef<HTMLInputElement>(null);
  // The screen keeps its own ref to refocus the field after a save.
  useImperativeHandle(inputRef, () => own.current as HTMLInputElement);
  const list = useRef<HTMLUListElement>(null);
  // On a phone the list can open under the fixed action bar: bring it into view above it.
  useEffect(() => {
    if (results) list.current?.scrollIntoView?.({ block: 'nearest' });
  }, [results]);

  function pick(product: ProductDto, typed: string) {
    setResults(null);
    setCode('');
    onPick(product, typed);
    own.current?.focus();
  }

  async function lookup() {
    const value = code.trim();
    if (!value || busy.current) return;
    busy.current = true;
    setLooking(true);
    try {
      const found = await findProductByCode(value);
      if (found) {
        pick(found.product, value);
        return;
      }
      const page = await api.request<ProductPage>(
        `/products?search=${encodeURIComponent(value)}&limit=8${
          warehouseId ? `&warehouseId=${warehouseId}` : ''
        }`,
      );
      const items = page.items.filter((p) => p.active && !p.archivedAt);
      if (items.length === 0) toast.error(notFound(value));
      else if (items.length === 1 && items[0]) pick(items[0], '');
      else {
        setResults(items);
        setResultIndex(0);
      }
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      busy.current = false;
      setLooking(false);
    }
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault();
      const r = results?.[resultIndex];
      if (r) pick(r, '');
      else void lookup();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!results) return;
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setResultIndex((i) => Math.max(0, Math.min(results.length - 1, i + step)));
    } else if (e.key === 'Escape') {
      setResults(null);
      setCode('');
    }
  }

  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <ScanBarcode
          className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          id={id}
          type="search"
          enterKeyHint="search"
          ref={own}
          autoFocus={autoFocus}
          disabled={disabled}
          autoComplete="off"
          role="combobox"
          aria-expanded={results !== null}
          aria-controls={`${id}-results`}
          aria-activedescendant={results ? `${id}-result-${resultIndex}` : undefined}
          aria-describedby={hint ? `${id}-hint` : undefined}
          className="h-11 ps-9 pe-9 text-base"
          placeholder={placeholder}
          value={code}
          onChange={(e) => {
            setCode(e.target.value);
            setResults(null);
          }}
          onKeyDown={onKeyDown}
        />
        {looking ? (
          <Loader2
            className="absolute end-3 top-1/2 size-4 -translate-y-1/2 animate-spin text-muted-foreground"
            aria-hidden
          />
        ) : null}
      </div>
      {hint ? (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {results ? (
        <ul
          ref={list}
          id={`${id}-results`}
          role="listbox"
          aria-label={resultsLabel}
          className="w-full scroll-mb-28 rounded-md border"
        >
          {results.map((p, i) => (
            <li
              key={p.id}
              id={`${id}-result-${i}`}
              role="option"
              aria-selected={i === resultIndex}
              className={cn(
                'flex min-h-11 cursor-pointer items-center justify-between gap-3 border-b px-3 py-2 text-sm last:border-b-0',
                i === resultIndex && 'bg-accent text-accent-foreground',
              )}
              onMouseEnter={() => setResultIndex(i)}
              onClick={() => pick(p, '')}
            >
              <span className="truncate">{p.designation}</span>
              <span dir="ltr" className="shrink-0 text-xs text-muted-foreground">
                {p.reference}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
