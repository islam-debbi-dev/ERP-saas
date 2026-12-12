/** The rows of the SVP check list: how a file figure is compared with what the app shows. */
import { Decimal } from 'decimal.js';

export type Status = 'OK' | 'KO-explained' | 'KO-app-bug' | 'KO';

export interface Row {
  section: string;
  figure: string;
  file: string;
  app: string;
  status: Status;
  note: string;
}

export type Figure = string | number | null | undefined;

export interface Excuse {
  /** The reason only holds if the app shows exactly this. */
  app: Figure;
  note: string;
  bug?: boolean;
}

export interface Options {
  /** Decimals both sides are compared at (default 0: counts and caisses). */
  dp?: number;
  /** Why a difference is expected. The first one whose `app` matches what is shown. */
  excuses?: Excuse[];
}

const number = (v: Figure): Decimal | null =>
  v === null || v === undefined || v === '' ? null : new Decimal(v);

export class Checks {
  readonly rows: Row[] = [];
  private current = '';

  section(name: string): void {
    this.current = name;
  }

  /** A figure absent from the file is matched by an app value of nothing or zero. */
  add(figure: string, file: Figure, app: Figure, options: Options = {}): void {
    const dp = options.dp ?? 0;
    const f = number(file);
    const a = number(app);
    const show = (d: Decimal | null): string => (d === null ? 'none' : d.toFixed(dp));
    // Caisses carry 3 decimals in the API: a count that is not whole must not round away.
    const exact = (d: Decimal): string =>
      dp === 0 && !d.isInteger() ? d.toString() : d.toFixed(dp);
    const same = (x: Decimal | null, y: Decimal | null): boolean =>
      x === null || y === null ? (x ?? y ?? new Decimal(0)).isZero() : exact(x) === exact(y);
    let status: Status = same(f, a) ? 'OK' : 'KO';
    let note = '';
    if (status === 'KO') {
      const excuse = options.excuses?.find((e) => same(number(e.app), a));
      if (excuse) {
        status = excuse.bug ? 'KO-app-bug' : 'KO-explained';
        note = excuse.note;
      }
    }
    this.rows.push({
      section: this.current,
      figure,
      file: show(f),
      app: show(a),
      status,
      note,
    });
  }

  count(status: Status): number {
    return this.rows.filter((r) => r.status === status).length;
  }
}
