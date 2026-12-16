import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { loadLearningContent } from '../lib/learning-content.mjs';
import { minnaSequence } from '../lib/minna-sequence.mjs';
import { buildGoalSourceReport, formatGoalSourceReport } from '../scripts/goal-source-report.mjs';

const root = resolve(import.meta.dirname, '..');
const content = loadLearningContent(root);
const report = buildGoalSourceReport({ root, content });
const goal = (id, current = report) => current.goals.find(item => item.id === id);
const skill = (topic, id) => topic.skills.find(item => item.id === id);

test('выделяет два сквозных пилота, просьбы и планы N4 сохраняют собственные пробы и перенос', () => {
  assert.deepEqual(report.goals.filter(item => item.scope === 'pilot').map(item => item.id),
    ['meeting-plans', 'n4-plain-forms-and-plans']);
  const meeting = goal('meeting-plans');
  assert.equal(meeting.level, 'N5');
  const lessonTransfer = meeting.transfer.filter(item => item.route !== 'sensei');
  assert.deepEqual(lessonTransfer.map(({ id, route }) => [id, route]),
    [['meeting-route-delayed', 'guided'], ['transfer-meeting-exhibition', 'ordinary']]);
  assert.ok(lessonTransfer.every(item => item.delayHours === 72 && item.provenance === 'registered'));
  assert.deepEqual(lessonTransfer.map(({ skill, format }) => [skill, format]),
    [['writing', 'open-input'], ['grammar', 'particle-input']]);
  const sceneTransfer = meeting.transfer.filter(item => item.route === 'sensei');
  assert.deepEqual(sceneTransfer.map(item => item.id),
    ['sensei-transfer-meeting-place', 'sensei-transfer-meeting-time', 'sensei-transfer-meeting-confirmation']);
  assert.ok(sceneTransfer.every(item => item.skill === 'writing' && item.delayHours === 72 && item.source.rights === null));
  assert.equal(meeting.introduction.version, 'meeting-route-v1');
  assert.ok(meeting.introduction.groups[2].items.some(item => item.id === 'meeting-check-grammar-time'));
  assert.ok(skill(meeting, 'grammar').courseExercises.some(item => item.id === 'diagnostic-meeting-plans' && item.scope === 'diagnostic'));
  assert.equal(meeting.scene.id, 'station-meeting');
  assert.ok(meeting.scene.steps.every(item => item.provenance === 'registered'));

  const plans = goal('n4-plain-forms-and-plans');
  const requests = goal('n4-te-form-and-requests');
  assert.equal(plans.level, 'N4');
  assert.equal(requests.level, 'N4');
  assert.equal(requests.scope, 'related');
  assert.equal(plans.transfer[0].id, 'recovery-transfer-n4-book-return');
  assert.equal(requests.transfer[0].id, 'recovery-transfer-n4-return-key');
  assert.ok(skill(plans, 'listening').independent.length > 0);
  assert.equal(skill(requests, 'listening').inMap, false);
  assert.deepEqual(skill(requests, 'listening').independent, []);
  assert.ok(requests.gaps.some(text => text.includes('пары аудирования')));
  const planIds = new Set(plans.skills.flatMap(item => item.independent.map(probe => probe.id)));
  assert.ok(requests.skills.every(item => item.independent.every(probe => !planIds.has(probe.id))));
});

test('опоры Minna хранят издание, том и урок, историческая выборка не меняет порядок или охват пилотов', () => {
  const historical = report.goals.filter(item => item.scope === 'historical');
  assert.deepEqual(historical.map(item => item.basis.references.find(source => source.kind === 'minna').lessons[0]),
    Array.from({ length: 12 }, (_, index) => index + 1));
  for (const item of historical) {
    const source = item.basis.references.find(reference => reference.kind === 'minna');
    assert.equal(source.volume, 'I');
    assert.equal(source.version, '2-е издание');
    assert.equal(source.rights, '3a');
    assert.equal(item.basis.minnaStatus, 'outline-only');
    assert.ok(item.skills.every(row => row.explanation && row.practice && row.independent.length > 0));
    assert.ok(item.transfer.every(check => check.skill === 'writing'));
  }
  assert.deepEqual(goal('n4-plain-forms-and-plans').basis.references.filter(source => source.kind === 'minna')
    .map(({ volume, lessons }) => [volume, lessons]), [['I', [20, 21]], ['II', [31]]]);
  assert.match(report.scope, /с любого места по отдельным навыкам/u);
});

