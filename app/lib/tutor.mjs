import { createHash } from 'node:crypto';
import { tutorHintContext } from './tutor-supports.mjs';

const requestFields = ['requestId', 'exerciseId', 'intent'];
const explanationFields = ['attemptId', 'attemptContext'];
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu;
const contextPattern = /^[a-f0-9]{64}$/u;
const exerciseIdPattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const defaultReserve = 6;
const expired = Symbol('expired');

function parseRequest(input) {
  if (!input || typeof input !== 'object') return null;
  const prototype = Object.getPrototypeOf(input);
  if (prototype !== Object.prototype && prototype !== null) return null;
  const [requestId, exerciseId, intent] = requestFields.map(field => Object.getOwnPropertyDescriptor(input, field)?.value);
  const fieldCount = Reflect.ownKeys(input).length;
  if (typeof requestId !== 'string' || requestId.length !== 36 || !uuidPattern.test(requestId) ||
      typeof exerciseId !== 'string' || exerciseId !== exerciseId.trim() || !exerciseIdPattern.test(exerciseId) ||
      (intent !== 'hint' && intent !== 'explain')) return null;
  const request = { requestId: requestId.toLowerCase(), exerciseId, intent };
  if (fieldCount === requestFields.length) return request;
  if (intent !== 'explain' || fieldCount !== requestFields.length + explanationFields.length) return null;
  const [attemptId, attemptContext] = explanationFields.map(field => Object.getOwnPropertyDescriptor(input, field)?.value);
  if (typeof attemptId !== 'string' || attemptId.length !== 36 || !uuidPattern.test(attemptId) ||
      typeof attemptContext !== 'string' || attemptContext.length !== 64 || !contextPattern.test(attemptContext)) return null;
  return { ...request, attemptId, attemptContext };
}

const comparableHint = text => text.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Cf}\s]/gu, '');

function safeHint(text, exercise) {
  if (typeof text !== 'string' || !text.trim()) return false;
  const comparable = comparableHint(text);
  return comparable !== comparableHint(exercise.explanation) && !exercise.answers.some(answer => {
    const key = comparableHint(answer);
    return key && comparable.includes(key);
  });
}

function providerReserve(provider) {
  if (provider?.type !== 'simulated' || typeof provider.answer !== 'function') return 0;
  const units = provider.units ?? defaultReserve;
  return Number.isSafeInteger(units) && units > 0 ? units : 0;
}

async function answerWithTimeout(provider, payload, deadline) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise(resolve => {
    timer = setTimeout(() => {
      resolve(expired);
      controller.abort();
    }, Math.ceil(deadline - performance.now()));
  });
  try {
    const response = await Promise.race([timeout, provider.answer(payload, { signal: controller.signal })]);
    if (performance.now() >= deadline) {
      controller.abort();
      return expired;
    }
    return response;
  } finally {
    clearTimeout(timer);
  }
}

