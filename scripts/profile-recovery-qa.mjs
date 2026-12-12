import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { transferLocalProfile } from '../lib/backup.mjs';
import { extractSource } from '../lib/knowledge-extract.mjs';
import { openKnowledgeStore } from '../lib/knowledge-store.mjs';
import { launch } from './qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const dataset = 'profile-recovery-two-local-v1';
const tempPrefix = 'nihongo-profile-recovery-';
const completeExport = 'progress/export';
const personalLessons = 'library/personal-lessons';
const annotations = 'library/annotations';

const fixtures = [
  {
    label: 'A', title: 'Киото', text: '京都に行きます。',
    entry: { path: 'returning', previousLevel: 'N5', target: { topicId: 'n5-reference-and-possession', skillId: 'grammar' } },
    before: [
      { exerciseId: 'introductions-topic', answer: 'は', correct: true },
      { exerciseId: 'introductions-question', answer: 'です', correct: false },
    ],
    after: { exerciseId: 'introductions-affirmative', answer: '大学生です', correct: true },
    rating: 'good',
  },
  {
    label: 'B', title: 'Осака', text: '大阪で電車に乗ります。',
    entry: { path: 'returning', previousLevel: 'N4', target: { topicId: 'n4-plain-forms-and-plans', skillId: 'reading' } },
    before: [
      { exerciseId: 'cafe-order-request', answer: 'ください', correct: true },
      { exerciseId: 'cafe-order-object', answer: 'に', correct: false },
    ],
    after: { exerciseId: 'cafe-order-water', answer: '水をください', correct: true },
    rating: 'easy',
  },
];

const digest = value => createHash('sha256').update(value).digest('hex');
const elapsed = (start, end = performance.now()) => Math.round((end - start) * 1000) / 1000;
const query = (path, params) => path + '?' + new URLSearchParams(params);

class HttpCheckError extends Error {}

