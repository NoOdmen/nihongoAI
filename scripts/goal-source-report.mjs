import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLearningContent } from '../lib/learning-content.mjs';
import { courseTopicPosition, minnaCoursePositions, minnaSequence } from '../lib/minna-sequence.mjs';
import { recoveryPracticeKey } from '../lib/recovery-practice.mjs';
import { senseiTransferItems } from '../lib/sensei-conversation-transfer.mjs';
import { findSourceFragment } from '../lib/source-registry.mjs';

const rootPath = resolve(import.meta.dirname, '..');
const mappingPath = 'knowledge/goal-source-pilots.json';
const wordPath = 'knowledge/reference-docx-coverage.json';
const modalities = { reading: 'Чтение', writing: 'Письмо', listening: 'Аудирование', speaking: 'Говорение' };
const transferSkills = { writing: 'письмо', grammar: 'грамматика' };
const groupTitles = { pilot: 'Сквозные пилоты', related: 'Связанная самостоятельная цель',
  historical: 'Историческая выборка Minna I/2', minna: 'Новые самостоятельные цели Minna' };
const basisLabels = {
  'documented-reference': 'есть точечная редакторская опора. Допуск и точность для каждого способа использования указаны отдельно.',
  'catalogue-only': 'подтверждена позиция в оглавлении. Содержательная опора остаётся на сверку.',
  unknown: 'неизвестно.',
};
const minnaBooks = { I: 'https://www.3anet.co.jp/np/books/2300/', II: 'https://www.3anet.co.jp/np/books/2400/' };
const minnaCoordinates = new Set(minnaSequence.map(({ volume, lesson }) => volume + '-' + lesson));
const minnaBasisLabels = {
  'editorial-coordinate': 'модели урока указаны в редакторской сверке оглавления.',
  'outline-only': 'позиция известна по оглавлению. Сверка оригинала по заявленной цели остаётся открытой.',
  gap: 'разрыв, позиция в Minna не установлена.',
};
const minnaPositionLabels = {
  introduction: 'Первый ввод темы', repeat: 'Повторная связь', mixed: 'Ввод и повторная связь',
  reference: 'Ручная практика', unlinked: 'Связи отсутствуют',
};
const rightsAxes = {
  localStudy: 'Локальное учебное использование', model: 'Обработка моделью', derivatives: 'Производные материалы',
  audio: 'Аудио', redistribution: 'Распространение',
};
const unknown = 'Неизвестно.';
const writtenTransferLimit = 'Отложенный перенос в этом маршруте охватывает только письмо.';

function readJson(root, file) {
  return JSON.parse(readFileSync(join(root, file), 'utf8').replace(/^\uFEFF/u, ''));
}

function registeredEvidence(registry, id, reference, extra = {}) {
  const { source, edition, chapter, fragment } = findSourceFragment(registry, reference) ?? {};
  if (!fragment) return { id, provenance: 'unknown', ...extra };
  return { id, provenance: 'registered', ...extra, source: {
    id: source.id, title: source.title, owner: source.owner, version: edition.version, path: edition.locator,
    chapter: chapter.id, position: fragment.position, verified: fragment.status === 'verified' && chapter.status === 'reviewed',
    rights: edition.rights,
  } };
}