test('права авторской пробы не дают разрешений на внешний материал или карантинный Word', () => {
  const plans = goal('n4-plain-forms-and-plans');
  assert.equal(skill(plans, 'speaking').independent[0].source.rights.status, 'approved');
  const external = skill(plans, 'speaking').externalPractice.flatMap(item => item.sources);
  assert.ok(external.some(source => source.url.includes('youtube.com') && source.rights === null));
  const postponed = skill(plans, 'reading').externalPractice.find(item => item.id === 'nagoya-bunri-read-a-course-postponement');
  assert.match(postponed.sources[0].version, /26\.06\.2026/u);
  assert.equal(postponed.localAlternative.provenance, 'registered');
  const genki = skill(goal('n5-reference-and-possession'), 'listening').externalPractice.flatMap(item => item.sources);
  assert.ok(genki.some(source => source.url.includes('hh7I1Bdy1MY') && source.rights === 'genki'));
  const word = plans.basis.references.find(source => source.kind === 'local-word');
  assert.equal(word.rights, 'irodori');
  assert.match(word.section, /688–691/u);
  const konomi = goal('n4-te-form-and-requests').basis.references.find(source => source.rights === 'konomi');
  assert.equal(konomi.bibliographicOnly, true);
  assert.match(konomi.access, /карантине/u);
  assert.match(report.rightsProfiles['3a'].model, /Допуск не установлен/u);
  for (const profile of Object.values(report.rightsProfiles)) {
    assert.ok(['terms', 'localStudy', 'model', 'derivatives', 'audio', 'redistribution'].every(axis => profile[axis]));
  }
});

test('последовательность из 50 координат отличает ввод, повторение, ручную практику и пробел', () => {
  const { minnaSequence: rows } = report;
  assert.equal(rows.length, 50);
  assert.deepEqual(rows.map(({ edition, volume, lesson }) => [edition, volume, lesson]),
    minnaSequence.map(({ edition, volume, lesson }) => [edition, volume, lesson]));
  const positions = new Set();
  const manual = new Set([
    'n4-plain-forms-and-plans', 'n3-reported-speech', 'n3-conditions-and-assumptions', 'n3-study-and-work-registers',
    'n4-reasons-and-short-story',
  ]);
  for (const [index, { status, introducedTopics, repeatedTopics, referenceTopics }] of rows.entries()) {
    const { topicIds } = minnaSequence[index];
    assert.deepEqual(introducedTopics.map(({ id }) => id), topicIds.filter(id => !manual.has(id) && !positions.has(id)));
    assert.deepEqual(repeatedTopics.map(({ id }) => id), topicIds.filter(id => positions.has(id)));
    assert.deepEqual(referenceTopics.map(({ id }) => id), topicIds.filter(id => manual.has(id)));
    if (!topicIds.length) assert.equal(status, 'unlinked');
    else if (!introducedTopics.length) assert.equal(status, repeatedTopics.length ? 'repeat' : 'reference');
    else assert.equal(status, repeatedTopics.length ? 'mixed' : 'introduction');
    assert.ok(repeatedTopics.every(({ id }) => positions.has(id)));
    for (const { id } of introducedTopics) {
      assert.ok(!positions.has(id));
      positions.add(id);
    }
  }
  const [sequence] = rows.find(row => row.volume === 'I' && row.lesson === 16).introducedTopics;
  assert.equal(sequence.id, 'n4-sequences-and-descriptions');
  assert.deepEqual(sequence.skillCoverage, { available: 5, declared: 5 });
  assert.deepEqual(sequence.skills.map(({ id, learningBlocks, independentProbes, delayedChecks }) =>
    [id, learningBlocks, independentProbes, delayedChecks]), [
    ['grammar', 1, 4, 0], ['reading', 1, 4, 0], ['writing', 1, 4, 1],
    ['listening', 1, 4, 0], ['speaking', 1, 4, 0],
  ]);
  const [obligations] = rows.find(row => row.volume === 'I' && row.lesson === 17).introducedTopics;
  assert.equal(obligations.id, 'n4-negative-requests-and-obligations');
  assert.deepEqual(obligations.skillCoverage, { available: 5, declared: 5 });
  assert.deepEqual(obligations.skills.map(item => [item.id, item.learningBlocks, item.independentProbes, item.delayedChecks]),
    sequence.skills.map(item => [item.id, item.learningBlocks, item.independentProbes, item.delayedChecks]));
  const [first, second] = minnaSequence;
  const mixed = { ...second, topicIds: [...first.topicIds, ...second.topicIds] };
  const mixedReport = buildGoalSourceReport({ root, content, sequence: [first, mixed] });
  const row = mixedReport.minnaSequence[1];
  assert.equal(row.status, 'mixed');
  assert.deepEqual(row.introducedTopics.map(({ id }) => id), second.topicIds);
  assert.deepEqual(row.repeatedTopics.map(({ id }) => id), first.topicIds);
});

