import http from 'node:http';
import https from 'node:https';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);

const BLOCKED_HEADERS = new Set([
  'host',
  'content-length',
  'connection',
  'transfer-encoding',
  'keep-alive',
  'upgrade',
  'proxy-authorization',
  'te',
  'trailer',
  'expect',
]);

const SENSITIVE_HEADER = /authorization|api[-_]?key|token|secret|password/i;

const METHODS_WITH_EMPTY_BODY = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function composeTargetUrl(baseUrl, requestPath) {
  if (typeof baseUrl !== 'string' || !baseUrl.trim()) {
    throw new HttpError(400, '请填写域名 / Base URL');
  }

  let base;
  try {
    base = new URL(baseUrl.trim());
  } catch {
    throw new HttpError(400, '域名 / Base URL 不是合法的 URL');
  }

  if (base.protocol !== 'http:' && base.protocol !== 'https:') {
    throw new HttpError(400, '域名仅支持 http 或 https');
  }
  if (base.username || base.password) {
    throw new HttpError(400, '请不要把密钥写进域名，请使用 API Key 或请求头');
  }
  if (!base.hostname) {
    throw new HttpError(400, '域名 / Base URL 缺少主机名');
  }

  const pathPart = requestPath == null ? '' : String(requestPath).trim();
  if (/^[a-zA-Z][a-zA-Z+\-.]*:/.test(pathPart)) {
    throw new HttpError(400, '路径请填写相对路径，不要填写完整 URL');
  }

  let target;
  if (!pathPart) {
    target = base;
  } else if (pathPart.startsWith('?')) {
    target = new URL(base.pathname + pathPart, base.origin);
  } else if (pathPart.startsWith('/')) {
    target = new URL(pathPart, base.origin);
  } else {
    const pathname = base.pathname.endsWith('/') ? base.pathname : `${base.pathname}/`;
    target = new URL(pathname + pathPart, base.origin);
  }

  target.hash = '';
  return target;
}

export function parseHeaderBlock(text) {
  if (text == null || text === '') return [];
  if (typeof text !== 'string') {
    throw new HttpError(400, '请求头需要是文本');
  }

  const headers = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf(':');
    if (idx <= 0) {
      throw new HttpError(400, '有一行请求头无法解析，请使用「名称: 值」');
    }
    const name = trimmed.slice(0, idx).trim();
    const value = trimmed.slice(idx + 1).trim();
    if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(name)) {
      throw new HttpError(400, '请求头名称不合法');
    }
    headers.push({ name, value });
  }
  return headers;
}

export function prepareRequest({ method, headerText, body, apiKey }) {
  if (typeof method !== 'string' || !METHODS.has(method.toUpperCase())) {
    throw new HttpError(400, '不支持的 HTTP 方法');
  }
  const verb = method.toUpperCase();

  if (apiKey != null && typeof apiKey !== 'string') {
    throw new HttpError(400, 'API Key 需要是文本');
  }
  if (typeof apiKey === 'string' && apiKey.length > 8192) {
    throw new HttpError(400, 'API Key 过长');
  }
  if (typeof apiKey === 'string' && /[\r\n]/.test(apiKey)) {
    throw new HttpError(400, 'API Key 不能包含换行');
  }
  const key = typeof apiKey === 'string' ? apiKey.trim() : '';

  if (body != null && typeof body !== 'string') {
    throw new HttpError(400, '请求体需要是文本');
  }
  const rawBody = body == null ? '' : body;
  if (Buffer.byteLength(rawBody, 'utf8') > 8_388_608) {
    throw new HttpError(413, '请求体超过 8 MB');
  }

  const notes = [];
  const outbound = [];
  let sawAuthorization = false;

  for (const header of parseHeaderBlock(headerText)) {
    const lower = header.name.toLowerCase();
    if (BLOCKED_HEADERS.has(lower)) {
      notes.push(`已忽略请求头 ${header.name}，由调试台按协议填写`);
      continue;
    }
    if (lower === 'authorization') sawAuthorization = true;
    outbound.push(header);
  }

  let auth = 'none';
  if (sawAuthorization) {
    auth = 'manual';
    notes.push('使用请求头中的 Authorization，未改写');
  } else if (key) {
    outbound.push({ name: 'Authorization', value: `Bearer ${key}` });
    auth = 'bearer';
    notes.push('已附加 Authorization: Bearer（密钥已隐藏）');
  }

  const bodyBuffer = Buffer.from(rawBody, 'utf8');
  const sendBody = rawBody.length > 0 || METHODS_WITH_EMPTY_BODY.has(verb);
  if (sendBody) {
    outbound.push({ name: 'Content-Length', value: String(bodyBuffer.length) });
  }
  if ((verb === 'GET' || verb === 'HEAD') && rawBody.length > 0) {
    notes.push('当前方法通常不携带请求体，本次仍按填写内容转发');
  }

  return {
    method: verb,
    headers: outbound,
    body: sendBody ? bodyBuffer : Buffer.alloc(0),
    sendBody,
    auth,
    notes,
    displayHeaders: outbound
      .filter((header) => header.name.toLowerCase() !== 'content-length')
      .map(redactHeader),
  };
}

