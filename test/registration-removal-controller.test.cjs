require('reflect-metadata');
const {before,after,test}=require('node:test'),assert=require('node:assert/strict');
const {Module,ValidationPipe}=require('@nestjs/common');const {NestFactory}=require('@nestjs/core');
const {RegistrationRemovalController}=require('../dist/control-center/registration-removal.controller');
const {RegistrationRemovalService}=require('../dist/control-center/registration-removal.service');
const {SessionGuard}=require('../dist/auth/session.guard'),{AUTH_PROVIDER}=require('../dist/auth/auth-provider');
let app,url;const calls=[];
before(async()=>{
 class TestModule{}
 Module({controllers:[RegistrationRemovalController],providers:[{provide:RegistrationRemovalService,useValue:{remove:async(...args)=>{calls.push(args);return{removed:true};}}},SessionGuard,{provide:AUTH_PROVIDER,useValue:{getUser:async()=>({id:'authenticated-admin'})}}]})(TestModule);
 app=await NestFactory.create(TestModule,{logger:false,abortOnError:false});app.useGlobalPipes(new ValidationPipe({transform:true,whitelist:true,forbidNonWhitelisted:true}));
 await app.listen(0,'127.0.0.1');url=await app.getUrl();
});
after(async()=>{await app?.close();});
const request=(query,auth=true)=>fetch(`${url}/team/control-center/tryouts/tryout/participants/student/registration${query}`,{method:'DELETE',headers:auth?{Authorization:'Bearer test-session'}:{}});
test('DELETE forwards the authenticated actor, selected student and numeric verification revision',async()=>{
 const res=await request('?verificationId=v1&version=3');assert.equal(res.status,200);
 const [actor,tryout,student,revision]=calls.at(-1);assert.deepEqual([actor,tryout,student],['authenticated-admin','tryout','student']);assert.equal(revision.version,3);assert.equal(revision.verificationId,'v1');
});
test('DELETE rejects unauthenticated requests, forged actors and invalid revisions before mutation',async()=>{
 const count=calls.length;assert.equal((await request('?attemptId=a',false)).status,401);
 for(const q of ['?verificationId=v&version=0','?verificationId=v&version=text','?attemptId=a&actorId=forged'])assert.equal((await request(q)).status,400);
 assert.equal(calls.length,count);
});
