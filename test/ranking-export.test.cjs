const { test } = require('node:test');
const assert = require('node:assert/strict');
require('reflect-metadata');
const { unzipSync, strFromU8 } = require('fflate');
const { RankingExportService } = require('../dist/control-center/ranking-export/ranking-export.service');
const { RankingExportController } = require('../dist/control-center/ranking-export/ranking-export.controller');
const { buildRankingArchive } = require('../dist/control-center/ranking-export/ranking-archive');
const { loadProfilePhoto, isAllowedPhotoUrl } = require('../dist/control-center/ranking-export/profile-photo');
const { SessionGuard } = require('../dist/auth/session.guard');
const participant = (rank = 1) => ({ rank, score: 789.6, name: 'Nadia', school: 'SMA 1', target: null, image: null });
function harness(role = 'SYSTEM_ADMIN', snapshot = { title: 'Tryout / SNBT', highlightCount: 5, available: true, participants: [participant()] }) {
  const calls = [], checks = [];
  const service = new RankingExportService({ getActiveMember: async (...args) => { checks.push(args); return { role }; } },
    { growthDatabase: () => ({ $queryRaw: async sql => { calls.push(sql); return snapshot ? [snapshot] : []; } }) });
  return { service, calls, checks };
}

test('ZIP route requires a session and fresh administrator membership before reading data', async () => {
  assert.ok(Reflect.getMetadata('__guards__', RankingExportController).includes(SessionGuard));
  assert.equal(Reflect.getMetadata('path', RankingExportController.prototype.download), ':id/top-ranking/export');
  for (const role of ['MEMBER', 'AFFILIATOR']) {
    const h = harness(role);
    await assert.rejects(h.service.download('caller', 'tryout'), e => e.getStatus() === 403);
    assert.equal(h.calls.length, 0);
    assert.deepEqual(h.checks, [['caller', undefined, true]]);
  }
});

test('missing tryout, disabled highlight, unreleased results and empty ranking return useful errors', async () => {
  for (const [snapshot, status, message] of [
    [null, 404, /tidak ditemukan/],
    [{ highlightCount: 0 }, 400, /nonaktif/],
    [{ highlightCount: 5, available: false }, 400, /dirilis/],
    [{ highlightCount: 10, available: true, participants: [] }, 400, /Belum ada peserta/],
  ]) await assert.rejects(harness('SYSTEM_OWNER', snapshot).service.download('caller', 'tryout'), e => e.getStatus() === status && message.test(e.message));
});

test('saved top 5/10/100 exports use canonical ranking, a consistent read and parameterized tryout ID', async () => {
  for (const count of [5, 10, 100]) {
    const h = harness('SYSTEM_OWNER', { title: 'SNBT', highlightCount: count, available: true,
      participants: Array.from({ length: count }, (_, i) => participant(i + 1)) });
    const result = await h.service.download('caller', "tryout'input");
    const data = JSON.parse(strFromU8(unzipSync(result.archive)['ranking.json']));
    assert.equal(data.participants.length, count);
    assert.equal(data.highlightCount, count);
    assert.equal(result.filename, `top-${count}-SNBT.zip`);
    assert.equal(h.calls.length, 1);
    assert.deepEqual(h.calls[0].values, ["tryout'input"]);
    const sql = h.calls[0].strings.join('?');
    assert.match(sql, /lifecycle_ranking\(t.id\)/);
    assert.match(sql, /r.rank <= .*leaderboardHighlightCount/);
    assert.match(sql, /lifecycle_results_available\(t.id\)/);
    assert.doesNotMatch(sql, /email|phoneNumber|TryoutPrizeClaim/);
  }
});

