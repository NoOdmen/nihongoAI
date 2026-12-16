import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, realpathSync, lstatSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, isAbsolute, sep } from 'node:path';
import { assessmentContentHash } from './course-assessment.mjs';
import { openTutorBudget } from './tutor-budget.mjs';
import { createDeepSeekTransport, prepareDeepSeek } from './tutor-deepseek.mjs';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const exerciseTopics = new Map([
  ['N5', { topicId: 'n5-presence-and-location', text: 'presence', focuses: ['living', 'object'] }],
  ['N4', { topicId: 'n4-habits-and-reasons', text: 'simultaneous-actions', focuses: ['simultaneous'] }],
]);
const attemptedStatuses = new Set(['correct', 'incorrect', 'review']);
const excludedPracticeSections = new Set(['listening', 'final', 'delayed']);

function practiceAttempts(state, catalog) {
  const evidence = state?.hybridPracticeAttempts;
  if (state?.lessonVersion !== catalog.version || evidence?.catalogHash !== catalog.hash ||
      !Array.isArray(evidence.ids) || evidence.ids.length > catalog.ids.size ||
      !evidence.ids.every(id => catalog.ids.has(id))) return new Set();
  const ids = new Set(evidence.ids);
  return ids.size === evidence.ids.length ? ids : new Set();
}

export function createTutorExerciseGate(practices, readPractice) {
  const catalogs = new Map();
  for (const [level, { topicId, focuses }] of exerciseTopics) {
    const lesson = practices.get(topicId);
    if (!lesson?.version || !(lesson.bank instanceof Map)) continue;
    const items = [...lesson.bank.values()].filter(item => focuses.includes(item.focus) &&
      ['input', 'choice'].includes(item.kind) && !excludedPracticeSections.has(item.section));
    if (!items.length) continue;
    const ids = new Set(items.map(item => item.id));
    const hash = assessmentContentHash([topicId, lesson.version, items]);
    catalogs.set(topicId, { level, version: lesson.version, hash, ids, lesson });
  }
  return {
    levels() {
      const levels = [];
      for (const [topicId, catalog] of catalogs) {
        const state = readPractice(topicId);
        if (state?.step === 'summary' && Array.isArray(state.seen) &&
            practiceAttempts(state, catalog).size === catalog.ids.size &&
            [...catalog.ids].every(id => state.seen.includes(id)) &&
            catalog.lesson.view(catalog.lesson.bank, state)?.step === 'summary') {
          levels.push(catalog.level);
        }
      }
      return levels;
    },
    recordAnswer(topicId, state) {
      const catalog = catalogs.get(topicId);
      if (!catalog || state.lessonVersion !== catalog.version || state.step !== 'feedback' ||
          !catalog.ids.has(state.id) || !attemptedStatuses.has(state.feedback?.status)) return;
      const ids = practiceAttempts(state, catalog);
      if (!ids.has(state.id)) {
        ids.add(state.id);
        // A shown or skipped question enters seen before any answer. Only accepted answers are evidence.
        state.hybridPracticeAttempts = { catalogHash: catalog.hash, ids: [...ids] };
      }
    },
  };
}

const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(value);
const roles = new Set(['dialogue', 'explain', 'feedback', 'exercise', 'deep']);
const fields = ['requestId', 'profileId', 'attemptContext', 'role', 'level', 'text', 'consent', 'action'];
const local = {
  dialogue: 'Откройте диалог в Sensei. Там можно выбрать ситуацию и ответить собеседнику без внешнего запроса.',
  explain: 'В упражнении урока откройте подсказку. После ответа доступен разбор с примером.',
  feedback: 'Откройте письменную практику темы. Проверьте частицы и окончание глагола, затем сравните ответ с разбором.',
  exercise: 'Продолжите практику в теме курса. В ней есть проверенные задания с разбором.',
  deep: 'Сверьте контекст с разбором в уроке. Если допустимы разные значения, отметьте, кто совершает действие и когда.',
};

// Only authored explanations are reusable. Model replies are short-lived receipts.
const reviewed = new Map([
  ['N5/あります и います', 'Для предметов обычно выбирают あります, для людей и животных — います. Сравните 本があります и 犬がいます.'],
  ['N4/ながら', 'Для двух одновременных действий одного человека поставьте ながら после основы формы на ます. В 音楽を聞きながら歩きます человек идёт и слушает музыку.'],
]);

