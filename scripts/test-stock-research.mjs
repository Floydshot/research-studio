import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {queueStockResearch,handleStockResearch,retryStockResearch} from '../server/stock-research.mjs';

const database=new DatabaseSync(':memory:');
database.exec('CREATE TABLE stock_requests (id TEXT PRIMARY KEY,project TEXT,name TEXT,ticker TEXT,created_at INTEGER,duplicate_of TEXT)');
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
const insert=database.prepare('INSERT INTO stock_requests VALUES(?,?,?,?,?,NULL)');
insert.run(id,'ts','Synthetic test name','TEST',1);
insert.run(openId,'open','Public submission','TEST',2);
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
await retryStockResearch({scheduledTime:Date.parse('2026-12-18T07:20:00Z')},env);
assert.equal(dispatches,1);
await retryStockResearch({scheduledTime:Date.parse('2026-12-18T07:25:00Z')},env);
assert.equal(dispatches,1);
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
console.log('PASS stock research: TS admission, private OIDC queue, morning retry, run ownership and one publication notice');
