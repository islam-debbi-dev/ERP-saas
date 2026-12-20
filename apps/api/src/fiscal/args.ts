/** `--tenant <id>` of a CLI; undefined for every tenant. Exits 2 when the value is missing. */
export function tenantArg(argv: readonly string[]): string | undefined {
  const i = argv.indexOf('--tenant');
  if (i < 0) return undefined;
  const value = argv[i + 1];
  if (!value || value.startsWith('--')) {
    console.error('--tenant needs a tenant id');
    process.exit(2);
  }
  return value;
}
