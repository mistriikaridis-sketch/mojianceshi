import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  HttpError,
  composeTargetUrl,
  forwardRequest,
  prepareRequest,
  publicNetworkError,
} from './lib/forward.mjs';

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(rootDir, 'public');
const MAX_INCOMING = 12_000_000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

export function createServer() {
  return http.createServer((req, res) => {
    if (!isLoopback(req.socket.remoteAddress)) {
      sendJson(res, 403, { ok: false, error: '调试台只接受本机访问' });
      return;
    }

    let url;
    try {
      url = new URL(req.url || '/', 'http://127.0.0.1');
    } catch {
      sendJson(res, 400, { ok: false, error: '路径无效' });
      return;
    }

    if (url.pathname === '/api/forward') {
      handleForward(req, res).catch((err) => {
        if (res.headersSent) return;
        const status = err instanceof HttpError ? err.status : 500;
        const message = err instanceof HttpError ? err.message : '转发请求失败';
        sendJson(res, status, { ok: false, error: message });
      });
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { ok: false, error: '不支持的方法' });
      return;
    }

    serveStatic(url.pathname, req, res);
  });
}

function isLoopback(addr) {
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

async function handleForward(req, res) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: '请使用 POST' });
    return;
  }

  const payload = await readJson(req, MAX_INCOMING);
  const target = composeTargetUrl(payload.baseUrl, payload.path);
  const prepared = prepareRequest({
    method: payload.method,
    headerText: payload.headers,
    body: payload.body,
    apiKey: payload.apiKey,
  });

  const started = performance.now();
  try {
    const upstream = await forwardRequest(target, prepared);
    const notes = prepared.notes.slice();
    if (upstream.truncated) {
      notes.push(upstream.binary ? '响应体超过 8 MB，仅保留前 8 MB' : '响应体超过 1 MB，仅显示前 1 MB 文本');
    }
    if (upstream.status >= 300 && upstream.status < 400) {
      notes.push('未自动跟随重定向，以上为上游原始状态');
    }
    logForward(prepared.method, target, upstream.status, upstream.elapsedMs);
    sendJson(res, 200, {
      ok: true,
      request: {
        method: prepared.method,
        url: target.toString(),
        auth: prepared.auth,
        headers: prepared.displayHeaders,
      },
      status: upstream.status,
      statusText: upstream.statusText,
      elapsedMs: upstream.elapsedMs,
      headers: upstream.headers,
      body: upstream.body,
      bodyBase64: upstream.bodyBase64 || '',
      binary: Boolean(upstream.binary),
      mediaType: upstream.mediaType || '',
      byteLength: upstream.byteLength,
      truncated: upstream.truncated,
      notes,
    });
  } catch (err) {
    if (err instanceof HttpError) throw err;
    const elapsedMs = Math.round(performance.now() - started);
    logForward(prepared.method, target, 'ERR', elapsedMs);
    sendJson(res, 502, {
      ok: false,
      error: publicNetworkError(err, target.hostname),
      elapsedMs,
      request: {
        method: prepared.method,
        url: target.toString(),
        auth: prepared.auth,
        headers: prepared.displayHeaders,
      },
    });
  }
}

function logForward(method, target, status, elapsedMs) {
  // Hostname and path only. Never log the query, headers, body, or API key.
  console.log(`[proxy] ${method} ${target.hostname}${target.pathname} -> ${status} ${elapsedMs}ms`);
}

function readJson(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let failed = false;

    req.on('data', (chunk) => {
      if (failed) return;
      size += chunk.length;
      if (size > limit) {
        failed = true;
        reject(new HttpError(413, '请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (failed) return;
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text) {
        resolve({});
        return;
      }
      try {
        const value = JSON.parse(text);
        if (value == null || typeof value !== 'object' || Array.isArray(value)) {
          reject(new HttpError(400, '请求不是 JSON 对象'));
          return;
        }
        resolve(value);
      } catch {
        reject(new HttpError(400, '请求不是合法 JSON'));
      }
    });

    req.on('error', (err) => {
      if (!failed) reject(err);
    });
  });
}

function sendJson(res, status, body) {
  const payload = Buffer.from(JSON.stringify(body));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': payload.length,
  });
  res.end(payload);
}

function serveStatic(pathname, req, res) {
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  if (!rel || rel.includes('\0')) {
    sendJson(res, 400, { ok: false, error: '路径无效' });
    return;
  }

  const resolved = path.resolve(publicDir, rel);
  if (resolved !== publicDir && !resolved.startsWith(publicDir + path.sep)) {
    sendJson(res, 403, { ok: false, error: '路径无效' });
    return;
  }

  fs.readFile(resolved, (err, data) => {
    if (err) {
      if (pathname === '/favicon.ico') {
        res.writeHead(204, { 'Cache-Control': 'no-store' });
        res.end();
        return;
      }
      sendJson(res, 404, { ok: false, error: '未找到页面' });
      return;
    }

    const ext = path.extname(resolved);
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Length': data.length,
    });
    if (req.method === 'HEAD') res.end();
    else res.end(data);
  });
}

const entry = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (entry === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3780);
  const host = '127.0.0.1';
  const server = createServer();
  server.listen(port, host, () => {
    console.log(`模荐 API 调试台  http://${host}:${port}`);
  });
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') console.error(`端口 ${port} 已被占用`);
    else console.error('服务启动失败');
    process.exit(1);
  });
}
