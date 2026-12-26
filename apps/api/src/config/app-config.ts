import { AI_PROVIDERS, AI_QUESTIONS_PER_MINUTE } from '@erp/shared';
import { z } from 'zod';

/** `.env.example` lists optional variables empty: empty means unset. */
const emptyIsUnset = (v: unknown): unknown => (v === '' ? undefined : v);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  /** Which deployment this is, for Sentry and logs (NODE_ENV is production on both). */
  APP_ENV: z.enum(['local', 'staging', 'production']).default('local'),
  PORT: z.coerce.number().int().positive().default(3001),
  DATABASE_URL: z.string().min(1),
  WEB_ORIGIN: z.string().default('http://localhost:3000'),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  REFRESH_REUSE_GRACE_SECONDS: z.coerce.number().int().min(0).max(300).default(60),
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'silent']).default('info'),
  SENTRY_DSN: z.string().optional(),
  /** Git sha of the build, baked into the image; tags Sentry events. */
  SENTRY_RELEASE: z.string().optional(),
  /**
   * Release id of the build, `YYYY.MM.DD-<7 char sha>` (Algiers build day), baked into the
   * image by the deploy workflow. Stored on validated documents and printed in their footer
   * (phase 45, F2). Unset in dev and CI: see `softwareVersion`.
   */
  APP_VERSION: z.preprocess(emptyIsUnset, z.string().max(40).optional()),
  /** Requests per minute per IP, all routes; and for the auth routes (register, refresh…). */
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(300),
  RATE_LIMIT_AUTH_PER_MINUTE: z.coerce.number().int().positive().default(30),
  /** Questions per minute per user. */
  RATE_LIMIT_ASSISTANT_PER_MINUTE: z.coerce
    .number()
    .int()
    .positive()
    .default(AI_QUESTIONS_PER_MINUTE),
  /** Heavy statistics requests running at once in one API process; the others wait. */
  STATS_MAX_CONCURRENT: z.coerce.number().int().positive().default(2),
  /** A statistics request still waiting after this answers 503 STATS_BUSY. */
  STATS_QUEUE_TIMEOUT_MS: z.coerce.number().int().positive().max(600_000).default(20_000),
  /**
   * Longest one statistics fact statement may run in Postgres (SET LOCAL statement_timeout,
   * dies with its transaction). A longer one is cancelled and answers 503 STATS_BUSY.
   */
  STATS_STATEMENT_TIMEOUT_MS: z.coerce.number().int().positive().max(300_000).default(15_000),
  /**
   * Path the API is served under by the reverse proxy (`/api` in production, where Caddy
   * strips it). The refresh cookie's path must include it for the browser to send it.
   */
  PUBLIC_PATH_PREFIX: z
    .string()
    .regex(/^(\/[\w-]+)*$/, 'PUBLIC_PATH_PREFIX looks like /api, or empty')
    .default(''),
  /**
   * How many reverse proxies stand in front of the API, each one appending the address it
   * saw to `X-Forwarded-For`. The client address (login limiter, rate limits, audit log) is
   * read that many hops from the right. Unset: 1 on Vercel, else 0 = the header is ignored
   * and the socket address is used. It was always 1: reached directly, a caller chose his
   * own address, one per attempt (audit 01 #4). Set it to 1 behind Caddy (infra/deploy).
   */
  TRUST_PROXY: z.preprocess(emptyIsUnset, z.coerce.number().int().min(0).max(5).optional()),
  /** Chromium used to render PDFs; unset = the browser puppeteer downloaded. */
  CHROMIUM_PATH: z.string().min(1).optional(),
  /**
   * Set to `1` by Vercel in its functions. They have no Chromium: PDFs then use the
   * serverless build of @sparticuz/chromium (unless CHROMIUM_PATH is set).
   */
  VERCEL: z.string().optional(),
  /** `single`: one company on its own server, its OWNER manages the assistant (phase 29). */
  DEPLOYMENT_MODE: z.enum(['saas', 'single']).default('saas'),
  /** 32 bytes in base64, encrypts API keys at rest. Unset: no key can be saved or used. */
  SECRETS_ENCRYPTION_KEY: z.preprocess(emptyIsUnset, z.string().optional()),
  /** Longest answer of the assistant, thinking included where the model thinks. */
  AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().positive().default(1500),
  /** Local dev and the eval script only: stand in for a missing PLATFORM config row. */
  AI_PROVIDER: z.preprocess(emptyIsUnset, z.enum(AI_PROVIDERS).optional()),
  AI_MODEL: z.preprocess(emptyIsUnset, z.string().optional()),
  AI_API_KEY: z.preprocess(emptyIsUnset, z.string().optional()),
  AI_BASE_URL: z.preprocess(emptyIsUnset, z.url().optional()),
  /**
   * Ed25519 private key, PKCS8 DER in base64, that signs each fiscal closing (phase 45, F3).
   * Unset: closings are not signed (dev, CI). Set and invalid: the API refuses to start.
   */
  FISCAL_SIGNING_KEY: z.preprocess(emptyIsUnset, z.string().optional()),
  /**
   * Comma list of base64 SPKI DER public keys of retired signing keys, so a closing signed
   * before a rotation still verifies. The current key's own public key is always known.
   */
  FISCAL_PUBLIC_KEYS: z.preprocess(emptyIsUnset, z.string().optional()),
  /**
   * Object store (Cloudflare R2) of the monthly and yearly fiscal archives (phase 45, F4).
   * Bucket unset: nothing is archived. Set: every variable below is required. The token is
   * its own, limited to this bucket, never the backup one.
   */
  FISCAL_ARCHIVE_BUCKET: z.preprocess(emptyIsUnset, z.string().optional()),
  /** First folder of every key; the bucket lock rule is set on it. */
  FISCAL_ARCHIVE_PREFIX: z.preprocess(emptyIsUnset, z.enum(['production', 'staging']).optional()),
  FISCAL_ARCHIVE_ACCESS_KEY_ID: z.preprocess(emptyIsUnset, z.string().optional()),
  FISCAL_ARCHIVE_SECRET_ACCESS_KEY: z.preprocess(emptyIsUnset, z.string().optional()),
  /** S3 endpoint and region of the store (the backups use the same account). */
  AWS_ENDPOINT: z.preprocess(emptyIsUnset, z.string().optional()),
  AWS_REGION: z.preprocess(emptyIsUnset, z.string().optional()),
  /** Newest Android app published for self-update, `x.y.z` (docs/runbook.md). Unset: none. */
  MOBILE_LATEST_VERSION: z.preprocess(
    emptyIsUnset,
    z
      .string()
      .regex(/^\d+\.\d+\.\d+$/, 'MOBILE_LATEST_VERSION looks like 1.2.3')
      .optional(),
  ),
  /** Phones older than this must update before they can use the app. Unset: none must. */
  MOBILE_MIN_VERSION: z.preprocess(
    emptyIsUnset,
    z
      .string()
      .regex(/^\d+\.\d+\.\d+$/, 'MOBILE_MIN_VERSION looks like 1.2.3')
      .optional(),
  ),
  /** Where the phone downloads the APK of the newest version. HTTPS only. */
  MOBILE_APK_URL: z.preprocess(
    emptyIsUnset,
    z.url({ protocol: /^https$/, error: 'MOBILE_APK_URL must be an https URL' }).optional(),
  ),
  /** What is new, shown on the phone with the update. One short text. */
  /**
   * When set, company sign-up (/auth/register) needs this access code: the public can't
   * create companies, the platform owner still can. Unset = open sign-up (dev, e2e).
   */
  SIGNUP_CODE: z.preprocess(emptyIsUnset, z.string().min(12).optional()),
  MOBILE_RELEASE_NOTES: z.preprocess(emptyIsUnset, z.string().max(500).optional()),
});

