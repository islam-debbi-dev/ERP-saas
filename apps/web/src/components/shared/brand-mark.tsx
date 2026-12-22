import { cn } from '@/lib/utils';

/** Debvora brand teal, same as the phone app icon (apps/mobile/assets/brand/icon). */
const BRAND_TILE = '#005358';

/** The Debvora mark path (apps/mobile/assets/brand/debvora-mark.svg). */
const MARK_PATH =
  'M814 539.5C814 690.55 691.55 813 540.5 813C389.45 813 267 690.55 267 539.5C267 388.45 389.45 266 540.5 266H814V539.5ZM523.551 328.643H749.849V554.941Z';

/** App logo: the Debvora mark in white on the brand tile, like the phone app icon. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <span
      className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg text-white', className)}
      style={{ backgroundColor: BRAND_TILE }}
      aria-hidden
    >
      <svg viewBox="267 266 547 547" className="size-[55%]" fill="currentColor" focusable="false">
        <path fillRule="evenodd" d={MARK_PATH} />
      </svg>
    </span>
  );
}
