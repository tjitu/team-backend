const {before,after,test}=require('node:test'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto'),path=require('node:path');
require('reflect-metadata');
const {PrismaClient}=require('@prisma/client');
const {createGrowthDatabase,fixture,submit,review,confirmed}=require(path.resolve('../jitu-backend/test/growth-fixture.cjs'));
const {removeTryoutRegistration,RegistrationRemovalService}=require('../dist/control-center/registration-removal.service');
const {RegistrationRemovalController}=require('../dist/control-center/registration-removal.controller');
const {SessionGuard}=require('../dist/auth/session.guard');
let db,pool,client;
before(async()=>{
 db=await createGrowthDatabase();pool=db.pool;client=new PrismaClient({datasources:{db:{url:db.url}}});
 await pool.query(`CREATE TABLE "UserAnswer"(id text PRIMARY KEY,tryout_attempt_id text REFERENCES "TryOutAttempt"(id),answer text);
  CREATE TABLE "TryOutSubtestScore"(id text PRIMARY KEY,tryout_attempt_id text REFERENCES "TryOutAttempt"(id),score integer);`);
});
after(async()=>{await client?.$disconnect();await db?.cleanup();});
const rows=async(sql,args=[])=> (await pool.query(sql,args)).rows;
const remove=(f,expected)=>removeTryoutRegistration(client,f.tryout,f.user,'team-admin',expected);
async function pending(){const f=await fixture(pool);f.verification=(await submit(pool,f)).verification;return f;}
async function attempt(f,status='FINISHED'){
 const id=randomUUID();
 await pool.query(`INSERT INTO "TryOutAttempt"(id,"userId",try_out_id,status,total_score,started_at,finished_at)
 VALUES($1,$2,$3,$4,650,NOW() AT TIME ZONE 'UTC',NOW() AT TIME ZONE 'UTC')`,[id,f.user,f.tryout,status]);
 await pool.query('INSERT INTO "UserAnswer" VALUES($1,$2,$3)',[randomUUID(),id,'private answer']);
 await pool.query('INSERT INTO "TryOutSubtestScore" VALUES($1,$2,650)',[randomUUID(),id]);return id;
}

test('session guard and fresh owner/admin authorization protect removal before accessing Main DB',async()=>{
 assert.ok(Reflect.getMetadata('__guards__',RegistrationRemovalController).includes(SessionGuard));
 for(const role of ['MEMBER','AFFILIATOR']){
  let touched=false,args;
  const s=new RegistrationRemovalService({getActiveMember:async(...a)=>{args=a;return{id:'member',role}}},{growthDatabase(){touched=true;}});
  await assert.rejects(s.remove('auth-user','to','student',{attemptId:'a'}),/administrator/i);
  assert.deepEqual(args,['auth-user',undefined,true]);assert.equal(touched,false);
 }
 for(const role of ['SYSTEM_OWNER','SYSTEM_ADMIN']){
  const f=await pending();
  const s=new RegistrationRemovalService({getActiveMember:async()=>({id:'fresh-actor',role})},{growthDatabase:()=>client});
  await s.remove('auth-user',f.tryout,f.user,{verificationId:f.verification.id,version:f.verification.version});
  assert.equal((await rows('SELECT "actorId" FROM "TryoutLifecycleAudit" WHERE "tryoutId"=$1',[f.tryout]))[0].actorId,'fresh-actor');
 }
});

test('pending/rejected submissions are removed, audit history remains, and the student can submit again',async()=>{
 for(const rejected of [false,true]){
  const f=await pending();
  if(rejected)await review(pool,f,f.verification.id,f.verification.version,'REJECT',{rejectionReasons:['Not followed']});
  const v=(await rows('SELECT id,version FROM "TryoutRegistrationVerification" WHERE "tryoutId"=$1',[f.tryout]))[0];
  await remove(f,{verificationId:v.id,version:v.version});
  assert.equal((await rows('SELECT count(*)::int n FROM "TryoutRegistrationVerification" WHERE "tryoutId"=$1',[f.tryout]))[0].n,0);
  assert.equal((await rows('SELECT count(*)::int n FROM "TryoutVerificationHistory" WHERE "tryoutId"=$1 AND "verificationId" IS NULL',[f.tryout]))[0].n>0,true);
  const state=await submit(pool,f,{...f.input,requestKey:randomUUID()});assert.equal(state.verification.status,'PENDING_VERIFICATION');
  assert.notEqual(state.verification.id,v.id);
 }
});

test('not-started, active and finished enrollment removal clears every attempt but preserves purchases, other users and other tryouts',async()=>{
 for(const status of ['NOT_STARTED','IN_PROGRESS','FINISHED']){
  const f=await pending();
  await review(pool,f,f.verification.id,f.verification.version,'APPROVE',{checklist:confirmed});
  const approvedId=(await rows('SELECT id FROM "TryOutAttempt" WHERE "userId"=$1',[f.user]))[0].id;
  await pool.query('UPDATE "TryOutAttempt" SET started_at=NOW() AT TIME ZONE $2-$3::interval WHERE id=$1',[approvedId,'UTC','1 day']);
  const target=await attempt(f,status);
  const other=await fixture(pool);const otherAttempt=await attempt(other);
  const shared=await attempt({...f,user:other.user});const elsewhere=await attempt({...other,user:f.user});
  await pool.query(`INSERT INTO "UnlockedSolution"(id,"userId","tryOutId") VALUES($1,$2,$3)`,[randomUUID(),f.user,f.tryout]);
  await pool.query(`INSERT INTO "TokenTransaction"(id,"userId",amount,type,"referenceId") VALUES($1,$2,-1,'PURCHASE_SOLUTION',$3)`,[randomUUID(),f.user,f.tryout]);
  const balance=(await rows('SELECT "tokenBalance" FROM "user" WHERE id=$1',[f.user]))[0].tokenBalance;
  assert.equal((await remove(f,{attemptId:target})).removed,true);
  assert.equal((await rows('SELECT count(*)::int n FROM "TryOutAttempt" WHERE "userId"=$1 AND try_out_id=$2',[f.user,f.tryout]))[0].n,0);
  assert.equal((await rows('SELECT count(*)::int n FROM "TryoutRegistration" WHERE "userId"=$1 AND "tryoutId"=$2',[f.user,f.tryout]))[0].n,0);
  assert.equal((await rows('SELECT count(*)::int n FROM "TryOutAttempt" WHERE id=ANY($1)',[[otherAttempt,shared,elsewhere]]))[0].n,3);
  assert.equal((await rows('SELECT count(*)::int n FROM "UnlockedSolution" WHERE "userId"=$1 AND "tryOutId"=$2',[f.user,f.tryout]))[0].n,1);
  assert.equal((await rows('SELECT count(*)::int n FROM "TokenTransaction" WHERE "userId"=$1',[f.user]))[0].n,1);
  assert.equal((await rows('SELECT "tokenBalance" FROM "user" WHERE id=$1',[f.user]))[0].tokenBalance,balance);
 }
});

test('stale targets, cross-tryout targets and repeat deletion cannot remove a newer registration',async()=>{
 const f=await pending(),other=await pending(),v=f.verification;
 for(const expected of [{},{attemptId:'missing'},{verificationId:other.verification.id,version:1},{verificationId:v.id,version:v.version+1}]){
  await assert.rejects(remove(f,expected),e=>e.getStatus()===409);
 }
 await remove(f,{verificationId:v.id,version:v.version});
 await assert.rejects(remove(f,{verificationId:v.id,version:v.version}),e=>e.getStatus()===404);
 const state=await submit(pool,f,{...f.input,requestKey:randomUUID()});
 await assert.rejects(remove(f,{verificationId:v.id,version:v.version}),e=>e.getStatus()===409);
 assert.equal((await rows('SELECT id FROM "TryoutRegistrationVerification" WHERE "tryoutId"=$1',[f.tryout]))[0].id,state.verification.id);
});

test('final rankings and prize records block removal without deleting student data',async()=>{
 for(const table of ['ranking','prize']){
  const f=await pending(),id=await attempt(f);
  if(table==='ranking')await pool.query(`INSERT INTO "TryoutFinalRanking"("tryoutId","userId",rank,score) VALUES($1,$2,1,650)`,[f.tryout,f.user]);
  else await pool.query(`INSERT INTO "TryoutPrizeClaim"("tryoutId","userId",rank,"prizeAmount") VALUES($1,$2,1,1000)`,[f.tryout,f.user]);
  await assert.rejects(remove(f,{attemptId:id}),/hasil final atau hadiah/);
  assert.equal((await rows('SELECT count(*)::int n FROM "TryOutAttempt" WHERE id=$1',[id]))[0].n,1);
  assert.equal((await rows('SELECT count(*)::int n FROM "TryoutLifecycleAudit" WHERE "tryoutId"=$1',[f.tryout]))[0].n,0);
 }
});

test('racing approval and removal cannot revive a successfully removed enrollment',async()=>{
 const f=await pending(),v=f.verification;
 const [removed,approved]=await Promise.allSettled([remove(f,{verificationId:v.id,version:v.version}),review(pool,f,v.id,v.version,'APPROVE',{checklist:confirmed})]);
 const count=(await rows('SELECT count(*)::int n FROM "TryOutAttempt" WHERE "userId"=$1 AND try_out_id=$2',[f.user,f.tryout]))[0].n;
 if(removed.status==='fulfilled'){assert.equal(count,0);assert.equal(approved.status,'rejected');}
 else {assert.equal(approved.status,'fulfilled');assert.equal(count,1);}
});


test('a failed child deletion rolls back enrollment, progress and the removal audit together',async()=>{
 const f=await pending(),id=await attempt(f);
 await pool.query(`UPDATE "UserAnswer" SET answer='fail-removal' WHERE tryout_attempt_id=$1`,[id]);
 await pool.query(`CREATE FUNCTION fail_removal_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF OLD.answer='fail-removal' THEN RAISE EXCEPTION 'simulated storage failure'; END IF; RETURN OLD; END $$;
  CREATE TRIGGER fail_removal BEFORE DELETE ON "UserAnswer" FOR EACH ROW EXECUTE FUNCTION fail_removal_test();`);
 try{
  await assert.rejects(remove(f,{attemptId:id}));
  assert.equal((await rows('SELECT count(*)::int n FROM "TryOutAttempt" WHERE id=$1',[id]))[0].n,1);
  assert.equal((await rows('SELECT count(*)::int n FROM "TryoutRegistrationVerification" WHERE "tryoutId"=$1',[f.tryout]))[0].n,1);
  assert.equal((await rows('SELECT count(*)::int n FROM "TryoutLifecycleAudit" WHERE "tryoutId"=$1',[f.tryout]))[0].n,0);
  assert.equal((await rows(`SELECT count(*)::int n FROM "TryoutRegistrationEvent" WHERE "tryoutId"=$1 AND type='REGISTRATION_REMOVED'`,[f.tryout]))[0].n,0);
 }finally{await pool.query('DROP TRIGGER fail_removal ON "UserAnswer"; DROP FUNCTION fail_removal_test()');}
});
