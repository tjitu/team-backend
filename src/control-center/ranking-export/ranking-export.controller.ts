import { Controller, Get, Param, Req, StreamableFile, UseGuards } from '@nestjs/common';
import { Readable } from 'node:stream';
import { SessionGuard } from '../../auth/session.guard';
import type { AuthenticatedRequest } from '../../auth/authenticated-user';
import { RankingExportService } from './ranking-export.service';

@Controller('team/control-center/tryouts')
@UseGuards(SessionGuard)
export class RankingExportController {
  constructor(private readonly exports: RankingExportService) {}

  @Get(':id/top-ranking/export')
  async download(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    const { archive, filename } = await this.exports.download(request.user.id, id);
    request.res?.setHeader('Cache-Control', 'private, no-store');
    request.res?.setHeader('X-Content-Type-Options', 'nosniff');
    // A streamed response avoids the buffered serverless response size limit for photo archives.
    const stream = Readable.from((function* () {
      for (let offset = 0; offset < archive.length; offset += 64 * 1024) yield archive.subarray(offset, offset + 64 * 1024);
    })());
    return new StreamableFile(stream, {
      type: 'application/zip', disposition: `attachment; filename="${filename}"`,
    });
  }
}