/** Every key the schema reads; the env drift test checks each reaches production. */
export const CONFIG_KEYS: readonly string[] = Object.keys(envSchema.shape);

export type AppConfig = z.infer<typeof envSchema>;

/**
 * The secrets the repo's env example files print: public, so no server may use them. A spec
 * reads those files and fails when one of them holds a secret that is not listed here.
 */
export const EXAMPLE_SECRETS: Readonly<Record<string, string>> = {
  JWT_ACCESS_SECRET: 'change-me-local-only-secret-32chars-min',
  SEED_OWNER_PASSWORD: 'Demo1234!',
  POSTGRES_PASSWORD: 'erp',
  APP_DB_PASSWORD: 'erp_app',
};

/** What a real server must not start with (audit 02, B-12). Names variables, never values. */
function productionProblems(config: AppConfig, env: NodeJS.ProcessEnv): string[] {
  if (config.NODE_ENV !== 'production') return [];
  const problems = Object.entries(EXAMPLE_SECRETS)
    .filter(([key, example]) => env[key] === example)
    .map(([key]) => `${key} still has the value of an env example file: set a new one`);
  if (!config.COOKIE_SECURE) problems.push('COOKIE_SECURE must be true in production');
  return problems;
}

/** `1.10.0` is newer than `1.9.0`: compared as numbers, part by part. */
function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return Math.sign(diff);
  }
  return 0;
}

