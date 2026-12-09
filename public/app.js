import { buildBody, defaultModelName, endpointFor, pickerGroups, TABS } from './route.mjs';
import {
  LOADING_MESSAGE,
  presentResult,
  rejectEmptyKey,
  shouldSendOnEnter,
  shouldWatermark,
} from './present.mjs';

const STORAGE_KEY = 'modelrec-debug-console-v4';

const CHIPS = {
  chat: ['用三句话打个招呼', '把今天写成一句短讯', '用一句话解释什么是接口'],
  image: ['白纸上的一支毛笔', '晨雾里的空庭院', '一只白瓷杯'],
  video: ['纸灯慢慢亮起', '雨落在石阶上', '风吹动一层薄帘'],
  speech: ['你好，这是一段测试', '今天的风很轻', '请把这句话读出来'],
  vision: ['描述画面里的内容', '图中有哪些文字', '这是什么场景'],
  translate: ['把这句话译成英文', '译成更口语的中文', '保留术语，译成日文'],
  extract: ['抽出时间、地点和人物', '整理成条目', '按要点列出'],
  embed: ['接口调试', '清晨的庭院', '一张白纸'],
  rerank: ['哪一条在说明接口调试'],
  other: ['请根据这句话回答', '把这句话写得更短', '列出三个要点'],
};

const navButtons = [...document.querySelectorAll('.nav button')];
const fields = {
  baseUrl: document.querySelector('#base-url'),
  apiKey: document.querySelector('#api-key'),
  model: document.querySelector('#model'),
  maxTokens: document.querySelector('#max-tokens'),
  temperature: document.querySelector('#temperature'),
  topP: document.querySelector('#top-p'),
  topK: document.querySelector('#top-k'),
  frequency: document.querySelector('#frequency'),
  thinking: document.querySelector('#thinking'),
  reasoning: document.querySelector('#reasoning'),
  steps: document.querySelector('#steps'),
  seed: document.querySelector('#seed'),
  negative: document.querySelector('#negative'),
  speed: document.querySelector('#speed'),
  gain: document.querySelector('#gain'),
  voice: document.querySelector('#voice'),
  documents: document.querySelector('#documents'),
  prompt: document.querySelector('#prompt'),
};

const ui = {
  title: document.querySelector('#function-title'),
  route: document.querySelector('#route-line'),
  banner: document.querySelector('#banner-model'),
  canvas: document.querySelector('#canvas'),
  chips: document.querySelector('#chips'),
  hint: document.querySelector('#hint'),
  send: document.querySelector('#send'),
  attach: document.querySelector('#attach'),
  file: document.querySelector('#file'),
  attachments: document.querySelector('#attachments'),
  inspector: document.querySelector('#inspector'),
  status: document.querySelector('#status-value'),
  elapsed: document.querySelector('#elapsed-value'),
  requestLine: document.querySelector('#request-line'),
  requestBody: document.querySelector('#request-body'),
  responseHeaders: document.querySelector('#response-headers'),
  responseBody: document.querySelector('#response-body'),
  toggleKey: document.querySelector('#toggle-key'),
  addCompare: document.querySelector('#add-compare'),
  compareWrap: document.querySelector('#compare-wrap'),
};

const panels = {
  chat: document.querySelector('#panel-chat'),
  image: document.querySelector('#panel-image'),
  speech: document.querySelector('#panel-speech'),
  embed: null,
  rerank: document.querySelector('#panel-rerank'),
};

let catalog = null;
let mode = 'chat';
const chosen = {};
const attachments = [];
let compareSelect = null;

function currentModel() {
  return catalog?.models.find((model) => model.model_name === fields.model.value) || null;
}

function currentTab() {
  return TABS.find((tab) => tab.id === mode) || TABS[0];
}

function fillModels(selected) {
  const { featured, plazaGroups } = pickerGroups(catalog.models);
  fields.model.replaceChildren();
  const common = document.createElement('optgroup');
  common.label = '常用';
  for (const model of featured) common.appendChild(modelOption(model));
  fields.model.appendChild(common);
  for (const [vendor, list] of plazaGroups) {
    const group = document.createElement('optgroup');
    group.label = `模型广场 · ${vendor}`;
    for (const model of list) group.appendChild(modelOption(model));
    fields.model.appendChild(group);
  }
  if (selected && [...fields.model.options].some((option) => option.value === selected)) {
    fields.model.value = selected;
  }
  if (compareSelect) refillCompare();
}

function modelOption(model) {
  const option = document.createElement('option');
  option.value = model.model_name;
  option.textContent = model.model_name;
  const type = model.supported_endpoint_types?.[0] || '';
  option.title = `${model.vendor_name || '未标明'} · ${type}`;
  return option;
}

