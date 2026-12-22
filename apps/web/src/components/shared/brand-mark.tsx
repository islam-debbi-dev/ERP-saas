import { cn } from '@/lib/utils';

/** Debvora brand teal, same as the phone app icon (apps/mobile/assets/brand/icon). */
const BRAND_TILE = '#005358';

/*
 * The Debvora mark (apps/mobile/assets/brand/debvora-mark.svg) in two parts, so they
 * can move apart: the round body with its square corner, and the triangle cut out of it.
 */
const BODY_PATH =
  'M814 539.5C814 690.55 691.55 813 540.5 813C389.45 813 267 690.55 267 539.5C267 388.45 389.45 266 540.5 266H814V539.5Z';
const NOTCH_PATH = 'M523.551 328.643H749.849V554.941Z';

/**
 * App logo: the white Debvora mark on the brand tile, like the phone app icon.
 * - `intro`: plays once (tile settles, body opens, notch slides into its corner).
 * - `loading`: loops softly while a page waits.
 * - `hover`: still, with a small lift when its link is hovered.
 * Every motion is off under prefers-reduced-motion (globals.css).
 */
export function BrandMark({
  className,
  motion = 'hover',
}: {
  className?: string;
  motion?: 'intro' | 'loading' | 'hover' | 'none';
}) {
  return (
    <span
      className={cn(
        'brand-mark relative flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-lg text-white',
        motion !== 'none' && `brand-mark--${motion}`,
        className,
      )}
      style={{ backgroundColor: BRAND_TILE }}
      aria-hidden
    >
      <svg viewBox="267 266 547 547" className="relative size-[55%]" focusable="false">
        <path className="brand-mark__body" fill="currentColor" d={BODY_PATH} />
        <path className="brand-mark__notch" fill={BRAND_TILE} d={NOTCH_PATH} />
      </svg>
    </span>
  );
}

/** Full-page wait screen: the looping mark, the name and an accessible status text. */
export function BrandSplash({ label }: { label: string }) {
  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-4" role="status">
      <BrandMark motion="loading" className="size-14 rounded-2xl shadow-lg shadow-black/10" />
      <span className="brand-splash__name text-lg font-bold tracking-tight" dir="ltr">
        Debvora
      </span>
      <span className="sr-only">{label}</span>
    </div>
  );
}

/**
 * Quiet background for the sign-in pages, built from the theme's primary colour so it
 * follows light and dark: a soft glow from the top, a fine dot grid that fades out,
 * and a very faint oversized mark in the bottom corner. Fills its positioned parent.
 */
export function AuthBackdrop() {
  return (
    <div className="pointer-events-none absolute inset-0 -z-10 overflow-hidden bg-muted/40" aria-hidden>
      <div className="absolute inset-x-0 top-0 h-[70svh] bg-[radial-gradient(60%_100%_at_50%_0%,color-mix(in_oklch,var(--primary)_14%,transparent),transparent)]" />
      <div className="absolute inset-0 bg-[radial-gradient(color-mix(in_oklch,var(--primary)_16%,transparent)_1px,transparent_1px)] [background-size:24px_24px] [mask-image:radial-gradient(70%_60%_at_50%_30%,black,transparent)]" />
      <svg
        viewBox="267 266 547 547"
        className="absolute -end-[14%] -bottom-[16%] w-[70vmin] max-w-[520px] text-primary opacity-[0.06]"
        focusable="false"
      >
        <path fill="currentColor" fillRule="evenodd" d={`${BODY_PATH}${NOTCH_PATH}`} />
      </svg>
    </div>
  );
}
