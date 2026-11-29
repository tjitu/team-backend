const {test}=require('node:test');
const assert=require('node:assert/strict');
require('reflect-metadata');
const {plainToInstance}=require('class-transformer');
const {validate}=require('class-validator');
const {LifecycleAdminService}=require('../dist/control-center/lifecycle/lifecycle-admin.service');
const {LifecycleAdminController}=require('../dist/control-center/lifecycle/lifecycle-admin.controller');
const {LifecycleUpdateDto,MarkFailedDto,MarkTransferredDto,PrizeQuery}=require('../dist/control-center/lifecycle/lifecycle.dto');
const {SessionGuard}=require('../dist/auth/session.guard');

function harness(role='SYSTEM_ADMIN',responder=()=>[{state:{}}]){
 const calls=[];let fresh;
 const access={getActiveMember:async(...args)=>{fresh=args;return{id:'member-1',role,isActive:true};}};
 const management={growthDatabase:()=>({$queryRaw:async(sql)=>{calls.push(sql);return responder(sql);}})};
 return {service:new LifecycleAdminService(access,management),calls,fresh:()=>fresh};
}
const text=(sql)=>sql.strings.join('?');

test('every lifecycle and prize route requires the authenticated session guard',()=>{
 assert.ok(Reflect.getMetadata('__guards__',LifecycleAdminController).includes(SessionGuard));
});

test('Members and Affiliators cannot read or change lifecycle, publish results, or touch payouts',async()=>{
 for(const role of ['MEMBER','AFFILIATOR']){
  const {service,calls}=harness(role);
  const attempts=[
   ()=>service.get('u','t'),()=>service.update('u','t',{version:1}),()=>service.confirmCampaign('u','t',true),
   ()=>service.openRegistration('u','t'),()=>service.closeRegistration('u','t'),()=>service.publishResults('u','t',false),
   ()=>service.prizeSummary('u'),()=>service.prizeList('u',{}),()=>service.prizeDetail('u','c'),
   ()=>service.markTransferred('u','c',{version:1}),()=>service.markFailed('u','c',{version:1,reason:'x'}),()=>service.requestCorrection('u','c',{version:1}),
   ()=>service.holidays('u'),()=>service.addHoliday('u',{date:'2026-12-25',name:'Natal'}),()=>service.removeHoliday('u','2026-12-25'),
   ()=>service.analytics('u','t'),()=>service.audit('u','t'),
  ];
  for(const attempt of attempts) await assert.rejects(attempt(),/administrator/);
  assert.equal(calls.length,0,'no database statement may run for an unauthorized caller');
 }
});

test('administrators act under their own Team identity (forged actor ids are ignored) with a fresh membership check',async()=>{
 const {service,calls,fresh}=harness('SYSTEM_OWNER',()=>[{claim:{status:'TRANSFERRED'}}]);
 await service.markTransferred('caller','claim-1',{version:2,amount:1000,actorId:'forged'});
 assert.deepEqual(fresh(),['caller',undefined,true]);
 const sql=calls[0];assert.match(text(sql),/prize_mark_transferred/);
 assert.equal(sql.values[0],'claim-1');assert.equal(sql.values[1],'member-1');
 // The SQL function derives the actor from the authenticated member (p_actor); payload keys are never trusted for identity.
});

test('database business-rule errors are surfaced with their GROWTH code and HTTP status',async()=>{
 const {Prisma}=require('@prisma/client');
 const error=new Prisma.PrismaClientKnownRequestError('x',{code:'P2010',clientVersion:'6',meta:{message:'GROWTH_CONFLICT: Klaim sudah diproses atau berubah.'}});
 const {service}=harness('SYSTEM_ADMIN',()=>{throw error;});
 await assert.rejects(service.markFailed('u','c',{version:1,reason:'nope'}),(e)=>e.getStatus()===409&&e.getResponse().code==='GROWTH_CONFLICT');
});

