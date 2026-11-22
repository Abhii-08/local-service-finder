const statuses = new Set(['pending', 'contacted', 'confirmed', 'completed', 'cancelled']);
const headers = {
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'",
};

function json(body, status = 200) {
  return Response.json(body, {status, headers: {...headers, 'Cache-Control': 'private, no-store'}});
}

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function readBody(request) {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    throw new RequestError(415, 'Expected a JSON request.');
  }
  requireSameOrigin(request);
  const raw = await request.text();
  if (raw.length > 12000) throw new RequestError(413, 'The request is too long.');
  let data;
  try { data = JSON.parse(raw); } catch { throw new RequestError(400, 'Invalid request data.'); }
  if (!data || Array.isArray(data) || typeof data !== 'object') {
    throw new RequestError(400, 'Invalid request data.');
  }
  return data;
}

function requireSameOrigin(request) {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) {
    throw new RequestError(403, 'This request must come from this site.');
  }
}

async function getHidden(db) {
  const {results} = await db.prepare('SELECT provider_id FROM hidden_providers').all();
  return new Set(results.map(row => row.provider_id));
}

async function getProviders(db) {
  const [{results:custom},{results:deleted}] = await Promise.all([
    db.prepare('SELECT profile FROM custom_providers ORDER BY rowid').all(),
    db.prepare('SELECT provider_id FROM deleted_providers').all(),
  ]);
  const removed = new Set(deleted.map(row => row.provider_id));
  return [...PROVIDERS,...custom.map(row => JSON.parse(row.profile))].filter(provider => !removed.has(provider.id));
}

const workingDays = {
  daily:{label:'Daily',days:[0,1,2,3,4,5,6]},
  weekdays:{label:'Mon–Fri',days:[1,2,3,4,5]},
  monsat:{label:'Mon–Sat',days:[1,2,3,4,5,6]},
  weekend:{label:'Sat–Sun',days:[6,0]},
};
const hourLabel = hour => `${hour % 12 || 12} ${hour === 24 || hour < 12 ? 'AM' : 'PM'}`;

function newProvider(input) {
  const name = String(input.name ?? '').trim();
  const title = String(input.title ?? '').trim();
  const description = String(input.description ?? '').trim();
  const {category,locality,unit} = input;
  const numeric = value => typeof value === 'number' || (typeof value === 'string' && value.trim()) ? Number(value) : NaN;
  const price = numeric(input.price);
  const experience = numeric(input.experience);
  const from = numeric(input.from);
  const to = numeric(input.to);
  const schedule = typeof input.days === 'string' && Object.hasOwn(workingDays,input.days) ? workingDays[input.days] : null;
  const fields = {};
  if (name.length < 2 || name.length > 60) fields.name = 'Enter a provider name of 2–60 characters.';
  if (title.length < 2 || title.length > 95) fields.title = 'Enter a service title of 2–95 characters.';
  if (!CATEGORIES.some(item => item.id === category)) fields.category = 'Choose a service category.';
  if (!LOCALITIES.includes(locality)) fields.locality = 'Choose a locality.';
  if (!Number.isInteger(price) || price < 0 || price > 100000) fields.price = 'Enter a starting price between ₹0 and ₹1,00,000.';
  if (!Number.isInteger(experience) || experience < 0 || experience > 70) fields.experience = 'Enter years of experience from 0 to 70.';
  if (!['visit','hour'].includes(unit)) fields.unit = 'Choose a pricing unit.';
  if (!schedule) fields.days = 'Choose working days.';
  if (![from,to].every(Number.isInteger) || from < 0 || to > 24 || from >= to) fields.to = 'Closing time must be after opening time on the same day.';
  if (description.length > 500) fields.description = 'Keep the description to 500 characters.';
  if (Object.keys(fields).length) return {fields};
  return {provider:{
    id:'p-' + crypto.randomUUID(), name, title, description, category, locality, price, experience, unit,
    rating:0, reviews:0, demo:false, slot:{days:schedule.days,from,to},
    availability:`${schedule.label}, ${hourLabel(from)} – ${hourLabel(to)}`,
    services:[{name:title,price}], languages:[],
  }};
}

