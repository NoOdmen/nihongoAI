import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { access, appendFile, copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { backupKnowledge, restoreKnowledge } from '../lib/backup.mjs';
import { knowledgeSchemaVersion, openKnowledgeStore } from '../lib/knowledge-store.mjs';
import { writePcmWave } from '../lib/lesson-audio.mjs';
import { recreateLegacyPractice } from './fixtures/knowledge-practice-legacy.mjs';

const filename = 'knowledge.sqlite';
const checksumFilename = filename + '.sha256';
const start = Date.parse('2026-01-03T08:00:00.000Z');
const time = milliseconds => new Date(start + milliseconds);
const digest = value => createHash('sha256').update(value).digest('hex');
const databasePath = directory => join(directory, filename);
const fingerprint = async directory => digest(await readFile(databasePath(directory))) + '\n';

async function workspace(t) {
  const directory = await mkdtemp(join(tmpdir(), 'nihongo-knowledge-backup-'));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 3 }));
  return directory;
}

function stage(store, name, text, now) {
  const bytes = Buffer.from(text);
  return store.stage({ sha256: digest(bytes), format: 'txt', displayName: name + '.txt', bytes }, now);
}

function result(text) {
  return {
    extractorVersion: 'synthetic-v1', status: 'extracted', issues: [],
    fragments: [{ text, position: { kind: 'lines', startLine: 1, endLine: 1 } }],
  };
}

function reviewSource(store, name, text, extraction = result(text)) {
  const { sourceId, jobId } = stage(store, name, text, time(0));
  const claim = store.claim(time(1));
  assert.equal(claim.jobId, jobId);
  assert.equal(store.finish(claim, extraction, time(2)), true);
  const snapshot = store.inspect(sourceId);
  assert.ok(snapshot.reviewToken);
  assert.equal(store.review({ sourceId, reviewToken: snapshot.reviewToken,
    evidence: 'Авторская синтетика для проверки резерва' }, time(3)).status, 'reviewed');
  return sourceId;
}

function contents(path, version = knowledgeSchemaVersion) {
  using database = new DatabaseSync(path, { readOnly: true });
  assert.equal(database.prepare('PRAGMA application_id').get().application_id, 0x4e4b4e57);
  assert.equal(database.prepare('PRAGMA user_version').get().user_version, version);
  const tables = ['knowledge_originals', 'knowledge_sources', 'knowledge_jobs', 'knowledge_fragments'];
  if (version >= 2) tables.push('knowledge_reviews');
  if (version >= 3) tables.push('knowledge_annotations');
  if (version >= 4) tables.push('knowledge_practice_exercises', 'knowledge_practice_attempts');
  if (version >= 5) tables.push('knowledge_coverage_links');
  if (version >= 7) tables.push('knowledge_adaptation_revisions');
  if (version >= 8) tables.push('knowledge_personal_lesson_revisions', 'knowledge_personal_lesson_refs');
  if (version >= 10) tables.push('knowledge_reading_revisions');
  if (version >= 12) tables.push('knowledge_translation_revisions');
  if (version >= 13) tables.push('knowledge_fragment_audio_revisions');
  if (version >= 14) tables.push('knowledge_voice_drafts');
  return Object.fromEntries(tables.map(table => [table,
    database.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all().map(row => ({ ...row }))]));
}