test('prize summary normalizes bigint money fields for JSON',async()=>{
 const {service}=harness('SYSTEM_ADMIN',()=>[{totalWinners:10,totalPrizeBudget:1000000n,totalTransferred:250000n,outstandingAmount:750000n}]);
 const summary=await service.prizeSummary('u');
 assert.deepEqual(summary,{totalWinners:10,totalPrizeBudget:1000000,totalTransferred:250000,outstandingAmount:750000});
 JSON.stringify(summary);
});

test('default prize ordering surfaces overdue transfers and oldest pending claims first',async()=>{
 const {service,calls}=harness('SYSTEM_ADMIN',()=>[{n:0}]);
 await service.prizeList('u',{status:'PENDING_TRANSFER',overdue:'true',limit:20,page:1});
 const list=text(calls[1]);
 assert.match(list,/ORDER BY \(c\.status='PENDING_TRANSFER' AND c\."transferDeadline"<CURRENT_TIMESTAMP\) DESC/);
 assert.match(list,/c\."claimedAt" ASC NULLS LAST/);
 assert.ok(calls[1].values.includes(20)&&calls[1].values.includes(20)); // limit and offset (page 1 * 20)
});

test('operational checklist is derived from state without manual steps',async()=>{
 const state={lifecycle:{published:true,campaignPublished:true,registrationState:'OPEN',registrationOpenedAt:'x',resultsPublished:false,prize:{enabled:true}},
  readiness:{examEnded:true,scoringReady:true,leaderboardReady:true,prizeProblem:null},growth:{isPublic:true,solutionPrice:100},
  counts:{pendingVerification:2,winners:0,claimed:0,transferred:0}};
 const {service}=harness('SYSTEM_ADMIN',()=>[state]);
 const {checklist}=await service.get('u','t');
 const done=Object.fromEntries(checklist.map(item=>[item.key,item.done]));
 assert.deepEqual(done,{published:true,campaign:true,registration:true,verification:false,exam:true,scoring:true,leaderboard:true,discussions:true,results:false,claims:false,transfers:false});
 assert.match(checklist.find(item=>item.key==='verification').action,/2 pendaftaran/);
});

test('input DTOs reject unsafe values before reaching the database',async()=>{
 const errors=async(Type,value)=>(await validate(plainToInstance(Type,value))).map(e=>e.property);
 assert.deepEqual(await errors(MarkFailedDto,{version:1,reason:'x'.repeat(501)}),['reason']);
 assert.deepEqual(await errors(MarkFailedDto,{version:0,reason:'ok'}),['version']);
 assert.ok((await errors(MarkTransferredDto,{version:1,amount:-5})).includes('amount'));
 assert.ok((await errors(LifecycleUpdateDto,{version:1,prizeTiers:[{rank:1,amount:0}]})).includes('prizeTiers'));
 assert.ok((await errors(LifecycleUpdateDto,{version:1,prizeWinnerCount:101})).includes('prizeWinnerCount'));
 assert.ok((await errors(PrizeQuery,{status:'PAID'})).includes('status'));
 assert.ok((await errors(PrizeQuery,{provider:'PAYPAL'})).includes('provider'));
 assert.deepEqual(await errors(LifecycleUpdateDto,{version:1,registrationOpensAt:null,communityUrl:null}),[]);
});


test('highlight settings accept integers 0-100 and keep administrator identity and revision checks',async()=>{
 for(const count of [0,5,10,100])assert.deepEqual(await validate(plainToInstance(LifecycleUpdateDto,{version:1,leaderboardHighlightCount:count})),[]);
 for(const count of [-1,101,1.5,'5'])assert.ok((await validate(plainToInstance(LifecycleUpdateDto,{version:1,leaderboardHighlightCount:count}))).some(e=>e.property==='leaderboardHighlightCount'));
 const {service,calls,fresh}=harness('SYSTEM_ADMIN',()=>[{state:{leaderboardHighlightCount:5}}]);
 const result=await service.update('caller','tryout',{version:7,leaderboardHighlightCount:5});
 assert.equal(result.leaderboardHighlightCount,5);assert.deepEqual(fresh(),['caller',undefined,true]);
 const payload=calls[0].values.find(v=>typeof v==='string'&&v.startsWith('{'));assert.deepEqual(JSON.parse(payload),{version:7,leaderboardHighlightCount:5});
});
