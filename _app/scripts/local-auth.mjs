import {randomBytes, scryptSync, timingSafeEqual, createHash} from 'node:crypto';
import {readFile, writeFile} from 'node:fs/promises';
import {PHONE_RE, normalizePhone} from '../public/validate.js';

export async function adminCredential(directory) {
  const configured = process.env.LSF_ADMIN_PASSWORD;
  if (configured) {
    if (configured.length < 12) throw new Error('LSF_ADMIN_PASSWORD must have at least 12 characters.');
    return {password:configured, note:'Admin password comes from LSF_ADMIN_PASSWORD.'};
  }
  const file = new URL('admin-password.txt',directory);
  const generated = randomBytes(18).toString('base64url');
  try {
    await writeFile(file, generated + '\n', {flag:'wx',mode:0o600});
    return {password:generated, note:`First-run admin password: ${generated}\nSaved in _app/.data/admin-password.txt`};
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const password = (await readFile(file,'utf8')).trim();
    if (password.length < 12) throw new Error('Admin password file must contain at least 12 characters.');
    return {password, note:'Admin password: open _app/.data/admin-password.txt'};
  }
}

const digest = value => createHash('sha256').update(value).digest();
const hash = (password,salt) => scryptSync(password,salt,64);
const lifetime = 12 * 3600;
const namePattern = /^[\p{L}\p{M} .'-]{2,60}$/u;
const loginLimit = 5 * 60 * 1000;
const cookies = {admin:'lsf_admin_session', customer:'lsf_customer_session'};

function json(payload, status = 200, cookie) {
  const headers = {'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff'};
  if (cookie) headers['Set-Cookie'] = cookie;
  return Response.json(payload,{status,headers});
}

function getCookie(request, role) {
  const match = (request.headers.get('cookie') || '').split(';').map(item => item.trim()).find(item => item.startsWith(cookies[role] + '='));
  return match?.slice(cookies[role].length + 1);
}

function setCookie(role, token, maxAge) {
  return `${cookies[role]}=${token}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Strict`;
}

export function localAuth(sqlite, adminPassword, testPhone) {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      phone TEXT PRIMARY KEY, name TEXT NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS customer_signins (
      id INTEGER PRIMARY KEY,
      phone TEXT NOT NULL REFERENCES accounts(phone) ON DELETE CASCADE,
      occurred_at TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('login','register'))
    );
    CREATE INDEX IF NOT EXISTS customer_signins_phone ON customer_signins(phone, occurred_at);
  `);
  const adminHash = digest(adminPassword);
  const sessions = new Map();
  const attempts = new Map();

  function active(request, role) {
    const token = getCookie(request,role);
    const session = sessions.get(token);
    if (!session || session.role !== role || session.expires <= Date.now()) return null;
    if (role === 'customer' && !sqlite.prepare('SELECT 1 FROM accounts WHERE phone = ? AND salt = ?').get(session.account.phone,session.accountKey)) {
      sessions.delete(token);
      return null;
    }
    return session.account;
  }

  function recordSignIn(phone, kind) {
    sqlite.prepare('INSERT INTO customer_signins (phone,occurred_at,kind) VALUES (?,?,?)').run(phone,new Date().toISOString(),kind);
  }

  function start(request, role, account, accountKey) {
    const now = Date.now();
    for (const [id,session] of sessions) if (session.expires <= now) sessions.delete(id);
    sessions.delete(getCookie(request,role));
    const token = randomBytes(32).toString('hex');
    sessions.set(token,{role,account,accountKey,expires:now + lifetime * 1000});
    return json({account},200,setCookie(role,token,lifetime));
  }

  function customerActivity() {
    const now = Date.now();
    const people = sqlite.prepare(`SELECT a.name, a.phone, a.salt, MAX(e.occurred_at) AS lastSignIn
      FROM accounts a LEFT JOIN customer_signins e ON e.phone = a.phone GROUP BY a.phone
      ORDER BY lastSignIn DESC, a.name, a.phone`).all();
    const salts = new Map(people.map(person => [person.phone,person.salt]));
    const signedIn = new Set();
    for (const [id,session] of sessions) {
      if (session.expires <= now || (session.role === 'customer' && salts.get(session.account.phone) !== session.accountKey)) {
        sessions.delete(id);
      } else if (session.role === 'customer') {
        signedIn.add(session.account.phone);
      }
    }
    const users = people.map(({name,phone,lastSignIn}) => ({name,phone,lastSignIn,signedIn:signedIn.has(phone)}));
    const feed = sqlite.prepare(`SELECT a.name, e.occurred_at AS at, e.kind FROM customer_signins e
      JOIN accounts a ON a.phone = e.phone ORDER BY e.id DESC LIMIT 30`).all();
    const today = now + 330 * 60000;
    const dateKeys = Array.from({length:7},(_,index) => new Date(today - (6 - index) * 86400000).toISOString().slice(0,10));
    const counts = sqlite.prepare(`SELECT date(occurred_at, '+330 minutes') AS day, COUNT(*) AS events, COUNT(DISTINCT phone) AS people
      FROM customer_signins WHERE date(occurred_at, '+330 minutes') >= ? GROUP BY day`).all(dateKeys[0]);
    const totals = new Map(counts.map(row => [row.day,row]));
    const days = dateKeys.map(day => ({day,events:totals.get(day)?.events ?? 0,people:totals.get(day)?.people ?? 0}));
    return {users,feed,days,signedIn:signedIn.size,today:days.at(-1).people};
  }

  function removeCustomer(phone) {
    const deleted = sqlite.prepare('DELETE FROM accounts WHERE phone = ?').run(phone);
    if (!deleted.changes) return json({error:'This customer account could not be found.'},404);
    for (const [id,{role,account}] of sessions) {
      if (role === 'customer' && account.phone === phone) sessions.delete(id);
    }
    return json({deleted:true});
  }

  return async function handle(request) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === '/api/config' && request.method === 'GET') return json({testPhone});
    if (path === '/api/requests' && request.method === 'POST' && !active(request,'customer')) {
      return json({error:'Sign in as a customer to request a visit.'},401);
    }
    if (path === '/api/admin' || path.startsWith('/api/admin/')) {
      if (!active(request,'admin')) return json({error:'Sign in as administrator to continue.'},401);
      if (path === '/api/admin/customers' && request.method === 'GET') return json(customerActivity());
      const customer = /^\/api\/admin\/customers\/([6-9]\d{9})$/.exec(path);
      if (customer && request.method === 'DELETE') {
        const origin = request.headers.get('origin');
        if (origin && origin !== url.origin) return json({error:'This request must come from this site.'},403);
        return removeCustomer(customer[1]);
      }
      return;
    }
    const route = /^\/api\/auth\/(customer|admin)\/(session|register|login|logout)$/.exec(path);
    if (!route) return;
    const [,role,action] = route;
    if (action === 'session' && request.method === 'GET') return json({account:active(request,role)});
    if (request.method !== 'POST') return json({error:'Method not allowed.'},405);
    const origin = request.headers.get('origin');
    if (origin && origin !== url.origin) return json({error:'This request must come from this site.'},403);
    if (action === 'logout') {
      sessions.delete(getCookie(request,role));
      return json({account:null},200,setCookie(role,'',0));
    }
    if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) return json({error:'Expected a JSON request.'},415);
    let data;
    try { data = await request.json(); } catch { return json({error:'Invalid form data.'},400); }
    if (!data || typeof data.password !== 'string' || data.password.length > 128) return json({error:'Enter a valid password.'},422);
    const now = Date.now();
    const recent = (attempts.get(role) || []).filter(time => now - time < loginLimit);
    if (recent.length >= (role === 'admin' ? 8 : 20)) return json({error:'Too many attempts. Try again in five minutes.'},429);
    attempts.set(role,[...recent,now]);
    if (role === 'admin') {
      if (action !== 'login') return json({error:'Admin registration is unavailable.'},404);
      if (!timingSafeEqual(digest(data.password),adminHash)) return json({error:'Incorrect admin password.'},401);
      attempts.delete(role);
      return start(request,role,{name:'Abhishek'});
    }

    const normalized = normalizePhone(data.phone);
    if (!PHONE_RE.test(normalized)) return json({error:'Enter a valid 10-digit Indian mobile number.'},422);
    const phone = normalized.slice(-10);
    const user = sqlite.prepare('SELECT name, salt, hash FROM accounts WHERE phone = ?').get(phone);
    if (action === 'register') {
      const name = String(data.name ?? '').trim().replace(/\s+/g,' ');
      if (!namePattern.test(name) || data.password.length < 8) return json({error:'Enter your full name and a password of at least 8 characters.'},422);
      if (user) return json({error:'An account already uses this number. Sign in instead.'},409);
      const salt = randomBytes(16).toString('hex');
      const passwordHash = hash(data.password,salt).toString('hex');
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const created = sqlite.prepare('INSERT OR IGNORE INTO accounts (phone,name,salt,hash) VALUES (?,?,?,?)').run(phone,name,salt,passwordHash);
        if (created.changes) recordSignIn(phone,'register');
        sqlite.exec('COMMIT');
        if (!created.changes) return json({error:'An account already uses this number. Sign in instead.'},409);
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
      attempts.delete(role);
      return start(request,role,{name,phone},salt);
    }
    const candidate = hash(data.password,user?.salt || 'local-service-finder-login');
    if (!user || !timingSafeEqual(candidate,Buffer.from(user.hash,'hex'))) return json({error:'Incorrect mobile number or password.'},401);
    attempts.delete(role);
    recordSignIn(phone,'login');
    return start(request,role,{name:user.name,phone},user.salt);
  };
}
