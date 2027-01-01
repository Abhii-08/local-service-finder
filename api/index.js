import {createClient} from '@libsql/client';
import {randomBytes, scryptSync, timingSafeEqual, createHash} from 'node:crypto';
import {Readable} from 'node:stream';

const client = createClient({url:process.env.TURSO_DATABASE_URL, authToken:process.env.TURSO_AUTH_TOKEN});
let migrationPromise;
const hashToken = value => createHash('sha256').update(value).digest('hex');
const cookieNames = {admin:'lsf_admin_session',customer:'lsf_customer_session'};
const lifetime = 12 * 60 * 60;
const attempts = new Map();

async function migrate() {
  if (!migrationPromise) migrationPromise = (async () => {
    const files = [
      `CREATE TABLE IF NOT EXISTS service_requests (ref TEXT PRIMARY KEY, provider_id TEXT NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL, locality TEXT NOT NULL, description TEXT NOT NULL, preferred_at TEXT NOT NULL, created_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','contacted','confirmed','completed','cancelled')));`,
      `CREATE INDEX IF NOT EXISTS service_requests_created_at ON service_requests (created_at DESC);`,
      `CREATE TABLE IF NOT EXISTS hidden_providers (provider_id TEXT PRIMARY KEY);`,
      `CREATE TABLE IF NOT EXISTS custom_providers (id TEXT PRIMARY KEY, profile TEXT NOT NULL);`,
      `CREATE TABLE IF NOT EXISTS provider_applications (id TEXT PRIMARY KEY, profile TEXT NOT NULL, contact_phone TEXT, submitted_at TEXT NOT NULL, accepted_at TEXT);`,
      `CREATE TRIGGER IF NOT EXISTS publish_accepted_provider AFTER UPDATE OF accepted_at ON provider_applications WHEN OLD.accepted_at IS NULL AND NEW.accepted_at IS NOT NULL BEGIN INSERT INTO custom_providers (id, profile) VALUES (NEW.id, NEW.profile); END;`,
      `CREATE TABLE IF NOT EXISTS deleted_providers (provider_id TEXT PRIMARY KEY);`,
      `CREATE TRIGGER IF NOT EXISTS remove_deleted_provider AFTER INSERT ON deleted_providers BEGIN DELETE FROM custom_providers WHERE id = NEW.provider_id; DELETE FROM hidden_providers WHERE provider_id = NEW.provider_id; END;`,
      `CREATE TABLE IF NOT EXISTS accounts (phone TEXT PRIMARY KEY, name TEXT NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL);`,
      `CREATE TABLE IF NOT EXISTS customer_signins (id INTEGER PRIMARY KEY AUTOINCREMENT, phone TEXT NOT NULL REFERENCES accounts(phone) ON DELETE CASCADE, occurred_at TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('login','register')));`,
      `CREATE INDEX IF NOT EXISTS customer_signins_phone ON customer_signins(phone, occurred_at);`,
      `CREATE TABLE IF NOT EXISTS app_sessions (token_hash TEXT PRIMARY KEY, role TEXT NOT NULL CHECK(role IN ('admin','customer')), account_phone TEXT, expires_at INTEGER NOT NULL);`,
    ];
    for (const sql of files) await client.execute(sql);
  })();
  return migrationPromise;
}
const db = {
  prepare(sql) {
    let args=[];
    return {
      bind(...values) { args=values; return this; },
      async all() { const r=await client.execute({sql,args}); return {results:r.rows.map(row=>({...row}))}; },
      async first() { const r=await client.execute({sql,args}); return r.rows[0] ? {...r.rows[0]} : null; },
      async run() { const r=await client.execute({sql,args}); return {meta:{changes:Number(r.rowsAffected||0)}}; },
    };
  },
};
function response(payload,status=200,extra={}) {
  return Response.json(payload,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...extra}});
}
function cookie(request,role) {
  const key=cookieNames[role]+'=';
  return (request.headers.get('cookie')||'').split(';').map(v=>v.trim()).find(v=>v.startsWith(key))?.slice(key.length)||'';
}
function setCookie(role,token,maxAge) {
  return `${cookieNames[role]}=${token}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`;
}
function sameOrigin(request) {
  const origin=request.headers.get('origin');
  return !origin || origin===new URL(request.url).origin;
}
async function active(request,role) {
  const token=cookie(request,role);
  if (!token) return null;
  const row=await db.prepare('SELECT account_phone, expires_at FROM app_sessions WHERE token_hash=? AND role=?').bind(hashToken(token),role).first();
  if (!row || Number(row.expires_at)<=Date.now()) return null;
  if (role==='admin') return {name:'Abhishek'};
  const user=await db.prepare('SELECT name,phone FROM accounts WHERE phone=?').bind(row.account_phone).first();
  return user ? {name:user.name,phone:user.phone} : null;
}
async function startSession(request,role,account) {
  const token=randomBytes(32).toString('hex');
  const expires=Date.now()+lifetime*1000;
  await db.prepare('DELETE FROM app_sessions WHERE expires_at<=? OR (role=? AND token_hash=?)').bind(Date.now(),role,hashToken(cookie(request,role)||'')).run();
  await db.prepare('INSERT INTO app_sessions(token_hash,role,account_phone,expires_at) VALUES(?,?,?,?)').bind(hashToken(token),role,account.phone||null,expires).run();
  return response({account},200,{'Set-Cookie':setCookie(role,token,lifetime)});
}
async function customerActivity() {
  const {results:people}=await db.prepare(`SELECT a.name,a.phone,MAX(e.occurred_at) AS lastSignIn FROM accounts a LEFT JOIN customer_signins e ON e.phone=a.phone GROUP BY a.phone ORDER BY lastSignIn DESC,a.name,a.phone`).all();
  const {results:sessions}=await db.prepare('SELECT account_phone FROM app_sessions WHERE role=? AND expires_at>?').bind('customer',Date.now()).all();
  const signed=new Set(sessions.map(x=>x.account_phone));
  const {results:feed}=await db.prepare(`SELECT a.name,e.occurred_at AS at,e.kind FROM customer_signins e JOIN accounts a ON a.phone=e.phone ORDER BY e.id DESC LIMIT 30`).all();
  const today=Date.now()+330*60000;
  const start=new Date(today-6*86400000).toISOString().slice(0,10);
  const {results:counts}=await db.prepare(`SELECT date(occurred_at,'+330 minutes') AS day,COUNT(*) AS events,COUNT(DISTINCT phone) AS people FROM customer_signins WHERE date(occurred_at,'+330 minutes')>=? GROUP BY day`).bind(start).all();
  const map=new Map(counts.map(x=>[x.day,x]));
  const days=Array.from({length:7},(_,i)=>{const day=new Date(today-(6-i)*86400000).toISOString().slice(0,10);return {day,events:Number(map.get(day)?.events||0),people:Number(map.get(day)?.people||0)};});
  return {users:people.map(x=>({...x,signedIn:signed.has(x.phone)})),feed,days,signedIn:signed.size,today:days.at(-1).people};
}
async function auth(request) {
  const url=new URL(request.url), path=url.pathname, method=request.method;
  if (path==='/api/config' && method==='GET') return response({testPhone:''});
  if (path==='/api/requests' && method==='POST' && !(await active(request,'customer'))) return response({error:'Sign in as a customer to request a visit.'},401);
  if (path==='/api/admin' || path.startsWith('/api/admin/')) {
    if (!(await active(request,'admin'))) return response({error:'Sign in as administrator to continue.'},401);
    if (path==='/api/admin/customers' && method==='GET') return response(await customerActivity());
    const match=/^\/api\/admin\/customers\/([6-9]\\d{9})$/.exec(path);
    if (match && method==='DELETE') {
      if (!sameOrigin(request)) return response({error:'This request must come from this site.'},403);
      const deleted=await db.prepare('DELETE FROM accounts WHERE phone=?').bind(match[1]).run();
      if (!deleted.meta.changes) return response({error:'This customer account could not be found.'},404);
      return response({deleted:true});
    }
    return null;
  }
  const route=/^\/api\/auth\/(customer|admin)\/(session|register|login|logout)$/.exec(path);
  if (!route) return null;
  const [,role,action]=route;
  if (action==='session' && method==='GET') return response({account:await active(request,role)});
  if (method!=='POST') return response({error:'Method not allowed.'},405);
  if (!sameOrigin(request)) return response({error:'This request must come from this site.'},403);
  if (action==='logout') {
    const token=cookie(request,role);
    if(token) await db.prepare('DELETE FROM app_sessions WHERE token_hash=? AND role=?').bind(hashToken(token),role).run();
    return response({account:null},200,{'Set-Cookie':setCookie(role,'',0)});
  }
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) return response({error:'Expected a JSON request.'},415);
  let data; try {data=await request.json();} catch {return response({error:'Invalid form data.'},400);}
  if (!data || typeof data.password!=='string' || data.password.length>128) return response({error:'Enter a valid password.'},422);
  const now=Date.now(), key=role+':'+(data.phone||'');
  const recent=(attempts.get(key)||[]).filter(t=>now-t<300000);
  if(recent.length>8) return response({error:'Too many attempts. Try again in five minutes.'},429);
  attempts.set(key,[...recent,now]);
  if(role==='admin') {
    const secret=process.env.LSF_ADMIN_PASSWORD||'';
    if(action!=='login') return response({error:'Admin registration is unavailable.'},404);
    if(secret.length<12 || !timingSafeEqual(createHash('sha256').update(data.password).digest(),createHash('sha256').update(secret).digest())) return response({error:'Incorrect admin password.'},401);
    attempts.delete(key);
    return startSession(request,role,{name:'Abhishek'});
  }
  const phone=String(data.phone||'').replace(/\D/g,'').slice(-10);
  if(!/^[6-9]\\d{9}$/.test(phone)) return response({error:'Enter a valid 10-digit Indian mobile number.'},422);
  const user=await db.prepare('SELECT name,salt,hash FROM accounts WHERE phone=?').bind(phone).first();
  if(action==='register') {
    const name=String(data.name||'').trim().replace(/\\s+/g,' ');
    if(!/^[\\p{L}\\p{M} .'-]{2,60}$/u.test(name)||data.password.length<8) return response({error:'Enter your full name and a password of at least 8 characters.'},422);
    if(user) return response({error:'An account already uses this number. Sign in instead.'},409);
    const salt=randomBytes(16).toString('hex'), pass=scryptSync(data.password,salt,64).toString('hex');
    try {await db.prepare('INSERT INTO accounts(phone,name,salt,hash) VALUES(?,?,?,?)').bind(phone,name,salt,pass).run();}
    catch {return response({error:'An account already uses this number. Sign in instead.'},409);}
    await db.prepare('INSERT INTO customer_signins(phone,occurred_at,kind) VALUES(?,?,?)').bind(phone,new Date().toISOString(),'register').run();
    attempts.delete(key);
    return startSession(request,role,{name,phone});
  }
  const candidate=scryptSync(data.password,user?.salt||'local-service-finder-login',64);
  if(!user||!timingSafeEqual(candidate,Buffer.from(user.hash,'hex'))) return response({error:'Incorrect mobile number or password.'},401);
  await db.prepare('INSERT INTO customer_signins(phone,occurred_at,kind) VALUES(?,?,?)').bind(phone,new Date().toISOString(),'login').run();
  attempts.delete(key);
  return startSession(request,role,{name:user.name,phone});
}
export default async function handler(req,res) {
  try {
    if (!process.env.TURSO_DATABASE_URL || !process.env.TURSO_AUTH_TOKEN) throw new Error('Turso environment variables are missing.');
    if (req.method==='OPTIONS') {res.statusCode=204;return res.end();}
    await migrate();
    const headers=new Headers();
    for(const [k,v] of Object.entries(req.headers||{})) if(v!==undefined) headers.set(k,Array.isArray(v)?v.join(','):String(v));
    const url='https://'+(req.headers.host||'localhost')+(req.url||'/');
    const request=new Request(url,{method:req.method,headers,...(['GET','HEAD'].includes(req.method)?{}:{body:Readable.toWeb(req),duplex:'half'})});
    const authResponse=await auth(request);
    const result=authResponse??await (await import('../_app/dist/server/index.js')).default.fetch(request,{DB:db});
    res.statusCode=result.status;
    result.headers.forEach((value,key)=>res.setHeader(key,value));
    if(req.method==='HEAD'||result.status===204) return res.end();
    res.end(Buffer.from(await result.arrayBuffer()));
  } catch(error) {
    console.error('Local Service Finder serverless error:',error);
    if(!res.headersSent){res.statusCode=500;res.setHeader('Content-Type','application/json');}
    res.end(JSON.stringify({error:'The service is temporarily unavailable. Check deployment configuration and try again.'}));
  }
}
