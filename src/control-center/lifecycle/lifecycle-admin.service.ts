import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TeamAccessService } from '../../team-access/team-access.service';
import { JituPostgresManagementDataSource } from '../jitu-management.data-source';
import { rethrowGrowthError } from '../growth/growth-errors';
import type { HolidayDto, LifecycleUpdateDto, MarkFailedDto, MarkTransferredDto, PrizeQuery, VersionDto } from './lifecycle.dto';

/**
 * Tryout lifecycle management and manual prize payout tracking.
 * All business rules are enforced in PostgreSQL (lifecycle_* / prize_* functions) so Team and Student
 * applications share them. This service only authorizes the actor and forwards validated input.
 * It never performs an e-wallet transfer: payouts are recorded manually by an administrator.
 */
@Injectable()
export class LifecycleAdminService {
  constructor(private readonly access: TeamAccessService, private readonly management: JituPostgresManagementDataSource) {}

  private async administrator(userId: string) {
    const actor = await this.access.getActiveMember(userId, undefined, true);
    if (!['SYSTEM_OWNER', 'SYSTEM_ADMIN'].includes(actor.role)) throw new ForbiddenException('System administrator access is required.');
    return actor;
  }
  private async query<T>(sql: Prisma.Sql): Promise<T[]> {
    try { return await this.management.growthDatabase().$queryRaw<T[]>(sql); }
    catch (error) { rethrowGrowthError(error); }
  }

  // ------------------------------------------------------------- lifecycle
  async get(userId: string, id: string) {
    await this.administrator(userId);
    const rows = await this.query<{ lifecycle: Prisma.JsonObject; readiness: Prisma.JsonObject; growth: Prisma.JsonObject; counts: Prisma.JsonObject }>(Prisma.sql`
      SELECT lifecycle_state(${id}) AS lifecycle, lifecycle_readiness(${id}) AS readiness,
        jsonb_build_object('campaignUrl',COALESCE(t."growthConfig"->>'campaignUrl',''),'version',t."growthVersion",'curationStatus',COALESCE(t.curation_status,'PUBLISHED'),
          'isPublic',t."isPublic",'solutionPrice',t."solutionPrice",'scheduledStart',t."scheduledStart" AT TIME ZONE 'UTC','scheduledEnd',t."scheduledEnd" AT TIME ZONE 'UTC') AS growth,
        jsonb_build_object(
          'pendingVerification',(SELECT count(*) FROM "TryoutRegistrationVerification" WHERE "tryoutId"=${id} AND status='PENDING_VERIFICATION'),
          'registrations',(SELECT count(*) FROM "TryoutRegistration" WHERE "tryoutId"=${id}),
          'winners',(SELECT count(*) FROM "TryoutPrizeClaim" WHERE "tryoutId"=${id}),
          'claimed',(SELECT count(*) FROM "TryoutPrizeClaim" WHERE "tryoutId"=${id} AND status<>'UNCLAIMED'),
          'transferred',(SELECT count(*) FROM "TryoutPrizeClaim" WHERE "tryoutId"=${id} AND status='TRANSFERRED'),
          'failed',(SELECT count(*) FROM "TryoutPrizeClaim" WHERE "tryoutId"=${id} AND status='TRANSFER_FAILED')) AS counts
      FROM "TryOut" t WHERE t.id=${id}`);
    if (!rows[0]) throw new NotFoundException('Tryout tidak ditemukan.');
    const { lifecycle, readiness, growth, counts } = rows[0];
    return { lifecycle, readiness, growth, counts, checklist: this.checklist(lifecycle, readiness, growth, counts) };
  }