function publisherReferences(goal, wordSources) {
  const minna = goal.minna.map(({ volume, lessons, section, evidence }) => ({
    kind: 'minna', title: `Minna no Nihongo 初級 ${volume}`, version: '2-е издание', volume, lessons, section,
    url: minnaBooks[volume], access: 'Открытое оглавление издателя. Содержание оригинала отдельно.', rights: '3a',
    verification: evidence ? 'editorial-coordinate' : 'catalogue', ...(evidence ? { evidence } : {}),
  }));
  const explicit = (goal.references ?? []).map(reference => ({ kind: 'editorial',
    verification: reference.bibliographicOnly ? 'bibliography' : 'editorial-note', ...reference }));
  const word = wordSources.flatMap(source => source.chapters.filter(chapter => chapter.link?.topicId === goal.topicId)
    .map(chapter => ({ kind: 'local-word', title: source.file, version: `SHA-256 ${source.sha256}`,
      section: `${chapter.chapterTitle}, абзацы ${chapter.startParagraph}–${chapter.endParagraph}, ссылка ${chapter.link.position.index}`,
      url: source.sourceUrl, terms: source.termsUrl, rights: source.termsUrl === 'https://creativecommons.org/licenses/by-nc/4.0/' &&
        new URL(source.sourceUrl).hostname === 'pdxscholar.library.pdx.edu' ? 'konomi' :
        isIrodoriWord(source) ? 'irodori' : null,
      access: 'Метаданные локального Word. Текст доступен после допуска файла и профиля.', localIndex: wordPath,
      verification: 'coordinates-only',
    })));
  return [...minna, ...explicit, ...word];
}

function isIrodoriWord(source) {
  return source.termsUrl === 'https://www.irodori.jpf.go.jp/en/privacy.html' &&
    new URL(source.sourceUrl).hostname === 'www.irodori.jpf.go.jp';
}

function buildMinnaSequenceReport(sequence, topics, { byTopicSkill, probesBySkill, transferForTopic }) {
  const describeTopic = id => {
    const topic = topics.get(id);
    if (!topic) return { id, status: 'unavailable', skillCoverage: null, skills: [] };
    const delayed = transferForTopic(topic);
    const skills = topic.skills.map(({ id: skillId, title }) => {
      const key = recoveryPracticeKey(id, skillId);
      const learningBlocks = Number(byTopicSkill.has(key));
      const independentProbes = probesBySkill.get(key)?.length ?? 0;
      const delayedChecks = delayed.filter(check => check.skill === skillId).length;
      const status = learningBlocks && independentProbes ? 'available' :
        learningBlocks || independentProbes || delayedChecks ? 'partial' : 'unavailable';
      return { id: skillId, title, learningBlocks, independentProbes, delayedChecks, status };
    });
    return { id, title: topic.title, level: topic.level, skillCoverage: {
      available: skills.filter(skill => skill.status === 'available').length, declared: skills.length,
    }, skills };
  };
  return minnaCoursePositions(sequence).map(({ edition, volume, lesson, title, topicIds }, index) => {
    const introduced = new Set(topicIds);
    const linkedIds = sequence[index].topicIds;
    const referenceIds = new Set(linkedIds.filter(id => courseTopicPosition(id)?.kind === 'reference'));
    const repeatedIds = linkedIds.filter(id => !introduced.has(id) && !referenceIds.has(id));
    const status = topicIds.length ? repeatedIds.length ? 'mixed' : 'introduction' :
      repeatedIds.length ? 'repeat' : referenceIds.size ? 'reference' : 'unlinked';
    return { edition, volume, lesson, title, status,
      introducedTopics: topicIds.map(describeTopic), repeatedTopics: repeatedIds.map(describeTopic),
      referenceTopics: [...referenceIds].map(describeTopic) };
  });
}


