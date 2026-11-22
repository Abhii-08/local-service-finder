import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {mkdir, readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {adminCredential, localAuth} from './local-auth.mjs';
import {PHONE_RE, normalizePhone} from '../public/validate.js';

await import('./build.mjs');
const {default: worker} = await import('../dist/server/index.js');
const directory = new URL('../.data/',import.meta.url);
await mkdir(directory,{recursive:true,mode:0o700});
const sqlite = new DatabaseSync(fileURLToPath(new URL('local.sqlite',directory)));
sqlite.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
const migrations = new URL('../drizzle/',import.meta.url);
const journal = JSON.parse(await readFile(new URL('meta/_journal.json',migrations),'utf8'));
for (const {tag} of journal.entries) {
  const schema = await readFile(new URL(tag + '.sql',migrations),'utf8');
  sqlite.exec(schema.replaceAll('CREATE TABLE ', 'CREATE TABLE IF NOT EXISTS ').replaceAll('CREATE INDEX ', 'CREATE INDEX IF NOT EXISTS ').replaceAll('CREATE TRIGGER ', 'CREATE TRIGGER IF NOT EXISTS '));
}
const configuredPhone = normalizePhone(process.env.LSF_TEST_PHONE);
if (configuredPhone && !PHONE_RE.test(configuredPhone)) throw new Error('LSF_TEST_PHONE must be a valid Indian mobile number.');
const credential = await adminCredential(directory);
const auth = localAuth(sqlite, credential.password, configuredPhone ? '91' + configuredPhone.slice(-10) : '');

const db = {
  prepare(sql) {
    const statement = sqlite.prepare(sql);
    let values = [];
    return {
      bind(...args) { values = args; return this; },
      all() { return {results: statement.all(...values)}; },
      first() { return statement.get(...values); },
      run() { return {meta: {changes: statement.run(...values).changes}}; },
    };
  },
  batch(statements) { return statements.map(statement => statement.all()); },
};
const argument = name => {
  const index = process.argv.indexOf(name);
  return index < 0 ? undefined : process.argv[index + 1];
};
const host = argument('--host') || '127.0.0.1';
const port = Number(argument('--port') || process.env.PORT || 3000);
if (!['127.0.0.1','localhost'].includes(host)) throw new Error('This local preview must listen on loopback.');
const server = createServer(async (incoming, outgoing) => {
  try {
    if (!/^(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(incoming.headers.host || '')) {
      outgoing.writeHead(400);
      outgoing.end('Use the loopback URL printed in the terminal.');
      return;
    }
    const buffers = [];
    let length = 0;
    for await (const chunk of incoming) {
      length += chunk.length;
      if (length > 16000) {
        outgoing.writeHead(413,{'Connection':'close'});
        outgoing.end('Request too large');
        return;
      }
      buffers.push(chunk);
    }
    const request = new Request(`http://${incoming.headers.host}${incoming.url}`, {
      method: incoming.method,
      headers: incoming.headers,
      body: buffers.length ? Buffer.concat(buffers) : undefined,
    });
    const response = await auth(request) ?? await worker.fetch(request, {DB: db});
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.error(error);
    outgoing.writeHead(500);
    outgoing.end('Preview error');
  }
});
server.on('error',error => {
  if (error.code === 'EADDRINUSE') {
    console.error(`Port ${port} is already in use. Stop the earlier server with Ctrl+C and run npm start again.`);
    process.exitCode = 1;
  } else {
    console.error('The local server could not start:',error.message);
    process.exitCode = 1;
  }
});
server.listen(port,host,() => {
  const address = server.address();
  const url = `http://${host === 'localhost' ? 'localhost' : '127.0.0.1'}:${address.port}`;
  console.log(`Local Service Finder is running.
Website:  ${url}/
Customer: ${url}/login
Admin:    ${url}/admin
${credential.note}`);
});