export function createTutor({ course, ledger, provider = null, shadow = null, hybrid = null, authorizeExplanation = () => false,
  dailyLimit = 24, monthlyLimit = 120,
  timeoutMs = 250, clock = () => new Date() }) {
  for (const limit of [dailyLimit, monthlyLimit]) {
    if (!Number.isSafeInteger(limit) || limit < 0) throw new RangeError('Лимит должен быть целым неотрицательным числом.');
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) {
    throw new RangeError('Укажите допустимое время ожидания преподавателя в миллисекундах.');
  }
  const exercises = new Map(course.lessons.flatMap(lesson =>
    lesson.exercises.map(exercise => [exercise.id, { exercise, lesson }])));
  for (const { id } of course.diagnostic) exercises.delete(id);

  return async function ask(input, channel = 'lesson') {
    if (channel === 'hybrid' && hybrid) return hybrid.ask(input);
    const request = parseRequest(input);
    if (!request) return { status: 400, body: { error: 'Укажите идентификаторы запроса и задания и выберите подсказку или разбор.' } };
    const { requestId, exerciseId, intent } = request;
    const item = exercises.get(exerciseId);
    if (!item) return { status: 404, body: { error: 'Преподаватель доступен для упражнений в уроках.' } };
    const explain = intent === 'explain';
    const denied = { status: 403, body: { error: 'Разбор доступен после принятого ответа на текущее упражнение.' } };
    if (explain && (!request.attemptId || !await authorizeExplanation(request))) return denied;

    const { exercise, lesson } = item;
    const topicHint = `Вернись к теме «${lesson.title}» и определи, какую часть фразы нужно дополнить или изменить.`;
    const referenceText = explain ? exercise.explanation
      : safeHint(exercise.tutorHint, exercise) ? exercise.tutorHint.trim()
      : safeHint(topicHint, exercise) ? topicHint : 'Прочитай условие ещё раз.';
    const success = (source, reason, text = referenceText) => ({
      status: 200,
      body: { exerciseId, intent, text, source, reason },
    });
    const units = providerReserve(provider);
    const localReason = provider === null ? 'local' : provider.type === 'simulated' ? 'unavailable' : 'privacy';
    const expiredResult = success('local', 'timeout');
    const deadline = performance.now() + timeoutMs;
    const now = clock();
    const start = await ledger.start({
      requestId,
      fingerprint: createHash('sha256').update(JSON.stringify(explain
        ? [exerciseId, intent, request.attemptId, request.attemptContext] : [exerciseId, intent])).digest('hex'),
      createdAt: now.toISOString(),
      leaseUntil: new Date(now.getTime() + timeoutMs).toISOString(),
      units,
      dailyLimit,
      monthlyLimit,
      localResult: success('local', localReason),
      budgetResult: success('local', 'budget'),
      expiredResult,
      ...(shadow && { reportCreation: true }),
    });
    if (explain && ['cached', 'reserved'].includes(start.status) && !await authorizeExplanation(request)) {
      if (start.status === 'reserved') await ledger.finish({ requestId, result: denied, chargedUnits: 0 });
      return denied;
    }
    switch (start.status) {
      case 'cached':
        if (shadow && start.created && intent === 'hint') {
          const context = tutorHintContext(course.version, lesson, exercise);
          if (context) void Promise.resolve().then(() => shadow(context)).catch(() => {});
        }
        return !explain && !safeHint(start.result.body?.text, exercise) ? success('local', 'local') : start.result;
      case 'pending': return { status: 409, body: { error: 'Запрос ещё обрабатывается. Повторите его через мгновение.' } };
      case 'conflict': return { status: 409, body: { error: 'Этот идентификатор уже использован для другого запроса.' } };
      case 'reserved': break;
      default: throw new Error('Неизвестный результат резервирования лимита преподавателя.');
    }

    if (performance.now() >= deadline) {
      return ledger.finish({ requestId, result: expiredResult, chargedUnits: 0 });
    }

    // Уровень курса содержит готовые ответы, поэтому провайдер получает только поля из этого списка.
    const payload = { intent, lessonTitle: lesson.title, prompt: exercise.prompt, ja: exercise.ja, referenceText };
    let response;
    try {
      response = await answerWithTimeout(provider, payload, deadline);
    } catch { /* Резерв списывается полностью, если фактическая стоимость неизвестна. */ }

    let result = success('local', 'unavailable');
    let chargedUnits = units;
    if (response === expired) {
      result = expiredResult;
    } else if (typeof response?.text === 'string' && response.text.length <= 4000 && response.text.trim() &&
      (explain || safeHint(response.text, exercise)) &&
      Number.isSafeInteger(response.units) && response.units >= 0 && response.units <= units) {
      result = success('simulated', 'provider', response.text.trim());
      chargedUnits = response.units;
    }
    return ledger.finish({ requestId, result, chargedUnits });
  };
}

export function createSimulatedTutorProvider(scenario) {
  if (!['ok', 'timeout', 'failure'].includes(scenario)) throw new RangeError('Неизвестный сценарий имитатора преподавателя.');
  return {
    type: 'simulated',
    units: defaultReserve,
    async answer({ intent, referenceText }, { signal }) {
      signal.throwIfAborted();
      if (scenario === 'failure') throw new Error('Смоделированный отказ преподавателя.');
      if (scenario === 'timeout') {
        await new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
      }
      const introduction = intent === 'hint' ? 'Подсказка.' : 'Разбор задания.';
      return { text: `${introduction} ${referenceText}`, units: intent === 'hint' ? 2 : 4 };
    },
  };
}