function assertStandalone(path) {
  using database = new DatabaseSync(path, { readOnly: true });
  assert.equal(database.prepare('PRAGMA journal_mode').get().journal_mode, 'delete');
  assert.equal(database.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.deepEqual(database.prepare('PRAGMA foreign_key_check').all(), []);
}

test('онлайн-резерв знаний включает изменения из WAL, историю проверки и действующую аренду', async t => {
  const directory = await workspace(t);
  const source = join(directory, 'source');
  const backup = join(directory, 'backups', 'snapshot');
  const restored = join(directory, 'restored');
  await mkdir(source);
  await writeFile(join(source, 'progress.sqlite'), 'Синтетический файл прогресса');
  const store = openKnowledgeStore(databasePath(source));
  try {
    const sourceId = reviewSource(store, 'checked', '架空教材');
    const { fragments: [fragment] } = store.libraryPage(sourceId);
    const anchor = { sourceId, fragmentSha256: fragment.sha256, position: fragment.position };
    const { sourceSha256, reviewRevision } = store.translationStatus(anchor);
    const translated = { ...anchor, sourceSha256, reviewRevision, expectedRevision: 0, requestId: randomUUID(),
      author: 'NihongoAI', text: 'Учебный материал из вымышленного примера.', rights: 'author-owned',
      rightsEvidence: 'Авторская синтетика.', offlineAllowed: true };
    assert.equal(store.publishTranslation(translated, time(3)).status, 'ok');
    const wave = writePcmWave(Buffer.alloc(32_000));
    const audio = { ...translated, requestId: randomUUID(), label: 'Авторское чтение', kind: 'synthetic',
      transcript: fragment.text, sourceAudioSha256: digest(wave) };
    assert.equal(store.publishLibraryAudio(audio, wave, time(3)).status, 'ok');

    const active = stage(store, 'active', '別の資料', time(4));
    const lease = store.claim(time(5), 1_000);
    assert.equal(lease.jobId, active.jobId);
    assert.ok((await stat(databasePath(source) + '-wal')).size > 0);
    const original = contents(databasePath(source));
    assert.equal(original.knowledge_reviews.length, 1);
    assert.equal(original.knowledge_translation_revisions.length, 1);
    assert.equal(original.knowledge_fragment_audio_revisions.length, 1);
    assert.equal(original.knowledge_jobs.find(job => job.id === active.jobId).lease_id, lease.leaseId);
    assert.equal(await backupKnowledge(source, backup), databasePath(backup));
    assert.deepEqual((await readdir(backup)).sort(), [filename, checksumFilename]);
    assert.equal(await readFile(join(backup, checksumFilename), 'utf8'), await fingerprint(backup));
    assertStandalone(databasePath(backup));
    assert.deepEqual(contents(databasePath(backup)), original);
    await assert.rejects(backupKnowledge(source, backup), /новый каталог/u);
    assert.deepEqual(contents(databasePath(backup)), original);
    if (process.platform !== 'win32') {
      assert.equal((await stat(backup)).mode & 0o077, 0);
      assert.equal((await stat(databasePath(backup))).mode & 0o077, 0);
      assert.equal((await stat(join(backup, checksumFilename))).mode & 0o077, 0);
    }

    stage(store, 'later', 'Запись после резервирования', time(6));
    assert.equal(await restoreKnowledge(backup, restored), databasePath(restored));
    assert.deepEqual(await readdir(restored), [filename]);
    assertStandalone(databasePath(restored));
    const restoredBytes = await readFile(databasePath(restored));
    assert.deepEqual(restoredBytes, await readFile(databasePath(backup)));
    assert.deepEqual(contents(databasePath(restored)), original);
    if (process.platform !== 'win32') {
      assert.equal((await stat(restored)).mode & 0o077, 0);
      assert.equal((await stat(databasePath(restored))).mode & 0o077, 0);
    }
    await assert.rejects(restoreKnowledge(backup, restored), /новый каталог/u);
    assert.deepEqual(await readFile(databasePath(restored)), restoredBytes);

    const recovered = openKnowledgeStore(databasePath(restored));
    try {
      assert.equal(recovered.exportTranslation(translated).text, translated.text);
      assert.deepEqual(recovered.readLibraryAudio({ ...audio, revision: 1, sha256: digest(wave) }), wave);
      assert.equal(recovered.claim(time(1_004)), null);
      const resumed = recovered.claim(time(1_005));
      assert.equal(resumed.jobId, active.jobId);
      assert.equal(resumed.attempts, 2);
      assert.notEqual(resumed.leaseId, lease.leaseId);
      assert.equal(recovered.finish(resumed, result('別の資料'), time(1_006)), true);
      assert.equal(recovered.claim(time(1_007)), null);
    } finally {
      recovered.close();
    }
    assert.equal(await readFile(join(source, 'progress.sqlite'), 'utf8'), 'Синтетический файл прогресса');
    assert.equal(store.list().jobs.find(job => job.id === active.jobId).status, 'running');
    assert.equal(store.list().jobs.length, 3);
  } finally {
    store.close();
  }
});

test('схемы знаний v1–v13 восстанавливаются побайтно и мигрируют при открытии', async t => {
  for (const version of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]) {
    await t.test('v' + version, async t => {
      const directory = await workspace(t);
      const source = join(directory, 'source');
      const backup = join(directory, 'snapshot');
      const restored = join(directory, 'restored');
      await mkdir(source);
      const store = openKnowledgeStore(databasePath(source));
      const topicId = 'n5-menus-and-schedules';
      const skillId = 'reading';
      const topics = new Map([[topicId, new Set([skillId])]]);
      let sourceId, fullAccess, visibleLinks, personalLesson, practice;
      try {
        const introText = version >= 10 ? '教材 для старой базы' : 'Материал старой базы';
        const extraction = result(introText);
        extraction.fragments.push({ text: 'Второй абзац', position: { kind: 'lines', startLine: 3, endLine: 3 } });
        sourceId = reviewSource(store, 'earlier', introText + '\n\nВторой абзац', extraction);
        if (version >= 3) {
          const { sha256, position } = store.libraryPage(sourceId).fragments[0];
          const note = store.saveAnnotation({ sourceId, kind: 'note', fragmentSha256: sha256, position,
            revision: 0, text: 'Заметка в схеме v3', requestId: randomUUID() }, time(4));
          assert.equal(note.revision, 1);
          if (version >= 4) {
            const expected = 'На вводный материал';
            const imported = store.importPracticeExercise({ sourceId, fragmentSha256: sha256, position,
              question: 'На что ссылается упражнение?', options: [expected, 'На запись из словаря'],
              expected, explanation: 'Упражнение связано с вводным материалом.' }, time(5));
            assert.equal(imported.status, 'imported');
            const [exercise] = store.practiceExercises(sourceId).exercises;
            const input = { exerciseId: exercise.id, version: exercise.version, requestId: randomUUID(), answer: expected };
            const result = store.checkPracticeExercise(input, time(6));
            assert.equal(result.status, 'ok');
            practice = { exercise, input, result };
          }
          if (version >= 5) {
            assert.equal(store.importCoverageLink({ sourceId, topicId, skillId, chapterTitle: 'Полностью сверенная глава',
              fragmentSha256: sha256, position, attribution: 'Автор синтетического материала' }, time(7)).status, 'imported');
            if (version >= 7) {
              const status = store.adaptationStatus({ sourceId, fragmentSha256: sha256, position });
              assert.equal(store.publishAdaptation({ sourceId, fragmentSha256: sha256, position,
                sourceSha256: status.sourceSha256, reviewRevision: status.reviewRevision, expectedRevision: 0,
                requestId: randomUUID(), author: 'Автор примера', text: 'Адаптация для старой схемы',
                rights: 'author-owned', rightsEvidence: 'Синтетический материал.', offlineAllowed: false }, time(8)).status, 'ok');
            }
            if (version >= 8) {
              personalLesson = { id: randomUUID(), revision: 0, requestId: randomUUID(), title: 'Прежний личный урок',
                text: 'Текст автора.', archived: false, references: [{ kind: 'original', sourceId, fragmentSha256: sha256, position }] };
              assert.equal(store.savePersonalLesson(personalLesson, time(9)).status, 'ok');
            }
            if (version >= 10) {
              const anchor = { sourceId, fragmentSha256: sha256, position, edition: 'original' };
              const { sourceSha256, reviewRevision } = store.readingStatus(anchor);
              assert.equal(store.publishReadings({ ...anchor, sourceSha256, reviewRevision, expectedRevision: 0,
                requestId: randomUUID(), evidence: 'Авторская сверка синтетического материала.',
                spans: [{ start: 0, end: 2, reading: 'きょうざい' }] }, time(10)).status, 'ok');
            }
            fullAccess = store.libraryPage(sourceId);
            assert.equal(fullAccess.fragments.length, 2);
            visibleLinks = store.coverageLinks(topics);
            assert.equal(visibleLinks.links.length, 1);
          }
        }
      } finally {
        store.close();
      }
      {
        using database = new DatabaseSync(databasePath(source));
        database.exec('DROP TABLE knowledge_voice_drafts');
        if (version < 13) database.exec('DROP TABLE knowledge_fragment_audio_revisions');
        if (version < 12) database.exec('DROP TABLE knowledge_translation_revisions');
        if (version < 10) database.exec('DROP TABLE knowledge_reading_revisions');
        if (version < 8) database.exec('DROP TABLE knowledge_personal_lesson_refs; DROP TABLE knowledge_personal_lesson_revisions');
        else if (version < 9) database.exec(`
          ALTER TABLE knowledge_personal_lesson_revisions DROP COLUMN folder;
          ALTER TABLE knowledge_personal_lesson_revisions DROP COLUMN tags_json;
        `);
        if (version < 7) database.exec('DROP TABLE knowledge_adaptation_revisions');
        if (version < 5) database.exec('DROP TABLE knowledge_coverage_links');
        if (version < 4) database.exec('DROP TABLE knowledge_practice_attempts; DROP TABLE knowledge_practice_exercises');
        else if (version < 11) recreateLegacyPractice(database);
        if (version < 3) database.exec('DROP TABLE knowledge_annotations');
        if (version === 1) database.exec('DROP TABLE knowledge_reviews');
        else if (version < 6) database.exec('ALTER TABLE knowledge_reviews DROP COLUMN scope_json');
        database.exec(`PRAGMA user_version = ${version}`);
      }
      const before = contents(databasePath(source), version);
      await backupKnowledge(source, backup);
      await restoreKnowledge(backup, restored);
      assert.deepEqual(contents(databasePath(source), version), before);
      assert.deepEqual(contents(databasePath(restored), version), before);
      assert.deepEqual(await readFile(databasePath(restored)), await readFile(databasePath(backup)));
      const migrated = openKnowledgeStore(databasePath(restored));
      try {
        assert.equal(migrated.list().jobs.length, 1);
        assert.deepEqual(contents(databasePath(restored)), {
          ...before, knowledge_reviews: (before.knowledge_reviews ?? []).map(review => ({ ...review, scope_json: null })),
          knowledge_annotations: before.knowledge_annotations ?? [],
          knowledge_practice_exercises: (before.knowledge_practice_exercises ?? [])
            .map(row => ({ ...row, kind: 'choice', answers_json: null })),
          knowledge_practice_attempts: before.knowledge_practice_attempts ?? [],
          knowledge_coverage_links: before.knowledge_coverage_links ?? [],
          knowledge_adaptation_revisions: before.knowledge_adaptation_revisions ?? [],
          knowledge_personal_lesson_revisions: (before.knowledge_personal_lesson_revisions ?? [])
            .map(row => ({ folder: '', tags_json: '[]', ...row })),
          knowledge_personal_lesson_refs: before.knowledge_personal_lesson_refs ?? [],
          knowledge_reading_revisions: before.knowledge_reading_revisions ?? [],
          knowledge_translation_revisions: before.knowledge_translation_revisions ?? [],
          knowledge_fragment_audio_revisions: before.knowledge_fragment_audio_revisions ?? [],
          knowledge_voice_drafts: [],
        });
        if (practice) {
          assert.deepEqual(migrated.practiceExercises(sourceId).exercises, [practice.exercise]);
          assert.deepEqual(migrated.checkPracticeExercise(practice.input), practice.result);
        }
        if (version >= 5) {
          assert.deepEqual(migrated.libraryPage(sourceId), fullAccess);
          assert.deepEqual(migrated.coverageLinks(topics), visibleLinks);
        }
        if (personalLesson) {
          const replay = migrated.savePersonalLesson(personalLesson);
          assert.equal(replay.status, 'ok');
          assert.equal(replay.lesson.revision, 1);
          assert.equal(replay.lesson.folder, '');
          assert.deepEqual(replay.lesson.tags, []);
        }
      } finally {
        migrated.close();
      }
    });
  }
});

