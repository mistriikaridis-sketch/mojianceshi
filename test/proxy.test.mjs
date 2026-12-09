import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { composeTargetUrl, prepareRequest } from '../lib/forward.mjs';
import { createServer } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KEY = 'session-key-do-not-log-7f3a';

function listen(server) {
  return new Promise((resolve, reject) => {
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
    server.on('error', reject);
  });
}

function close(server) {
  return new Promise((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}

describe('composeTargetUrl', () => {
  it('joins an absolute path to the origin', () => {
    const url = composeTargetUrl('http://127.0.0.1:9/v1', '/health');
    assert.equal(url.href, 'http://127.0.0.1:9/health');
  });

  it('joins a relative path onto the base path', () => {
    const url = composeTargetUrl('http://127.0.0.1:9/v1/', 'items');
    assert.equal(url.href, 'http://127.0.0.1:9/v1/items');
  });

  it('keeps the query string typed in the path', () => {
    const url = composeTargetUrl('https://example.com', '/search?q=1');
    assert.equal(url.href, 'https://example.com/search?q=1');
  });

  it('rejects missing, non-http, and credentialed base URLs', () => {
    assert.throws(() => composeTargetUrl('  ', '/x'), /请填写域名/);
    assert.throws(() => composeTargetUrl('ftp://example.com', '/x'), /http 或 https/);
    assert.throws(() => composeTargetUrl('https://user:secret@example.com', '/x'), /不要把密钥写进域名/);
    assert.throws(() => composeTargetUrl('https://example.com', 'https://elsewhere/x'), /相对路径/);
  });
});

describe('prepareRequest', () => {
  it('adds a bearer token when Authorization is absent', () => {
    const prepared = prepareRequest({
      method: 'post',
      headerText: 'Content-Type: application/json\n# comment\n',
      body: '{"a":1}',
      apiKey: KEY,
    });
    const authorization = prepared.headers.find((header) => header.name === 'Authorization');
    assert.equal(authorization.value, `Bearer ${KEY}`);
    assert.equal(prepared.displayHeaders.find((header) => header.name === 'Authorization').value, 'Bearer ••••');
    assert.equal(JSON.stringify(prepared.displayHeaders).includes(KEY), false);
  });

  it('does not overwrite a manual Authorization header', () => {
    const prepared = prepareRequest({
      method: 'GET',
      headerText: 'Authorization: Bearer manual-token',
      body: '',
      apiKey: KEY,
    });
    assert.equal(prepared.auth, 'manual');
    const authorization = prepared.headers.filter((header) => header.name === 'Authorization');
    assert.equal(authorization.length, 1);
    assert.equal(authorization[0].value, 'Bearer manual-token');
    assert.equal(prepared.sendBody, false);
  });

  it('rejects a broken header line without echoing the line', () => {
    assert.throws(
      () => prepareRequest({ method: 'GET', headerText: 'not a header', body: '', apiKey: '' }),
      /无法解析/,
    );
  });
});

describe('debug console', { concurrency: 1 }, () => {
  let upstream;
  let upstreamPort;
  let app;
  let appPort;
  let logs;
  let originalLog;
  const hits = { elsewhere: 0, probe: 0 };

  before(async () => {
    originalLog = console.log;
    logs = [];
    console.log = (...args) => {
      logs.push(args.join(' '));
    };

    upstream = http.createServer((req, res) => {
      if (req.url.startsWith('/redirect')) {
        res.writeHead(302, { Location: '/elsewhere', 'X-Upstream': 'redirect' });
        res.end();
        return;
      }
      if (req.url.startsWith('/elsewhere')) {
        hits.elsewhere += 1;
        res.writeHead(200);
        res.end('followed');
        return;
      }
      if (req.url.startsWith('/wide')) {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('x'.repeat(1_200_000));
        return;
      }

      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        hits.probe += 1;
        const body = Buffer.concat(chunks).toString('utf8');
        res.writeHead(201, { 'Content-Type': 'application/json', 'X-Upstream': 'echo' });
        res.end(JSON.stringify({
          method: req.method,
          url: req.url,
          authorization: req.headers.authorization || '',
          contentType: req.headers['content-type'] || '',
          body,
        }));
      });
    });

    app = createServer();
    upstreamPort = await listen(upstream);
    appPort = await listen(app);
  });

  after(async () => {
    console.log = originalLog;
    await close(app);
    await close(upstream);
  });

  async function forward(payload) {
    const response = await fetch(`http://127.0.0.1:${appPort}/api/forward`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return { status: response.status, json: await response.json() };
  }

  it('forwards method, path, header, and body, and hides the key from logs', async () => {
    logs.length = 0;
    const result = await forward({
      baseUrl: `http://127.0.0.1:${upstreamPort}/v1`,
      path: 'probe',
      method: 'POST',
      headers: 'Content-Type: application/json',
      body: '{"probe":true}',
      apiKey: KEY,
    });

    assert.equal(result.status, 200);
    assert.equal(result.json.ok, true);
    assert.equal(result.json.status, 201);
    assert.equal(result.json.statusText, 'Created');
    assert.equal(typeof result.json.elapsedMs, 'number');
    assert.ok(result.json.headers.some((header) => header.name.toLowerCase() === 'x-upstream' && header.value === 'echo'));
    const echoed = JSON.parse(result.json.body);
    assert.equal(echoed.method, 'POST');
    assert.equal(echoed.url, '/v1/probe');
    assert.equal(echoed.authorization, `Bearer ${KEY}`);
    assert.equal(echoed.contentType, 'application/json');
    assert.equal(echoed.body, '{"probe":true}');
    assert.equal(result.json.request.url, `http://127.0.0.1:${upstreamPort}/v1/probe`);
    assert.equal(JSON.stringify(result.json.request).includes(KEY), false);
    assert.equal(logs.some((line) => line.includes(KEY)), false);
    assert.equal(logs.some((line) => line.includes('?')), false);
    assert.match(logs.at(-1), /POST 127\.0\.0\.1\/v1\/probe -> 201 /);
  });

  it('returns the redirect itself and does not follow it', async () => {
    const result = await forward({
      baseUrl: `http://127.0.0.1:${upstreamPort}`,
      path: '/redirect',
      method: 'GET',
      headers: '',
      body: '',
      apiKey: '',
    });
    assert.equal(result.json.status, 302);
    assert.ok(result.json.headers.some((header) => header.name.toLowerCase() === 'location' && header.value === '/elsewhere'));
    assert.equal(hits.elsewhere, 0);
    assert.match(result.json.notes.join('\n'), /未自动跟随重定向/);
  });

  it('truncates a large response body', async () => {
    const result = await forward({
      baseUrl: `http://127.0.0.1:${upstreamPort}`,
      path: '/wide',
      method: 'GET',
      headers: '',
      body: '',
      apiKey: '',
    });
    assert.equal(result.json.truncated, true);
    assert.equal(result.json.byteLength, 1_048_576);
    assert.match(result.json.notes.join('\n'), /超过 1 MB/);
  });

  it('rejects an empty base URL and does not require a key', async () => {
    const result = await forward({
      baseUrl: '',
      path: '/health',
      method: 'GET',
      headers: '',
      body: '',
      apiKey: '',
    });
    assert.equal(result.status, 400);
    assert.match(result.json.error, /请填写域名/);
  });

  it('serves the empty Chinese debug page', async () => {
    const response = await fetch(`http://127.0.0.1:${appPort}/`);
    const html = await response.text();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.match(html, /模荐 API 调试台/);
    assert.match(html, /文本对话/);
    assert.match(html, /图像生成/);
    assert.match(html, /视频生成/);
    assert.match(html, /语音合成/);
    assert.match(html, /请输入提示词/);
    assert.match(html, /音量增益/);
    assert.match(html, /音色/);
    assert.match(html, /value="alex"/);
    assert.match(html, /原始响应/);
    assert.match(html, /type="password"/);
    assert.match(html, /id="api-key"/);
    assert.match(html, /aria-pressed="true">文本对话/);
    assert.match(html, /value="https:\/\/heylifecode\.com"/);
    assert.match(html, /内容由人工智能生成/);
    assert.match(html, /可能不完全准确，仅供参考。请遵守平台服务条款及适用的法律法规/);
    assert.equal(html.includes('MOSS-TTSD'), false);
    assert.equal(html.includes('localStorage'), false);
    const keyTag = html.match(/<input\b[^>]*id="api-key"[^>]*>/s)[0];
    assert.equal(keyTag.includes('value='), false);

    const outside = await new Promise((resolve, reject) => {
      const req = http.request(
        { hostname: '127.0.0.1', port: appPort, path: '/../server.mjs', method: 'GET' },
        (res) => {
          const chunks = [];
          res.on('data', (chunk) => chunks.push(chunk));
          res.on('end', () => resolve({
            status: res.statusCode,
            body: Buffer.concat(chunks).toString('utf8'),
          }));
        },
      );
      req.on('error', reject);
      req.end();
    });
    assert.notEqual(outside.status, 200);
    assert.equal(outside.body.includes('createServer'), false);
  });

  it('reports a refused connection without returning the API key', async () => {
    const closed = http.createServer();
    const closedPort = await listen(closed);
    await close(closed);
    const result = await forward({
      baseUrl: `http://127.0.0.1:${closedPort}`,
      path: '/health',
      method: 'GET',
      headers: '',
      body: '',
      apiKey: KEY,
    });
    assert.equal(result.status, 502);
    assert.match(result.json.error, /连接被拒绝|转发请求失败|网络不可达/);
    assert.equal(JSON.stringify(result.json).includes(KEY), false);
    assert.equal(logs.some((line) => line.includes(KEY)), false);
  });
});

describe('source boundaries', () => {
  const files = ['README.md', 'public/index.html', 'public/app.js', 'public/style.css', 'server.mjs', 'lib/forward.mjs'];

  it('does not preset endpoints, secrets, generation UI, or localStorage', () => {
    const banned = [
      'audio/speech',
      'localStorage.',
      '文生图',
      '生成图片',
      '生成视频',
      '生成音频',
      '开始对话',
      'sk-',
      'api.modelrec',
    ];
    for (const file of files) {
      const text = fs.readFileSync(path.join(root, file), 'utf8');
      for (const phrase of banned) {
        assert.equal(text.includes(phrase), false, `${file} contains ${phrase}`);
      }
    }
  });

  it('keeps the page to paper, ink, and hairlines', () => {
    const css = fs.readFileSync(path.join(root, 'public/style.css'), 'utf8');
    assert.match(css, /#f6f3ec/i);
    assert.match(css, /#1c1b19/i);
    assert.equal(/gradient/i.test(css), false);
    assert.equal(/box-shadow/i.test(css), false);
    assert.equal(/text-shadow/i.test(css), false);
  });
});