function refillCompare() {
  if (!compareSelect) return;
  const current = compareSelect.value;
  compareSelect.replaceChildren();
  const empty = document.createElement('option');
  empty.value = '';
  empty.textContent = '不对比';
  compareSelect.appendChild(empty);
  for (const option of fields.model.options) {
    compareSelect.appendChild(option.cloneNode(true));
  }
  compareSelect.value = [...compareSelect.options].some((option) => option.value === current) ? current : '';
}

function readParams() {
  const size = document.querySelector('.size[aria-pressed="true"]')?.dataset.size || '';
  return {
    maxTokens: Number(fields.maxTokens.value),
    temperature: Number(fields.temperature.value),
    topP: Number(fields.topP.value),
    topK: Number(fields.topK.value),
    frequencyPenalty: Number(fields.frequency.value),
    reasoningEffort: fields.reasoning.value,
    enableThinking: fields.thinking.value === 'true',
    includeImageControls: currentTab().panel === 'image',
    size,
    steps: Number(fields.steps.value),
    seed: fields.seed.value.trim(),
    negativePrompt: fields.negative.value.trim(),
    voice: fields.voice.value.trim() || 'alex',
    speed: Number(fields.speed.value),
    volumeGainDb: Number(fields.gain.value),
    documents: fields.documents.value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
    images: attachments.map((item) => item.dataUrl),
  };
}

function applyMode(next) {
  if (catalog && fields.model.value) chosen[mode] = fields.model.value;
  mode = next;
  const tab = currentTab();
  ui.title.textContent = tab.title;
  for (const button of navButtons) {
    button.setAttribute('aria-pressed', button.dataset.mode === mode ? 'true' : 'false');
  }
  for (const [name, panel] of Object.entries(panels)) {
    if (panel) panel.hidden = name !== tab.panel;
  }
  ui.addCompare.hidden = mode !== 'chat' && mode !== 'video';
  const fallback = defaultModelName(mode, catalog.models);
  fillModels(chosen[mode] || fallback);
  fields.prompt.placeholder = CHIPS[mode]
    ? (mode === 'chat' || mode === 'video' || mode === 'vision'
      ? '请输入提示词（粘贴可上传部分图片，删除可清除图片）'
      : '请输入提示词')
    : '请输入提示词';
  renderChips();
  renderAttachments();
  updateRoute();
  ui.hint.textContent = '';
}

function updateRoute() {
  const model = currentModel();
  ui.banner.textContent = model?.model_name || '模型';
  if (!model) {
    ui.route.textContent = '没有可发送的模型';
    ui.attach.hidden = true;
    return;
  }
  try {
    const endpoint = endpointFor(model, catalog.supported_endpoint);
    ui.route.textContent = `${endpoint.method} ${endpoint.path}`;
    ui.attach.hidden = endpoint.type !== 'openai';
  } catch (error) {
    ui.route.textContent = error.message;
    ui.attach.hidden = true;
  }
}

function renderChips() {
  ui.chips.replaceChildren();
  for (const text of CHIPS[mode] || []) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'chip';
    button.textContent = text;
    button.addEventListener('click', () => {
      fields.prompt.value = text;
      fitPrompt();
      saveSession();
      fields.prompt.focus();
    });
    ui.chips.appendChild(button);
  }
}

function fitPrompt() {
  fields.prompt.style.height = 'auto';
  fields.prompt.style.height = `${Math.min(fields.prompt.scrollHeight, 140)}px`;
}

function showLoading() {
  ui.canvas.replaceChildren();
  const line = document.createElement('p');
  line.className = 'loading';
  line.textContent = LOADING_MESSAGE;
  ui.canvas.appendChild(line);
}

function showPresentation(items) {
  ui.canvas.replaceChildren();
  for (const item of items) {
    const block = document.createElement('div');
    block.className = 'block';
    if (item.title) {
      const heading = document.createElement('h2');
      heading.textContent = item.title;
      block.appendChild(heading);
    }
    block.appendChild(renderOutput(item.presentation));
    ui.canvas.appendChild(block);
  }
}