test('I/2 20–25 и II/2 26–50 отражают свои навыки и перенос', () => {
  const entries = [
    [20, 'n4-plain-conversation', 'n4-plain-forms-and-plans'],
    [21, 'n4-opinions-and-quotes', 'n3-reported-speech'],
    [22, 'n4-noun-modifiers', null],
    [23, 'n4-time-and-results', null],
    [24, 'n4-favors-and-gifts', null],
    [25, 'n4-conditional-plans', 'n3-conditions-and-assumptions'],
    [26, 'n4-explanations-and-help', 'n3-study-and-work-registers'],
    [27, 'n4-potential-and-perception', null],
    [28, 'n4-habits-and-reasons', null],
    [29, 'n4-resulting-states-and-mishaps', null],
    [30, 'n4-preparations-and-arrangements', null],
    [31, 'n4-intentions-and-schedules', 'n4-plain-forms-and-plans'],
    [32, 'n4-advice-and-probability', null],
    [33, 'n4-signs-and-messages', 'n3-reported-speech'],
    [34, 'n4-instructions-and-order', null],
    [35, 'n4-conditions-and-advice', 'n3-conditions-and-assumptions'],
    [36, 'n4-goals-and-efforts', null],
    [37, 'n4-passive-events', null],
    [38, 'n4-actions-as-topics', null],
    [39, 'n4-causes-and-reactions', 'n4-reasons-and-short-story'],
    [40, 'n4-indirect-questions-and-trials', 'n3-reported-speech'],
    [41, 'n4-polite-gifts-and-help', null],
    [42, 'n4-purpose-and-use', null],
    [43, 'n4-appearances-and-returns', null],
    [44, 'n4-excess-ease-and-change', null],
    [45, 'n4-contingencies-and-setbacks', 'n3-conditions-and-assumptions'],
    [46, 'n4-stages-and-expectations', null],
    [47, 'n4-reports-and-clues', 'n3-reported-speech'],
    [48, 'n4-instructions-and-permission', null],
    [49, 'n4-respectful-actions', null],
    [50, 'n4-humble-messages', null],
  ];
  const row = lesson => report.minnaSequence.find(item => item.lesson === lesson);
  for (const [lesson, id, reference] of entries) {
    const position = row(lesson);
    const volume = lesson <= 25 ? 'I' : 'II';
    assert.equal(position.edition, 2);
    assert.equal(position.volume, volume);
    assert.equal(position.status, 'introduction');
    assert.deepEqual(position.repeatedTopics, []);
    assert.deepEqual(position.referenceTopics.map(topic => topic.id), reference ? [reference] : []);
    assert.deepEqual(position.introducedTopics.map(topic => topic.id), [id]);
    const [topic] = position.introducedTopics;
    assert.deepEqual(topic.skillCoverage, { available: 5, declared: 5 });
    assert.deepEqual(topic.skills.map(({ id, learningBlocks, independentProbes, delayedChecks }) =>
      [id, learningBlocks, independentProbes, delayedChecks]), [
      ['grammar', 1, 4, 0], ['reading', 1, 4, 0], ['writing', 1, 4, 1],
      ['listening', 1, 4, 0], ['speaking', 1, 4, 0],
    ]);
    const mapped = goal(id);
    assert.equal(mapped.scope, 'minna');
    assert.equal(mapped.basis.minnaStatus, 'editorial-coordinate');
    assert.ok(mapped.basis.references.some(source => source.volume === volume && source.version === '2-е издание'
      && source.lessons.includes(lesson) && source.rights === '3a'));
    assert.deepEqual(mapped.transfer.map(({ id, skill }) => [id, skill]), [['recovery-transfer-n4-minna-' + lesson, 'writing']]);
  }
  for (const [id, model] of [
    ['n4-explanations-and-help', /Vたらいいですか/u],
    ['n4-potential-and-perception', /しか.*двумя は/u],
    ['n4-habits-and-reasons', /それに.*どうして.*から/u],
    ['n4-resulting-states-and-mishaps', /Nが／は.*непереходным Vている.*завершение и сожаление.*Vてしまう/u],
    ['n4-preparations-and-arrangements', /に Nが／Nは местоに.*переходный Vてある.*Vておく.*подготовки.*после события.*сохранения состояния/u],
    ['n4-intentions-and-schedules', /V（よ）うと思っている.*まだVていません.*Vる／ないつもり.*Vる／Nの予定/u],
    ['n4-advice-and-probability', /Vた／Vないほうがいい.*でしょう.*かもしれない／かもしれません/u],
    ['n4-signs-and-messages', /Повелительная форма.*запрет со словарной формой и な.*と書いてあります.*と読みます.*という意味です.*と言っていました.*と伝えていただけませんか/u],
    ['n4-instructions-and-order', /Vたとおりに／Nのとおりに.*Vたあとで／Nのあとで.*Vて.*выбор другого действия.*Vないで/u],
    ['n4-conditions-and-advice', /Vば.*Vなければ.*Aければ.*どうすればいいですか.*なら/u],
    ['n4-goals-and-efforts', /ように.*ようになる.*ようにしている.*ようにしてください/u],
    ['n4-passive-events', /Прямой пассив.*пассив обладателя вещи или части тела.*пассив с неодушевлённой темой/u],
    ['n4-actions-as-topics', /Vのは.*Vのが.*Vのを忘れる.*普通形のを知っていますか.*Sのは Nだ/u],
    ['n4-causes-and-reactions', /Vて／なくて.*いAくて／なAで.*Nで.*ので／なので/u],
    ['n4-indirect-questions-and-trials', /Вопросительное слово с か.*かどうか.*Vてみる.*Vてみてもいいですか/u],
    ['n4-polite-gifts-and-help', /いただく／くださる.*やる питомцу или растению.*Vていただく／Vてくださる.*Vてやる.*Vてくださいませんか/u],
    ['n4-purpose-and-use', /Vるために／Nのために.*Vるのに／Nに.*使う／いい.*Vるのに／Nに～かかります/u],
    ['n4-appearances-and-returns', /Прогноз.*основой глагола.*そうです.*впечатление.*основой прилагательного.*そうです.*よさそう.*Vてくる/u],
    ['n4-excess-ease-and-change', /V／いA／なAすぎる.*Vやすい／Vにくい.*Aくする／ANにする.*Nにする/u],
    ['n4-contingencies-and-setbacks', /場合は.*уступительным のに.*なのに/u],
    ['n4-stages-and-expectations', /Vる／Vている／Vたところ.*Vたばかり.*はずだ.*な／の перед はず/u],
    ['n4-reports-and-clues', /Пересказ.*источника.*простой формой перед そうです.*наблюдению.*ようです/u],
    ['n4-instructions-and-permission', /распознавания.*を／に.*поручения и разрешения.*Пересказ обычной формой/u],
    ['n4-respectful-actions', /распознавания.*\(ら\)れる.*お〜になる.*なさる.*お〜ください.*обычной вежливой формой/u],
    ['n4-humble-messages', /распознавания.*お／ご〜する.*伺う.*参る.*обычной вежливой формой.*направление/u],
  ]) {
    const mapped = goal(id);
    assert.ok(mapped.basis.references.some(source => source.volume === 'II' && model.test(source.section)));
    assert.ok(!mapped.gaps.some(gap => model.test(gap)));
  }
  assert.equal(report.minnaSequence.at(-1), row(50));
});

