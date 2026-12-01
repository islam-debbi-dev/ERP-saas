import { Injectable } from '@nestjs/common';
import {
  type CreateHolidayInput,
  nextWorkingDay,
  ErrorCode,
  type HolidayDto,
  type HolidayList,
  type UpdateWorkCalendarInput,
  type WorkCalendarDto,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { AppException } from '../common/app-exception';
import { tenantContext } from '../common/tenant-context';
import { Prisma } from '../generated/prisma/client';
import { PrismaService, type Tx } from '../prisma/prisma.service';
import { fromIsoDate, toIsoDate } from '../sales/sale.mapper';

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
  ) {}

  /** The rules of the tenant in context, for `nextWorkingDay`, `workingDaysLeft`... */
  async rules(
    db: Pick<Tx, 'tenant' | 'tenantHoliday'> = this.prisma.db,
  ): Promise<{ weeklyOffDays: number[]; holidays: string[] }> {
    const [tenant, holidays] = await Promise.all([
      db.tenant.findUniqueOrThrow({
        where: { id: tenantContext.requireTenantId() },
        select: { weeklyOffDays: true },
      }),
      db.tenantHoliday.findMany({ select: { date: true }, orderBy: { date: 'asc' } }),
    ]);
    return {
      weeklyOffDays: [...tenant.weeklyOffDays],
      holidays: holidays.map((h) => toIsoDate(h.date)),
    };
  }

  /**
   * `nextWorkingDay` for the company's rules. A calendar with no working day in the year
   * ahead is the company's to fix: CALENDAR_NO_WORKING_DAY, not a 500.
   */
  nextWorkingDay(date: string, rules: { weeklyOffDays: number[]; holidays: string[] }): string {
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
    return { weeklyOffDays: (await this.rules()).weeklyOffDays };
  }

  async updateCalendar(input: UpdateWorkCalendarInput): Promise<WorkCalendarDto> {
    const tenantId = tenantContext.requireTenantId();
    return this.prisma.db.$transaction(async (tx) => {
      const before = await tx.tenant.findUniqueOrThrow({
        where: { id: tenantId },
        select: { weeklyOffDays: true },
      });
      const after = await tx.tenant.update({
        where: { id: tenantId },
        data: { weeklyOffDays: input.weeklyOffDays },
        select: { weeklyOffDays: true },
      });
      await this.audit.log(tx, {
        action: 'WORK_CALENDAR_UPDATED',
        entity: 'Tenant',
        entityId: tenantId,
        before: { weeklyOffDays: [...before.weeklyOffDays].sort((a, b) => a - b) },
        after: { weeklyOffDays: input.weeklyOffDays },
      });
      return { weeklyOffDays: [...after.weeklyOffDays] };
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
