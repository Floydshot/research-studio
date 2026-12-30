/** D1 research state, independent of email delivery and private holdings. */
const REPO = 'Floydshot/research-studio';
const ISSUER = 'https://token.actions.githubusercontent.com';
const AUDIENCE = 'research-studio-stock-requests';
const WORKFLOW = `${REPO}/.github/workflows/daily_update.yml@refs/heads/main`;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const TICKER = /^[A-Z0-9][A-Z0-9.=-]{0,23}$/;
const schemaPromises = new WeakMap();
const parse = text => JSON.parse(new TextDecoder().decode(decode(text)));
const decode = text => Uint8Array.from(atob(text.replace(/-/g,'+').replace(/_/g,'/')), ch=>ch.charCodeAt(0));
const json = (body,status=200) => Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
let keys, validUntil = 0;

async function upstream(url, options = {}) {
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),6000);
  try {return await fetch(url,{...options,redirect:'manual',signal:controller.signal});}
  finally {clearTimeout(timer);}
}

export async function initializeStockResearch(db) {
  if (!schemaPromises.has(db)) {
    const running=db.prepare(`CREATE TABLE IF NOT EXISTS stock_research_jobs (
        request_id TEXT PRIMARY KEY REFERENCES stock_requests(id),
        stage TEXT NOT NULL DEFAULT 'queued' CHECK(stage IN ('queued','working','retry','needs_research','prepared','live','in_catalog')),
        attempts INTEGER NOT NULL DEFAULT 0, eligible_at INTEGER NOT NULL DEFAULT 0,
        run_id TEXT, ticker TEXT, detail TEXT, updated_at INTEGER NOT NULL
      )`).run().then(()=>db.batch([
      db.prepare('CREATE INDEX IF NOT EXISTS stock_research_due ON stock_research_jobs(stage,eligible_at)'),
      db.prepare('CREATE TABLE IF NOT EXISTS stock_research_dispatch (id INTEGER PRIMARY KEY CHECK(id=1), lease_until INTEGER NOT NULL)')
    ])).catch(error=>{schemaPromises.delete(db); throw error;});
    schemaPromises.set(db,running);
  }
  await schemaPromises.get(db);
}

export async function queueStockResearch(db,id,now=Date.now()) {
  await initializeStockResearch(db);
  const added=await db.prepare(`INSERT OR IGNORE INTO stock_research_jobs(request_id,updated_at)
    SELECT id,? FROM stock_requests WHERE id=? AND project IN ('ts','floyd') AND duplicate_of IS NULL`).bind(now,id).run();
  return added.meta.changes>0;
}

export async function dispatchStockResearch(env,now=Date.now()) {
  const token=env.SECRET_GITHUB_REFRESH_TOKEN === undefined ? env.GITHUB_REFRESH_TOKEN : await env.SECRET_GITHUB_REFRESH_TOKEN?.get?.();
  if (typeof token!=='string' || token.length<20) return false;
  const db=env.DB;
  await initializeStockResearch(db);
  const lease=await db.prepare(`INSERT INTO stock_research_dispatch(id,lease_until)
    SELECT 1,? WHERE EXISTS (
      SELECT 1 FROM stock_research_jobs
      WHERE stage IN ('queued','retry','working','prepared','needs_research') AND eligible_at<=?
    )
    ON CONFLICT(id) DO UPDATE SET lease_until=excluded.lease_until
    WHERE stock_research_dispatch.lease_until<=? RETURNING lease_until`).bind(now+20*MINUTE,now,now).first();
  if (!lease) return false;
  try {
    const res=await upstream(`https://api.github.com/repos/${REPO}/actions/workflows/daily_update.yml/dispatches`,{
      method:'POST',
      headers:{Accept:'application/vnd.github+json','Content-Type':'application/json',Authorization:`Bearer ${token}`,'User-Agent':'Research-Studio-Stock-Requests'},
      body:JSON.stringify({ref:'main',inputs:{stock_research:true}})
    });
    if (res.ok) return true;
    console.warn('stock-research-dispatch HTTP',res.status);
    await db.prepare('DELETE FROM stock_research_dispatch WHERE id=1 AND lease_until=?').bind(lease.lease_until).run();
  } catch (error) {
    // The request may have been accepted before the timeout. Keep its short lease.
    console.warn('stock-research-dispatch uncertain',error.name);
  }
  return false;
}

