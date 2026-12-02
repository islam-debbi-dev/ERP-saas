import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';
import {
  type CreateHolidayInput,
  createHolidaySchema,
  type HolidayDto,
  type HolidayList,
  Permission,
  type UpdateWorkCalendarInput,
  type WorkCalendarDto,
  workCalendarSchema,
} from '@erp/shared';
import type { CurrentUserInfo } from '../auth/auth.types';
import { CurrentUser, RequirePermission } from '../auth/decorators';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { WorkCalendarService } from './work-calendar.service';

/** Work calendar settings (phase 40e): OWNER and MANAGER, as every company setting. */
@Controller('settings')
@RequirePermission(Permission.SETTINGS_EDIT)
export class WorkCalendarController {
  constructor(private readonly calendar: WorkCalendarService) {}

  @Get('work-calendar')
  get(): Promise<WorkCalendarDto> {
    return this.calendar.getCalendar();
  }

  @Put('work-calendar')
  update(
    @Body(new ZodValidationPipe(workCalendarSchema)) body: UpdateWorkCalendarInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<WorkCalendarDto> {
    return this.calendar.updateCalendar(body, user.id);
  }

  @Get('holidays')
  list(): Promise<HolidayList> {
    return this.calendar.listHolidays();
  }

  @Post('holidays')
  add(
    @Body(new ZodValidationPipe(createHolidaySchema)) body: CreateHolidayInput,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<HolidayDto> {
    return this.calendar.addHoliday(body, user.id);
  }

  @Delete('holidays/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.calendar.removeHoliday(id);
  }
}