function valid(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
  const deepAsk = input.role === 'deep' && input.action === 'ask' && input.consent === true;
  return fields.every(key => Object.hasOwn(input, key)) &&
    Object.keys(input).length === fields.length + Number(deepAsk) &&
    (!deepAsk || uuid(input.quoteId)) && uuid(input.requestId) &&
    typeof input.profileId === 'string' && typeof input.attemptContext === 'string' &&
    roles.has(input.role) && ['N5', 'N4'].includes(input.level) &&
    typeof input.text === 'string' && input.text.trim() && input.text.length <= 500 &&
    typeof input.consent === 'boolean' && (input.action === 'ask' ||
      (input.action === 'quote' && input.role === 'deep' && !input.consent));
}

function remember(map, key, value, limit = 128) {
  if (map.size >= limit) map.delete(map.keys().next().value);
  map.set(key, value);
}

function connect({ env, profileDir, fetchImpl, clock, budgetDir }) {
  const cents = env.NIHONGO_DEEPSEEK_MONTHLY_CENTS;
  const apiKey = env.DEEPSEEK_API_KEY;
  if (env.NIHONGO_TUTOR_MODE !== 'hybrid' || env.NIHONGO_DEEPSEEK_ENABLED !== '1' ||
      typeof apiKey !== 'string' || apiKey.length < 16 || apiKey.length > 256 ||
      !/^[a-z0-9._~+/-]+=*$/iu.test(apiKey) || !/^[1-9]\d{0,7}$/u.test(cents ?? '') ||
      typeof fetchImpl !== 'function') return null;
  const dir = budgetDir ?? join(homedir(), '.nihongoai');
  const outsideProfile = (profile, path) => {
    const diff = relative(profile, path);
    return isAbsolute(diff) || diff === '..' || diff.startsWith('..' + sep);
  };
  if (!isAbsolute(dir) || !outsideProfile(profileDir, dir)) return null;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const realDir = realpathSync(dir);
  if (!outsideProfile(realpathSync(profileDir), realDir)) return null;
  const path = join(realDir, 'tutor-budget.sqlite');
  const file = lstatSync(path, { throwIfNoEntry: false });
  if (file && (!file.isFile() || file.nlink !== 1)) return null;
  const send = createDeepSeekTransport({ apiKey, fetchImpl });
  const ledger = openTutorBudget({ path, monthlyCents: Number(cents), clock });
  return { send, ledger, unsafe: text => text.includes(apiKey) || text.normalize('NFKC').includes(apiKey) };
}

