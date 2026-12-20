import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import type { CancellationDto } from '@erp/shared';
import type { CurrentUserInfo } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { CancellationsService } from './cancellations.service';

@Controller('cancellations')
export class CancellationsController {
  constructor(private readonly cancellations: CancellationsService) {}

  /** One ANN document; the PDF is `GET /documents/ANN/:id/pdf`. */
  @Get(':id')
  get(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserInfo,
  ): Promise<CancellationDto> {
    return this.cancellations.get(id, user);
  }
}