test('Minna I/2 13 отражает все шесть заявленных навыков, собственную опору и отложенное письмо', () => {
  const row = report.minnaSequence.find(item => item.volume === 'I' && item.lesson === 13);
  assert.equal(row.status, 'introduction');
  const [wishes] = row.introducedTopics;
  assert.equal(wishes.id, 'n5-wishes-and-purpose');
  assert.deepEqual(wishes.skillCoverage, { available: 6, declared: 6 });
  assert.deepEqual(wishes.skills.map(({ id, learningBlocks, independentProbes, delayedChecks, status }) =>
    [id, learningBlocks, independentProbes, delayedChecks, status]), [
    ['grammar', 1, 10, 0, 'available'],
    ['vocabulary', 1, 4, 0, 'available'],
    ['reading', 1, 4, 0, 'available'],
    ['writing', 1, 4, 1, 'available'],
    ['listening', 1, 8, 0, 'available'],
    ['speaking', 1, 8, 0, 'available'],
  ]);
  const [requests] = report.minnaSequence.find(item => item.volume === 'I' && item.lesson === 14).introducedTopics;
  const media = requests.skills.filter(({ id }) => ['listening', 'speaking'].includes(id));
  assert.deepEqual(media.map(({ id, learningBlocks, independentProbes, delayedChecks }) =>
    [id, learningBlocks, independentProbes, delayedChecks]), [
    ['listening', 1, 8, 0], ['speaking', 1, 8, 0],
  ]);
  const mapped = goal(wishes.id);
  assert.equal(mapped.scope, 'minna');
  assert.equal(mapped.basis.minnaStatus, 'editorial-coordinate');
  assert.equal(mapped.basis.status, 'documented-reference');
  const minna = mapped.basis.references.filter(source => source.kind === 'minna');
  assert.ok(minna.length && minna.every(source => source.volume === 'I' && source.lessons[0] === 13 &&
    source.rights === '3a' && source.evidence.startsWith('PROGRAM_N5_N4.md#')));
  assert.ok(skill(mapped, 'writing').independent.every(item =>
    item.provenance === 'registered' && item.source.rights.status === 'approved'));
  assert.deepEqual(mapped.transfer.map(({ skill, provenance, source }) => [skill, provenance, source.rights.status]),
    [['writing', 'registered', 'approved']]);

  const withoutTransfers = { ...content, recoveryTransfers: { byTopic: new Map() } };
  const missing = buildGoalSourceReport({ root, content: withoutTransfers }).minnaSequence[12].introducedTopics[0];
  assert.deepEqual(missing.skillCoverage, wishes.skillCoverage);
  assert.equal(skill(missing, 'writing').delayedChecks, 0);
});

