import { Prisma } from '../generated/prisma/client';

/**
 * The instant a commande was taken, as a SQL column expression: confirmed, else created.
 * The twin of `commandeTakenAt` of `@erp/shared` (owner decision, phase 40e); `alias` is
 * the orders row.
 */
export const commandeTakenAtColumn = (alias: string): string =>
  `COALESCE(${alias}."confirmedAt", ${alias}."createdAt")`;

/** The same, as a SQL fragment. */
export const commandeTakenAtSql = (alias: string): Prisma.Sql =>
  Prisma.raw(commandeTakenAtColumn(alias));
