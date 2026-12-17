import { createWriteStream, createReadStream, existsSync, statSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

const port = Number(process.env.PORT || 8082);
const store = process.env.RELAY_DIR || '/data';
const publicBase = process.env.PUBLIC_BASE || 'http://127.0.0.1:18080';
const ttlMs = 30 * 60 * 1000;
const maxBytes = 750 * 1024 * 1024;
const sessionUploadMaxBytes = 100 * 1024 * 1024;
const idPattern = /^[A-Za-z0-9_-]{32,128}$/;
const entries = new Map();

await mkdir(store, { recursive: true });
function clean() {
  const now = Date.now();
  for (const [id, entry] of entries) {
    if (entry.expiresAt > now) continue;
    entries.delete(id);
    rm(path.join(store, id), { force: true }).catch(() => {});
  }
}
setInterval(clean, 60_000).unref();
function cors(res) {
  if (process.env.CORS_ORIGIN) res.setHeader('Access-Control-Allow-Origin', process.env.CORS_ORIGIN);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'content-type, authorization');
  res.setHeader('Access-Control-Max-Age', '600');
}
function send(res, status, body = '') { res.writeHead(status); res.end(body); }
function newId() { return randomBytes(32).toString('base64url'); }

function acceptSessionUpload(req, res) {
  const chunks = [];
  let received = 0;
  req.on('data', chunk => {
    received += chunk.length;
    if (received > sessionUploadMaxBytes) req.destroy();
    else chunks.push(chunk);
  });
  req.on('error', () => { if (!res.headersSent) send(res, 400, 'invalid upload'); });
  req.on('end', async () => {
    if (received > sessionUploadMaxBytes) return send(res, 413, 'video too large');
    const contentType = String(req.headers['content-type'] || '');
    const boundary = /boundary=([^;]+)/i.exec(contentType)?.[1]?.replace(/^"|"$/g, '');
    if (!boundary) return send(res, 400, 'expected multipart upload');
    const body = Buffer.concat(chunks);
    const headerEnd = body.indexOf('\r\n\r\n');
    const tail = Buffer.from(`\r\n--${boundary}`);
    const fileEnd = headerEnd < 0 ? -1 : body.indexOf(tail, headerEnd + 4);
    if (fileEnd < 0) return send(res, 400, 'missing video file');
    const partHeader = body.subarray(0, headerEnd).toString('utf8');
    if (!/name="file"/i.test(partHeader)) return send(res, 400, 'missing video file');

    const id = newId();
    try { await writeFile(path.join(store, id), body.subarray(headerEnd + 4, fileEnd), { mode: 0o600, flag: 'wx' }); } catch { return send(res, 507); }
    entries.set(id, { expiresAt: Date.now() + ttlMs, type: "video/mp4" });
    res.setHeader('content-type', 'application/json');
    send(res, 201, JSON.stringify({ url: `${publicBase}/thermal-media/${id}.mp4`, expires_in_seconds: ttlMs / 1000 }));
  });
}

http.createServer((req, res) => {
  clean();
  const url = URL.parse(req.url, 'http://localhost'); if (!url) return send(res, 400);
  if (req.method === 'OPTIONS' && url.pathname.startsWith('/thermal-upload/')) { cors(res); return send(res, 204); }
  const upload = url.pathname.match(/^\/thermal-upload\/([A-Za-z0-9_-]+)$/);
  if (req.method === 'POST' && upload) {
    cors(res);
    const id = upload[1];
    const length = Number(req.headers['content-length'] || 0);
    if (!idPattern.test(id) || length > maxBytes) return send(res, 413, 'video too large');
    const filename = path.join(store, id);
    let received = 0;
    const output = createWriteStream(filename, { flags: 'wx' });
    const abort = () => { output.destroy(); rm(filename, { force: true }).catch(() => {}); };
    req.on('data', chunk => { received += chunk.length; if (received > maxBytes) { req.destroy(); abort(); } });
    req.on("aborted", () => { if (output.bytesWritten) abort(); });
    output.on('error', () => { if (!res.headersSent) send(res, 409, 'upload unavailable'); });
    output.on('finish', () => {
      entries.set(id, { expiresAt: Date.now() + ttlMs, type: "video/mp4" });
      res.setHeader('content-type', 'application/json');
      send(res, 201, JSON.stringify({ expires_in_seconds: ttlMs / 1000 }));
    });
    req.pipe(output);
    return;
  }
  // The gateway authenticates all uploads. The agent
  // upload_session_file tool sends the session attachment as multipart/form-data.
  if (req.method === 'POST' && url.pathname === '/thermal-session-upload') {
    acceptSessionUpload(req, res);
    return;
  }
  const media = url.pathname.match(/^\/thermal-media\/([A-Za-z0-9_-]+)\.mp4$/);
  if (req.method === 'GET' && media) {
    const id = media[1], entry = entries.get(id), filename = path.join(store, id);
    if (!idPattern.test(id) || !entry || !existsSync(filename)) return send(res, 404);
    res.writeHead(200, { 'Content-Type': entry.type, 'Content-Length': statSync(filename).size, 'Cache-Control': 'no-store' });
    createReadStream(filename).on("error", () => res.destroy()).pipe(res);
    return;
  }
  if (req.method === 'GET' && url.pathname === '/relay-healthz') return send(res, 200, 'ok');
  return send(res, 404);
}).listen(port, process.env.BIND_HOST || '0.0.0.0');