test('Отчёт Minna отделяет учебные карточки с записью от самостоятельного ответа и отложенного письма', () => {
  const rows = report.minnaSequence.slice(12, 19);
  const goals = rows.map(row => goal(row.introducedTopics[0].id));
  assert.deepEqual(goals.map(({ preparation: p }) => [p.words, p.withAudio, p.signs, p.readings]), [
    [12, 12, 9, 10], [15, 15, 17, 17], [15, 15, 15, 15], [15, 15, 17, 17], [15, 15, 17, 17], [15, 15, 16, 16], [15, 15, 16, 16],
  ]);
  for (const [index, item] of goals.entries()) {
    assert.ok(item.basis.references.some(ref => ref.volume === 'I' && ref.lessons.includes(rows[index].lesson) &&
      ref.verification === 'editorial-coordinate'));
    assert.ok(item.gaps.some(text => text.includes('только письмо')));
    assert.ok(!item.gaps.some(text => text.includes('Добавить аудирование')));
    const grammar = skill(item, 'grammar').independent;
    const reserve = grammar.filter(probe => probe.id.startsWith('grammar-minna-'));
    assert.equal(grammar.length - reserve.length, 4);
    assert.equal(reserve.length, [13, 14].includes(rows[index].lesson) ? 6 : 0);
    for (const probe of reserve) {
      assert.ok(probe.id.startsWith('grammar-minna-' + rows[index].lesson + '-'));
      assert.equal(probe.provenance, 'registered');
      assert.equal(probe.source.rights.status, 'approved');
    }
  }
  const withoutAudio = buildGoalSourceReport({ root, content: { ...content, lessonSound: null } });
  assert.equal(goal(goals[0].id, withoutAudio).preparation, null);
  assert.ok(goal(goals[0].id, withoutAudio).gaps.some(text => text.includes('Нет этапов слов')));
  assert.match(formatGoalSourceReport(report), /слов с аудио 12\/12, знаков 9, чтений в контексте 10/u);
});