test('archive contains matching photo files, readable targets, rounded scores and formula-safe UTF-8 CSV', async () => {
  const photo = Buffer.from('sample-image-bytes');
  const archive = await buildRankingArchive('SNBT', 5, [
    { ...participant(), name: '=FORMULA,"../Nadia', target: JSON.stringify({ pilihan1: { university: 'UI', jurusan: 'Kedokteran' } }),
      image: `data:image/png;base64,${photo.toString('base64')}` },
    { ...participant(2), name: 'Nadia', school: null, image: null },
  ]);
  const files = unzipSync(archive);
  const data = JSON.parse(strFromU8(files['ranking.json']));
  assert.equal(data.participants.length, 2, 'fewer than configured entrants remain a valid ZIP');
  assert.equal(data.participants[0].score, 790);
  assert.equal(data.participants[0].target, '1. UI - Kedokteran');
  assert.deepEqual(Buffer.from(files[data.participants[0].photo]), photo);
  assert.equal(data.participants[1].photo, '');
  assert.match(data.participants[1].photoStatus, /belum diisi/);
  assert.equal(data.participants[1].school, '');
  assert.ok(Object.keys(files).every(name => !name.includes('..')));
  const csv = strFromU8(files['ranking.csv']);
  assert.deepEqual(Array.from(files['ranking.csv'].slice(0, 3)), [0xEF, 0xBB, 0xBF]);
  assert.ok(csv.includes('"\'=FORMULA,""../Nadia"'));
  assert.ok(Object.keys(files).some(name => name.startsWith('peserta/01-')));
});

test('photo URL validation rejects private hosts, forged domains and credentials', () => {
  for (const url of ['http://127.0.0.1/a', 'https://localhost/a', 'https://169.254.169.254/',
    'https://res.cloudinary.com.evil.test/a', 'https://res.cloudinary.com:8443/a',
    'https://user:pass@res.cloudinary.com/a', 'https://project.supabase.co/rest/v1/user']) assert.equal(isAllowedPhotoUrl(url), false);
  for (const url of ['https://res.cloudinary.com/demo/a', 'https://lh3.googleusercontent.com/a',
    'https://api.dicebear.com/9.x/lorelei/svg', 'https://project.supabase.co/storage/v1/object/public/avatars/a']) assert.equal(isAllowedPhotoUrl(url), true);
});

test('photo retrieval checks redirects, rejects oversized/invalid responses, and preserves partial exports', async t => {
  const calls = [];
  t.mock.method(global, 'fetch', async (url, options) => {
    calls.push({ url, options });
    if (url.includes('/redirect')) return new Response(null, { status: 302, headers: { location: 'https://127.0.0.1/private' } });
    if (url.includes('/big')) return new Response('x', { headers: { 'content-type': 'image/jpeg', 'content-length': String(4 * 1024 * 1024) } });
    if (url.includes('/html')) return new Response('<html/>', { headers: { 'content-type': 'text/html' } });
    if (url.includes('/failure')) throw new Error('network');
    return new Response(Buffer.from('photo'), { headers: { 'content-type': 'image/jpeg' } });
  });
  const signal = AbortSignal.timeout(1000);
  assert.match((await loadProfilePhoto('https://res.cloudinary.com/redirect', signal)).status, /di luar/);
  assert.equal(calls.length, 1, 'redirect must not reach internal resources');
  assert.match((await loadProfilePhoto('https://res.cloudinary.com/big', signal)).status, /3 MB/);
  assert.match((await loadProfilePhoto('https://res.cloudinary.com/html', signal)).status, /tidak didukung/);
  const files = unzipSync(await buildRankingArchive('SNBT', 5, [
    { ...participant(), image: 'https://res.cloudinary.com/photo' },
    { ...participant(2), image: 'https://res.cloudinary.com/failure' },
  ]));
  const { participants } = JSON.parse(strFromU8(files['ranking.json']));
  assert.ok(files[participants[0].photo]);
  assert.equal(participants[1].photo, '');
  assert.match(participants[1].photoStatus, /gagal/);
  assert.ok(calls.every(call => call.options.redirect === 'manual' && !call.options.headers));
});

test('controller delivers a private ZIP attachment', async () => {
  const headers = {};
  const controller = new RankingExportController({ download: async (userId, id) => {
    assert.equal(userId, 'caller'); assert.equal(id, 'tryout');
    return { archive: Buffer.from('zip'), filename: 'top-5-SNBT.zip' };
  } });
  const response = await controller.download({ user: { id: 'caller' }, res: { setHeader: (k, v) => { headers[k] = v; } } }, 'tryout');
  assert.equal(headers['Cache-Control'], 'private, no-store');
  assert.equal(response.getHeaders().type, 'application/zip');
  assert.equal(response.getHeaders().disposition, 'attachment; filename="top-5-SNBT.zip"');
  assert.equal(response.getHeaders().length, undefined);
  const chunks = [];
  for await (const chunk of response.getStream()) chunks.push(chunk);
  assert.equal(Buffer.concat(chunks).toString(), 'zip');
});