export async function retryStockResearch(controller,env,now=Date.now()) {
  if (!Number.isFinite(controller.scheduledTime) || now-controller.scheduledTime>=10*MINUTE) return false;
  return dispatchStockResearch(env,now);
}

export async function verifyDashboardWorkflow(request, {
  audience = AUDIENCE, events = ['workflow_dispatch'], now = Date.now()
} = {}) {
  const auth=request.headers.get('Authorization') || '';
  if (auth.length>12000 || !/^Bearer [\w.-]+$/.test(auth)) return null;
  const parts=auth.slice(7).split('.');
  if (parts.length!==3) return null;
  const [header,body,signature]=parts, claims=parse(body), jwt=parse(header);
  const sec=now/1000;
  const audiences=Array.isArray(claims.aud)?claims.aud:[claims.aud];
  const workflow=claims.workflow_ref ?? claims.job_workflow_ref;
  if (jwt.alg!=='RS256' || typeof jwt.kid!=='string' || claims.iss!==ISSUER || !audiences.includes(audience) ||
      claims.repository!==REPO || String(claims.repository_id)!=='1429576660' || claims.ref!=='refs/heads/main' ||
      workflow!==WORKFLOW || !events.includes(claims.event_name) ||
      !/^\d+$/.test(String(claims.run_id)) || !Number.isFinite(claims.exp) ||
      claims.exp<=sec || claims.exp>sec+600 || (claims.nbf!=null && (!Number.isFinite(claims.nbf) || claims.nbf>sec+30))) {
    console.warn('stock-research-oidc claim policy');
    return null;
  }
  if (!keys || now>validUntil || !keys.some(key=>key.kid===jwt.kid)) {
    const response=await upstream(`${ISSUER}/.well-known/jwks`,{
      headers:{Accept:'application/json','User-Agent':'Research-Studio-OIDC'}});
    if (!response.ok) {console.warn('stock-research-oidc jwks HTTP',response.status);return null;}
    const published=(await response.json()).keys;
    if (!Array.isArray(published)) {console.warn('stock-research-oidc invalid jwks response');return null;}
    keys=published;
    validUntil=now+HOUR;
  }
  const jwk=keys.find(key=>key.kid===jwt.kid && key.kty==='RSA');
  if (!jwk) {console.warn('stock-research-oidc signing key not found');return null;}
  const algorithm={name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'};
  const key=await crypto.subtle.importKey('jwk',{kty:jwk.kty,n:jwk.n,e:jwk.e},algorithm,false,['verify']);
  const verified=await crypto.subtle.verify(algorithm,key,decode(signature),new TextEncoder().encode(`${header}.${body}`));
  if (!verified) console.warn('stock-research-oidc signature did not verify');
  return verified ? String(claims.run_id) : null;
}

export async function handleStockResearch(request,env) {
  const run=await verifyDashboardWorkflow(request).catch(error=>{console.warn('stock-research-oidc verification error',error.name, String(error.message).slice(0,160));return null;});
  if (!run) return json({error:'Unauthorized'},401);
  const db=env.DB, now=Date.now();
  await initializeStockResearch(db);
  if (request.method==='GET') {
    if (new URL(request.url).searchParams.get('prepared')==='1') {
      const {results}=await db.prepare(`SELECT request_id AS id,ticker FROM stock_research_jobs
        WHERE run_id=? AND stage='prepared' LIMIT 4`).bind(run).all();
      return json(results);
    }
    const {results}=await db.prepare(`SELECT r.id,r.name,r.ticker,j.stage,j.attempts,j.ticker AS resolved_ticker
      FROM stock_research_jobs j JOIN stock_requests r ON r.id=j.request_id
      WHERE j.stage IN ('queued','retry','working','prepared','needs_research') AND j.eligible_at<=?
      ORDER BY CASE WHEN j.stage='prepared' THEN 0 ELSE 1 END,r.created_at LIMIT 4`).bind(now).all();
    const claimed=[];
    for (const row of results) {
      const updated=await db.prepare(`UPDATE stock_research_jobs SET stage='working',run_id=?,
        attempts=attempts+1,eligible_at=?,updated_at=? WHERE request_id=? AND eligible_at<=? RETURNING attempts`)
        .bind(run,now+45*MINUTE,now,row.id,now).first();
      if (updated) claimed.push({...row,attempts:updated.attempts});
    }
    await db.prepare('DELETE FROM stock_research_dispatch WHERE id=1').run();
    return json(claimed);
  }
  if (request.method!=='POST') return json({error:'Method not allowed'},405);
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) return json({error:'Expected JSON'},415);
  const content=await request.text();
  if (content.length>12000) return json({error:'Request too large'},413);
  let updates;try{updates=JSON.parse(content);}catch(_){return json({error:'Invalid JSON'},400);}
  if (!Array.isArray(updates) || updates.length>4 || updates.some(row=>!row || !UUID.test(row.id) ||
      !['retry','needs_research','prepared','live','in_catalog'].includes(row.stage) ||
      (row.ticker!==null && !TICKER.test(row.ticker)) || typeof row.detail!=='string' || row.detail.length>1800)) return json({error:'Invalid updates'},400);
  if (!updates.length) return json({updated:0});
  const results=await db.batch(updates.map(row=>db.prepare(`UPDATE stock_research_jobs SET stage=?,ticker=?,detail=?,
    eligible_at=?+CASE ?
      WHEN 'prepared' THEN 600000
      WHEN 'retry' THEN CASE WHEN attempts<=1 THEN 600000 WHEN attempts=2 THEN 1800000 ELSE 5400000 END
      WHEN 'needs_research' THEN 43200000 ELSE 0 END,
    updated_at=? WHERE request_id=? AND run_id=? AND stage IN ('working','prepared')
    AND (stage<>'prepared' OR ?='live')`)
    .bind(row.stage,row.ticker,row.detail,now,row.stage,now,row.id,run,row.stage)));
  const verified=updates.filter((row,index)=>['live','in_catalog'].includes(row.stage) &&
    row.ticker && results[index].meta.changes===1);
  if (verified.length) await db.batch(verified.map(row=>db.prepare(`UPDATE stock_requests AS request
    SET duplicate_of=(SELECT original.id FROM stock_requests original
      JOIN stock_research_jobs j ON j.request_id=original.id
      WHERE original.project=request.project AND original.duplicate_of IS NULL
        AND j.ticker=? AND j.stage IN ('live','in_catalog')
        AND original.created_at>=request.created_at-86400000
        AND (original.created_at,original.id)<(request.created_at,request.id)
      ORDER BY original.created_at,original.id LIMIT 1)
    WHERE id=? AND duplicate_of IS NULL`).bind(row.ticker,row.id)));
  const live=verified.filter(row=>row.stage==='live');
  if (live.length) await mailResult(env,run,live).catch(error=>console.warn('stock-research-mail', error.name));
  return json({updated:results.reduce((total,row)=>total+row.meta.changes,0)});
}

async function mailResult(env,run,rows) {
  const get=async name=>env['SECRET_'+name]===undefined ? env[name] : await env['SECRET_'+name]?.get?.();
  const [from,to]=await Promise.all([get('STOCK_REQUEST_FROM'),get('STOCK_REQUEST_TO')]);
  if (typeof from!=='string'||typeof to!=='string'||!env.STOCK_REQUEST_EMAIL?.send) return;
  const summaries=[...new Map(rows.map(row=>[row.ticker,row.detail])).entries()]
    .map(([ticker,detail])=>`${ticker} · ${detail}`).join('\n');
  await env.STOCK_REQUEST_EMAIL.send({from,to,subject:'Research Studio · Neue Titel live',
    text:`Die folgenden Titel sind vollständig recherchiert und im Katalog live:\n\n${summaries}`,
    idempotencyKey:'stock-research-live-'+run});
}
