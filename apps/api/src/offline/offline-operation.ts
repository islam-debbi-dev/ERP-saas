import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import {
  addDays,
  algiersDay,
  OFFLINE_CLOCK_AHEAD_MS,
  OFFLINE_ISSUED_HEADER,
  OfflineFlag,
  type OfflineInput,
  type OfflineKind,
} from '@erp/shared';
import type { Request } from 'express';
import { requestHash } from '../idempotency/idempotency.service';

/** What the request says besides its body. */
export interface OfflineMetaInfo {
  /** The bon was given to the client: the goods are gone. */
  issued: boolean;
  bodyHash: string;
}

export const OfflineMeta = createParamDecorator((_: unknown, ctx: ExecutionContext) => {
  const req = ctx.switchToHttp().getRequest<Request>();
  return {
    issued: req.get(OFFLINE_ISSUED_HEADER) === '1',
    // The raw body: a default added to a schema later must not change an old operation's hash.
    bodyHash: requestHash('OFFLINE', '', req.body),
  } satisfies OfflineMetaInfo;
});

const NOTE_MAX = 255;

/** `22/12/2026 à 17:05`, Algiers time. */
export function frenchDateTime(at: Date): string {
  const [y, m, d] = algiersDay(at).split('-');
  const time = new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Africa/Algiers',
    hour: '2-digit',
    minute: '2-digit',
  }).format(at);
  return `${d}/${m}/${y} à ${time}`;
}

/** The user's note, then `text`, which is never cut. */
export function withNote(note: string | null | undefined, text: string): string {
  if (!note) return text;
  return `${note.slice(0, NOTE_MAX - text.length - 3)} - ${text}`;
}

/** One offline operation while its document is being created. */
export class OfflineOperationDraft {
  readonly capturedAt: Date;
  readonly documentDate: string;
  readonly backdateReason: string | null;
  /** The truck an issued sale left, whoever drives it now; null = the normal rule. */
  truckId: string | null = null;
  private readonly found = new Set<OfflineFlag>();

  constructor(
    readonly kind: OfflineKind,
    readonly input: OfflineInput & { expectedTtc?: string },
    readonly meta: OfflineMetaInfo,
    now: Date,
  ) {
    const phone = new Date(input.capturedAt);
    if (phone.getTime() - now.getTime() > OFFLINE_CLOCK_AHEAD_MS) this.flag(OfflineFlag.CLOCK);
    this.capturedAt = phone > now ? now : phone;
    const today = algiersDay(now);
    const day = algiersDay(this.capturedAt);
    const yesterday = addDays(today, -1);
    if (day === yesterday && day.slice(0, 4) === today.slice(0, 4)) {
      this.documentDate = day;
      this.backdateReason = `Saisie hors ligne le ${frenchDateTime(this.capturedAt)}`;
    } else {
      this.documentDate = today;
      this.backdateReason = null;
      if (day !== today) this.flag(OfflineFlag.LATE);
    }
  }

  get issued(): boolean {
    return this.meta.issued;
  }

  get flags(): OfflineFlag[] {
    return Object.values(OfflineFlag).filter((f) => this.found.has(f));
  }

  has(flag: OfflineFlag): boolean {
    return this.found.has(flag);
  }

  flag(flag: OfflineFlag): void {
    this.found.add(flag);
  }
}
