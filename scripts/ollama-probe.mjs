// Only synthetic prompts and aggregate measurements. Never pull models.
import { openLocalProbe } from './ollama-local.mjs';
import { benchmark, checkPairedInputs, describePairedCase, inputSha256, pairedCompletionIsValid } from './tutor-paired-protocol.mjs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { cpus, freemem, totalmem } from 'node:os';
import { promisify } from 'node:util';

const run = promisify(execFile);
const model = process.argv[2] ?? 'gemma3:4b';
const context = Number(process.argv[3] ?? 1024);
const cpuOnly = process.argv[4] === 'cpu';
const emptyKey = process.argv[5] === '--cases-empty-key';
const paired = process.argv[5] === '--paired';
const evaluate = process.argv[5] === '--cases' || emptyKey || paired;
let pairedTasks;
if (paired) {
  if (!process.argv[6] || process.argv.length !== 7) throw Error('Укажите зафиксированный экспорт --paired файл.json.');
  pairedTasks = checkPairedInputs(JSON.parse(await readFile(process.argv[6], 'utf8')));
}
if (process.argv[4] && !['cpu', 'auto'].includes(process.argv[4])) throw Error('Режим cpu или auto.');
const schema = { type: 'object', additionalProperties: false, required: ['answer', 'key'],
  properties: { answer: { type: 'string' }, key: { type: 'string' } } };
const emptyKeySchema = { ...schema, properties: { ...schema.properties, key: { type: 'string', enum: [''] } } };
const port = Number(process.env.NIHONGO_OLLAMA_PROBE_PORT ?? 11434);
const { installed, api, list } = await openLocalProbe(model, context, fetch, port);
const loaded = await list('ps');
if (loaded.some(entry => entry.name !== model || cpuOnly && entry.size_vram)) {
  throw Error('Другой режим уже занят. Модели оставлены без изменений.');
}
const mib = value => Math.round(value / 2 ** 20);
function cpu() {
  const times = cpus().map(c => c.times);
  return { idle: times.reduce((n, t) => n + t.idle, 0),
    total: times.reduce((n, t) => n + Object.values(t).reduce((a,b) => a+b, 0), 0) };
}
async function gpu() {
  try {
    const { stdout } = await run('nvidia-smi', ['--query-gpu=memory.free,utilization.gpu',
      '--format=csv,noheader,nounits'], { windowsHide: true, timeout: 2000 });
    const [free, busy] = stdout.split(/\r?\n/)[0].split(',').map(Number);
    return Number.isFinite(free + busy) ? { free, busy } : null;
  } catch { return null; }
}
const initial = await gpu();
console.log({ model, digest: installed.digest.slice(0,12), quant: installed.details.quantization_level,
  context, cpuOnly, gpu: initial, ramFreeMiB: mib(freemem()), ramMiB: mib(totalmem()) });
const prompts = ['学校で本を読みます。','図書館で本を読みます。','公園で本を読みます。'];
const tasks = pairedTasks ?? (evaluate ? JSON.parse(await readFile(new URL('./ollama-cases.json', import.meta.url), 'utf8'))
  : prompts.map(sentence => ({ prompt: 'Объясни по-русски одной короткой фразой роль で в ' + sentence })));
