const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PrismaClient } = require('@prisma/client');
const { listTryoutCatalog } = require('../dist/control-center/tryout-catalog');

// Read-only synthetic relations exercise the actual catalog SQL without touching student records.
const fixture = `WITH
  "TryOut" AS (SELECT id, 1 AS code, id AS title, NULL::text AS description, 0 AS "solutionPrice",
    'SNBT' AS batch, NULL::timestamp AS "scheduledStart", NULL::timestamp AS "scheduledEnd",
    'NOT_STARTED' AS status, 'DRAFT' AS curation_status, false AS questions_released,
    NULL::timestamp AS questions_released_at, 60 AS break_seconds, NULL::text AS revision_notes,
    NULL::text AS reviewed_by, NULL::timestamp AS reviewed_at, false AS "isPublic",
    NULL::text AS "referralCode", NOW() AS "createdAt", '{}'::jsonb AS "growthConfig", 1 AS "growthVersion"
    FROM (VALUES ('first'),('second'),('empty')) t(id)),
  "user"(id,"isSandbox") AS (VALUES ('a',false),('b',false),('c',false),('sandbox',true)),
  "Subtest"(id,try_out_id,name,duration_minutes,target_question_count) AS (
    VALUES ('sub','first','Test',20,10)),
  "Question"(id,"tryoutId",subtest_id,status) AS (VALUES ('question','first','sub','READY')),
  "TryOutAttempt"(id,try_out_id,"userId",status,started_at) AS (VALUES
    ('old','first','a','IN_PROGRESS',timestamp '2026-01-01'),
    ('latest','first','a','FINISHED',timestamp '2026-01-02'),
    ('sandbox-attempt','first','sandbox','NOT_STARTED',timestamp '2026-01-02')),
  "TryoutRegistrationVerification"(id,"tryoutId","userId",status) AS (VALUES
    ('pending-a','first','a','PENDING_VERIFICATION'), ('pending-b','first','b','PENDING_VERIFICATION'),
    ('approved','first','c','APPROVED'), ('rejected','first','c','REJECTED'),
    ('sandbox-pending','first','sandbox','PENDING_VERIFICATION'),
    ('other','second','c','PENDING_VERIFICATION'))
`;

test('catalog separates pending verification from attempt counts and excludes sandbox users', async () => {
  const url = new URL(process.env.GROWTH_TEST_DATABASE_URL || 'postgresql://postgres@127.0.0.1:5432/postgres');
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname));
  const database = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  try {
    const rows = await database.$transaction(async tx => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
      return listTryoutCatalog(statement => tx.$queryRawUnsafe(fixture + statement.text.replace(/public\./g, ''), ...statement.values));
    });
    const first = rows.find(row => row.id === 'first');
    assert.equal(first.pendingVerificationCount, 2);
    assert.equal(first.registrantCount, 1);
    assert.equal(first.finishedCount, 1);
    assert.equal(first.inProgressCount, 0);
    assert.equal(first.questionCount, 1);
    assert.equal(rows.find(row => row.id === 'second').pendingVerificationCount, 1);
    assert.equal(rows.find(row => row.id === 'empty').pendingVerificationCount, 0);
  } finally { await database.$disconnect(); }
});