async function handleApi(request, pathname, db) {
  const method = request.method;
  if (method === 'GET' && pathname === '/api/providers') {
    const [hidden,providers] = await Promise.all([getHidden(db),getProviders(db)]);
    return json({providers:providers.filter(provider => !hidden.has(provider.id))});
  }
  if (method === 'POST' && pathname === '/api/provider-applications') {
    const input = await readBody(request);
    const {provider,fields = {}} = newProvider(input);
    const phone = normalizePhone(input.contact);
    if (!PHONE_RE.test(phone)) fields.contact = 'Enter a valid 10-digit Indian mobile number.';
    if (Object.keys(fields).length) return json({error:'Check the application details below.',fields},422);
    await db.prepare('INSERT INTO provider_applications (id, profile, contact_phone, submitted_at) VALUES (?, ?, ?, ?)')
      .bind(provider.id,JSON.stringify(provider),phone.slice(-10),new Date().toISOString()).run();
    return json({status:'pending'},201);
  }
  if (method === 'POST' && pathname === '/api/requests') {
    const input = await readBody(request);
    const [hidden,providers] = await Promise.all([getHidden(db),getProviders(db)]);
    const errors = validateEnquiry(input, providers.filter(provider => !hidden.has(provider.id)));
    if (Object.keys(errors).length) return json({error: 'Check the details below.', fields: errors}, 422);
    const clean = cleanEnquiry(input);
    const ref = 'LSF-' + crypto.randomUUID().slice(0, 23).replaceAll('-', '').toUpperCase();
    const createdAt = new Date().toISOString();
    const inserted = await db.prepare(
      `INSERT INTO service_requests (ref, provider_id, name, phone, locality, description, preferred_at, created_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?
       WHERE NOT EXISTS (SELECT 1 FROM hidden_providers WHERE provider_id = ?)
         AND NOT EXISTS (SELECT 1 FROM deleted_providers WHERE provider_id = ?)`
    ).bind(ref, clean.providerId, clean.name, clean.phone, clean.locality, clean.description, clean.when, createdAt, clean.providerId, clean.providerId).run();
    if (!inserted.meta.changes) throw new RequestError(409, 'This provider is no longer accepting requests.');
    return json({ref, status: 'pending'}, 201);
  }
  const track = /^\/api\/requests\/(LSF-[A-F0-9]{20})$/.exec(pathname);
  if (method === 'GET' && track) {
    const row = await db.prepare('SELECT ref, provider_id, preferred_at, created_at, status FROM service_requests WHERE ref = ?').bind(track[1]).first();
    if (!row) throw new RequestError(404, 'No request matched that reference.');
    return json({request: row});
  }
  // The hosted site is owner-only, including every admin API path.
  if (method === 'GET' && pathname === '/api/admin') {
    const [{results:requests},hidden,providers,{results:pending}] = await Promise.all([
      db.prepare('SELECT * FROM service_requests ORDER BY created_at DESC, ref DESC').all(),
      getHidden(db),
      getProviders(db),
      db.prepare('SELECT id, profile, contact_phone, submitted_at FROM provider_applications WHERE accepted_at IS NULL ORDER BY submitted_at DESC, id DESC').all(),
    ]);
    const applications = pending.map(row => ({
      id:row.id, provider:JSON.parse(row.profile), contact:row.contact_phone, submittedAt:row.submitted_at,
    }));
    return json({requests,providers,hidden:providers.filter(provider => hidden.has(provider.id)).map(provider => provider.id),applications});
  }
  const application = /^\/api\/admin\/provider-applications\/(p-[0-9a-f-]{36})$/.exec(pathname);
  if (application && ['PATCH','DELETE'].includes(method)) {
    requireSameOrigin(request);
    const id = application[1];
    if (method === 'DELETE') {
      const removed = await db.prepare('DELETE FROM provider_applications WHERE id = ? AND accepted_at IS NULL').bind(id).run();
      if (!removed.meta.changes) throw new RequestError(404,'This application is no longer pending.');
      return json({deleted:true});
    }
    const {status} = await readBody(request);
    if (status !== 'accepted') throw new RequestError(422,'Choose whether to accept the application.');
    // The database publishes the listing in the same transaction as this state change.
    const accepted = await db.prepare('UPDATE provider_applications SET accepted_at = ?, contact_phone = NULL WHERE id = ? AND accepted_at IS NULL')
      .bind(new Date().toISOString(),id).run();
    if (!accepted.meta.changes) throw new RequestError(404,'This application is no longer pending.');
    return json({accepted:true,providerId:id});
  }
  if (method === 'POST' && pathname === '/api/admin/providers') {
    const {provider,fields} = newProvider(await readBody(request));
    if (fields) return json({error:'Check the provider details below.',fields},422);
    await db.prepare('INSERT INTO custom_providers (id,profile) VALUES (?,?)').bind(provider.id,JSON.stringify(provider)).run();
    return json({provider},201);
  }
  const update = /^\/api\/admin\/requests\/(LSF-[A-F0-9]{20})$/.exec(pathname);
  if (method === 'DELETE' && update) {
    requireSameOrigin(request);
    const result = await db.prepare('DELETE FROM service_requests WHERE ref = ?').bind(update[1]).run();
    if (!result.meta.changes) throw new RequestError(404, 'This request could not be found.');
    return json({deleted:true});
  }
  if (method === 'PATCH' && update) {
    const {status} = await readBody(request);
    if (!statuses.has(status)) throw new RequestError(422, 'Choose a valid status.');
    const result = await db.prepare('UPDATE service_requests SET status = ? WHERE ref = ?').bind(status, update[1]).run();
    if (!result.meta.changes) throw new RequestError(404, 'This request could not be found.');
    return json({status});
  }
  const listing = /^\/api\/admin\/providers\/(p(?:\d+|-[0-9a-f-]{36}))$/.exec(pathname);
  if (method === 'DELETE' && listing) {
    requireSameOrigin(request);
    const id = listing[1];
    if (!(await getProviders(db)).some(provider => provider.id === id)) throw new RequestError(404, 'Provider could not be found.');
    const result = await db.prepare('INSERT OR IGNORE INTO deleted_providers (provider_id) VALUES (?)').bind(id).run();
    if (!result.meta.changes) throw new RequestError(404, 'Provider could not be found.');
    return json({deleted:true});
  }
  if (method === 'PATCH' && listing) {
    const id = listing[1];
    if (!(await getProviders(db)).some(provider => provider.id === id)) throw new RequestError(404, 'Provider could not be found.');
    const {visible} = await readBody(request);
    if (typeof visible !== 'boolean') throw new RequestError(422, 'Choose the listing visibility.');
    if (visible) {
      await db.prepare('DELETE FROM hidden_providers WHERE provider_id = ?').bind(id).run();
    } else {
      await db.prepare('INSERT OR IGNORE INTO hidden_providers (provider_id) SELECT ? WHERE NOT EXISTS (SELECT 1 FROM deleted_providers WHERE provider_id = ?)').bind(id,id).run();
    }
    return json({visible});
  }
  throw new RequestError(404, 'This page could not be found.');
}

export default {
  async fetch(request, env) {
    const {pathname} = new URL(request.url);
    if (pathname.startsWith('/api/')) {
      try { return await handleApi(request, pathname, env.DB); } catch (error) {
        if (error instanceof RequestError) return json({error: error.message}, error.status);
        console.error('Local Service Finder data operation failed:', error.message);
        return json({error: 'The directory could not complete that action. Please try again.'}, 500);
      }
    }
    if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, {status: 405, headers});
    const page = ['/', '/index.html', '/login', '/login/', '/login.html', '/admin', '/admin/', '/admin.html'].includes(pathname);
    const asset = assets[page ? '/index.html' : pathname];
    if (!asset) return new Response('Page not found', {status: 404, headers});
    const [contentType, data, etag] = asset;
    const responseHeaders = {...headers, 'Content-Type': contentType, 'Cache-Control': 'private, no-cache', ETag: etag};
    if (request.headers.get('if-none-match') === etag) return new Response(null, {status: 304, headers: responseHeaders});
    const body = request.method === 'HEAD' ? null : Uint8Array.from(atob(data), char => char.charCodeAt(0));
    return new Response(body, {headers: responseHeaders});
  },
};
