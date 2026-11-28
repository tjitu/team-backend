import { Prisma } from '@prisma/client';

interface TryoutCatalogRow extends Record<string, unknown> {
  curationStatus: string;
  isPublic: boolean;
  scheduledStart: Date | null;
  pendingVerificationCount: number;
}

export function listTryoutCatalog(query: (statement: Prisma.Sql) => Promise<TryoutCatalogRow[]>) {
  return query(Prisma.sql`
      SELECT
        t."id", t."code", t."title", t."description", t."solutionPrice", t."batch"::text AS "batch",
        t."scheduledStart", t."scheduledEnd", t."status"::text AS "status",
        COALESCE(t."curation_status", 'DRAFT') AS "curationStatus",
        (
          COALESCE(t."questions_released", false)
          AND COALESCE(qc."questionCount", 0) > 0
          AND COALESCE(qc."readyQuestionCount", 0) >= COALESCE(qc."questionCount", 0)
        ) AS "questionsReleased",
        t."questions_released_at" AS "questionsReleasedAt",
        COALESCE(t."break_seconds", 60)::int AS "breakSeconds",
        t."revision_notes" AS "revisionNotes",
        t."reviewed_by" AS "reviewedBy",
        t."reviewed_at" AS "reviewedAt",
        t."isPublic", t."referralCode", t."createdAt",t."growthConfig",t."growthVersion",
        COALESCE(qc."questionCount", 0)::int AS "questionCount",
        COALESCE(qc."readyQuestionCount", 0)::int AS "readyQuestionCount",
        COALESCE(sd."totalDurationMinutes", 195)::int AS "totalDurationMinutes",
        COALESCE(sd."totalTargetQuestions", 160)::int AS "totalTargetQuestions",
        COALESCE(ps."registrantCount", 0)::int AS "registrantCount",
        COALESCE(vs."pendingVerificationCount", 0)::int AS "pendingVerificationCount",
        COALESCE(ps."notStartedCount", 0)::int AS "notStartedCount",
        COALESCE(ps."inProgressCount", 0)::int AS "inProgressCount",
        COALESCE(ps."finishedCount", 0)::int AS "finishedCount"
      FROM public."TryOut" t
      LEFT JOIN (
        SELECT
          COALESCE(q."tryoutId", sub."try_out_id") AS "tid",
          COUNT(DISTINCT q."id")::int AS "questionCount",
          COUNT(DISTINCT CASE WHEN COALESCE(q."status", 'DRAFT') = 'READY' THEN q."id" END)::int AS "readyQuestionCount"
        FROM public."Question" q
        LEFT JOIN public."Subtest" sub ON sub."id" = q."subtest_id"
        WHERE COALESCE(q."tryoutId", sub."try_out_id") IS NOT NULL
        GROUP BY 1
      ) qc ON qc."tid" = t."id"
      LEFT JOIN (
        SELECT
          dedup."try_out_id" AS "tid",
          SUM(dedup."duration_minutes")::int AS "totalDurationMinutes",
          SUM(dedup."target_question_count")::int AS "totalTargetQuestions"
        FROM (
          SELECT DISTINCT ON ("try_out_id", "name")
            "try_out_id",
            "name",
            "duration_minutes",
            COALESCE("target_question_count", 20) AS "target_question_count"
          FROM public."Subtest"
          ORDER BY "try_out_id", "name", "id" ASC
        ) dedup
        GROUP BY dedup."try_out_id"
      ) sd ON sd."tid" = t."id"
      LEFT JOIN (
        SELECT
          latest."try_out_id" AS "tid",
          COUNT(*)::int AS "registrantCount",
          COUNT(*) FILTER (WHERE latest."status"::text = 'NOT_STARTED')::int AS "notStartedCount",
          COUNT(*) FILTER (WHERE latest."status"::text = 'IN_PROGRESS')::int AS "inProgressCount",
          COUNT(*) FILTER (WHERE latest."status"::text = 'FINISHED')::int AS "finishedCount"
        FROM (
          SELECT DISTINCT ON (att."try_out_id", att."userId")
            att."try_out_id",
            att."userId",
            att."status"
          FROM public."TryOutAttempt" att
          JOIN public."user" u ON u."id" = att."userId"
          WHERE COALESCE(u."isSandbox", false) = false
          ORDER BY att."try_out_id", att."userId", att."started_at" DESC NULLS LAST, att."id" DESC
        ) latest
        GROUP BY latest."try_out_id"
      ) ps ON ps."tid" = t."id"
      LEFT JOIN (
        SELECT v."tryoutId", COUNT(*)::int AS "pendingVerificationCount"
        FROM public."TryoutRegistrationVerification" v
        JOIN public."user" u ON u.id = v."userId"
        WHERE v.status = 'PENDING_VERIFICATION' AND COALESCE(u."isSandbox", false) = false
        GROUP BY v."tryoutId"
      ) vs ON vs."tryoutId" = t.id
      ORDER BY t."createdAt" DESC
      LIMIT 200
    `);
}
