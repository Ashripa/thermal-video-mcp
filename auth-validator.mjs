import { createHash } from 'node:crypto';
import { createServer } from 'node:http';

const validationUrl = process.env.VALIDATION_MCP_URL;
const ownAgentValidationUrl = process.env.OWNAGENT_VALIDATION_URL;
const cache = new Map();
const cacheMs = 30 * 60 * 1000;

function cacheKey(value) {
  return createHash('sha256').update(value).digest('hex');
}

async function isValidBearer(authorization) {
  if (!validationUrl || !/^Bearer\s+\S+$/i.test(authorization || '')) return false;

  const key = cacheKey(authorization);
  if ((cache.get(key) || 0) > Date.now()) return true;

  try {
    const response = await fetch(validationUrl, {
      method: 'POST',
      headers: {
        Authorization: authorization,
        Accept: 'application/json, text/event-stream',
        'Content-Type': 'application/json',
        'MCP-Protocol-Version': '2025-03-26',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'thermal-auth-check',
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'thermal-video-auth-validator', version: '1.0.0' },
        },
      }),
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) return false;
    await response.arrayBuffer();
    cache.set(key, Date.now() + cacheMs);
    return true;
  } catch {
    return false;
  }
}

async function isOwnAgentBearer(authorization) {
  if (!ownAgentValidationUrl || !/^Bearer\s+\S+$/i.test(authorization || '')) return false;
  const key = `ownagent:${cacheKey(authorization)}`;
  if ((cache.get(key) || 0) > Date.now()) return true;
  try {
    const response = await fetch(ownAgentValidationUrl, { headers: { Authorization: authorization }, signal: AbortSignal.timeout(12000) });
    if (!response.ok) return false;
    await response.arrayBuffer();
    cache.set(key, Date.now() + cacheMs);
    return true;
  } catch { return false; }
}

createServer(async (request, response) => {
  if (request.method !== 'GET' || !['/verify', '/verify-ownagent'].includes(request.url)) {
    response.writeHead(404).end();
    return;
  }
  const valid = request.url === '/verify-ownagent'
    ? await isOwnAgentBearer(request.headers.authorization)
    : await isValidBearer(request.headers.authorization);
  response.writeHead(valid ? 204 : 401).end();
}).listen(8081, '0.0.0.0');