function redactHeader(header) {
  if (!SENSITIVE_HEADER.test(header.name)) {
    return { name: header.name, value: header.value, redacted: false };
  }
  const bearer = /^Bearer\s+\S+/i.test(header.value);
  return {
    name: header.name,
    value: bearer ? 'Bearer ••••' : '••••',
    redacted: true,
  };
}

export function publicNetworkError(err, hostname) {
  const host = hostname || '';
  if (err?.code === 'ENOTFOUND' || err?.code === 'EAI_AGAIN') {
    return host ? `无法解析域名：${host}` : '无法解析域名';
  }
  if (err?.code === 'ECONNREFUSED') return host ? `连接被拒绝：${host}` : '连接被拒绝';
  if (err?.code === 'ECONNRESET') return '连接被重置';
  if (err?.code === 'ETIMEDOUT' || err?.code === 'UND_ERR_CONNECT_TIMEOUT') return '上游请求超时';
  if (err?.code === 'EHOSTUNREACH' || err?.code === 'ENETUNREACH') return '网络不可达';
  if (typeof err?.code === 'string' && /CERT|TLS|SSL/i.test(err.code)) {
    return `TLS 证书校验失败（${err.code}）`;
  }
  return '转发请求失败';
}

const MAX_RESPONSE_BYTES = 1_048_576;
const MAX_MEDIA_BYTES = 8_388_608;
const TIMEOUT_MS = 300_000;

export function forwardRequest(target, prepared, { timeoutMs = TIMEOUT_MS, maxBytes = MAX_RESPONSE_BYTES } = {}) {
  const started = performance.now();
  const lib = target.protocol === 'https:' ? https : http;
  const headers = {};

  for (const header of prepared.headers) {
    const current = headers[header.name];
    if (current == null) headers[header.name] = header.value;
    else if (Array.isArray(current)) current.push(header.value);
    else headers[header.name] = [current, header.value];
  }

  return new Promise((resolve, reject) => {
    const req = lib.request(
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port || undefined,
        path: `${target.pathname}${target.search}`,
        method: prepared.method,
        headers,
        timeout: timeoutMs,
      },
      (res) => {
        const mediaType = String(res.headers['content-type'] || '');
        const binary = /^(image|audio|video)\//i.test(mediaType.split(';')[0].trim());
        const limit = binary ? Math.max(maxBytes, MAX_MEDIA_BYTES) : maxBytes;
        readLimited(res, limit)
          .then((read) => {
            const headerPairs = [];
            const raw = res.rawHeaders || [];
            for (let i = 0; i < raw.length; i += 2) {
              headerPairs.push({ name: String(raw[i]), value: String(raw[i + 1]) });
            }
            resolve({
              status: res.statusCode || 0,
              statusText: res.statusMessage || '',
              elapsedMs: Math.round(performance.now() - started),
              headers: headerPairs,
              body: binary ? `［二进制响应，${read.buffer.length} 字节］` : read.buffer.toString('utf8'),
              bodyBase64: binary ? read.buffer.toString('base64') : '',
              binary,
              mediaType,
              byteLength: read.buffer.length,
              truncated: read.truncated,
            });
          })
          .catch(reject);
      },
    );

    req.on('timeout', () => {
      req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }));
    });
    req.on('error', reject);
    if (prepared.sendBody && prepared.body.length > 0) req.write(prepared.body);
    req.end();
  });
}

function readLimited(res, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let received = 0;
    let truncated = false;
    let settled = false;

    const finish = () => {
      if (settled) return;
      settled = true;
      resolve({ buffer: Buffer.concat(chunks), truncated });
    };

    res.on('data', (chunk) => {
      if (settled) return;
      if (received + chunk.length > maxBytes) {
        const keep = maxBytes - received;
        if (keep > 0) chunks.push(chunk.subarray(0, keep));
        received = maxBytes;
        truncated = true;
        res.destroy();
        finish();
        return;
      }
      chunks.push(chunk);
      received += chunk.length;
    });
    res.on('end', finish);
    res.on('aborted', finish);
    res.on('error', (err) => {
      if (truncated || settled) {
        finish();
        return;
      }
      settled = true;
      reject(err);
    });
  });
}