function renderOutput(presentation) {
  if (presentation.kind === 'image' || presentation.kind === 'video') {
    const frame = document.createElement('div');
    frame.className = 'media-frame';
    const media = document.createElement(presentation.kind === 'image' ? 'img' : 'video');
    if (presentation.kind === 'image') media.alt = '生成的图像';
    if (presentation.kind === 'video') media.controls = true;
    media.src = presentation.url;
    frame.appendChild(media);
    if (shouldWatermark(presentation.kind)) {
      const mark = document.createElement('span');
      mark.className = 'ai-mark';
      mark.textContent = 'AI生成';
      frame.appendChild(mark);
    }
    return frame;
  }
  if (presentation.kind === 'audio') {
    const audio = document.createElement('audio');
    audio.controls = true;
    audio.src = presentation.url;
    return audio;
  }
  const pre = document.createElement('pre');
  pre.textContent = presentation.text || '';
  if (presentation.kind === 'error') pre.classList.add('is-error');
  if (presentation.kind === 'text' && /^[\[{]/.test((presentation.text || '').trim())) pre.classList.add('is-json');
  return pre;
}

function formatHeaders(headers) {
  if (!headers || headers.length === 0) return '（无）';
  return headers.map((header) => `${header.name}: ${header.value}`).join('\n');
}

function previewBody(body) {
  const clone = JSON.parse(JSON.stringify(body));
  if (Array.isArray(clone.messages)) {
    for (const message of clone.messages) {
      if (!Array.isArray(message.content)) continue;
      message.content = message.content.map((part) => {
        if (part?.image_url?.url) return { ...part, image_url: { url: 'data:image/…（已省略）' } };
        return part;
      });
    }
  }
  return JSON.stringify(clone, null, 2);
}

async function callModel(model, prompt) {
  const endpoint = endpointFor(model, catalog.supported_endpoint);
  const body = buildBody({
    model,
    prompt,
    endpointType: endpoint.type,
    params: readParams(),
  });
  const apiKey = fields.apiKey.value.trim();
  const response = await fetch('/api/forward', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      baseUrl: fields.baseUrl.value,
      apiKey,
      method: endpoint.method,
      path: endpoint.path,
      headers: 'Content-Type: application/json',
      body: JSON.stringify(body),
    }),
  });
  const data = await response.json().catch(() => null);
  return { endpoint, body, data };
}

async function sendPrompt(event) {
  event.preventDefault();
  ui.hint.textContent = '';
  const keyError = rejectEmptyKey(fields.apiKey.value);
  if (keyError) {
    showPresentation([{ presentation: { kind: 'error', text: keyError } }]);
    fields.apiKey.focus();
    return;
  }
  const prompt = fields.prompt.value.trim();
  if (!prompt) {
    ui.hint.textContent = '请先输入提示词';
    fields.prompt.focus();
    return;
  }
  const model = currentModel();
  if (!model) {
    showPresentation([{ presentation: { kind: 'error', text: '请先选择模型' } }]);
    return;
  }

  saveSession();
  ui.send.disabled = true;
  showLoading();
  const started = performance.now();
  try {
    const jobs = [{ model, title: '' }];
    if (compareSelect?.value) {
      const extra = catalog.models.find((item) => item.model_name === compareSelect.value);
      if (extra) jobs.push({ model: extra, title: extra.model_name });
      jobs[0].title = model.model_name;
    }
    const results = [];
    let last = null;
    for (const job of jobs) {
      last = await callModel(job.model, prompt);
      results.push({
        title: job.title,
        presentation: presentResult(mode, last.data || { ok: false, error: '调试台没有返回可读取的内容' }),
      });
    }
    showPresentation(results);
    if (last?.data) fillInspector(last, started);
  } catch {
    showPresentation([{ presentation: { kind: 'error', text: '无法连接本机调试台' } }]);
  } finally {
    ui.send.disabled = false;
  }
}

function fillInspector(result, started) {
  const data = result.data;
  ui.inspector.open = true;
  ui.requestBody.textContent = previewBody(result.body);
  if (!data || data.ok === false) {
    ui.status.textContent = '失败';
    ui.elapsed.textContent = data?.elapsedMs == null ? `${Math.round(performance.now() - started)} ms` : `${data.elapsedMs} ms`;
    ui.requestLine.textContent = data?.request ? `${data.request.method} ${data.request.url}` : '—';
    ui.responseHeaders.textContent = '—';
    ui.responseBody.textContent = data?.error || '请求失败';
    return;
  }
  ui.status.textContent = `HTTP ${data.status}${data.statusText ? ` ${data.statusText}` : ''}`;
  ui.elapsed.textContent = `${data.elapsedMs} ms`;
  ui.requestLine.textContent = data.request ? `${data.request.method} ${data.request.url}` : '—';
  ui.responseHeaders.textContent = formatHeaders(data.headers);
  ui.responseBody.textContent = data.body === '' ? '（空）' : data.body;
}

function saveSession() {
  if (fields.model.value) chosen[mode] = fields.model.value;
  const data = {
    baseUrl: fields.baseUrl.value,
    apiKey: fields.apiKey.value,
    mode,
    chosen,
    voice: fields.voice.value,
  };
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore quota and privacy-mode failures. Keep the key in this tab only.
  }
}

