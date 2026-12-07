import { parseArgs } from 'node:util';

export interface AdminCreateArgs {
  email: string;
  name: string | undefined;
  reset: boolean;
}

export const ADMIN_CREATE_USAGE =
  'Usage: admin:create --email you@example.com [--name "Full name"] [--reset]';

/** Reads the command line of the super-admin CLI. Throws the usage message on a bad email. */
export function parseAdminCreateArgs(argv: string[]): AdminCreateArgs {
  const { values } = parseArgs({
    args: argv,
    options: {
      email: { type: 'string' },
      name: { type: 'string' },
      reset: { type: 'boolean', default: false },
    },
  });
  const email = values.email?.trim().toLowerCase();
  if (!email || !/^[^@\s]+@[^@\s]+$/.test(email)) throw new Error(ADMIN_CREATE_USAGE);
  return { email, name: values.name, reset: values.reset ?? false };
}