test('резерв сохраняет личную заметку и историю при отозванном источнике', async t => {
  const directory = await workspace(t);
  const source = join(directory, 'source');
  const backup = join(directory, 'snapshot');
  const restored = join(directory, 'restored');
  await mkdir(source);
  const store = openKnowledgeStore(databasePath(source));
  try {
    const sourceId = reviewSource(store, 'annotated', '日本語の文章');
    const { sha256, position } = store.libraryPage(sourceId).fragments[0];
    const target = { sourceId, kind: 'note', fragmentSha256: sha256, position };
    const first = store.saveAnnotation({ ...target, revision: 0, text: 'Первая заметка',
      requestId: randomUUID() }, time(4));
    const revised = store.saveAnnotation({ ...target, revision: first.revision, text: 'Уточнённая заметка',
      requestId: randomUUID() }, time(5));
    assert.equal(first.revision, 1);
    assert.equal(revised.id, first.id);
    assert.equal(revised.revision, 2);
    assert.equal(store.quarantine(sourceId, time(6)).status, 'quarantined');
    const noteBefore = store.annotation(first.id);
    assert.equal(noteBefore.annotation.readable, false);
    assert.deepEqual(noteBefore.history.map(({ revision, text }) => [revision, text]),
      [[2, 'Уточнённая заметка'], [1, 'Первая заметка']]);

    const snapshot = contents(databasePath(source));
    assert.equal(snapshot.knowledge_annotations.length, 2);
    await backupKnowledge(source, backup);
    await restoreKnowledge(backup, restored);
    assert.deepEqual(contents(databasePath(restored)), snapshot);
    assert.deepEqual(await readFile(databasePath(restored)), await readFile(databasePath(backup)));
    const recovered = openKnowledgeStore(databasePath(restored));
    try {
      assert.equal(recovered.libraryPage(sourceId), null);
      assert.deepEqual(recovered.annotation(first.id), noteBefore);
      const afterRestore = recovered.saveAnnotation({ ...target, revision: revised.revision,
        text: 'Правка после восстановления', requestId: randomUUID() }, time(7));
      assert.equal(afterRestore.revision, 3);
      assert.equal(recovered.annotation(first.id).annotation.readable, false);
      assert.deepEqual(recovered.annotation(first.id).history.map(row => row.text),
        ['Правка после восстановления', 'Уточнённая заметка', 'Первая заметка']);
    } finally {
      recovered.close();
    }
    assert.deepEqual(store.annotation(first.id), noteBefore);
  } finally {
    store.close();
  }
});

