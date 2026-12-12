const tags = new Set([
  'gemma3:4b', 'qwen3.5:4b', 'qwen3.5:9b', 'qwen3:14b', 'qwen3.6:27b', 'qwen3.6:35b',
]);

function localOnly(record) {
  return record && !record.remote_host && !record.remote_model &&
    !record.capabilities?.includes('cloud') && record.details?.family !== 'cloud';
}

export async function openLocalProbe(model, context, request = fetch, port = 11434) {
  if (!tags.has(model) || ![1024, 2048].includes(context)) {
    throw Error('Выберите разрешённую модель и контекст 1024 или 2048.');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Укажите локальный порт Ollama.');
  async function api(path, body, timeout = 4000) {
    if (!['tags', 'show', 'ps', 'generate'].includes(path)) throw Error('Недоступная операция.');
    if (['show', 'generate'].includes(path) && body?.model !== model) throw Error('Модель не совпадает с проверенной.');
    const response = await request('http://127.0.0.1:' + port + '/api/' + path, {
      redirect: 'error', signal: AbortSignal.timeout(timeout),
      ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
    if (!response.ok) throw Error('HTTP ' + response.status);
    return response;
  }
  const list = async path => (await (await api(path)).json()).models;
  const installed = (await list('tags')).find(entry => entry.name === model);
  if (!localOnly(installed)) throw Error('Нет локальной модели.');
  const details = await (await api('show', { model })).json();
  if (!localOnly(details)) throw Error('Требуется локальная модель.');
  return { installed, api, list };
}
