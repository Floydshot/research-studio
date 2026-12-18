import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {queueStockResearch,handleStockResearch,retryStockResearch,dispatchStockResearch} from '../server/stock-research.mjs';

import {handleStockRequests} from '../server/stock-requests.mjs';
const database=new DatabaseSync(':memory:');
database.exec('CREATE TABLE stock_requests (id TEXT PRIMARY KEY,project TEXT,name TEXT,ticker TEXT,normalized_name TEXT,created_at INTEGER,duplicate_of TEXT)');
const db={
  prepare(sql){
    const statement=database.prepare(sql);
    function bound(values){return {
      async run(){return {meta:statement.run(...values)};},
      async first(){return statement.get(...values);},
      async all(){return {results:statement.all(...values)};},
      bind(...next){return bound(next);}
    };}
    return bound([]);
  },
  async batch(statements){return await Promise.all(statements.map(statement=>statement.run()));}
};
const id='d91c87bf-4aed-449b-b6be-1f91cd6e4b7f', openId='3fa84f2f-5e21-450d-864c-e685e8cd3cce';
const insert=database.prepare('INSERT INTO stock_requests VALUES(?,?,?,?,?, ?,NULL)');
insert.run(id,'ts','Synthetic test name','TEST','synthetic test name',1);
insert.run(openId,'open','Public submission','TEST','public submission',2);
assert.equal(await queueStockResearch(db,id,0),true);
assert.equal(await queueStockResearch(db,id,0),false);
assert.equal(await queueStockResearch(db,openId,0),false);
const algo={name:'RSASSA-PKCS1-v1_5',hash:'SHA-256',modulusLength:2048,publicExponent:new Uint8Array([1,0,1])};
const {publicKey,privateKey}=await crypto.subtle.generateKey(algo,true,['sign','verify']);
const jwk={...await crypto.subtle.exportKey('jwk',publicKey),kid:'test-key'};
const mails=[];
const env={DB:db,GITHUB_REFRESH_TOKEN:'test-token-not-a-real-secret',STOCK_REQUEST_FROM:'sender@example.test',STOCK_REQUEST_TO:'recipient@example.test',STOCK_REQUEST_EMAIL:{async send(mail){mails.push(mail);}}};
let dispatches=0;
globalThis.fetch=async (url,options)=>{
  assert.equal(options.redirect,'manual');
  if(url.endsWith('/.well-known/jwks')) return Response.json({keys:[jwk]});
  assert.match(url,/\/repos\/Floydshot\/research-studio\/actions\/workflows\/daily_update.yml\/dispatches$/);
  assert.deepEqual(JSON.parse(options.body),{ref:'main',inputs:{stock_research:true}});
  dispatches++;
  return new Response(null,{status:204});
};
const slot=Date.now();
await Promise.all([
  retryStockResearch({scheduledTime:slot},env,slot),
  dispatchStockResearch(env,slot),
  retryStockResearch({scheduledTime:slot},env,slot)
]);
assert.equal(dispatches,1,'Concurrent cron and submission events share one dispatch lease');
await retryStockResearch({scheduledTime:slot-600000},env,slot);
assert.equal(dispatches,1,'A delayed tick does not dispatch');
await retryStockResearch({scheduledTime:slot+600000},env,slot+600000);
assert.equal(dispatches,1,'While GitHub takes the job, retries do not duplicate the run');
const now=Math.floor(Date.now()/1000), encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
async function token(change={}){
  const claims={iss:'https://token.actions.githubusercontent.com',aud:'research-studio-stock-requests',repository:'Floydshot/research-studio',
    repository_id:'1429576660',ref:'refs/heads/main',workflow_ref:'Floydshot/research-studio/.github/workflows/daily_update.yml@refs/heads/main',
    event_name:'workflow_dispatch',runner_environment:'github-hosted',run_id:'202',nbf:now-5,exp:now+60,...change};
  const data=`${encode({alg:'RS256',kid:'test-key'})}.${encode(claims)}`;
  return data+'.'+Buffer.from(await crypto.subtle.sign(algo,privateKey,new TextEncoder().encode(data))).toString('base64url');
}
const jwt=await token();
function call(auth=jwt,body,search=''){
  return handleStockResearch(new Request('https://example.test/api/projects/stock-research'+search,{
    method:body?'POST':'GET',headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json'},
    ...(body?{body:JSON.stringify(body)}:{})
  }),env);
}
assert.equal((await call(await token({ref:'refs/heads/feature'}))).status,401);
assert.equal((await call(await token({workflow_ref:'Floydshot/research-studio/.github/workflows/other.yml@refs/heads/main'}))).status,401);
assert.equal((await call(await token({exp:now-10}))).status,401);
assert.deepEqual((await (await call()).json()).map(row=>row.id),[id]);
assert.deepEqual(await (await call()).json(),[]);
assert.equal((await (await call(await token({run_id:'203'}),[{id,stage:'prepared',ticker:'TEST',detail:''}])).json()).updated,0);
assert.deepEqual(await (await call(jwt,[{id,stage:'prepared',ticker:'TEST',detail:'Verified fixture'}])).json(),{updated:1});
assert.deepEqual(await (await call(jwt,undefined,'?prepared=1')).json(),[{id,ticker:'TEST'}]);
assert.deepEqual(await (await call(jwt,[{id,stage:'live',ticker:'TEST',detail:'Live fixture'}])).json(),{updated:1});
assert.deepEqual(await (await call(jwt,[{id,stage:'live',ticker:'TEST',detail:'Live fixture'}])).json(),{updated:0});
assert.equal(mails.length,1);
assert.match(mails[0].text,/TEST · Live fixture/);
assert.equal(await dispatchStockResearch(env),false,'Completed work does not start another run');
const retryId='b74a8861-3a4e-45b7-8ee1-26f262e64111';
insert.run(retryId,'floyd','Another test name','OTHER','another test name',3);
await queueStockResearch(db,retryId,0);
await call();
const before=Date.now();
assert.equal((await (await call(jwt,[{id:retryId,stage:'retry',ticker:'OTHER',detail:'Source unavailable'}])).json()).updated,1);
const record=database.prepare('SELECT eligible_at FROM stock_research_jobs WHERE request_id=?').get(retryId);
assert.ok(record.eligible_at>=before+600000 && record.eligible_at<=Date.now()+600000);
assert.equal(await dispatchStockResearch(env,record.eligible_at-1),false);
assert.equal(await retryStockResearch({scheduledTime:record.eligible_at},env,record.eligible_at),true);
assert.equal(dispatches,2,'A due retry uses an intraday tick');
const req=new Request('https://example.test/api/projects/ts/stock-requests');
const history=await (await handleStockRequests(req,env,{project:'ts'})).json();
assert.deepEqual(history.requests.map(row=>[row.ticker,row.stage]),[['TEST','live']]);
assert.equal((await handleStockRequests(req,env,{project:'open'})).status,405);
console.log('PASS stock research: session-scoped status, dispatch lease, intraday retry, run ownership and one rating notification');
