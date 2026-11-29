import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { SessionGuard } from '../../auth/session.guard';
import { AuthenticatedRequest } from '../../auth/authenticated-user';
import { LifecycleAdminService } from './lifecycle-admin.service';
import {
  CampaignConfirmationDto, HolidayDto, LifecycleUpdateDto, MarkFailedDto, MarkTransferredDto, PrizeQuery, PublishResultsDto, VersionDto,
} from './lifecycle.dto';

@Controller('team/control-center')
@UseGuards(SessionGuard)
export class LifecycleAdminController {
  constructor(private readonly lifecycle: LifecycleAdminService) {}

  // Tryout lifecycle
  @Get('tryouts/:id/lifecycle')
  get(@Req() r: AuthenticatedRequest, @Param('id') id: string) { return this.lifecycle.get(r.user.id, id); }
  @Patch('tryouts/:id/lifecycle')
  update(@Req() r: AuthenticatedRequest, @Param('id') id: string, @Body() body: LifecycleUpdateDto) { return this.lifecycle.update(r.user.id, id, body); }
  @Post('tryouts/:id/lifecycle/campaign-confirmation')
  campaign(@Req() r: AuthenticatedRequest, @Param('id') id: string, @Body() body: CampaignConfirmationDto) { return this.lifecycle.confirmCampaign(r.user.id, id, body.confirmed); }
  @Post('tryouts/:id/lifecycle/registration/open')
  open(@Req() r: AuthenticatedRequest, @Param('id') id: string) { return this.lifecycle.openRegistration(r.user.id, id); }
  @Post('tryouts/:id/lifecycle/registration/close')
  close(@Req() r: AuthenticatedRequest, @Param('id') id: string) { return this.lifecycle.closeRegistration(r.user.id, id); }
  @Post('tryouts/:id/lifecycle/results/publish')
  publish(@Req() r: AuthenticatedRequest, @Param('id') id: string, @Body() body: PublishResultsDto) { return this.lifecycle.publishResults(r.user.id, id, Boolean(body.force)); }
  @Get('tryouts/:id/lifecycle/audit')
  audit(@Req() r: AuthenticatedRequest, @Param('id') id: string) { return this.lifecycle.audit(r.user.id, id); }
  @Get('tryouts/:id/lifecycle/analytics')
  analytics(@Req() r: AuthenticatedRequest, @Param('id') id: string) { return this.lifecycle.analytics(r.user.id, id); }

  // Prize distribution tracker (manual payout tracking; no automatic transfers)
  @Get('prizes/summary')
  summary(@Req() r: AuthenticatedRequest, @Query('tryoutId') tryoutId?: string) { return this.lifecycle.prizeSummary(r.user.id, tryoutId); }
  @Get('prizes/holidays')
  holidays(@Req() r: AuthenticatedRequest) { return this.lifecycle.holidays(r.user.id); }
  @Post('prizes/holidays')
  addHoliday(@Req() r: AuthenticatedRequest, @Body() body: HolidayDto) { return this.lifecycle.addHoliday(r.user.id, body); }
  @Delete('prizes/holidays/:date')
  removeHoliday(@Req() r: AuthenticatedRequest, @Param('date') date: string) { return this.lifecycle.removeHoliday(r.user.id, date); }
  @Get('prizes')
  list(@Req() r: AuthenticatedRequest, @Query() query: PrizeQuery) { return this.lifecycle.prizeList(r.user.id, query); }
  @Get('prizes/:claimId')
  detail(@Req() r: AuthenticatedRequest, @Param('claimId') claimId: string) { return this.lifecycle.prizeDetail(r.user.id, claimId); }
  @Post('prizes/:claimId/transferred')
  transferred(@Req() r: AuthenticatedRequest, @Param('claimId') claimId: string, @Body() body: MarkTransferredDto) { return this.lifecycle.markTransferred(r.user.id, claimId, body); }
  @Post('prizes/:claimId/failed')
  failed(@Req() r: AuthenticatedRequest, @Param('claimId') claimId: string, @Body() body: MarkFailedDto) { return this.lifecycle.markFailed(r.user.id, claimId, body); }
  @Post('prizes/:claimId/request-correction')
  correction(@Req() r: AuthenticatedRequest, @Param('claimId') claimId: string, @Body() body: VersionDto) { return this.lifecycle.requestCorrection(r.user.id, claimId, body); }
}
