/**
 * The checks of a run that need the outside world, kept apart from the pure target guard:
 * the staging health call and typed confirmation, the fake clock probe and the hidden
 * password prompt.
 */
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import type { ApiClient } from './api-client';
import type { TargetCheck } from './target-guard';

type Target = Extract<TargetCheck, { ok: true }>;

export interface StagingIo {
  fetch: (url: string) => Promise<{ status: number }>;
  countTenants: () => Promise<number>;
  ask: (question: string) => Promise<string>;
  log: (line: string) => void;
}

/** Prints where the run will go and waits for the typed word `staging`. No way to skip it. */
export async function confirmStaging(target: Target, io: StagingIo): Promise<void> {
  if (target.target !== 'staging') return;
  const api = target.apiUrl.replace(/\/$/, '');
  const health = await io.fetch(`${api}/health`).catch(() => ({ status: 0 }));
  if (health.status !== 200) {
    throw new Error(`Refused: ${api}/health answered ${health.status}, not 200`);
  }
  io.log(`Target: STAGING (db ${target.dbHost}:${target.dbPort} via tunnel, api ${api})`);
  io.log(`Tenants in this database: ${await io.countTenants()}`);
  const answer = await io.ask('Type "staging" to continue: ');
  if (answer.trim() !== 'staging') throw new Error('Refused: not confirmed');
}

/** A write stops here unless the API dates a request by the seed's header. */
export async function hasFakeClock(api: Pick<ApiClient, 'call'>, token: string): Promise<string> {
  const { data } = await api.call<{ period: string }>('GET', '/me/objectives', {
    token,
    at: '2019-03-15T12:00:00.000Z',
  });
  return data.period;
}

export async function assertFakeClock(api: Pick<ApiClient, 'call'>, token: string): Promise<void> {
  const period = await hasFakeClock(api, token);
  if (period !== '2019-03') {
    throw new Error(
      `Refused: the API does not run with the seed's fake clock (it answered ${period} ` +
        'to a request dated March 2019). Start it as README "Local test data (SVP)" or ' +
        'docs/runbook.md "SVP test data on staging" say.',
    );
  }
}

/** Reads one line from the terminal; `hidden` shows nothing of what is typed. */
export function ask(question: string, { hidden = false } = {}): Promise<string> {
  if (!process.stdin.isTTY) {
    return Promise.reject(new Error(`A terminal is needed to answer: ${question.trim()}`));
  }
  let mute = false;
  const output = new Writable({
    write(chunk, _encoding, done) {
      if (!mute) process.stdout.write(chunk as Buffer);
      done();
    },
  });
  const lines = createInterface({ input: process.stdin, output, terminal: true });
  return new Promise((done) => {
    lines.question(question, (answer) => {
      lines.close();
      if (hidden) process.stdout.write('\n');
      done(answer);
    });
    mute = hidden;
  });
}