  /** Operational checklist derived from existing state; no manual tick-boxes. */
  private checklist(lifecycle: any, readiness: any, growth: any, counts: any) {
    const item = (key: string, label: string, done: boolean, action?: string) => ({ key, label, done, action: done ? null : action ?? null });
    const prizeOn = Boolean(lifecycle.prize?.enabled);
    const examEnded = Boolean(readiness.examEnded);
    return [
      item('published', 'Tryout dipublikasikan', Boolean(lifecycle.published) && growth.isPublic !== false, 'Publikasikan tryout di katalog.'),
      item('campaign', 'Kampanye Instagram dipublikasikan', Boolean(lifecycle.campaignPublished), 'Isi URL kampanye lalu konfirmasi publikasi.'),
      item('registration', 'Pendaftaran dibuka', lifecycle.registrationState === 'OPEN' || Boolean(lifecycle.registrationOpenedAt), 'Buka pendaftaran setelah kampanye terkonfirmasi.'),
      item('verification', 'Verifikasi peserta', Number(counts.pendingVerification) === 0, `${counts.pendingVerification} pendaftaran menunggu verifikasi.`),
      item('exam', 'Ujian selesai', examEnded, 'Menunggu periode ujian berakhir.'),
      item('scoring', 'Skor IRT final', Boolean(readiness.scoringReady), 'Masih ada peserta yang sedang mengerjakan.'),
      item('leaderboard', 'Leaderboard final', Boolean(lifecycle.resultsPublished) || Boolean(readiness.leaderboardReady), 'Belum ada peserta yang menyelesaikan ujian.'),
      item('discussions', 'Pembahasan siap', Boolean(readiness.examEnded) && Boolean(growth.solutionPrice !== undefined), 'Menunggu periode ujian berakhir.'),
      item('results', 'Hasil dipublikasikan', Boolean(lifecycle.resultsPublished), readiness.prizeProblem ? String(readiness.prizeProblem) : 'Publikasikan hasil.'),
      ...(prizeOn ? [
        item('claims', 'Klaim hadiah', Number(counts.winners) > 0 && Number(counts.claimed) >= Number(counts.winners), `${Math.max(0, Number(counts.winners) - Number(counts.claimed))} pemenang belum klaim.`),
        item('transfers', 'Transfer hadiah selesai', Number(counts.winners) > 0 && Number(counts.transferred) >= Number(counts.winners), `${Math.max(0, Number(counts.winners) - Number(counts.transferred))} hadiah belum ditransfer.`),
      ] : []),
    ];
  }

  async update(userId: string, id: string, input: LifecycleUpdateDto) {
    const actor = await this.administrator(userId);
    return (await this.query<{ state: Prisma.JsonObject }>(Prisma.sql`
      SELECT lifecycle_update(${id},${actor.id},${JSON.stringify(input)}::jsonb) AS state`))[0].state;
  }
  async confirmCampaign(userId: string, id: string, confirmed: boolean) {
    const actor = await this.administrator(userId);
    return (await this.query<{ state: Prisma.JsonObject }>(Prisma.sql`
      SELECT lifecycle_confirm_campaign(${id},${actor.id},${confirmed}) AS state`))[0].state;
  }
  async openRegistration(userId: string, id: string) {
    const actor = await this.administrator(userId);
    return (await this.query<{ state: Prisma.JsonObject }>(Prisma.sql`SELECT lifecycle_open_registration(${id},${actor.id}) AS state`))[0].state;
  }
  async closeRegistration(userId: string, id: string) {
    const actor = await this.administrator(userId);
    return (await this.query<{ state: Prisma.JsonObject }>(Prisma.sql`SELECT lifecycle_close_registration(${id},${actor.id}) AS state`))[0].state;
  }
  async publishResults(userId: string, id: string, force: boolean) {
    const actor = await this.administrator(userId);
    return (await this.query<{ result: Prisma.JsonObject }>(Prisma.sql`SELECT lifecycle_publish_results(${id},${actor.id},${force}) AS result`))[0].result;
  }
  async audit(userId: string, id: string) {
    await this.administrator(userId);
    return this.query(Prisma.sql`SELECT id,"actorId",action,before,after,"createdAt" FROM "TryoutLifecycleAudit" WHERE "tryoutId"=${id} ORDER BY "createdAt" DESC LIMIT 100`);
  }
  async analytics(userId: string, id: string) {
    await this.administrator(userId);
    const rows = await this.query<{ lifecycle: Prisma.JsonObject; growth: Prisma.JsonObject }>(Prisma.sql`
      SELECT lifecycle_analytics(${id}) AS lifecycle, growth_analytics(${id}) AS growth`);
    return rows[0];
  }