function buildLevelCoverage(topics, minna, practices, goals) {
  const introduced = new Set(minna.flatMap(lesson => lesson.introducedTopics.map(({ id }) => id)));
  const goalsByTopic = new Map(goals.map(goal => [goal.id, goal]));
  return ['N5', 'N4'].map(level => {
    const topicIds = [...topics.values()].filter(topic => topic.level === level).map(({ id }) => id);
    const sequenceTopicIds = topicIds.filter(id => introduced.has(id));
    const sequencePracticeTopicIds = sequenceTopicIds.filter(id => practices?.has(id));
    const sequenceWithoutPracticeTopicIds = sequenceTopicIds.filter(id => !practices?.has(id));
    const outsideSequenceTopicIds = topicIds.filter(id => !introduced.has(id));
    const sourceMappedTopicIds = topicIds.filter(id => goalsByTopic.has(id));
    const openRequiredGaps = sequenceTopicIds.flatMap(topicId => {
      const goal = goalsByTopic.get(topicId);
      const gaps = new Set(goal?.gaps.filter(gap => gap !== writtenTransferLimit));
      if (!practices?.has(topicId)) gaps.add('Отсутствует отдельный банк практики для цели последовательности.');
      if (!goal) gaps.add('В файле источников отсутствует сопоставление для цели последовательности.');
      return gaps.size ? [{ topicId, gaps: [...gaps] }] : [];
    });
    // Итоговый перечень ещё не утверждён. Наличие материалов не подтверждает приёмку.
    return { level, topicIds, sequencePracticeTopicIds, sequenceWithoutPracticeTopicIds, outsideSequenceTopicIds,
      sourceMappedTopicIds, openRequiredGaps, requiredGoalCount: null, acceptedFullCycleTopicIds: [] };
  });
}

