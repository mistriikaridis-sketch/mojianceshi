export const TABS = [
  {
    id: 'chat',
    title: '文本对话',
    panel: 'chat',
    test: (model) => model.category_l2 === '通用对话' || model.category_l2 === '代码智能',
  },
  {
    id: 'image',
    title: '图像生成',
    panel: 'image',
    test: (model) => model.category_l2 === '图像生成' || model.category_l2 === '图片生成',
  },
  {
    id: 'video',
    title: '视频生成',
    panel: 'video',
    test: (model) => model.category_l2 === '视频生成',
  },
  {
    id: 'speech',
    title: '语音合成',
    panel: 'speech',
    test: (model) => model.category_l2 === '语音合成',
  },
  {
    id: 'vision',
    title: '图片理解',
    panel: 'chat',
    test: (model) => model.category_l2 === '图片理解',
  },
  {
    id: 'translate',
    title: '翻译',
    panel: 'chat',
    test: (model) => model.category_l2 === '翻译模型',
  },
  {
    id: 'extract',
    title: '结构化抽取',
    panel: 'chat',
    test: (model) => model.category_l2 === '结构化抽取',
  },
  {
    id: 'embed',
    title: '向量',
    panel: 'embed',
    test: (model) => model.supported_endpoint_types?.includes('embeddings'),
  },
  {
    id: 'rerank',
    title: '重排',
    panel: 'rerank',
    test: (model) => model.supported_endpoint_types?.includes('jina-rerank'),
  },
  {
    id: 'other',
    title: '其他',
    panel: 'chat',
    test: () => true,
  },
];

export function modelsForTab(tabId, models) {
  const claimed = new Set();
  for (const tab of TABS) {
    if (tab.id === 'other') continue;
    for (const model of models) {
      if (tab.test(model)) claimed.add(model.model_name);
    }
  }
  const tab = TABS.find((item) => item.id === tabId);
  if (!tab) return [];
  if (tab.id === 'other') return models.filter((model) => !claimed.has(model.model_name));
  return models.filter((model) => tab.test(model));
}

const PREFERRED = {
  chat: 'DeepSeek-V4.1-Flash',
  image: 'qwen-image-3.0',
  video: 'wan3.0-video-prime',
  speech: 'speech-2.8-turbo',
};

export function defaultModelName(tabId, models) {
  const preferredName = PREFERRED[tabId];
  if (preferredName && models.some((model) => model.model_name === preferredName)) return preferredName;
  const list = modelsForTab(tabId, models);
  return list[0]?.model_name || models[0]?.model_name || '';
}

export const FEATURED = [
  ['阿里巴巴', ['qwen3.8-max', 'qwen-image-3.0', 'wan3.0-video-prime', 'speech-2.8-turbo']],
  ['智谱', ['GLM-5.3', 'GLM-Image', 'CogVideoX-3']],
  ['MiniMax', ['MiniMax-M3', 'image-01', 'MiniMax-Hailuo-2.3', 'speech-2.8-hd']],
  ['DeepSeek', ['DeepSeek-V4.1-Flash', 'deepseek-v4-pro']],
  ['字节跳动', ['doubao-seed-2.1-pro', 'doubao-seedance-2-0-260128']],
  ['Wafer', ['doubao-seedream-5-0-pro-260628']],
];

const FEATURED_NAMES = new Set(FEATURED.flatMap(([, names]) => names));

const CATEGORY_ORDER = [
  '文本对话',
  '图像生成',
  '视频生成',
  '语音合成',
  '图片理解',
  '翻译',
  '结构化抽取',
  '向量',
  '重排',
  '其他',
];

export function modelCategory(model) {
  const l2 = model.category_l2 || '';
  if (l2 === '视频生成') return '视频生成';
  if (l2 === '图像生成' || l2 === '图片生成') return '图像生成';
  if (l2 === '语音合成') return '语音合成';
  if (l2 === '图片理解') return '图片理解';
  if (l2 === '翻译模型') return '翻译';
  if (l2 === '结构化抽取') return '结构化抽取';
  if (l2 === '通用对话' || l2 === '代码智能') return '文本对话';

  const name = (model.model_name || '').toLowerCase();
  const endpoints = model.supported_endpoint_types || [];
  if (endpoints.includes('embeddings') || name.includes('embedding')) return '向量';
  if (endpoints.includes('jina-rerank') || name.includes('rerank')) return '重排';
  if (name.includes('seedance')) return '视频生成';
  if (name.includes('seedream')) return '图像生成';
  if (name.includes('vision') || name.includes('-vl') || name.includes('vl-')) return '图片理解';
  if (endpoints.includes('openai')) return '文本对话';
  return '其他';
}

export function isFeaturedModel(model) {
  return FEATURED_NAMES.has(model.model_name);
}