test('резерв v4 сохраняет упражнение и результаты попыток для повтора после перезапуска', async t => {
  const directory = await workspace(t);
  const source = join(directory, 'source');
  const backup = join(directory, 'snapshot');
  const restored = join(directory, 'restored');
  await mkdir(source);
  const store = openKnowledgeStore(databasePath(source));
  try {
    const first = '赤い車です。';
    const sentence = '猫は窓の前にいます。';
    const extraction = result(first);
    extraction.fragments.push({ text: sentence, position: { kind: 'lines', startLine: 3, endLine: 3 } });
    const sourceId = reviewSource(store, 'practice', first + '\n\n' + sentence, extraction);
    const { sha256: fragmentSha256, position } = store.libraryPage(sourceId).fragments[1];
    const question = 'Где находится кошка?';
    const expected = 'Перед окном';
    const options = ['У двери', expected, 'На улице'];
    const explanation = '窓の前 обозначает место перед окном.';
    const imported = store.importPracticeExercise({ sourceId, fragmentSha256, position, question, options,
      expected, explanation }, time(4));
    assert.equal(imported.status, 'imported');
    const exerciseId = imported.exerciseId;
    const pagination = { offset: 0, limit: 10 };
    const listed = store.practiceExercises(sourceId, pagination);
    const [exercise] = listed.exercises;
    const { version } = exercise;
    const anchor = { fragmentSha256, position, offset: 1 };
    assert.deepEqual(listed, { exercises: [{ id: exerciseId, version, question, options, anchor }], hasMore: false });

    const attempts = [expected, options[0]].map((answer, index) => {
      const request = { exerciseId, version, requestId: randomUUID(), answer };
      const receipt = store.checkPracticeExercise(request, time(5 + index));
      assert.deepEqual(receipt, {
        status: 'ok',
        result: {
          exerciseId, version, correct: answer === expected, expected, explanation,
          source: { id: sourceId, displayName: 'practice.txt', ...anchor },
        },
      });
      return { request, receipt };
    });
    const snapshot = contents(databasePath(source));
    assert.equal(snapshot.knowledge_practice_exercises.length, 1);
    assert.equal(snapshot.knowledge_practice_attempts.length, 2);
    await backupKnowledge(source, backup);
    const later = { ...attempts[0].request, requestId: randomUUID(), answer: options[2] };
    assert.equal(store.checkPracticeExercise(later, time(7)).status, 'ok');
    await restoreKnowledge(backup, restored);
    assert.deepEqual(contents(databasePath(restored)), snapshot);
    assert.deepEqual(await readFile(databasePath(restored)), await readFile(databasePath(backup)));

    const recovered = openKnowledgeStore(databasePath(restored));
    try {
      assert.deepEqual(recovered.practiceExercises(sourceId, pagination), listed);
    } finally {
      recovered.close();
    }
    const restarted = openKnowledgeStore(databasePath(restored));
    try {
      for (const { request, receipt } of attempts) {
        assert.deepEqual(restarted.checkPracticeExercise(request, time(8)), receipt);
      }
    } finally {
      restarted.close();
    }
    assert.deepEqual(contents(databasePath(restored)), snapshot);
    assert.equal(contents(databasePath(source)).knowledge_practice_attempts.length, 3);
  } finally {
    store.close();
  }
});