export function buildGoalSourceReport({ root = rootPath, content = loadLearningContent(root),
  mapping = readJson(root, mappingPath), wordSources = readJson(root, wordPath).sources, sequence = minnaSequence } = {}) {
  const { coverage, publishedCoverage, recoveryBank, recoveryPractice, recoveryVariants, recoveryTransfers, lessonRoutes,
    transferCourse, sourceRegistry, senseiMeeting } = content;
  if (mapping.formatVersion !== 1 || !Array.isArray(mapping.goals)) throw new Error('Неизвестная версия карты целей.');
  const covered = new Map(coverage.levels.flatMap(level => level.topics.map(topic => [topic.id, { ...topic, level: level.id }])));
  const published = new Map(publishedCoverage.levels.flatMap(level => level.topics.map(topic => [topic.id, topic])));
  const probesBySkill = new Map();
  for (const question of recoveryBank.questions.values()) {
    const key = recoveryPracticeKey(question.topicId, question.skillId);
    if (!probesBySkill.has(key)) probesBySkill.set(key, []);
    probesBySkill.get(key).push(question);
  }
  const evidence = (id, reference, extra) => registeredEvidence(sourceRegistry, id, reference, extra);
  const transferForTopic = (topic, courseGoal, scene) => {
    const guided = lessonRoutes.get(topic.lessonId);
    const thematic = recoveryTransfers.byTopic.get(topic.id);
    const transfer = [];
    if (guided) transfer.push(evidence(guided.delayed.id, guided.delayed.source,
      { route: 'guided', skill: 'writing', format: 'open-input', delayHours: 72 }));
    for (const exercise of transferCourse.units.find(unit => unit.id === topic.lessonId)?.exercises ?? []) {
      const reference = transferCourse.questions.get(exercise.id)?.source;
      transfer.push(evidence(exercise.id, reference, { route: 'ordinary', skill: null, format: exercise.kind,
        ...courseGoal?.ordinaryTransfer, delayHours: 72 }));
    }
    if (thematic) transfer.push(evidence(thematic.exercise.id, thematic.source, { route: 'thematic', skill: 'writing',
      format: 'open-input', delayHours: 72, requiredBlocks: thematic.requiredBlocks.map(({ id }) => id) }));
    if (scene) {
      for (const item of senseiTransferItems.filter(item => item.versions.includes(scene.version))) {
        transfer.push({ id: item.itemId, route: 'sensei', skill: 'writing', format: 'contextual-text', delayHours: 72,
          provenance: 'implemented', source: { path: 'lib/sensei-conversation-transfer.mjs', version: scene.version, rights: null },
          limit: 'Контекстный письменный ответ. Для слуха и речи нужны свои свидетельства.' });
      }
    }
    return transfer;
  };
  const ids = new Set();
  const goals = mapping.goals.map(goal => {
    const topic = covered.get(goal.topicId);
    if (!topic || ids.has(goal.topicId) || !Object.hasOwn(groupTitles, goal.scope) || !goal.objective ||
        !Array.isArray(goal.minna) || goal.minna.some(position => !Object.hasOwn(minnaBooks, position.volume) ||
          !position.section || !Array.isArray(position.lessons) || !position.lessons.length ||
          position.lessons.some(lesson => !Number.isSafeInteger(lesson) || !minnaCoordinates.has(position.volume + '-' + lesson)))) {
      throw new Error('Некорректная цель в карте источников: ' + goal.topicId);
    }
    ids.add(topic.id);
    const references = publisherReferences(goal, wordSources);
    for (const reference of references) {
      if (reference.rights !== null && !Object.hasOwn(mapping.rightsProfiles, reference.rights)) {
        throw new Error('Неизвестный профиль прав у ' + goal.topicId);
      }
    }
    const hasMinnaEvidence = references.some(item => item.verification === 'editorial-coordinate');
    const basisStatus = hasMinnaEvidence || references.some(item => item.verification === 'editorial-note') ? 'documented-reference' :
      references.some(item => item.verification === 'catalogue' || item.verification === 'coordinates-only') ? 'catalogue-only' : 'unknown';
    const minnaStatus = hasMinnaEvidence ? 'editorial-coordinate' :
      references.some(item => item.kind === 'minna') ? 'outline-only' : 'gap';

    const guided = lessonRoutes.get(topic.lessonId);
    const introduction = guided ? { version: guided.version,
      groups: [
        { title: 'Слова', items: guided.words.checks },
        { title: 'Кандзи и чтение', items: guided.kanji.checks },
        { title: 'Грамматика', items: guided.grammar.checks },
        { title: 'Закрепление', items: [guided.reinforcement] },
      ].map(({ title, items }) => ({ title, items: items.map(item => evidence(item.id, item.source)) })),
    } : null;
    const skillIds = new Set([...topic.skills.map(skill => skill.id), ...Object.keys(modalities)]);
    const skills = [...skillIds].map(id => {
      const coverageSkill = published.get(topic.id)?.skills.find(skill => skill.id === id);
      const key = recoveryPracticeKey(topic.id, id);
      const block = recoveryPractice.byTopicSkill.get(key);
      const practice = block ? evidence(block.id, block.source, { exerciseId: block.exercise.id,
        format: block.exercise.spoken ? 'speaking' : block.exercise.audio ? 'audio' : block.exercise.kind }) : null;
      const explanation = block?.explanation?.trim() ? practice : null;
      const independent = (probesBySkill.get(key) ?? []).map(question => evidence(question.id, question.source, {
        format: question.spoken ? 'speaking' : question.audio ? 'audio-choice' : question.kind,
        ...(question.reviewUnlisted ? { reviewUnlisted: true } : {}),
      }));
      const variants = (block && recoveryVariants.byBase.get(block.id) || []).map(({ id, version }) => ({ id, version }));
      const courseExercises = (coverageSkill?.exercises ?? []).map(item => evidence(item.id, item.source, { scope: item.scope }));
      const externalPractice = (coverageSkill?.externalPractice ?? []).map(({ id, title, sources }) => ({ id, title,
        sources: sources.map(source => {
          const { hostname } = new URL(source.url);
          const metadata = Object.hasOwn(mapping.externalSources, source.url) ? mapping.externalSources[source.url] : {};
          const termsProfile = Object.hasOwn(mapping.externalHosts, hostname) ? mapping.externalHosts[hostname] : null;
          return { ...source, rights: metadata.rights ?? termsProfile, version: metadata.version ?? unknown,
            access: metadata.access ?? 'Позиция в каталоге. Доступ и точность в этом прогоне не перепроверялись.',
            ...(metadata.evidence ? { evidence: metadata.evidence } : {}), ...(metadata.terms ? { terms: metadata.terms } : {}) };
        }),
        localAlternative: practice,
      }));
      return { id, title: coverageSkill?.title ?? modalities[id] ?? id, inMap: Boolean(coverageSkill),
        explanation, practice, independent, variants, variantsStatus: variants.length ? 'available' : 'no-variants',
        courseExercises, externalPractice };
    });

    const scene = goal.sceneId && goal.sceneId === senseiMeeting.id ? { id: senseiMeeting.id, version: senseiMeeting.version,
      steps: senseiMeeting.steps.map(({ id }) => evidence(id, { sourceId: 'nihongoai-sensei-meeting', version: senseiMeeting.version,
        chapterId: senseiMeeting.id, fragmentId: id })),
    } : null;
    const transfer = transferForTopic(topic, goal, scene);

    const deck = content.lessonSound?.decks.get(topic.id);
    const preparation = deck ? {
      words: deck.length,
      withAudio: deck.filter(card => card.audio).length,
      signs: new Set(deck.flatMap(card => card.kanji.map(sign => sign.character))).size,
      readings: deck.reduce((count, card) => count + card.kanji.length, 0),
    } : null;
    const gaps = [...(goal.gaps ?? [])];
    if (goal.scope === 'minna') {
      if (!preparation) gaps.push('Нет этапов слов и кандзи с сохранением места.');
      if (transfer.length && transfer.every(item => item.skill === 'writing')) {
        gaps.push(writtenTransferLimit);
      }
      gaps.push('Открыты проверка звучания на слух и независимая оценка живой речи.');
    }
    if (goal.sceneId && !scene) gaps.push('Указанная сцена курса отсутствует в текущей сборке.');
    if (basisStatus !== 'documented-reference') gaps.push('Содержательная опора. Сверить точность применительно к цели.');
    for (const skill of skills) {
      if (!skill.inMap) gaps.push(`${skill.title}. В карте нет пары навыка и темы.`);
      else if (!skill.explanation || !skill.practice || !skill.independent.length) {
        gaps.push(`${skill.title}. В локальном срезе отсутствует хотя бы одна из опор: объяснение, практика, отдельная проба.`);
      }
    }
    if (!transfer.length) gaps.push('Письмо после паузы. Механизм переноса для цели не найден.');
    if (goal.scope === 'historical') gaps.push('Полевой перенос слуха и речи и приёмка с реальным голосом остаются открыты.');
    return { id: topic.id, title: topic.title, level: topic.level, scope: goal.scope, objective: goal.objective,
      prerequisites: topic.prerequisites.map(({ id }) => id), lessonId: topic.lessonId,
      basis: { status: basisStatus, minnaStatus, references }, preparation, introduction, scene, skills, transfer, gaps };
  });

  const documentedTransfers = new Map(goals.map(({ id, transfer }) => [id, transfer]));
  const minna = buildMinnaSequenceReport(sequence, covered, { byTopicSkill: recoveryPractice.byTopicSkill, probesBySkill,
    transferForTopic: topic => documentedTransfers.get(topic.id) ?? transferForTopic(topic) });
  const unmappedMinnaPositions = minna.filter(lesson =>
    ![...lesson.introducedTopics, ...lesson.repeatedTopics, ...lesson.referenceTopics].some(({ id }) => covered.has(id)))
    .map(({ edition, volume, lesson }) => ({ edition, volume, lesson }));
  return { formatVersion: 1, courseVersion: coverage.courseVersion, recoveryVersion: recoveryBank.version,
    scope: 'Minna задаёт цели, последовательность тем и связи программы по изданию, тому и уроку. Другие пособия служат справкой, проверкой объяснений и источниками дополнительных упражнений по тем же целям. JLPT размечает уровень и проверку охвата. Выборка 1–12 сохраняет исторические материалы, вход возможен с любого места по отдельным навыкам. Редакторская опора — второе издание, издание владельца неизвестно. В F8 наполняются N5 и N4. Общий механизм рассчитан на N5–N1, наполнение N3–N1 относится к F11. Доли навыков в последовательности отражают наличие локальных блоков восстановления и самостоятельных проб.',
    discrepancy: 'LOCAL_TUTOR.md обозначает просьбы N4 как пилот методики. Пилот изменения плана n4-plain-forms-and-plans доступен по выбору темы. n4-te-form-and-requests — отдельная цель и предпосылка со своим банком и переносом. Редакторская приёмка просьб остаётся открытой.',
    rightsProfiles: mapping.rightsProfiles, goals, minnaSequence: minna, unmappedMinnaPositions,
    levelCoverage: buildLevelCoverage(covered, minna, content.practices, goals) };
}

