export const EMPTY_KEY_MESSAGE = '请先填写 API Key';
export const LOADING_MESSAGE = '正在等待响应';

export function rejectEmptyKey(apiKey) {
  if (!String(apiKey ?? '').trim()) return EMPTY_KEY_MESSAGE;
  return '';
}

export function shouldSendOnEnter(event) {
  return event.key === 'Enter' && !event.shiftKey && !event.isComposing;
}

export function shouldWatermark(kind) {
  return kind === 'image' || kind === 'video';
}

export function presentResult(mode, upstream) {
  if (!upstream || upstream.ok === false) {
    return { kind: 'error', text: upstream?.error || '请求失败' };
  }
  if (Number(upstream.status) >= 400) {
    const detail = String(upstream.body || '').trim();
    const head = `请求失败：HTTP ${upstream.status}`;
    return { kind: 'error', text: detail ? `${head}\n${detail}` : head };
  }
  if (mode === 'image') {
    const url = mediaSource(upstream, 'image');
    if (!url) return { kind: 'error', text: '没有收到可显示的图像' };
    return { kind: 'image', url };
  }
  if (mode === 'video') {
    const url = mediaSource(upstream, 'video');
    if (!url) return { kind: 'error', text: '没有收到可播放的视频' };
    return { kind: 'video', url };
  }
  if (mode === 'speech') {
    const url = mediaSource(upstream, 'audio') || redirectLocation(upstream);
    if (!url) return { kind: 'error', text: '没有收到可播放的音频' };
    return { kind: 'audio', url };
  }
  const text = extractAssistantText(upstream.body || '');
  return { kind: 'text', text: text || '（空）' };
}


function redirectLocation(upstream) {
  const status = Number(upstream.status);
  if (!(status >= 300 && status < 400)) return '';
  const headers = Array.isArray(upstream.headers) ? upstream.headers : [];
  for (const header of headers) {
    if (String(header?.name || '').toLowerCase() === 'location' && /^https?:\/\//i.test(String(header.value || ''))) {
      return String(header.value);
    }
  }
  return '';
}

function hexAudioDataUrl(value) {
  const clean = String(value || '').trim();
  if (clean.length < 32 || clean.length % 2 || !/^[0-9a-fA-F]+$/.test(clean)) return '';
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:audio/mpeg;base64,${btoa(binary)}`;
}

function mediaSource(upstream, kind) {
  const type = String(upstream.mediaType || '').split(';')[0].trim().toLowerCase();
  if (upstream.binary && upstream.bodyBase64 && type.startsWith(`${kind}/`)) {
    return `data:${type};base64,${upstream.bodyBase64}`;
  }
  if (!upstream.body || upstream.binary) return '';
  try {
    return findMedia(JSON.parse(upstream.body), kind);
  } catch {
    return '';
  }
}

function findMedia(value, kind, depth = 0) {
  if (depth > 6 || value == null) return '';
  if (typeof value === 'string') {
    if (value.startsWith(`data:${kind}/`)) return value;
    if (kind === 'image' && value.startsWith('data:image/')) return value;
    return '';
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findMedia(item, kind, depth + 1);
      if (found) return found;
    }
    return '';
  }
  if (typeof value !== 'object') return '';

  if (kind === 'image' && typeof value.b64_json === 'string' && value.b64_json) {
    return `data:image/png;base64,${value.b64_json}`;
  }

  const keys = kind === 'image'
    ? ['image_url', 'url', 'image']
    : kind === 'video'
      ? ['video_url', 'result_url', 'url', 'video']
      : ['audio_url', 'url', 'audio'];

  const seen = new Set();
  for (const key of keys) {
    seen.add(key);
    const raw = value[key];
    if (typeof raw === 'string' && (raw.startsWith(`data:${kind}/`) || /^https?:\/\//i.test(raw))) {
      return raw;
    }
    if (kind === 'audio' && typeof raw === 'string') {
      const hex = hexAudioDataUrl(raw);
      if (hex) return hex;
    }
    if (raw && typeof raw === 'object') {
      const nested = findMedia(raw, kind, depth + 1);
      if (nested) return nested;
      if (typeof raw.url === 'string' && /^https?:\/\//i.test(raw.url)) return raw.url;
    }
  }
  for (const [key, raw] of Object.entries(value)) {
    if (seen.has(key) || raw == null || typeof raw !== 'object') continue;
    const nested = findMedia(raw, kind, depth + 1);
    if (nested) return nested;
  }
  return '';
}

function extractAssistantText(body) {
  const raw = String(body || '');
  try {
    const data = JSON.parse(raw);
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content === 'string' && content.trim()) return content;
    if (Array.isArray(content)) {
      const text = content.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('');
      if (text.trim()) return text;
    }
    if (typeof data?.output_text === 'string' && data.output_text.trim()) return data.output_text;
  } catch {
    return raw;
  }
  return raw;
}
