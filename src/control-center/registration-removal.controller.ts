import { Controller, Delete, Param, Query, Req, UseGuards } from '@nestjs/common';
import { AuthenticatedRequest } from '../auth/authenticated-user';
import { SessionGuard } from '../auth/session.guard';
import { RegistrationRemovalQuery } from './registration-removal.dto';
import { RegistrationRemovalService } from './registration-removal.service';

@Controller('team/control-center/tryouts')
@UseGuards(SessionGuard)
export class RegistrationRemovalController {
  constructor(private readonly registrations: RegistrationRemovalService) {}

  @Delete(':id/participants/:userId/registration')
  remove(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Param('userId') userId: string,
    @Query() expected: RegistrationRemovalQuery) {
    return this.registrations.remove(request.user.id, id, userId, expected);
  }
}
