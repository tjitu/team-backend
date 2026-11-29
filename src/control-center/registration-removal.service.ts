import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { TeamAccessService } from '../team-access/team-access.service';
import { JituPostgresManagementDataSource } from './jitu-management.data-source';
import { RegistrationRemovalQuery } from './registration-removal.dto';

interface Attempt { id: string; status: string }
interface Verification { id: string; status: string; version: number }

/** Removes current enrollment while retaining purchased entitlements and the audit trail. */
export async function removeTryoutRegistration(
  database: PrismaClient, tryoutId: string, userId: string, actorId: string, expected: RegistrationRemovalQuery,
) {
  if (!expected.attemptId && !(expected.verificationId && expected.version)) {
    throw new ConflictException('Muat ulang peserta lalu pilih pendaftaran yang akan dihapus.');
  }
  return database.$transaction(async tx => {
    // Match registration/review/coin locking so a concurrent approval cannot restore a removed attempt.
    await tx.$queryRaw(Prisma.sql`SELECT id FROM public."user" WHERE id=${userId} FOR UPDATE`);
    await tx.$queryRaw(Prisma.sql`
      SELECT "tryoutId" FROM public."TryoutLifecycle" WHERE "tryoutId"=${tryoutId} FOR UPDATE`);
    const tryouts = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT id FROM public."TryOut" WHERE id=${tryoutId} FOR SHARE`);
    if (!tryouts[0]) throw new NotFoundException('Tryout tidak ditemukan.');
    const verification = (await tx.$queryRaw<Verification[]>(Prisma.sql`
      SELECT id,status,version FROM public."TryoutRegistrationVerification"
      WHERE "tryoutId"=${tryoutId} AND "userId"=${userId} FOR UPDATE`))[0];
    const attempts = await tx.$queryRaw<Attempt[]>(Prisma.sql`
      SELECT id,status FROM public."TryOutAttempt" WHERE try_out_id=${tryoutId} AND "userId"=${userId}
      ORDER BY started_at DESC,id DESC FOR UPDATE`);
    if (!verification && !attempts.length) throw new NotFoundException('Pendaftaran sudah tidak ditemukan. Muat ulang daftar peserta.');
    if ((expected.attemptId && attempts[0]?.id !== expected.attemptId) ||
      (expected.verificationId && (verification?.id !== expected.verificationId || verification.version !== expected.version))) {
      throw new ConflictException('Pendaftaran telah berubah. Muat ulang daftar lalu konfirmasi kembali.');
    }
    const [protectedResult] = await tx.$queryRaw<Array<{ protected: boolean }>>(Prisma.sql`
      SELECT EXISTS(SELECT 1 FROM public."TryoutFinalRanking" WHERE "tryoutId"=${tryoutId} AND "userId"=${userId})
        OR EXISTS(SELECT 1 FROM public."TryoutPrizeClaim" WHERE "tryoutId"=${tryoutId} AND "userId"=${userId}) AS protected`);
    if (protectedResult.protected) throw new ConflictException('Pendaftaran sudah terkait hasil final atau hadiah dan tidak dapat dihapus.');

    const registration = (await tx.$queryRaw<Array<{ method: string }>>(Prisma.sql`
      SELECT method FROM public."TryoutRegistration" WHERE "tryoutId"=${tryoutId} AND "userId"=${userId}`))[0];
    const snapshot = JSON.stringify({ userId, verification: verification ?? null, attempts, registration: registration ?? null });
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO public."TryoutLifecycleAudit"("tryoutId","actorId",action,before,after)
      VALUES(${tryoutId},${actorId},'REGISTRATION_REMOVED',${snapshot}::jsonb,jsonb_build_object('userId',${userId}::text))`);
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO public."TryoutRegistrationEvent"("tryoutId","userId",type,method,detail)
      VALUES(${tryoutId},${userId},'REGISTRATION_REMOVED',${registration?.method ?? null},jsonb_build_object('actorId',${actorId}::text))`);
    // Keep previous independent verification decisions even after its live submission is removed.
    if (verification) await tx.$executeRaw(Prisma.sql`
      UPDATE public."TryoutVerificationHistory" SET "verificationId"=NULL
      WHERE "tryoutId"=${tryoutId} AND "verificationId"=${verification.id}`);
    await tx.$executeRaw(Prisma.sql`DELETE FROM public."UserAnswer" WHERE tryout_attempt_id IN
      (SELECT id FROM public."TryOutAttempt" WHERE try_out_id=${tryoutId} AND "userId"=${userId})`);
    await tx.$executeRaw(Prisma.sql`DELETE FROM public."TryOutSubtestScore" WHERE tryout_attempt_id IN
      (SELECT id FROM public."TryOutAttempt" WHERE try_out_id=${tryoutId} AND "userId"=${userId})`);
    await tx.$executeRaw(Prisma.sql`DELETE FROM public."TryOutAttempt" WHERE try_out_id=${tryoutId} AND "userId"=${userId}`);
    await tx.$executeRaw(Prisma.sql`DELETE FROM public."TryoutRegistrationVerification" WHERE "tryoutId"=${tryoutId} AND "userId"=${userId}`);
    await tx.$executeRaw(Prisma.sql`DELETE FROM public."TryoutRegistration" WHERE "tryoutId"=${tryoutId} AND "userId"=${userId}`);
    return { userId, tryoutId, removed: true, message: 'Pendaftaran berhasil dihapus.' };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10_000, timeout: 15_000 }).catch((error: unknown) => {
    const conflict = error as { code?: string; meta?: { code?: string } };
    if (conflict.code === 'P2034' || ['40001', '40P01'].includes(conflict.meta?.code ?? '')) {
      throw new ConflictException('Pendaftaran sedang diperbarui. Muat ulang daftar lalu coba lagi.');
    }
    throw error;
  });
}

@Injectable()
export class RegistrationRemovalService {
  constructor(private readonly access: TeamAccessService, private readonly management: JituPostgresManagementDataSource) {}

  async remove(actorUserId: string, tryoutId: string, userId: string, expected: RegistrationRemovalQuery) {
    const actor = await this.access.getActiveMember(actorUserId, undefined, true);
    if (!['SYSTEM_OWNER', 'SYSTEM_ADMIN'].includes(actor.role)) throw new ForbiddenException('System administrator access is required.');
    return removeTryoutRegistration(this.management.growthDatabase(), tryoutId, userId, actor.id, expected);
  }
}