/**
 * Self-update settings that would lock every phone with nothing to install. Checked in every
 * environment, unlike `productionProblems`.
 */
function mobileUpdateProblems(config: AppConfig): string[] {
  const { MOBILE_LATEST_VERSION: latest, MOBILE_MIN_VERSION: min } = config;
  const problems: string[] = [];
  if (min && !latest) {
    problems.push('MOBILE_MIN_VERSION needs MOBILE_LATEST_VERSION: set it or empty both');
  }
  if (min && latest && compareVersions(min, latest) > 0) {
    problems.push('MOBILE_MIN_VERSION must not be newer than MOBILE_LATEST_VERSION');
  }
  if (latest && !config.MOBILE_APK_URL) {
    problems.push('MOBILE_LATEST_VERSION needs MOBILE_APK_URL, the APK the phones download');
  }
  return problems;
}

/** A bucket with a missing setting would only fail at the first month end. */
function fiscalArchiveProblems(config: AppConfig): string[] {
  if (!config.FISCAL_ARCHIVE_BUCKET) return [];
  const problems = (
    [
      'FISCAL_ARCHIVE_PREFIX',
      'FISCAL_ARCHIVE_ACCESS_KEY_ID',
      'FISCAL_ARCHIVE_SECRET_ACCESS_KEY',
      'AWS_ENDPOINT',
      'AWS_REGION',
    ] as const
  )
    .filter((key) => !config[key])
    .map((key) => `FISCAL_ARCHIVE_BUCKET needs ${key}`);
  if (config.AWS_ENDPOINT && !URL.canParse(config.AWS_ENDPOINT)) {
    problems.push('AWS_ENDPOINT must be a URL');
  }
  return problems;
}

/** Parses process.env once at startup; the app refuses to boot with a bad config. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(parsed.error)}`);
  }
  const problems = [
    ...productionProblems(parsed.data, env),
    ...mobileUpdateProblems(parsed.data),
    ...fiscalArchiveProblems(parsed.data),
  ];
  if (problems.length > 0) throw new Error(`Invalid environment:\n${problems.join('\n')}`);
  return parsed.data;
}

/** The browser origins of the web app (WEB_ORIGIN, comma separated): CORS and /auth/refresh. */
export function webOrigins(config: Pick<AppConfig, 'WEB_ORIGIN'>): string[] {
  // A browser never sends a trailing slash in `Origin`.
  return config.WEB_ORIGIN.split(',').map((o) => o.trim().replace(/\/+$/, ''));
}

export const APP_CONFIG = Symbol('APP_CONFIG');

/** The one test for single-company mode (phase 29). */
export function isSingle(config: Pick<AppConfig, 'DEPLOYMENT_MODE'>): boolean {
  return config.DEPLOYMENT_MODE === 'single';
}

/**
 * The version of the running software, one place for the stored value, the printed footer,
 * /health and the About page. `APP_VERSION` when set (production images), else
 * `dev-<first 7 characters of SENTRY_RELEASE>`, else `dev-unknown`. Never longer than 40.
 */
export function softwareVersion(config: Pick<AppConfig, 'APP_VERSION' | 'SENTRY_RELEASE'>): string {
  const explicit = config.APP_VERSION?.trim();
  if (explicit) return explicit.slice(0, 40);
  const sha = config.SENTRY_RELEASE?.trim().slice(0, 7);
  // The image default `dev` is no sha.
  return `dev-${sha && sha !== 'dev' ? sha : 'unknown'}`;
}
