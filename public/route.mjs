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
    panel: 'chat',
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

export function pickerGroups(models) {
  const byName = new Map(models.map((model) => [model.model_name, model]));
  const featured = [];
  for (const [, names] of FEATURED) {
    for (const name of names) {
      const model = byName.get(name);
      if (!model) throw new Error(`目录中没有常用模型 ${name}`);
      featured.push(model);
    }
  }
  const featuredNames = new Set(featured.map((model) => model.model_name));
  const plaza = new Map();
  for (const model of models) {
    if (featuredNames.has(model.model_name)) continue;
    const vendor = model.vendor_name || '未标明';
    if (!plaza.has(vendor)) plaza.set(vendor, []);
    plaza.get(vendor).push(model);
  }
  for (const list of plaza.values()) {
    list.sort((a, b) => a.model_name.localeCompare(b.model_name, 'en'));
  }
  const plazaGroups = [...plaza.entries()].sort((a, b) => a[0].localeCompare(b[0], 'zh'));
  return { featured, plazaGroups };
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

export function endpointFor(model, endpoints) {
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
    if (params.includeImageControls) {
      if (params.size) body.size = params.size;
      if (params.steps != null) body.num_inference_steps = params.steps;
      if (params.seed) body.seed = params.seed;
      if (params.negativePrompt) body.negative_prompt = params.negativePrompt;
    }
    return body;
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
        voice_id: params.voice || 'alex',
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
        voice: params.voice || 'alex',
        speed: params.speed,
        volume_gain_db: params.volumeGainDb,
      },
    };
  }

  return { model: name, prompt };
}
