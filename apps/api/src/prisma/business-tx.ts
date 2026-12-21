/**
 * Options of every transaction that writes stock, a ledger or a numbered document.
 * Prisma's default (5 s, 2 s to start) failed a sale on a database that was only slow
 * after a restart.
 */
export const BUSINESS_TX = { maxWait: 5_000, timeout: 20_000 } as const;