export function pickerGroups(models) {
  const byName = new Map(models.map((model) => [model.model_name, model]));
  for (const [, names] of FEATURED) {
    for (const name of names) {
      if (!byName.has(name)) throw new Error(`目录中没有常用模型 ${name}`);
    }
  }
  const buckets = new Map(CATEGORY_ORDER.map((label) => [label, []]));
  for (const model of models) {
    buckets.get(modelCategory(model)).push(model);
  }
  const categoryGroups = [];
  for (const label of CATEGORY_ORDER) {
    const list = buckets.get(label);
    list.sort((a, b) => {
      const af = isFeaturedModel(a) ? 0 : 1;
      const bf = isFeaturedModel(b) ? 0 : 1;
      if (af !== bf) return af - bf;
      return a.model_name.localeCompare(b.model_name, 'en');
    });
    if (list.length) categoryGroups.push([label, list]);
  }
  return { categoryGroups };
}

export function groupModels(models) {
  const groups = new Map();
  for (const model of models) {
    const label = model.category_l1 && model.category_l2
      ? `${model.category_l1} / ${model.category_l2}`
      : '未分类';
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(model);
  }
  return [...groups.entries()].sort((a, b) => {
    if (a[0] === '未分类') return 1;
    if (b[0] === '未分类') return -1;
    return a[0].localeCompare(b[0], 'zh');
  });
}

const PIXEL_SIZE = {
  '1:1': '1024*1024',
  '3:2': '1536*1024',
  '2:3': '1024*1536',
  '4:3': '1280*960',
  '3:4': '960*1280',
  '16:9': '1280*720',
  '9:16': '720*1280',
  '21:9': '1344*576',
};

export function pixelSize(size) {
  const raw = String(size || '').trim();
  if (!raw) return '';
  if (/^\d+\*\d+$/.test(raw)) return raw;
  return PIXEL_SIZE[raw] || '';
}

export function endpointFor(model, endpoints) {
  const category = modelCategory(model);
  if (category === '视频生成') {
    return { type: 'video-generation', method: 'POST', path: '/v1/video/generations' };
  }
  if (category === '语音合成') {
    return { type: 'audio-speech', method: 'POST', path: '/v1/audio/speech' };
  }
  const type = model.supported_endpoint_types?.[0];
  const spec = type ? endpoints?.[type] : null;
  if (!type || !spec?.path || !spec?.method) {
    throw new Error(`模型 ${model.model_name || ''} 没有可用的接口类型`);
  }
  return { type, method: spec.method, path: spec.path };
}

export function buildBody({ model, prompt, endpointType, params = {} }) {
  const name = model.model_name;
  if (endpointType === 'openai') {
    const text = prompt;
    const images = Array.isArray(params.images) ? params.images : [];
    const content = images.length
      ? [
          { type: 'text', text },
          ...images.map((url) => ({ type: 'image_url', image_url: { url } })),
        ]
      : text;
    return {
      model: name,
      messages: [{ role: 'user', content }],
      max_tokens: params.maxTokens,
      temperature: params.temperature,
      top_p: params.topP,
      top_k: params.topK,
      frequency_penalty: params.frequencyPenalty,
      reasoning_effort: params.reasoningEffort,
      enable_thinking: params.enableThinking,
    };
  }

  if (endpointType === 'image-generation') {
    const body = { model: name, prompt };
    const size = pixelSize(params.size);
    if (size) body.size = size;
    return body;
  }

  if (endpointType === 'video-generation') {
    const body = { model: name, prompt };
    const images = Array.isArray(params.images) ? params.images : [];
    if (images[0]) body.image = images[0];
    return body;
  }

  if (endpointType === 'audio-speech') {
    // new-api copies OpenAI response_format into both MiniMax fields:
    // audio_setting.format (mp3/pcm/flac/wav) and output_format (url/hex).
    // One value cannot satisfy both, so leave response_format out and set them in metadata.
    return {
      model: name,
      input: prompt,
      voice: params.voice || 'Chinese (Mandarin)_News_Anchor',
      speed: params.speed,
      metadata: {
        output_format: 'url',
        audio_setting: {
          format: 'mp3',
          sample_rate: 32000,
          bitrate: 128000,
          channel: 1,
        },
      },
    };
  }

  if (endpointType === 'embeddings') {
    return { model: name, input: prompt };
  }

  if (endpointType === 'jina-rerank') {
    return {
      model: name,
      query: prompt,
      documents: Array.isArray(params.documents) ? params.documents : [],
    };
  }

  if (endpointType === 'minimax') {
    return {
      model: name,
      text: prompt,
      voice_setting: {
        voice_id: params.voice || 'Chinese (Mandarin)_News_Anchor',
        speed: params.speed,
      },
      volume_gain_db: params.volumeGainDb,
    };
  }

  if (endpointType === 'dashscope') {
    return {
      model: name,
      input: { text: prompt },
      parameters: {
        voice: params.voice || 'Chinese (Mandarin)_News_Anchor',
        speed: params.speed,
        volume_gain_db: params.volumeGainDb,
      },
    };
  }

  return { model: name, prompt };
}