function link(title, target) {
  return `[${title}](${target})`;
}

function evidenceLinks(items) {
  return items.length ? items.map(item => {
    if (!item.source) return `\`${item.id}\` · источник неизвестен`;
    const { path, version, position, rights } = item.source;
    const locator = position ? ` · \`${position.pointer ?? position.kind}\`` : '';
    return `${link(item.id, path)} · ${version}${locator} · ${rights?.status ?? 'отдельные права не зарегистрированы'}`;
  }).join(', ') : 'разрыв';
}

function formatMinnaTopics(topics) {
  const count = value => value || 'недоступно';
  return topics.map(({ id, title, level, skillCoverage, skills }) => {
    if (!skillCoverage) return `\`${id}\` · тема недоступна в карте`;
    const synopsis = `${level} · ${title} · \`${id}\` · ${skillCoverage.available}/${skillCoverage.declared} навыков`;
    return [synopsis, ...skills.map(skill => `${skill.title} — ${count(skill.learningBlocks)} / ` +
      `${count(skill.independentProbes)} / ${count(skill.delayedChecks)}`)].join('<br>');
  }).join('<br><br>') || '—';
}

function formatLevelCoverage(levels) {
  const rows = ['## Сводка покрытия F5-02e', '',
    'Числа относятся к действующей карте. Отдельная практика Minna предполагает ввод темы в последовательности и подключённый банк практики. ' +
      'Полный учебный цикл требует отдельной приёмки. Итоговый перечень обязательных целей N5 и N4 ещё не утверждён.',
    '', '| Уровень | Темы карты | С отдельной практикой Minna | Ввод в Minna, банк отсутствует | Вне последовательности Minna | Сопоставлены с источниками | Принятые полные циклы | Итоговое число обязательных целей |',
    '|---|---:|---:|---:|---:|---:|---:|---|'];
  for (const data of levels) {
    rows.push(`| ${data.level} | ${data.topicIds.length} | ${data.sequencePracticeTopicIds.length} | ${data.sequenceWithoutPracticeTopicIds.length} | ` +
      `${data.outsideSequenceTopicIds.length} | ${data.sourceMappedTopicIds.length} | ${data.acceptedFullCycleTopicIds.length} | ${data.requiredGoalCount ?? unknown} |`);
  }
  const list = ids => ids.map(id => '`' + id + '`').join(', ') || '—';
  for (const data of levels) {
    rows.push('', `### ${data.level}`, '',
      `- Отдельная практика Minna — ${list(data.sequencePracticeTopicIds)}.`,
      `- Ввод в Minna с отсутствующим банком — ${list(data.sequenceWithoutPracticeTopicIds)}.`,
      `- Вне последовательности Minna — ${list(data.outsideSequenceTopicIds)}.`,
      `- Сопоставление в файле источников — ${list(data.sourceMappedTopicIds)}.`);
    rows.push('', 'Открытые обязательные пробелы по целям первого ввода Minna', '');
    const groups = Map.groupBy(data.openRequiredGaps, ({ gaps }) => JSON.stringify(gaps));
    for (const entries of groups.values()) {
      rows.push(`- ${list(entries.map(({ topicId }) => topicId))} · ${entries[0].gaps.join(' ')}`);
    }
    if (!groups.size) rows.push('В текущем срезе нет записей о таких пробелах.');
  }
  return rows;
}