test('резерв сохраняет привязки и допуск видимых глав', async t => {
  const directory = await workspace(t);
  const source = join(directory, 'source');
  const backup = join(directory, 'snapshot');
  const restored = join(directory, 'restored');
  await mkdir(source);
  const topicId = 'n5-menus-and-schedules';
  const skillId = 'reading';
  const topics = new Map([[topicId, new Set([skillId])]]);
  const store = openKnowledgeStore(databasePath(source));
  try {
    function linkChapter(sourceId, chapterTitle, now) {
      const { sha256, position } = store.libraryPage(sourceId).fragments[0];
      return store.importCoverageLink({ sourceId, topicId, skillId, chapterTitle, fragmentSha256: sha256,
        position, attribution: 'Автор синтетического материала' }, now);
    }

    const activeId = reviewSource(store, 'active-chapter', 'これは架空のメニューです。');
    const active = linkChapter(activeId, 'Тестовое меню', time(4));
    assert.equal(active.status, 'imported');
    const visible = store.coverageLinks(topics);
    assert.equal(visible.links.length, 1);
    assert.equal(visible.links[0].id, active.linkId);
    assert.equal(visible.links[0].source.id, activeId);
    assert.equal(visible.links[0].source.rights, 'local');
    assert.equal(visible.hasMore, false);

    const revokedId = reviewSource(store, 'revoked-chapter', 'これは架空の時刻表です。');
    assert.equal(linkChapter(revokedId, 'Тестовое расписание', time(5)).status, 'imported');
    assert.equal(store.coverageLinks(topics).links.length, 2);
    assert.equal(store.quarantine(revokedId, time(6)).status, 'quarantined');
    assert.deepEqual(store.coverageLinks(topics), visible);

    const snapshot = contents(databasePath(source));
    assert.deepEqual(snapshot.knowledge_coverage_links.map(link => link.source_id).sort(), [activeId, revokedId].sort());
    await backupKnowledge(source, backup);
    await restoreKnowledge(backup, restored);
    assert.deepEqual(await readFile(databasePath(restored)), await readFile(databasePath(backup)));
    assert.deepEqual(contents(databasePath(restored)), snapshot);

    const recovered = openKnowledgeStore(databasePath(restored));
    try {
      assert.equal(recovered.libraryPage(revokedId), null);
      assert.deepEqual(recovered.coverageLinks(topics), visible);
      assert.equal(recovered.quarantine(activeId, time(7)).status, 'quarantined');
      assert.deepEqual(recovered.coverageLinks(topics), { links: [], hasMore: false });
    } finally {
      recovered.close();
    }
    assert.deepEqual(contents(databasePath(restored)).knowledge_coverage_links, snapshot.knowledge_coverage_links);
    assert.deepEqual(store.coverageLinks(topics), visible);
  } finally {
    store.close();
  }
});