test('недостающие варианты не меняют известное основание, неизвестное основание остаётся отдельным', () => {
  const mapping = JSON.parse(readFileSync(join(root, 'knowledge/goal-source-pilots.json'), 'utf8'));
  const meeting = mapping.goals.find(item => item.topicId === 'meeting-plans');
  assert.ok(skill(goal(meeting.topicId), 'reading').variants.length > 0);
  const withoutVariants = { ...content, recoveryVariants: { byBase: new Map() } };
  const noVariants = goal(meeting.topicId, buildGoalSourceReport({ root, content: withoutVariants }));
  assert.equal(noVariants.basis.status, 'documented-reference');
  assert.equal(noVariants.basis.minnaStatus, 'outline-only');
  assert.deepEqual(skill(noVariants, 'reading').variants, []);
  assert.equal(skill(noVariants, 'reading').variantsStatus, 'no-variants');
  assert.ok(skill(noVariants, 'reading').independent.length);
  const noBasis = buildGoalSourceReport({ root, content, wordSources: [], mapping: { ...mapping,
    goals: [{ ...meeting, minna: [], references: [] }],
  } });
  assert.equal(noBasis.goals[0].basis.status, 'unknown');
  assert.equal(noBasis.goals[0].basis.minnaStatus, 'gap');
  assert.ok(skill(noBasis.goals[0], 'reading').variants.length);
  assert.match(formatGoalSourceReport(noBasis), /Основание — неизвестно/u);

  const supplementaryOnly = buildGoalSourceReport({ root, content, wordSources: [], mapping: { ...mapping,
    goals: [{ ...meeting, minna: [] }],
  } }).goals[0];
  assert.equal(supplementaryOnly.basis.status, 'documented-reference');
  assert.equal(supplementaryOnly.basis.minnaStatus, 'gap');

  const invalid = { ...meeting, minna: [{ ...meeting.minna[0], volume: 'II' }] };
  assert.throws(() => buildGoalSourceReport({ root, content, mapping: { ...mapping, goals: [invalid] } }),
    /Некорректная цель в карте источников/u);
});

