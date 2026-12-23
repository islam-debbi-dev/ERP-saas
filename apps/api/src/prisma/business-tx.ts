/**
 * Options of every transaction that writes stock, a ledger or a numbered document, and of
 * the master-data writes (products, clients, suppliers, catalog). Prisma's default (5 s,
 * 2 s to start) failed a sale on a database that was only slow after a restart, then a
 * product save that took 7 s (Sentry ERP-SAAS-4).
 */
export const BUSINESS_TX = { maxWait: 5_000, timeout: 20_000 } as const;
