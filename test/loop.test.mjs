import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from '../server.mjs';
import { endpointFor, pickerGroups } from '../public/route.mjs';
import { buildBody } from '../public/route.mjs';
import {
  EMPTY_KEY_MESSAGE,
  presentResult,
  rejectEmptyKey,
  shouldSendOnEnter,
  shouldWatermark,
} from '../public/present.mjs';

const exec = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'public/catalog.json'), 'utf8'));

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

function tinyWav() {
  const samples = 800;
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i += 1) data.writeInt16LE(Math.round(Math.sin(i / 8) * 3000), i * 2);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(8000, 24);
  header.writeUInt32LE(16000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

function listen(server) {
  return new Promise((resolve, reject) => {
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
    server.on('error', reject);
  });
}

function close(server) {
  return new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
}

const params = {
  maxTokens: 8192,
  temperature: 1,
  topP: 1,
  topK: 50,
  frequencyPenalty: 0,
  reasoningEffort: 'high',
  enableThinking: true,
  includeImageControls: false,
  size: '3:2',
  steps: 40,
  voice: 'alex',
  speed: 1,
  volumeGainDb: 0,
  documents: [],
  images: [],
};

describe('catalog picker', () => {
  it('keeps the live OpenAI path in one field and lists every model once', () => {
    assert.equal(catalog.model_count, 112);
    assert.equal(catalog.models.length, 112);
    assert.deepEqual(catalog.supported_endpoint.openai, {
      path: '/v1/chat/completions',
      method: 'POST',
    });
    const { featured, plazaGroups } = pickerGroups(catalog.models);
    assert.equal(featured.length, 16);
    assert.deepEqual(featured.map((model) => model.model_name), [
      'qwen3.8-max',
      'qwen-image-3.0',
      'wan3.0-video-prime',
      'speech-2.8-turbo',
      'GLM-5.3',
      'GLM-Image',
      'CogVideoX-3',
      'MiniMax-M3',
      'image-01',
      'MiniMax-Hailuo-2.3',
      'speech-2.8-hd',
      'DeepSeek-V4.1-Flash',
      'deepseek-v4-pro',
      'doubao-seed-2.1-pro',
      'doubao-seedance-2-0-260128',
      'doubao-seedream-5-0-pro-260628',
    ]);
    const plaza = plazaGroups.flatMap(([, list]) => list.map((model) => model.model_name));
    assert.equal(new Set([...featured.map((model) => model.model_name), ...plaza]).size, 112);
    assert.equal(plaza.includes('DeepSeek-V4.1-Flash'), false);
    assert.equal(plazaGroups.every(([vendor]) => vendor.length > 0), true);
  });

  it('routes video models by their own endpoint type', () => {
    const video = catalog.models.find((model) => model.model_name === 'wan3.0-video-prime');
    const openaiVideo = catalog.models.find((model) => model.model_name === 'happyhorse-1.1-t2v');
    assert.equal(endpointFor(video, catalog.supported_endpoint).path, '/v1/images/generations');
    assert.equal(endpointFor(openaiVideo, catalog.supported_endpoint).path, '/v1/chat/completions');
  });
});

describe('result presentation', () => {
  it('watermarks only image and video, and blocks an empty key', () => {
    assert.equal(shouldWatermark('image'), true);
    assert.equal(shouldWatermark('video'), true);
    assert.equal(shouldWatermark('text'), false);
    assert.equal(shouldWatermark('audio'), false);
    assert.equal(shouldWatermark('error'), false);
    assert.equal(rejectEmptyKey(''), EMPTY_KEY_MESSAGE);
    assert.equal(rejectEmptyKey('  '), EMPTY_KEY_MESSAGE);
    assert.equal(rejectEmptyKey(' person-key '), '');
    assert.equal(shouldSendOnEnter({ key: 'Enter', shiftKey: false, isComposing: false }), true);
    assert.equal(shouldSendOnEnter({ key: 'Enter', shiftKey: true, isComposing: false }), false);
  });

  it('puts the footer, the key field, and the mark style on the page', () => {
    const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
    const css = fs.readFileSync(path.join(root, 'public/style.css'), 'utf8');
    const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
    assert.match(html, /内容由人工智能生成/);
    assert.match(html, /可能不完全准确，仅供参考。请遵守平台服务条款及适用的法律法规/);
    const keyTag = html.match(/<input\b[^>]*id="api-key"[^>]*>/s)[0];
    assert.match(keyTag, /type="password"/);
    assert.equal(keyTag.includes('value='), false);
    assert.match(app, /shouldWatermark\(presentation\.kind\)/);
    assert.match(app, /AI生成/);
    const mark = css.slice(css.indexOf('.ai-mark {'), css.indexOf('.loading'));
    assert.match(mark, /#c8c8c8/);
    assert.equal(/background\s*:/.test(mark), false);
  });
});

describe('mock round trip', () => {
  let upstream;
  let app;
  let upstreamPort;
  let appPort;
  let mp4;
  const seen = [];
  const logs = [];
  let originalLog;

  before(async () => {
    await exec('ffmpeg', [
      '-y',
      '-f', 'lavfi',
      '-i', 'color=c=black:s=16x16:d=0.2',
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart',
      '/tmp/modelrec-tiny.mp4',
    ], { timeout: 20000 });
    mp4 = fs.readFileSync('/tmp/modelrec-tiny.mp4');
    const wav = tinyWav();

    originalLog = console.log;
    console.log = (...args) => {
      logs.push(args.join(' '));
    };

    upstream = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let model = '';
        try {
          model = JSON.parse(raw).model || '';
        } catch {
          model = '';
        }
        seen.push({
          url: req.url,
          authorization: req.headers.authorization || '',
          model,
          raw,
        });
        if (req.url === '/v1/chat/completions') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ choices: [{ message: { content: 'mock-text-ok' } }] }));
          return;
        }
        if (req.url === '/v1/images/generations' && model === 'wan3.0-video-prime') {
          res.writeHead(200, { 'Content-Type': 'video/mp4' });
          res.end(mp4);
          return;
        }
        if (req.url === '/v1/images/generations') {
          res.writeHead(200, { 'Content-Type': 'image/png' });
          res.end(PNG);
          return;
        }
        if (req.url === '/api-ws/v1/inference' || req.url === '/v1/t2a_v2') {
          res.writeHead(200, { 'Content-Type': 'audio/wav' });
          res.end(wav);
          return;
        }
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('missing');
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

  async function roundTrip(modelName, mode, apiKey) {
    const model = catalog.models.find((item) => item.model_name === modelName);
    const endpoint = endpointFor(model, catalog.supported_endpoint);
    const body = buildBody({
      model,
      prompt: '测试一句',
      endpointType: endpoint.type,
      params: { ...params, includeImageControls: mode === 'image' },
    });
    const response = await fetch(`http://127.0.0.1:${appPort}/api/forward`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        baseUrl: `http://127.0.0.1:${upstreamPort}`,
        apiKey,
        method: endpoint.method,
        path: endpoint.path,
        headers: 'Content-Type: application/json',
        body: JSON.stringify(body),
      }),
    });
    const data = await response.json();
    return {
      endpoint,
      requestBody: body,
      data,
      presentation: presentResult(mode, data),
    };
  }

  it('shows text, image, video, and audio from the mock, using the key typed for that request', async () => {
    const cases = [
      ['DeepSeek-V4.1-Flash', 'chat', 'text', 'person-key-alpha'],
      ['qwen-image-3.0', 'image', 'image', 'person-key-beta'],
      ['wan3.0-video-prime', 'video', 'video', 'person-key-gamma'],
      ['speech-2.8-turbo', 'speech', 'audio', 'person-key-delta'],
    ];

    for (const [modelName, mode, kind, apiKey] of cases) {
      const result = await roundTrip(modelName, mode, apiKey);
      assert.equal(result.data.ok, true, modelName);
      assert.equal(result.data.status, 200, modelName);
      assert.equal(result.presentation.kind, kind, modelName);
      const hit = seen.at(-1);
      assert.equal(hit.authorization, `Bearer ${apiKey}`);
      assert.equal(hit.model, modelName);
      assert.equal(hit.raw.includes(apiKey), false);
      assert.equal(JSON.stringify(result.data.request).includes(apiKey), false);
      assert.equal(logs.some((line) => line.includes(apiKey)), false);
      if (kind === 'text') assert.equal(result.presentation.text, 'mock-text-ok');
      if (kind === 'image') assert.match(result.presentation.url, /^data:image\/png;base64,/);
      if (kind === 'video') assert.match(result.presentation.url, /^data:video\/mp4;base64,/);
      if (kind === 'audio') assert.match(result.presentation.url, /^data:audio\/wav;base64,/);
    }

    assert.equal(seen[0].url, '/v1/chat/completions');
    assert.equal(seen[1].url, '/v1/images/generations');
    assert.equal(seen[2].url, '/v1/images/generations');
    assert.equal(seen[3].url, '/api-ws/v1/inference');
  });
});