test('резерв v6 сохраняет ограниченную область допуска и позволяет отозвать её после восстановления', async t => {
  const directory = await workspace(t);
  const source = join(directory, 'source');
  const backup = join(directory, 'snapshot');
  const restored = join(directory, 'restored');
  await mkdir(source);
  const store = openKnowledgeStore(databasePath(source));
  try {
    const bytes = Buffer.from('Синтетический оригинал для проверки области допуска');
    const { sourceId } = store.stage({ format: 'docx', displayName: 'Синтетические главы.docx',
      bytes, sha256: digest(bytes) }, time(0));
    const claim = store.claim(time(1));
    assert.equal(store.finish(claim, {
      extractorVersion: 'knowledge-docx-v1', status: 'extracted', issues: [],
      fragments: [
        { text: 'Текст вне области допуска', position: { kind: 'docx-paragraph', index: 3 } },
        { text: '日本語の文章', position: { kind: 'docx-paragraph', index: 8 } },
      ],
    }, time(2)), true);
    const inspected = store.inspect(sourceId);
    const allowed = inspected.fragments[1];
    const scope = [{ chapterTitle: 'Сверенная глава', startParagraph: 8, endParagraph: 8 }];
    const admission = store.review({ sourceId, reviewToken: inspected.reviewToken,
      evidence: 'Авторская синтетика сверена в указанной области', scope }, time(3));
    assert.equal(admission.status, 'reviewed');
    assert.deepEqual(admission.scope, scope);
    const online = store.libraryPage(sourceId);
    const offline = store.libraryOfflineSnapshot(sourceId);
    assert.deepEqual(online.fragments, [allowed]);
    assert.deepEqual(offline.fragments, [allowed]);

    const topicId = 'n5-menus-and-schedules';
    const skillId = 'reading';
    const topics = new Map([[topicId, new Set([skillId])]]);
    const linked = store.importCoverageLink({ sourceId, topicId, skillId, chapterTitle: scope[0].chapterTitle,
      fragmentSha256: allowed.sha256, position: allowed.position, attribution: 'Автор синтетики' }, time(4));
    assert.equal(linked.status, 'imported');
    const links = store.coverageLinks(topics);
    assert.equal(links.links.length, 1);
    assert.deepEqual(links.links[0].anchor.position, allowed.position);
    const snapshot = contents(databasePath(source));
    assert.equal(snapshot.knowledge_fragments.length, 2);
    assert.equal(snapshot.knowledge_reviews.length, 1);
    assert.equal(snapshot.knowledge_reviews[0].scope_json, JSON.stringify(scope));

    await backupKnowledge(source, backup);
    await restoreKnowledge(backup, restored);
    assert.deepEqual(await readFile(databasePath(restored)), await readFile(databasePath(backup)));
    assert.deepEqual(contents(databasePath(restored)), snapshot);
    const recovered = openKnowledgeStore(databasePath(restored));
    try {
      assert.deepEqual(recovered.libraryPage(sourceId), online);
      assert.deepEqual(recovered.libraryOfflineSnapshot(sourceId), offline);
      assert.deepEqual(recovered.coverageLinks(topics), links);
      assert.equal(recovered.quarantine(sourceId, time(5)).status, 'quarantined');
      assert.equal(recovered.libraryPage(sourceId), null);
      assert.equal(recovered.libraryOfflineSnapshot(sourceId), null);
      assert.deepEqual(recovered.coverageLinks(topics), { links: [], hasMore: false });
    } finally {
      recovered.close();
    }
    const [revoked] = contents(databasePath(restored)).knowledge_reviews;
    assert.equal(revoked.quarantined_at, time(5).toISOString());
    assert.equal(revoked.scope_json, JSON.stringify(scope));
    assert.deepEqual(store.libraryPage(sourceId), online);
  } finally {
    store.close();
  }
});

