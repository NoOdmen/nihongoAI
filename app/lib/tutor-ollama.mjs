const model = 'qwen3.5:4b';
const digest = 'd8b0f5e9760cd1682034f292d7ef72ec46f432149be0df7574bf2d6e92e38c04';
const metadataLimit = 128 * 1024;
const completionLimit = 64 * 1024;

const isRecord = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const hasCloudMarker = value => typeof value === 'string' && /cloud/iu.test(value);

function isLocal(record) {
  const details = record?.details;
  return isRecord(record) &&
    [record.remote_host, record.remote_model].every(value => value === undefined || value === '') &&
    (record.capabilities === undefined || Array.isArray(record.capabilities) &&
      record.capabilities.every(value => typeof value === 'string' && !hasCloudMarker(value))) &&
    (details === undefined || isRecord(details) &&
      (details.family === undefined || typeof details.family === 'string' && !hasCloudMarker(details.family)) &&
      (details.families === undefined || Array.isArray(details.families) &&
        details.families.every(value => typeof value === 'string' && !hasCloudMarker(value))));
}

async function readJson(response, maximumBytes, signal) {
  if (!response.body) throw new Error('Пустой ответ Ollama.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let text = '';
  let finished = false;
  try {
    if (!response.ok || response.redirected) throw new Error('Ошибка HTTP Ollama.');
    if (Number(response.headers.get('content-length')) > maximumBytes) {
      throw new Error('Ответ Ollama превышает допустимый размер.');
    }
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maximumBytes) throw new Error('Ответ Ollama превышает допустимый размер.');
      text += decoder.decode(value, { stream: true });
    }
    finished = true;
    return JSON.parse(text + decoder.decode());
  } finally {
    try {
      if (!finished) await reader.cancel();
    } finally {
      reader.releaseLock();
    }
  }
}

export function createTutorOllama({ port = 11438, fetchLocal = fetch, keepAliveSeconds = 0 } = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new RangeError('Укажите локальный порт Ollama.');
  if (!Number.isInteger(keepAliveSeconds) || keepAliveSeconds < 0 || keepAliveSeconds > 30) {
    throw new RangeError('Укажите срок удержания локальной модели до 30 секунд.');
  }
  const origin = 'http://127.0.0.1:' + port;

  async function api(endpoint, signal, limit, body) {
    signal.throwIfAborted();
    const response = await fetchLocal(origin + '/api/' + endpoint, {
      redirect: 'error',
      signal,
      ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
    return readJson(response, limit, signal);
  }

  return async function generate({ prompt, format }, signal, onGeneration) {
    const tags = await api('tags', signal, metadataLimit);
    const installed = Array.isArray(tags?.models)
      ? tags.models.filter(entry => entry?.name === model || entry?.model === model) : [];
    if (installed.length !== 1 || !isLocal(installed[0]) || installed[0].name !== model ||
        (installed[0].model !== undefined && installed[0].model !== model) || installed[0].digest !== digest) {
      return null;
    }
    const details = await api('show', signal, metadataLimit, { model });
    if (!isLocal(details) || !details.capabilities?.includes('completion') ||
        (details.name !== undefined && details.name !== model) ||
        (details.model !== undefined && details.model !== model) ||
        (details.digest !== undefined && details.digest !== digest)) {
      return null;
    }
    signal.throwIfAborted();
    onGeneration();
    const completion = await api('generate', signal, completionLimit, {
      model, prompt, format, stream: false, think: false, keep_alive: keepAliveSeconds,
      options: { num_ctx: 2048, num_predict: 32, temperature: 0 },
    });
    if (!isLocal(completion) || completion.model !== model || completion.done !== true ||
        completion.done_reason !== 'stop' || Object.hasOwn(completion, 'error') ||
        (completion.thinking !== undefined && completion.thinking !== '') ||
        typeof completion.response !== 'string' || Buffer.byteLength(completion.response) > 160) {
      return null;
    }
    return completion.response;
  };
}