export function formatGoalSourceReport(report) {
  const lines = ['# Источники и пробелы учебных целей', '', `Курс \`${report.courseVersion}\`, банк \`${report.recoveryVersion}\`.`,
    '', report.scope, '', report.discrepancy, '',
    'Здесь учтены опоры и объём банка. Зачёт ученика, естественность новых заданий, доступность внешних страниц и права на новые способы использования требуют собственных свидетельств.',
    '', 'Права из реестра авторских заданий относятся к материалу приложения. Для внешних позиций применяются условия ниже. Внешняя самопроверка не входит в число локальных независимых проб.',
    '', 'Для синтезированных локальных записей действуют условия VOICEVOX Nemo с указанием авторства и запретом обучения модели на записях. ' +
      link('Аудио и права', 'SOURCES.md#озвучка-sensei') + ' · ' + link('Условия VOICEVOX Nemo', 'https://voicevox.hiroshiba.jp/nemo/term/')];
  if (report.levelCoverage) lines.push('', ...formatLevelCoverage(report.levelCoverage));
  if (report.unmappedMinnaPositions?.length) {
    const positions = report.unmappedMinnaPositions.map(({ edition, volume, lesson }) => volume + '/' + edition + ' ' + lesson);
    lines.push('', 'Позиции Minna без связи с действующей картой — ' + positions.join(', ') + '.');
  }
  lines.push('', '## Последовательность Minna no Nihongo 初級 I и II, 2-е издание', '',
    'Ввод отмечен на первой подтверждённой позиции темы приложения. Повторная связь указывает на уже введённую тему. ' +
      'Связи со смешанными темами для ручной практики показаны отдельно. Дополнительные модели урока требуют собственной сверки.',
    '', 'Для каждого объявленного навыка указаны блоки восстановления / самостоятельные пробы / отложенные проверки. ' +
      'В доле навыков учитываются пары с блоком и пробой. Отложенная проверка относится только к указанному навыку.',
    '', '| Том и урок | Учебная цель | Связь с темами | Первый ввод | Повторные связи | Ручная практика |', '|---|---|---|---|---|---|');
  for (const { volume, lesson, title, status, introducedTopics, repeatedTopics, referenceTopics } of report.minnaSequence) {
    lines.push(`| ${volume}-${lesson} | ${title} | ${minnaPositionLabels[status]} | ` +
      `${formatMinnaTopics(introducedTopics)} | ${formatMinnaTopics(repeatedTopics)} | ${formatMinnaTopics(referenceTopics)} |`);
  }
  for (const [scope, label] of Object.entries(groupTitles)) {
    lines.push('', `## ${label}`);
    for (const goal of report.goals.filter(item => item.scope === scope)) {
      lines.push('', `### ${goal.level} · ${goal.title} · \`${goal.id}\``, '', goal.objective,
        '', 'Основание — ' + basisLabels[goal.basis.status], '', 'Опора Minna — ' + minnaBasisLabels[goal.basis.minnaStatus]);
      for (const source of goal.basis.references) {
        const title = source.title ?? report.rightsProfiles[source.rights]?.title ?? 'Внешняя опора';
        lines.push('', `- ${title} · ${source.version} · ${source.section}. ${source.access} Права — ${source.rights ?? 'неизвестно'}. ` +
          link('Позиция', source.url) + (source.localIndex ? ' · ' + link('Карта Word', source.localIndex) : '') +
          (source.terms ? ' · ' + link('Условия', source.terms) : '') +
          (source.evidence ? ' · ' + link('Запись сверки', source.evidence) : ''));
      }
      if (goal.preparation) {
        const { words, withAudio, signs, readings } = goal.preparation;
        lines.push('', `Подготовка · слов с аудио ${withAudio}/${words}, знаков ${signs}, чтений в контексте ${readings}. ` +
          'Закрепление не даёт самостоятельного зачёта.');
      }
      if (goal.introduction) lines.push('', `Пошаговое введение · \`${goal.introduction.version}\`.`, ...goal.introduction.groups.map(group =>
        `- ${group.title} · ${evidenceLinks(group.items)}`));
      if (goal.scene) lines.push('', `Контекстная сцена · \`${goal.scene.id}\` · ${goal.scene.version} · ${evidenceLinks(goal.scene.steps)}.`);
      lines.push('', '| Навык | Объяснение | Практика | Отдельные пробы | Варианты практики |', '|---|---|---|---|---|');
      for (const { title, explanation, practice, independent, variants } of goal.skills) {
        const counts = [...new Set(independent.map(item => item.format))].map(format =>
          `${format} ${independent.filter(item => item.format === format).length}`).join(', ');
        lines.push(`| ${title} | ${evidenceLinks(explanation ? [explanation] : [])} | ${evidenceLinks(practice ? [practice] : [])} | ` +
          `${counts ? `${counts} · ${evidenceLinks(independent)}` : 'разрыв'} | ${variants.length || 'нет в банке вариантов'} |`);
      }
      const transfer = goal.transfer.map(item => `${item.delayHours} ч · ${transferSkills[item.skill] ?? 'навык не установлен'} · ` +
        `${item.route} · ${evidenceLinks([item])}${item.limit ? ' · ' + item.limit : ''}`);
      lines.push('', 'Перенос — ' + (transfer.join(' / ') || 'разрыв.'));
      const entry = goal.skills.flatMap(skill => skill.courseExercises.filter(item => item.scope === 'diagnostic'));
      if (entry.length) lines.push('', 'Входная диагностика · ' + evidenceLinks(entry));
      for (const { title, externalPractice } of goal.skills) for (const practice of externalPractice) {
        const alternative = practice.localAlternative && practice.sources.some(source => !source.rights)
          ? ' Авторская альтернатива по тому же навыку — ' + evidenceLinks([practice.localAlternative]) + '.' : '';
        lines.push('', `- Внешняя самопроверка · ${title} · ${practice.title}. ` + practice.sources.map(source =>
          `${source.locator} Редакция — ${source.version} ${source.access} Условия для сверки — ${source.rights ?? 'неизвестно'}. ` +
          link(source.title, source.url) + (source.evidence ? ' · ' + link('Запись сверки', source.evidence) : '') +
          (source.terms ? ' · ' + link('Условия правообладателя', source.terms) : '')).join(' ') + alternative);
      }
      if (goal.gaps.length) lines.push('', ...goal.gaps.map(gap => '- ' + gap));
    }
  }
  lines.push('', '## Условия внешних материалов');
  for (const [id, profile] of Object.entries(report.rightsProfiles)) {
    lines.push('', `### ${profile.title} · \`${id}\``, '', ...Object.entries(rightsAxes).map(([field, label]) =>
      `- ${label} — ${profile[field] ?? unknown}`), '', `${link('Условия правообладателя', profile.terms)} · ${link('Запись сверки', profile.evidence)}`);
  }
  lines.push('', 'Для позиций с неизвестными правами допуск обработки, переработки, аудио и распространения требует отдельной сверки.');
  return lines.join('\n') + '\n';
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.length > 1 || args.length && args[0] !== '--json') throw new Error('Использование: node scripts/goal-source-report.mjs [--json]');
    const report = buildGoalSourceReport();
    process.stdout.write(args[0] === '--json' ? JSON.stringify(report, null, 2) + '\n' : formatGoalSourceReport(report));
  } catch (error) {
    console.error('Ошибка отчёта. ' + error.message);
    process.exitCode = 1;
  }
}
