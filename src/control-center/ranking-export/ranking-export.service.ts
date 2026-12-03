import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TeamAccessService } from '../../team-access/team-access.service';
import { JituPostgresManagementDataSource } from '../jitu-management.data-source';
import { buildRankingArchive, safeFilename, type RankingParticipant } from './ranking-archive';

interface RankingSnapshot {
  title: string; highlightCount: number; available: boolean; participants: RankingParticipant[];
}

@Injectable()
export class RankingExportService {
  constructor(private readonly access: TeamAccessService, private readonly management: JituPostgresManagementDataSource) {}

  async download(userId: string, tryoutId: string) {
    const actor = await this.access.getActiveMember(userId, undefined, true);
    if (!['SYSTEM_OWNER', 'SYSTEM_ADMIN'].includes(actor.role)) {
      throw new ForbiddenException('System administrator access is required.');
    }
    // One statement keeps the saved count, release state and official ranking in the same snapshot.
    const [snapshot] = await this.management.growthDatabase().$queryRaw<RankingSnapshot[]>(Prisma.sql`
      SELECT t.title, (s.state->>'leaderboardHighlightCount')::int AS "highlightCount",
        lifecycle_results_available(t.id) AS available,
        COALESCE((SELECT jsonb_agg(p ORDER BY p.rank) FROM (
          SELECT r.rank, r.score, u.name, u.school, u.target, u.image
          FROM lifecycle_ranking(t.id) r JOIN public."user" u ON u.id=r.user_id
          WHERE r.rank <= (s.state->>'leaderboardHighlightCount')::int
            AND lifecycle_results_available(t.id)
          ORDER BY r.rank
        ) p), '[]'::jsonb) AS participants
      FROM public."TryOut" t CROSS JOIN LATERAL (SELECT lifecycle_state(t.id) AS state) s
      WHERE t.id=${tryoutId}`);
    if (!snapshot) throw new NotFoundException('Tryout tidak ditemukan.');
    if (!snapshot.highlightCount) throw new BadRequestException('Highlight leaderboard nonaktif. Atur jumlah top ranking di Siklus Tryout > Leaderboard.');
    if (!snapshot.available) throw new BadRequestException('Data top ranking tersedia setelah hasil tryout dirilis.');
    if (!snapshot.participants.length) throw new BadRequestException('Belum ada peserta dalam ranking resmi tryout ini.');
    const archive = await buildRankingArchive(snapshot.title, snapshot.highlightCount, snapshot.participants);
    return { archive: Buffer.from(archive), filename: `top-${snapshot.highlightCount}-${safeFilename(snapshot.title)}.zip` };
  }
}