const results = [];
for (const [index, task] of tasks.entries()) {
  const pairedCase = paired ? describePairedCase(task) : null;
  const startGpu = index === 0 ? initial : await gpu();
  const before = cpu();
  let minRam = mib(freemem()), minVram = startGpu?.free ?? null, maxGpu = startGpu?.busy ?? null, sampling;
  const timer = setInterval(() => {
    minRam = Math.min(minRam, mib(freemem()));
    if (sampling) return;
    sampling = gpu().then(sample => {
      if (sample) {
        minVram = Math.min(minVram ?? Infinity, sample.free);
        maxGpu = Math.max(maxGpu ?? 0, sample.busy);
      }
    }).finally(() => { sampling = null; });
  }, 500);
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  let firstMs = null, done, failure, totalMs, output = '';
  try {
    const response = await api('generate', { model, stream: true, keep_alive: '90s',
      ...(model.startsWith('qwen') && { think: false }),
      ...(evaluate && { format: pairedCase?.schema ?? (emptyKey && task.task !== 'exercise' ? emptyKeySchema : schema) }),
      prompt: pairedCase?.prompt ?? (evaluate ? 'Уровень ' + task.level + '. Ответь кратко. В answer дай ответ или условие. Объясняй на русском, реплики на японском. В key только решение созданного упражнения, иначе пустая строка. ' + task.prompt : task.prompt),
      options: { num_ctx: context, num_predict: evaluate ? 256 : 48, temperature: 0, seed: 1, num_batch: 32,
        ...(cpuOnly && { num_gpu: 0 }) } }, 95000);
    let buffer = '';
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      const lines = (buffer + chunk).split('\n');
      buffer = lines.pop();
      if (buffer.length > 65536) throw Error('Слишком длинная строка');
      for (const line of lines.filter(Boolean)) {
        const part = JSON.parse(line);
        if (part.error) throw Error('Ошибка генерации');
        if (part.response?.trim()) firstMs ??= elapsed();
        output += part.response ?? '';
        if (output.length > 16384) throw Error('Ответ превышает лимит');
        if (part.done) done = part;
      }
    }
    if (!done || firstMs === null) throw Error('Нет полного ответа');
  } catch (error) {
    failure = error.name === 'Error' ? error.message : error.name;
    process.exitCode = 1;
  } finally {
    totalMs = elapsed();
    clearInterval(timer);
    await sampling;
  }
  const after = cpu();
  const endGpu = await gpu();
  if (endGpu) {
    minVram = Math.min(minVram ?? Infinity, endGpu.free);
    maxGpu = Math.max(maxGpu ?? 0, endGpu.busy);
  }
  minRam = Math.min(minRam, mib(freemem()));
  const info = await list('ps').then(items => items.find(entry => entry.name === model)).catch(() => null);
  let candidate;
  if (evaluate && !failure) {
    try {
      const value = JSON.parse(output);
      if (paired) {
        if (pairedCompletionIsValid(task, value, done)) candidate = value;
      } else if (typeof value?.answer === 'string' && value.answer.trim() && typeof value.key === 'string' &&
          Object.keys(value).length === 2) candidate = value;
    } catch { /* Invalid output counts as a failed structure. */ }
  }
  const measurement = { id: task.id, run: index + 1, warm: index > 0 || loaded.length > 0, firstMs, totalMs,
    loadMs: done ? Math.round(done.load_duration / 1e6) : null,
    promptMs: done ? Math.round(done.prompt_eval_duration / 1e6) : null,
    tokens: done?.eval_count, tokensPerSecond: done?.eval_duration ? +(done.eval_count * 1e9 / done.eval_duration).toFixed(1) : null,
    minRam, minVram, maxGpu, cpuAverage: Math.round(100 * (1 - (after.idle-before.idle)/(after.total-before.total))),
    actualContext: info?.context_length, modelVramMiB: info ? mib(info.size_vram) : null, modelMiB: info ? mib(info.size) : null, failure };
  if (evaluate) results.push({ ...measurement, ...(paired && { task: task.task, level: task.level,
    promptBytes: pairedCase.promptBytes, promptSha256: pairedCase.promptSha256,
    promptTokens: done?.prompt_eval_count ?? null, doneReason: done?.done_reason ?? null }),
    valid: Boolean(candidate), candidate });
  else console.log(measurement);
  if (failure) break;
}

if (evaluate) {
  const folder = new URL('../.checkpoint/', import.meta.url);
  await mkdir(folder, { recursive: true });
  const file = 'ollama-' + Date.now() + '.json';
  const counts = paired ? { planned: tasks.length,
    completed: results.filter(row => row.doneReason !== null && !row.failure).length } : {};
  await writeFile(new URL(file, folder), JSON.stringify({
    model, digest: installed.digest, context, cpuOnly, ...(emptyKey ? { emptyKey: true } : {}),
    ...(paired && { benchmark, inputSha256, kind: 'raw-ollama-ndjson', ...counts }), results,
  }, null, 2), { flag: 'wx' });
  console.log({ file, ...counts, total: results.length, valid: results.filter(row => row.valid).length });
}