export function createHybridTutor({ env = {}, profileDir, budgetDir, current, version, exerciseLevels = () => [],
  fetchImpl, clock = () => new Date() }) {
  let connection;
  try { connection = connect({ env, profileDir, budgetDir, fetchImpl, clock }); }
  catch { /* Missing or unusable ledger always leaves the local route available. */ }
  const { send, ledger, unsafe } = connection ?? {};
  const quotes = new Map();
  const receipts = new Map();
  const cache = new Map();
  const drafts = new Set();
  const pending = new Map();
  function expire(now) {
    for (const map of [receipts, quotes]) {
      for (const [key, item] of map) if (item.expires <= now) map.delete(key);
    }
  }
  const cleanup = setInterval(() => expire(clock().getTime()), 15_000).unref();
  const stale = () => ({ status: 409, body: { code: 'stale_session', error: 'Обновите профиль и повторите запрос.' } });
  const conflict = () => ({ status: 409, body: { error: 'Запрос уже обработан или оценка устарела.' } });

  function settings() {
    let budget = null;
    try {
      if (ledger) {
        const summary = ledger.summary();
        if (summary.overrun) return { enabled: false, budget: null, exerciseAvailable: false, exerciseLevels: [] };
        const amounts = item => ({ spentNano: item.spentNanoUsd, reservedNano: item.reservedNanoUsd });
        budget = { month: summary.month, limitNano: summary.limitNanoUsd, ...amounts(summary),
          warning: summary.warning, byRole: summary.byRole.map(item => ({ role: item.role, ...amounts(item) })) };
      }
    } catch { /* No reliable balance. */ }
    let levels = [];
    try { if (budget) levels = exerciseLevels(); }
    catch { /* Missing evidence leaves exercise generation unavailable. */ }
    return { enabled: Boolean(budget), budget, exerciseAvailable: levels.length > 0, exerciseLevels: levels };
  }

  async function route(input, fingerprint, state) {
    const { level, role, text, action, consent, quoteId } = input;
    const requestId = input.requestId.toLowerCase();
    const fallback = reason => ({ source: 'local', text: (reason ? reason + ' ' : '') + local[role] });
    const key = digest([input.profileId, version, level, role, text.trim().normalize('NFKC')]);
    if (role === 'explain') {
      const answer = cache.get(key) ?? reviewed.get(level + '/' + text.trim().normalize('NFKC'));
      if (answer) {
        remember(cache, key, answer);
        return { source: 'cache', text: answer };
      }
    }
    if (!state.enabled || (action === 'ask' && !consent) ||
        (role === 'exercise' && !state.exerciseLevels.includes(level))) return fallback();
    const topic = exerciseTopics.get(level).text;
    if (unsafe(text) || (role === 'exercise' && text !== topic)) return fallback();
    const prepared = prepareDeepSeek({ role, level, text });
    if (!prepared) return fallback('Текст не прошёл проверку перед отправкой.');
    const quote = ledger.quote(prepared);
    const now = clock();
    const month = now.toISOString().slice(0, 7);
    const binding = digest([fingerprint, month, quote, state.budget.limitNano]);
    const remaining = state.budget.limitNano - state.budget.reservedNano - state.budget.spentNano;
    if (action === 'quote') {
      if (quote.reservedNanoUsd > remaining) return fallback('Недостаточно средств в месячном лимите.');
      const id = randomUUID();
      remember(quotes, id, { binding, expires: now.getTime() + 300_000 });
      return { source: 'local', text: 'Оценка действует пять минут.', estimateNano: quote.reservedNanoUsd, quoteId: id };
    }
    if (role === 'deep') {
      const approval = quotes.get(quoteId);
      if (!approval || approval.binding !== binding || approval.expires <= now.getTime()) return null;
      quotes.delete(quoteId);
    }
    // Avoid dispatch across a UTC accounting boundary, including the SQLite lock timeout.
    if (new Date(now.getTime() + 40_000).toISOString().slice(0, 7) !== month) return fallback();
    const reserve = ledger.reserve({ requestId, fingerprint, dedupKey: key, role, ...quote });
    if (reserve.status === 'budget_exceeded') return fallback('Недостаточно средств в месячном лимите.');
    if (reserve.status !== 'reserved') return fallback('Повторная отправка остановлена.');
    let result;
    try { result = await send(prepared); }
    finally {
      ledger.settle({ requestId, usage: result?.usage,
        outcome: result?.overrun ? 'overrun' : result?.usage ? 'success' : 'uncertain' });
    }
    if (result?.outcome !== 'ok') return fallback('Внешний ответ недоступен или не прошёл проверку.');
    if (role !== 'exercise') return { source: prepared.model, text: result.text };
    const draft = JSON.parse(result.text);
    const id = digest([input.profileId, version, level, draft.prompt.normalize('NFKC')]);
    if (drafts.has(id)) return fallback('Этот вариант уже встречался.');
    drafts.add(id);
    return { source: prepared.model, text: draft.prompt + '\n' + draft.options.join('　') };
  }

  async function ask(input) {
    if (!valid(input)) return { status: 400, body: { error: 'Проверьте параметры запроса к преподавателю.' } };
    const { profileId, attemptContext, role, level, text, consent, action, quoteId } = input;
    const matches = () => {
      const active = current();
      return profileId === active.profileId && attemptContext === active.attemptContext;
    };
    if (!matches()) return stale();
    const id = input.requestId.toLowerCase();
    const fingerprint = digest([profileId, attemptContext, version, role, level, text]);
    const signature = digest([fingerprint, consent, action, quoteId]);
    const now = clock().getTime();
    expire(now);
    const old = receipts.get(id) ?? pending.get(id);
    if (old && old.signature !== signature) return conflict();
    let result = old?.result;
    if (!result) {
      if (pending.size >= 16) return { status: 503, body: { error: 'Преподаватель занят. Повторите позже.' } };
      result = route(input, fingerprint, settings()).catch(() => ({ source: 'local', text: local[role] }));
      pending.set(id, { signature, result });
      const answer = await result;
      pending.delete(id);
      if (answer && action === 'ask') remember(receipts, id, { signature, result: answer, expires: now + 300_000 });
    }
    const answer = await result;
    if (!matches()) return stale();
    if (!answer) return conflict();
    return { status: 200, body: { ...answer, ...settings() } };
  }
  return { ask, describe: () => ({ ...current(), ...settings() }), close() {
    clearInterval(cleanup);
    receipts.clear();
    quotes.clear();
    ledger?.close();
  } };
}