test('CLI выводит репозиторные координаты без текста ключей, внешний доступ не проверяется', () => {
  const output = spawnSync(process.execPath, ['scripts/goal-source-report.mjs', '--json'], {
    cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
  });
  assert.ifError(output.error);
  assert.equal(output.status, 0, output.stderr);
  const decoded = JSON.parse(output.stdout);
  assert.equal(decoded.recoveryVersion, content.recoveryBank.version);
  assert.equal(decoded.minnaSequence.length, 50);
  const check = goal('meeting-plans', decoded).transfer[0];
  assert.equal(check.source.path, 'knowledge/lesson-routes.json');
  assert.match(check.source.position.pointer, /^\/routes\//u);
  assert.doesNotMatch(output.stdout, /"(?:answers|expected|prompt|selfCheck|ja|example)"\s*:/u);
  const markdown = formatGoalSourceReport(decoded);
  assert.match(markdown, /^### N5 · Время и место встречи/mu);
  assert.match(markdown, /Перенос — 72 ч · письмо/u);
  assert.match(markdown, /доступность внешних страниц/u);
  assert.equal((markdown.match(/^\| (?:I|II)-\d+ \|/gmu) ?? []).length, 50);
  assert.match(markdown, /\| I-13 .*6\/6 навыков.*Аудирование — 1 \/ 8 \/ недоступно.*Говорение — 1 \/ 8 \/ недоступно/u);
  assert.match(markdown, /\| I-25 .*Первый ввод темы \| .*n4-conditional-plans.* \| — \| .*n3-conditions-and-assumptions/u);
  assert.match(markdown, /\| II-26 .*Первый ввод темы \| .*n4-explanations-and-help.* \| — \| .*n3-study-and-work-registers/u);
  assert.match(markdown, /\| II-29 .*Первый ввод темы \| .*n4-resulting-states-and-mishaps.* \| — \| — \|/u);
  assert.match(markdown, /\| II-30 .*Первый ввод темы \| .*n4-preparations-and-arrangements.* \| — \| — \|/u);
  assert.match(markdown, /\| II-31 .*Первый ввод темы \| .*n4-intentions-and-schedules.* \| — \| .*n4-plain-forms-and-plans/u);
  assert.match(markdown, /\| II-32 .*Первый ввод темы \| .*n4-advice-and-probability.* \| — \| — \|/u);
  assert.match(markdown, /\| II-33 .*Первый ввод темы \| .*n4-signs-and-messages.* \| — \| .*n3-reported-speech/u);
  assert.match(markdown, /\| II-34 .*Первый ввод темы \| .*n4-instructions-and-order.* \| — \| — \|/u);
  assert.match(markdown, /\| II-35 .*Первый ввод темы \| .*n4-conditions-and-advice.* \| — \| .*n3-conditions-and-assumptions/u);
  assert.match(markdown, /\| II-36 .*Первый ввод темы \| .*n4-goals-and-efforts.* \| — \| — \|/u);
  assert.match(markdown, /\| II-37 .*Первый ввод темы \| .*n4-passive-events.* \| — \| — \|/u);
  assert.match(markdown, /\| II-38 .*Первый ввод темы \| .*n4-actions-as-topics.* \| — \| — \|/u);
  assert.match(markdown, /\| II-39 .*Первый ввод темы \| .*n4-causes-and-reactions.* \| — \| .*n4-reasons-and-short-story/u);
  assert.match(markdown, /\| II-40 .*Первый ввод темы \| .*n4-indirect-questions-and-trials.* \| — \| .*n3-reported-speech/u);
  assert.match(markdown, /\| II-41 .*Первый ввод темы \| .*n4-polite-gifts-and-help.* \| — \| — \|/u);
  assert.match(markdown, /\| II-42 .*Первый ввод темы \| .*n4-purpose-and-use.* \| — \| — \|/u);
  assert.match(markdown, /\| II-43 .*Первый ввод темы \| .*n4-appearances-and-returns.* \| — \| — \|/u);
  assert.match(markdown, /\| II-44 .*Первый ввод темы \| .*n4-excess-ease-and-change.* \| — \| — \|/u);
  assert.match(markdown, /\| II-45 .*Первый ввод темы \| .*n4-contingencies-and-setbacks.* \| — \| .*n3-conditions-and-assumptions/u);
  assert.match(markdown, /\| II-46 .*Первый ввод темы \| .*n4-stages-and-expectations.* \| — \| — \|/u);
  assert.match(markdown, /\| II-47 .*Первый ввод темы \| .*n4-reports-and-clues.* \| — \| .*n3-reported-speech/u);
  assert.match(markdown, /\| II-48 .*Первый ввод темы \| .*n4-instructions-and-permission.* \| — \| — \|/u);
  assert.match(markdown, /\| II-49 .*Первый ввод темы \| .*n4-respectful-actions.* \| — \| — \|/u);
  assert.match(markdown, /\| II-50 .*Первый ввод темы \| .*n4-humble-messages.* \| — \| — \|/u);
});