function loadSession() {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (typeof data.baseUrl === 'string' && data.baseUrl.trim()) fields.baseUrl.value = data.baseUrl;
    if (typeof data.apiKey === 'string') fields.apiKey.value = data.apiKey;
    if (typeof data.voice === 'string' && data.voice) fields.voice.value = data.voice;
    if (data.chosen && typeof data.chosen === 'object') Object.assign(chosen, data.chosen);
    if (TABS.some((tab) => tab.id === data.mode)) mode = data.mode;
  } catch {
    // Private mode or a broken store: keep the values in this page only.
  }
}

function bindSliders() {
  for (const slider of document.querySelectorAll('[data-bind]')) {
    const input = document.getElementById(slider.dataset.bind);
    const decimals = String(slider.step).includes('.') ? String(slider.step).split('.')[1].length : 0;
    const write = (value) => (decimals ? Number(value).toFixed(decimals) : String(Number(value)));
    slider.addEventListener('input', () => {
      input.value = write(slider.value);
      saveSession();
    });
    input.addEventListener('input', () => {
      slider.value = input.value;
      saveSession();
    });
  }
}

function renderAttachments() {
  ui.attachments.replaceChildren();
  attachments.forEach((item, index) => {
    const wrap = document.createElement('div');
    wrap.className = 'thumb';
    const img = document.createElement('img');
    img.alt = '';
    img.src = item.dataUrl;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'text-button';
    remove.textContent = '清除';
    remove.addEventListener('click', () => {
      attachments.splice(index, 1);
      renderAttachments();
    });
    wrap.append(img, remove);
    ui.attachments.appendChild(wrap);
  });
}

function addImageFiles(files) {
  const images = [...files].filter((file) => file.type.startsWith('image/')).slice(0, 4 - attachments.length);
  for (const file of images) {
    const reader = new FileReader();
    reader.onload = () => {
      attachments.push({ dataUrl: String(reader.result) });
      renderAttachments();
    };
    reader.readAsDataURL(file);
  }
}

async function boot() {
  const response = await fetch('/catalog.json');
  if (!response.ok) {
    showPresentation([{ presentation: { kind: 'error', text: '没有读到模型目录' } }]);
    return;
  }
  catalog = await response.json();
  loadSession();
  bindSliders();
  applyMode(mode);
}

document.querySelector('#composer').addEventListener('submit', sendPrompt);

fields.prompt.addEventListener('keydown', (event) => {
  if (!shouldSendOnEnter(event)) return;
  event.preventDefault();
  document.querySelector('#composer').requestSubmit();
});
fields.prompt.addEventListener('input', () => {
  fitPrompt();
  saveSession();
});
fields.prompt.addEventListener('paste', (event) => {
  const files = [...(event.clipboardData?.files || [])].filter((file) => file.type.startsWith('image/'));
  if (!files.length || ui.attach.hidden) return;
  event.preventDefault();
  addImageFiles(files);
});

for (const button of navButtons) {
  button.addEventListener('click', () => {
    if (button.dataset.mode === mode || !catalog) return;
    applyMode(button.dataset.mode);
    saveSession();
  });
}

fields.model.addEventListener('change', () => {
  chosen[mode] = fields.model.value;
  updateRoute();
  saveSession();
});

for (const field of [fields.baseUrl, fields.apiKey, fields.voice]) {
  field.addEventListener('input', saveSession);
}

ui.toggleKey.addEventListener('click', () => {
  const hidden = fields.apiKey.type === 'password';
  fields.apiKey.type = hidden ? 'text' : 'password';
  ui.toggleKey.textContent = hidden ? '隐藏' : '显示';
});

ui.attach.addEventListener('click', () => ui.file.click());
ui.file.addEventListener('change', () => {
  addImageFiles(ui.file.files || []);
  ui.file.value = '';
});

document.querySelector('#random-seed').addEventListener('click', () => {
  fields.seed.value = String(Math.floor(Math.random() * 1_000_000_000));
});

for (const button of document.querySelectorAll('.size')) {
  button.addEventListener('click', () => {
    for (const item of document.querySelectorAll('.size')) {
      item.setAttribute('aria-pressed', item === button ? 'true' : 'false');
    }
  });
}

ui.addCompare.addEventListener('click', () => {
  if (compareSelect) {
    compareSelect.focus();
    return;
  }
  compareSelect = document.createElement('select');
  compareSelect.id = 'compare-model';
  ui.compareWrap.appendChild(compareSelect);
  refillCompare();
});

boot();
