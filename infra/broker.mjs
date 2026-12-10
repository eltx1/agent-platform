import { createServer } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';

const { BROKER_KEY, GATEWAY_TOKEN } = process.env;
if (!BROKER_KEY || !GATEWAY_TOKEN) throw new Error('Missing broker credentials');
const digest = value => createHash('sha256').update(value).digest();
const expected = digest('Bearer ' + BROKER_KEY);

createServer(async (req, res) => {
  function send(status, body) {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  }
  if (req.method !== 'POST' || req.url !== '/run') return send(404, {});
  if (!timingSafeEqual(expected, digest(req.headers.authorization || ''))) return send(401, {});
  try {
    let size = 0;
    const chunks = [];
    for await (const part of req) {
      size += part.length;
      if (size > 16384) return send(413, {});
      chunks.push(part);
    }
    let job;
    try { job = JSON.parse(Buffer.concat(chunks).toString()); } catch { return send(400, {}); }
    const { taskId, workspaceId, prompt } = job || {};
    if (job?.version !== 1 || typeof taskId !== 'string' || typeof workspaceId !== 'string' ||
        !/^[\w-]{1,80}$/.test(taskId) || !/^[\w-]{1,80}$/.test(workspaceId) ||
        req.headers['idempotency-key'] !== taskId || typeof prompt !== 'string' ||
        !prompt.trim() || prompt.length > 2000) return send(400, {});
    const session = digest(JSON.stringify([workspaceId, taskId])).toString('hex');
    const upstream = await fetch('http://127.0.0.1:24189/v1/chat/completions', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(108000),
      headers: { Authorization: 'Bearer ' + GATEWAY_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'openclaw/platform', user: session,
        messages: [{ role: 'user', content: prompt }], stream: false })
    });
    if (!upstream.ok) return send(502, {});
    const result = (await upstream.json()).choices?.[0]?.message?.content;
    if (typeof result !== 'string' || !result.trim() || result.length > 64000) return send(502, {});
    send(200, { workspaceId, taskId, result });
  } catch { send(502, {}); }
}).listen(24190, '127.0.0.1');