  // --------------------------------------------------------------- prizes
  private prizeWhere(input: PrizeQuery) {
    return Prisma.sql`WHERE (${input.tryoutId ?? null}::text IS NULL OR c."tryoutId"=${input.tryoutId ?? null})
      AND (${input.status ?? null}::text IS NULL OR c.status=${input.status ?? null})
      AND (${input.provider ?? null}::text IS NULL OR c.provider=${input.provider ?? null})
      AND (${input.claimedFrom ?? null}::date IS NULL OR c."claimedAt">=(${input.claimedFrom ?? null}::date::timestamp AT TIME ZONE 'Asia/Jakarta'))
      AND (${input.claimedTo ?? null}::date IS NULL OR c."claimedAt"<((${input.claimedTo ?? null}::date+1)::timestamp AT TIME ZONE 'Asia/Jakarta'))
      AND (${input.deadlineFrom ?? null}::date IS NULL OR c."transferDeadline">=(${input.deadlineFrom ?? null}::date::timestamp AT TIME ZONE 'Asia/Jakarta'))
      AND (${input.deadlineTo ?? null}::date IS NULL OR c."transferDeadline"<((${input.deadlineTo ?? null}::date+1)::timestamp AT TIME ZONE 'Asia/Jakarta'))
      AND (${input.overdue === 'true'}::boolean = false OR (c.status='PENDING_TRANSFER' AND c."transferDeadline"<CURRENT_TIMESTAMP))`;
  }

  async prizeSummary(userId: string, tryoutId?: string) {
    await this.administrator(userId);
    const rows = await this.query<Record<string, number>>(Prisma.sql`
      SELECT count(*)::int AS "totalWinners",
        count(*) FILTER(WHERE status='UNCLAIMED')::int AS "unclaimed",
        count(*) FILTER(WHERE status='PENDING_TRANSFER')::int AS "pendingTransfers",
        count(*) FILTER(WHERE status='TRANSFERRED')::int AS "completedTransfers",
        count(*) FILTER(WHERE status='TRANSFER_FAILED')::int AS "failedTransfers",
        count(*) FILTER(WHERE status='PENDING_TRANSFER' AND "transferDeadline"<CURRENT_TIMESTAMP)::int AS "overdueTransfers",
        COALESCE(sum("prizeAmount"),0)::bigint AS "totalPrizeBudget",
        COALESCE(sum("transferredAmount") FILTER(WHERE status='TRANSFERRED'),0)::bigint AS "totalTransferred",
        COALESCE(sum("prizeAmount") FILTER(WHERE status<>'TRANSFERRED'),0)::bigint AS "outstandingAmount"
      FROM "TryoutPrizeClaim" c WHERE (${tryoutId ?? null}::text IS NULL OR c."tryoutId"=${tryoutId ?? null})`);
    // bigint sums arrive as BigInt/strings; normalize for JSON.
    return Object.fromEntries(Object.entries(rows[0]).map(([key, value]) => [key, Number(value)]));
  }