test('повреждённые или несовместимые копии знаний не публикуются', async t => {
  const directory = await workspace(t);
  const source = join(directory, 'source');
  const backup = join(directory, 'snapshot');
  await mkdir(source);
  const store = openKnowledgeStore(databasePath(source));
  try {
    stage(store, 'fixture', 'Синтетический материал', time(0));
  } finally {
    store.close();
  }
  await backupKnowledge(source, backup);

  const cases = [
    { key: 'hash', reason: /SHA-256 резервной копии не совпадает/u },
    { key: 'application-id', sql: 'PRAGMA application_id = 0', reason: /не является хранилищем знаний/u },
    { key: 'version', sql: `PRAGMA user_version = ${knowledgeSchemaVersion + 1}`, reason: /Неподдерживаемая версия схемы хранилища знаний/u },
    { key: 'reviews', sql: 'DROP TABLE knowledge_reviews', reason: /knowledge_reviews/u },
    { key: 'annotations', sql: 'DROP TABLE knowledge_annotations', reason: /knowledge_annotations/u },
    { key: 'exercises', sql: 'DROP TABLE knowledge_practice_exercises', reason: /knowledge_practice_exercises/u },
    { key: 'practice-attempts', sql: 'DROP TABLE knowledge_practice_attempts', reason: /knowledge_practice_attempts/u },
    { key: 'coverage-links', sql: 'DROP TABLE knowledge_coverage_links', reason: /knowledge_coverage_links/u },
    { key: 'adaptations', sql: 'DROP TABLE knowledge_adaptation_revisions', reason: /knowledge_adaptation_revisions/u },
    { key: 'personal-lessons', sql: 'DROP TABLE knowledge_personal_lesson_refs', reason: /knowledge_personal_lesson_refs/u },
    { key: 'readings', sql: 'DROP TABLE knowledge_reading_revisions', reason: /knowledge_reading_revisions/u },
    { key: 'translations', sql: 'DROP TABLE knowledge_translation_revisions', reason: /knowledge_translation_revisions/u },
    { key: 'audio', sql: 'DROP TABLE knowledge_fragment_audio_revisions', reason: /knowledge_fragment_audio_revisions/u },
    { key: 'voice-drafts', sql: 'DROP TABLE knowledge_voice_drafts', reason: /knowledge_voice_drafts/u },
    { key: 'lesson-tags', sql: 'ALTER TABLE knowledge_personal_lesson_revisions DROP COLUMN tags_json', reason: /tags_json/u },
    { key: 'review-scope', sql: 'ALTER TABLE knowledge_reviews DROP COLUMN scope_json', reason: /scope_json/u },
    { key: 'foreign-key', sql: 'DELETE FROM knowledge_originals', reason: /повреждённые ссылки/u },
    { key: 'integrity', sql: 'PRAGMA ignore_check_constraints = ON; UPDATE knowledge_jobs SET attempts = -1',
      reason: /не прошла проверку целостности/u },
    { key: 'wal', sql: 'PRAGMA journal_mode = WAL', reason: /самостоятельный снимок SQLite без WAL/u },
  ];
  for (const { key, sql, reason } of cases) {
    await t.test(key, async () => {
      const candidate = join(directory, key);
      const restored = join(directory, key + '-restored');
      await mkdir(candidate);
      await copyFile(databasePath(backup), databasePath(candidate));
      if (sql) {
        using database = new DatabaseSync(databasePath(candidate), { enableForeignKeyConstraints: false });
        database.exec(sql);
      } else {
        await appendFile(databasePath(candidate), 'tampered');
      }
      const checksum = await fingerprint(sql ? candidate : backup);
      await writeFile(join(candidate, checksumFilename), checksum);
      await assert.rejects(restoreKnowledge(candidate, restored), reason);
      await assert.rejects(access(restored), { code: 'ENOENT' });
      if (['application-id', 'reviews', 'annotations', 'exercises', 'practice-attempts',
        'coverage-links', 'adaptations', 'review-scope', 'integrity'].includes(key)) {
        await assert.rejects(backupKnowledge(candidate, restored), reason);
        await assert.rejects(access(restored), { code: 'ENOENT' });
      }
    });
  }
});
