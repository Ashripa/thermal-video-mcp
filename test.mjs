import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';

const modules = resolve(process.env.MODULES_DIR || 'node_modules');
const sdk = name => import(pathToFileURL(join(modules, '@modelcontextprotocol/sdk/dist/esm/client', name)));
const { Client } = await sdk('index.js');
const { StdioClientTransport } = await sdk('stdio.js');
const dir = await mkdtemp(join(tmpdir(), 'thermal-test-'));
const video = join(dir, 'sample.mp4');
const base = 'http://127.0.0.1:19872';
const client = new Client({name:'test', version:'1.0.0'});
const relay = spawn(process.execPath, ['video-relay.mjs'], {
  env: {...process.env, PORT:'19872', RELAY_DIR:dir, PUBLIC_BASE:base, BIND_HOST:'127.0.0.1'}, stdio:'inherit'
});
try {
  execFileSync(process.env.FFMPEG_BIN || 'ffmpeg', ['-loglevel','error','-f','lavfi','-i','nullsrc=size=320x240:rate=10,geq=lum=128+100*sin(X/40+T*3)*cos(Y/30+T*2):cb=128:cr=128','-t','5','-c:v','libx264',video]);
  assert.equal(relay.exitCode, null);
  const bytes = await readFile(video);
  const form = new FormData();
  form.append('file', new Blob([bytes], {type:'video/mp4'}), 'sample.mp4');
  const res = await fetch(base+'/thermal-session-upload', {method:'POST',body:form});
  assert.equal(res.status, 201);
  const data = await res.json();
  assert.equal(data.expires_in_seconds,1800);
  assert.deepEqual(Buffer.from(await (await fetch(data.url)).arrayBuffer()), bytes);
  console.log('Relay OK');
  await client.connect(new StdioClientTransport({command: process.execPath,
    args:[join(modules,'mcp-video-analyzer/dist/index.js')],
    env:{...process.env, MCP_CACHE_DIR:dir}}));
  console.log((await client.listTools()).tools.map(t=>t.name));
  const result = await client.callTool({name:'get_frames', arguments:{url:video,options:{dense:true,maxFrames:5}}});
  const images = result.content.filter(x=>x.type==='image' && x.mimeType==='image/jpeg');
  assert.ok(images.length >= 2 && images.length <= 5, result.content[0]?.text);
  console.log('JPEG frames:', images.length);
} finally {
  relay.kill();
  if (relay.exitCode === null && !relay.signalCode) await once(relay,'exit');
  await client.close();
  await rm(dir,{recursive:true,force:true});
}