  async prizeList(userId: string, input: PrizeQuery) {
    await this.administrator(userId);
    const limit = input.limit ?? 50, offset = (input.page ?? 0) * limit;
    const where = this.prizeWhere(input);
    const total = await this.query<{ n: number }>(Prisma.sql`SELECT count(*)::int AS n FROM "TryoutPrizeClaim" c ${where}`);
    const items = await this.query(Prisma.sql`
      SELECT c.id,c."tryoutId",t.title AS "tryoutName",c."userId",u.name AS "participantName",u.email AS "participantEmail",c.rank,
        c."prizeAmount"::float8 AS "prizeAmount",c.status,c.provider,c."accountNumber",c."accountHolderName",c."claimedAt",c."transferDeadline",
        c."transferredAt",c."transferredAmount"::float8 AS "transferredAmount",c."transactionReference",c."receiptUrl",c."failureReason",
        c."correctionRequested",c.version,(c.status='PENDING_TRANSFER' AND c."transferDeadline"<CURRENT_TIMESTAMP) AS overdue
      FROM "TryoutPrizeClaim" c JOIN "TryOut" t ON t.id=c."tryoutId" JOIN "user" u ON u.id=c."userId" ${where}
      ORDER BY (c.status='PENDING_TRANSFER' AND c."transferDeadline"<CURRENT_TIMESTAMP) DESC,
        CASE c.status WHEN 'PENDING_TRANSFER' THEN 0 WHEN 'TRANSFER_FAILED' THEN 1 WHEN 'UNCLAIMED' THEN 2 ELSE 3 END,
        c."claimedAt" ASC NULLS LAST,t.title,c.rank LIMIT ${limit} OFFSET ${offset}`);
    return { items, total: total[0].n, page: input.page ?? 0, limit };
  }

  async prizeDetail(userId: string, claimId: string) {
    await this.administrator(userId);
    const claim = await this.query(Prisma.sql`
      SELECT c.*,c."prizeAmount"::float8 AS "prizeAmountNumber",t.title AS "tryoutName",u.name AS "participantName",u.email AS "participantEmail",
        (c.status='PENDING_TRANSFER' AND c."transferDeadline"<CURRENT_TIMESTAMP) AS overdue
      FROM "TryoutPrizeClaim" c JOIN "TryOut" t ON t.id=c."tryoutId" JOIN "user" u ON u.id=c."userId" WHERE c.id=${claimId}`);
    if (!claim[0]) throw new NotFoundException('Klaim hadiah tidak ditemukan.');
    const history = await this.query(Prisma.sql`SELECT id,action,"actorId",before,after,"createdAt" FROM "TryoutPrizeClaimHistory" WHERE "claimId"=${claimId} ORDER BY "createdAt",id`);
    return { claim: JSON.parse(JSON.stringify(claim[0], (_k, v) => (typeof v === 'bigint' ? Number(v) : v))), history };
  }

  async markTransferred(userId: string, claimId: string, input: MarkTransferredDto) {
    const actor = await this.administrator(userId);
    return (await this.query<{ claim: Prisma.JsonObject }>(Prisma.sql`
      SELECT prize_mark_transferred(${claimId},${actor.id},${JSON.stringify(input)}::jsonb) AS claim`))[0].claim;
  }
  async markFailed(userId: string, claimId: string, input: MarkFailedDto) {
    const actor = await this.administrator(userId);
    return (await this.query<{ claim: Prisma.JsonObject }>(Prisma.sql`
      SELECT prize_mark_failed(${claimId},${actor.id},${JSON.stringify(input)}::jsonb) AS claim`))[0].claim;
  }
  async requestCorrection(userId: string, claimId: string, input: VersionDto) {
    const actor = await this.administrator(userId);
    return (await this.query<{ claim: Prisma.JsonObject }>(Prisma.sql`
      SELECT prize_request_correction(${claimId},${actor.id},${JSON.stringify(input)}::jsonb) AS claim`))[0].claim;
  }

  // ------------------------------------------------------------- holidays
  async holidays(userId: string) {
    await this.administrator(userId);
    return this.query(Prisma.sql`SELECT to_char(date,'YYYY-MM-DD') AS date,name FROM "PublicHoliday" ORDER BY date`);
  }
  async addHoliday(userId: string, input: HolidayDto) {
    await this.administrator(userId);
    await this.query(Prisma.sql`INSERT INTO "PublicHoliday"(date,name) VALUES (${input.date}::date,${input.name.trim()})
      ON CONFLICT (date) DO UPDATE SET name=EXCLUDED.name RETURNING date`);
    return this.holidays(userId);
  }
  async removeHoliday(userId: string, date: string) {
    await this.administrator(userId);
    await this.query(Prisma.sql`DELETE FROM "PublicHoliday" WHERE date=${date}::date RETURNING date`);
    return this.holidays(userId);
  }
}