async function api(server, path, body, { method = body === undefined ? 'GET' : 'POST', status = 200 } = {}) {
  const response = await fetch(server.url + '/api/' + path, {
    method, redirect: 'error', signal: AbortSignal.timeout(10_000),
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (response.status !== status) {
    throw new HttpCheckError(method + ' /api/' + path.split('?')[0] + ' вернул HTTP ' + response.status + ', ожидался ' + status);
  }
  return response.json();
}

async function answer(server, { exerciseId, answer: value, correct }) {
  const { attemptContext, attemptRevisions } = await api(server, 'session');
  const requestId = randomUUID();
  const { result } = await api(server, 'attempts', {
    requestId, exerciseId, answer: value, mode: 'lesson', attemptContext, attemptRevision: attemptRevisions[exerciseId] ?? 0,
  });
  assert.equal(result.correct, correct, 'статус новой попытки');
  return requestId;
}

async function seedCard(server, fixture) {
  const { profileId, attemptContext } = await api(server, 'cards/editor');
  const { card } = await api(server, 'cards/editor', {
    profileId, attemptContext, action: 'create', requestId: randomUUID(),
    prompt: fixture.text, answer: 'Авторская карточка ' + fixture.title,
  });
  const reviewId = randomUUID();
  const review = await api(server, 'cards/review', {
    profileId, attemptContext, requestId: reviewId, cardId: card.id, revision: card.revision,
    contentVersion: card.contentVersion, rating: fixture.rating,
  });
  assert.ok(review.card.dueAt > review.reviewedAt, 'карточка получила будущий срок');
  return { cardId: card.id, reviewId };
}

function seedSource(directory, fixture) {
  const store = openKnowledgeStore(join(directory, 'knowledge.sqlite'));
  try {
    const bytes = Buffer.from(fixture.text);
    const { sourceId } = store.stage({ format: 'txt', displayName: fixture.title + '.txt', bytes, sha256: digest(bytes) });
    assert.ok(store.finish(store.claim(), extractSource('txt', bytes)), 'исходник разобран');
    const { reviewToken, fragments: [first] } = store.inspect(sourceId);
    assert.equal(store.review({ sourceId, reviewToken, evidence: 'Авторский синтетический текст.' }).status,
      'reviewed', 'исходник допущен к чтению');
    return { sourceId, fragmentSha256: first.sha256, position: first.position };
  } finally {
    store.close();
  }
}

async function seedLibrary(server, directory, fixture) {
  const anchor = seedSource(directory, fixture);
  const noteContext = (await api(server, annotations)).attemptContext;
  const { id: noteId } = await api(server, annotations, {
    ...anchor, action: 'save', kind: 'note', revision: 0, requestId: randomUUID(),
    text: 'Синтетическая заметка ' + fixture.title, attemptContext: noteContext,
  });
  const lessonId = randomUUID();
  const { profileId, attemptContext } = await api(server, personalLessons);
  for (const revision of [0, 1]) {
    const { lesson } = await api(server, personalLessons, {
      id: lessonId, profileId, attemptContext, revision, requestId: randomUUID(), title: fixture.title,
      text: 'Редакция ' + (revision + 1), references: [{ ...anchor, kind: 'original' }], archived: false,
    });
    assert.equal(lesson.revision, revision + 1, 'редакция личного урока');
  }
  return { sourceId: anchor.sourceId, noteId, lessonId };
}

async function readSlice(server, { cardId, sourceId, noteId, lessonId }) {
  const exportData = await api(server, completeExport);
  const entry = await api(server, 'learning-entry');
  const { card: { available, ...card }, versions } = await api(server, query('cards/editor', { cardId }));
  assert.equal(typeof available, 'boolean', 'доступность карточки на момент чтения');
  const { annotation, history: noteHistory } = await api(server, query(annotations, { id: noteId }));
  const { lesson: first } = await api(server, query(personalLessons, { id: lessonId, revision: 1 }));
  const { lesson: latest, history: lessonHistory } = await api(server, query(personalLessons, { id: lessonId }));
  const source = await api(server, query('library', { sourceId }));
  return { exportData, entry, card, versions, annotation, noteHistory, first, latest, lessonHistory, source };
}

async function backupFiles(directory, parts) {
  assert.deepEqual(parts.map(({ filename }) => filename), ['progress.sqlite', 'knowledge.sqlite'], 'состав комплекта');
  return Promise.all(parts.map(async ({ filename, schema, sha256 }) => {
    const file = join(directory, filename);
    assert.equal(digest(await readFile(file)), sha256, 'SHA-256 опубликованной части ' + filename);
    return { filename, schema, sha256, bytes: (await stat(file)).size };
  }));
}

async function takeBackup(workspace, fixture) {
  const directory = join(workspace, fixture.label + '-source');
  const backup = join(workspace, fixture.label + '-backup');
  const started = performance.now();
  const server = await launch(root, directory, '0', 'local');
  try {
    const session = await api(server, 'session');
    const sourceStartupToSessionMs = elapsed(started);
    assert.equal(session.learningEntry, null, 'исходный профиль пуст');
    const { version } = await api(server, 'health');
    assert.ok(typeof version === 'string' && typeof session.draftCourseVersion === 'string', 'версии приложения и курса');
    await api(server, 'learning-entry', {
      ...fixture.entry, previousEntry: null, profileId: session.profileId, attemptContext: session.attemptContext,
    }, { method: 'PUT' });
    const attemptIds = [];
    for (const exercise of fixture.before) attemptIds.push(await answer(server, exercise));
    const card = await seedCard(server, fixture);
    const ids = { ...card, ...await seedLibrary(server, directory, fixture) };
    const snapshot = await readSlice(server, ids);
    assert.deepEqual(snapshot.entry, { profileId: session.profileId, learningEntry: fixture.entry }, 'сохранённый учебный вход');
    assert.deepEqual(snapshot.exportData.preferences.learningEntry, fixture.entry, 'учебный вход в полном экспорте');
    assert.deepEqual(snapshot.exportData.attempts.map(({ id, exerciseId, correct }) => ({ id, exerciseId, correct })),
      fixture.before.map(({ exerciseId, correct }, index) => ({ id: attemptIds[index], exerciseId, correct })),
      'идентификаторы упражнений, событий и статусы среза');
    assert.ok(snapshot.exportData.memory.cards.some(item => item.id === ids.cardId && item.origin_kind === 'manual'),
      'история памяти содержит ручную карточку');
    assert.ok(snapshot.exportData.memory.reviews.some(row => row.request_id === ids.reviewId && row.card_id === ids.cardId),
      'история содержит оценку FSRS');
    assert.equal(snapshot.annotation.id, ids.noteId, 'заметка открывается');
    assert.deepEqual(snapshot.lessonHistory.map(({ revision }) => revision), [2, 1], 'история обеих редакций');
    for (const lesson of [snapshot.first, snapshot.latest]) {
      assert.equal(lesson.references[0].available, true, 'редакция содержит доступную ссылку');
    }
    assert.equal(snapshot.source.fragments[0].text, fixture.text, 'связанный фрагмент открывается');

    const parts = [];
    const backupStarted = performance.now();
    await transferLocalProfile(directory, backup, false, part => parts.push(part));
    const backupFinished = performance.now();
    const backupMs = elapsed(backupStarted, backupFinished);
    const backupFinishedAt = new Date().toISOString();
    const lateId = await answer(server, fixture.after);
    const lateConfirmedAfterBackupMs = elapsed(backupFinished);
    const { attempts } = await api(server, completeExport);
    assert.deepEqual(attempts.slice(0, -1), snapshot.exportData.attempts, 'попытки до копии остались прежними');
    assert.equal(attempts.at(-1)?.id, lateId, 'после копии добавлена ровно одна попытка');
    return {
      label: fixture.label, backup, ids, attemptIds, lateId, snapshot, version, courseVersion: session.draftCourseVersion,
      timings: { sourceStartupToSessionMs, backupMs },
      boundary: { backupFinishedAt, lateConfirmedAfterBackupMs, lateEventStoredAt: attempts.at(-1).createdAt },
      files: await backupFiles(backup, parts),
    };
  } finally {
    await server.stop();
  }
}

async function recover(workspace, own, other) {
  const restored = join(workspace, own.label + '-restored');
  const parts = [];
  const restoreStarted = performance.now();
  await transferLocalProfile(own.backup, restored, true, part => parts.push(part));
  const restoreMs = elapsed(restoreStarted);
  assert.deepEqual(await backupFiles(restored, parts), own.files, 'восстановлены те же файлы');
  const startup = performance.now();
  const server = await launch(root, restored, '0', 'local');
  try {
    const session = await api(server, 'session');
    const startupToSessionMs = elapsed(startup);
    const restoreToSessionMs = elapsed(restoreStarted);
    assert.equal(session.profileId, own.snapshot.exportData.profile.id, 'открыт восстановленный профиль');
    assert.notEqual(session.profileId, other.snapshot.exportData.profile.id, 'открыт собственный профиль');
    assert.equal(session.draftCourseVersion, own.courseVersion, 'восстановленный профиль открыт на той же версии курса');
    assert.deepEqual(session.learningEntry, own.snapshot.entry.learningEntry, 'сессия вернула свой прежний вход и цель');
    const actual = await readSlice(server, own.ids);
    assert.deepEqual(actual, own.snapshot, 'экспорт, память, вход и библиотечная история совпадают со срезом');

    const attempts = new Set(actual.exportData.attempts.map(({ id }) => id));
    for (const id of [own.lateId, other.lateId, ...other.attemptIds]) {
      assert.ok(!attempts.has(id), 'поздняя или чужая попытка отсутствует');
    }
    assert.ok(!actual.exportData.memory.cards.some(card => card.id === other.ids.cardId), 'чужая карточка отсутствует');
    assert.ok(!actual.exportData.memory.reviews.some(row => row.request_id === other.ids.reviewId), 'чужая оценка FSRS отсутствует');
    await api(server, query(personalLessons, { id: other.ids.lessonId }), undefined, { status: 404 });
    await api(server, query(annotations, { id: other.ids.noteId }), undefined, { status: 404 });
    await api(server, query('library', { sourceId: other.ids.sourceId }), undefined, { status: 404 });
    return {
      profile: own.label, timingsMs: { ...own.timings, restoreMs, startupToSessionMs, restoreToSessionMs },
      snapshot: own.files, restoredAttempts: own.attemptIds.length,
      observedLoss: { boundary: 'afterLastCompletedBackup', ...own.boundary,
        attemptsBeforeSnapshotMissing: 0, attemptsAcceptedAfterSnapshot: 1, attemptsMissingAfterRestore: 1 },
    };
  } finally {
    await server.stop();
  }
}

async function buildInfo() {
  const gitOutput = (...args) => {
    const result = spawnSync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', ...args],
      { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 5000 });
    return result.status === 0 ? result.stdout.trim() : null;
  };
  const commit = gitOutput('rev-parse', 'HEAD');
  const status = gitOutput('status', '--porcelain', '--untracked-files=normal');
  const tracked = gitOutput('diff', '--name-only', 'HEAD', '--');
  const untracked = gitOutput('ls-files', '--others', '--exclude-standard');
  return {
    serverSha256: digest(await readFile(join(root, 'server.mjs'))),
    commit: /^[a-f0-9]{40,64}$/u.test(commit ?? '') ? commit : null,
    dirty: status === null ? null : status.length > 0,
    contentChanges: tracked === null || untracked === null ? null : Boolean(tracked || untracked),
  };
}

async function removeWorkspace(tempRoot, workspace) {
  const confirmed = await realpath(workspace);
  assert.ok(isAbsolute(confirmed) && confirmed === workspace && dirname(confirmed) === tempRoot &&
    basename(confirmed).startsWith(tempPrefix), 'проверка временного каталога перед удалением');
  await rm(confirmed, { recursive: true, force: true, maxRetries: 3 });
}

async function main() {
  let phase = 'подготовка';
  try {
    const build = await buildInfo();
    const tempRoot = await realpath(tmpdir());
    const workspace = await mkdtemp(join(tempRoot, tempPrefix));
    let report;
    try {
      phase = 'срез профиля A';
      const first = await takeBackup(workspace, fixtures[0]);
      phase = 'срез профиля B';
      const second = await takeBackup(workspace, fixtures[1]);
      assert.equal(second.version, first.version, 'версия приложения совпадает в обоих запусках');
      assert.equal(second.courseVersion, first.courseVersion, 'версия курса совпадает в обоих запусках');
      phase = 'восстановление профиля A';
      const a = await recover(workspace, first, second);
      phase = 'восстановление профиля B';
      const b = await recover(workspace, second, first);
      report = {
        dataset, build: { ...build, appVersion: first.version, courseVersion: first.courseVersion },
        runtime: { node: process.version, platform: process.platform },
        profiles: [a, b],
        observation: 'В каждом восстановленном профиле отсутствует одна попытка, принятая после завершения копирования. Граница относится к данному синтетическому прогону.',
        timing: 'Замер до готовности завершается после чтения JSON первого GET /api/session. Интервал от начала восстановления включает контроль опубликованных файлов.',
      };
    } finally {
      const failedPhase = phase;
      phase = 'очистка';
      await removeWorkspace(tempRoot, workspace);
      phase = failedPhase;
    }
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    const check = (error instanceof HttpCheckError || error instanceof assert.AssertionError) ? error.message : '';
    console.error('Проверка прервана (' + phase + ')' + (check ? '. ' + check : '.'));
    process.exitCode = 1;
  }
}

const args = process.argv.slice(2);
const usage = 'Использование: node scripts/profile-recovery-qa.mjs [--help]';
if (args.length === 0) await main();
else if (args.length === 1 && args[0] === '--help') console.log(usage);
else {
  console.error(usage);
  process.exitCode = 2;
}
