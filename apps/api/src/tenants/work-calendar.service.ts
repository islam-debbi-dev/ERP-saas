import { Injectable } from '@nestjs/common';
import {
  addDays,
  algiersDay,
  type CreateHolidayInput,
  nextWorkingDay,
  type OffDayVersion,
  offDaysOn,
  ErrorCode,
  type HolidayDto,
  type HolidayList,
  type UpdateWorkCalendarInput,
  type WorkCalendarDto,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { ClockService } from '../clock/clock.service';
import { AppException } from '../common/app-exception';
import { tenantContext } from '../common/tenant-context';
import { Prisma } from '../generated/prisma/client';
import { PrismaService, type Tx } from '../prisma/prisma.service';
import { fromIsoDate, toIsoDate } from '../sales/sale.mapper';

/** What every working-day computation takes: holidays and the history of the off days. */
export interface CompanyCalendar {
  /** The off days of today, for display only: each day reads its own version. */
  weeklyOffDays: number[];
  holidays: string[];
  offDayVersions: OffDayVersion[];
}

const sorted = (days: readonly number[]) => [...days].sort((a, b) => a - b);
const same = (a: readonly number[], b: readonly number[]) =>
  sorted(a).join(',') === sorted(b).join(',');

/** A tenant created before any change has no version: its setting is the one version. */
const EARLIEST = '2000-01-01';

const toHoliday = (h: { id: string; date: Date; name: string }): HolidayDto => ({
  id: h.id,
  date: toIsoDate(h.date),
  name: h.name,
});

/**
 * The company's work calendar (phase 40e): weekly off days and the holidays it typed.
 * `rules` is what every working-day computation (`@erp/shared` work-calendar) takes.
 */
@Injectable()
export class WorkCalendarService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
  ) {}

  /**
   * The rules of the tenant in context, for `nextWorkingDay`, `workingDaysLeft`... Every
   * day reads the off days valid on that day (`offDayVersions`), so a change never moves a
   * past day. `tenants.weeklyOffDays` is no longer read except for a tenant with no
   * version yet (created after the migration and never changed), where it is the one
   * version.
   */
  async rules(
    db: Pick<Tx, 'tenant' | 'tenantHoliday' | 'tenantWorkCalendarVersion'> = this.prisma.db,
  ): Promise<CompanyCalendar> {
    const [versions, holidays] = await Promise.all([
      this.versions(db),
      db.tenantHoliday.findMany({ select: { date: true }, orderBy: { date: 'asc' } }),
    ]);
    return {
      weeklyOffDays: offDaysOn(this.today(), { offDayVersions: versions }),
      holidays: holidays.map((h) => toIsoDate(h.date)),
      offDayVersions: versions,
    };
  }

  /**
   * `rules()` read once per request: for the read-only pages that need the calendar several
   * times (the statistics ask for it in each run that counts work days). Not for a request that
   * changes the calendar.
   */
  rulesOnce(): Promise<CompanyCalendar> {
    return tenantContext.once('work-calendar-rules', () => this.rules());
  }

  private today(): string {
    return algiersDay(this.clock.now());
  }

  /** The off days versions, oldest first; the tenant's setting when there is none. */
  private async versions(
    db: Pick<Tx, 'tenant' | 'tenantWorkCalendarVersion'>,
  ): Promise<OffDayVersion[]> {
    const rows = await db.tenantWorkCalendarVersion.findMany({
      select: { validFrom: true, weeklyOffDays: true },
      orderBy: { validFrom: 'asc' },
    });
    if (rows.length > 0) {
      return rows.map((r) => ({
        validFrom: toIsoDate(r.validFrom),
        weeklyOffDays: sorted(r.weeklyOffDays),
      }));
    }
    const tenant = await db.tenant.findUniqueOrThrow({
      where: { id: tenantContext.requireTenantId() },
      select: { weeklyOffDays: true },
    });
    return [{ validFrom: EARLIEST, weeklyOffDays: sorted(tenant.weeklyOffDays) }];
  }

  private dto(versions: OffDayVersion[]): WorkCalendarDto {
    const today = this.today();
    const tomorrow = addDays(today, 1);
    const current = offDaysOn(today, { offDayVersions: versions });
    const next = offDaysOn(tomorrow, { offDayVersions: versions });
    return {
      weeklyOffDays: current,
      pending: same(current, next) ? null : { weeklyOffDays: next, validFrom: tomorrow },
    };
  }

  /**
   * `nextWorkingDay` for the company's rules. A calendar with no working day in the year
   * ahead is the company's to fix: CALENDAR_NO_WORKING_DAY, not a 500.
   */
  nextWorkingDay(date: string, rules: CompanyCalendar): string {
    try {
      return nextWorkingDay(date, rules);
    } catch {
      throw new AppException(
        ErrorCode.CALENDAR_NO_WORKING_DAY,
        'The work calendar has no working day in the year ahead',
        { from: date },
      );
    }
  }

  async getCalendar(): Promise<WorkCalendarDto> {
    return this.dto(await this.versions(this.prisma.db));
  }

  /**
   * A change starts TOMORROW (Algiers day): it writes the version valid from tomorrow, and a
   * second change on the same day replaces that row. The same off days as tomorrow already
   * has write nothing. Past days keep the calendar they had.
   */
  async updateCalendar(input: UpdateWorkCalendarInput, userId: string): Promise<WorkCalendarDto> {
    const tenantId = tenantContext.requireTenantId();
    return this.prisma.db.$transaction(async (tx) => {
      // One writer at a time per company: the tenant row is the lock.
      await tx.$queryRaw`SELECT id FROM tenants WHERE id = ${tenantId}::uuid FOR UPDATE`;
      const tomorrow = addDays(this.today(), 1);
      let versions = await this.versions(tx);
      const before = offDaysOn(tomorrow, { offDayVersions: versions });
      if (same(before, input.weeklyOffDays)) return this.dto(versions);
      const stored = await tx.tenantWorkCalendarVersion.count();
      if (stored === 0) {
        // The setting so far becomes the first version, so the past keeps it.
        await tx.tenantWorkCalendarVersion.create({
          data: { tenantId, validFrom: fromIsoDate(EARLIEST), weeklyOffDays: before },
        });
      }
      await tx.tenantWorkCalendarVersion.upsert({
        where: { tenantId_validFrom: { tenantId, validFrom: fromIsoDate(tomorrow) } },
        create: {
          tenantId,
          validFrom: fromIsoDate(tomorrow),
          weeklyOffDays: input.weeklyOffDays,
          createdBy: userId,
        },
        update: { weeklyOffDays: input.weeklyOffDays, createdBy: userId },
      });
      await this.audit.log(tx, {
        action: 'WORK_CALENDAR_UPDATED',
        entity: 'Tenant',
        entityId: tenantId,
        before: { weeklyOffDays: before },
        after: { weeklyOffDays: input.weeklyOffDays, validFrom: tomorrow },
      });
      versions = await this.versions(tx);
      return this.dto(versions);
    });
  }

  async listHolidays(): Promise<HolidayList> {
    const rows = await this.prisma.db.tenantHoliday.findMany({ orderBy: { date: 'asc' } });
    return { items: rows.map(toHoliday) };
  }

  async addHoliday(input: CreateHolidayInput, userId: string): Promise<HolidayDto> {
    const tenantId = tenantContext.requireTenantId();
    try {
      return await this.prisma.db.$transaction(async (tx) => {
        const row = await tx.tenantHoliday.create({
          data: { tenantId, date: fromIsoDate(input.date), name: input.name, createdBy: userId },
        });
        const dto = toHoliday(row);
        await this.audit.log(tx, {
          action: 'HOLIDAY_ADDED',
          entity: 'TenantHoliday',
          entityId: row.id,
          after: dto,
        });
        return dto;
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new AppException(ErrorCode.HOLIDAY_DATE_TAKEN, 'This day is already a holiday', {
          date: input.date,
        });
      }
      throw err;
    }
  }

  /**
   * A holiday is a setting, not a document: it is removed, and the audit row keeps what it
   * was. Figures of past days follow the calendar as it is now.
   */
  async removeHoliday(id: string): Promise<void> {
    await this.prisma.db.$transaction(async (tx) => {
      const row = await tx.tenantHoliday.findUnique({ where: { id } });
      if (!row) throw new AppException(ErrorCode.NOT_FOUND, 'Holiday not found');
      await tx.tenantHoliday.deleteMany({ where: { id } });
      await this.audit.log(tx, {
        action: 'HOLIDAY_REMOVED',
        entity: 'TenantHoliday',
        entityId: id,
        before: toHoliday(row),
      });
    });
  }
}
