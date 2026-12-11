import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { loadCourse } from '../lib/course.mjs';
import { normalizeGlossaryQuery, openCourseGlossary } from '../lib/course-glossary.mjs';

const course = loadCourse(fileURLToPath(new URL('../public/course.json', import.meta.url)));
const lookup = openCourseGlossary(course);
const terms = [
  '私', '大学生', '高校生', 'はじめまして', 'はい', 'は', 'です', 'よろしくお願いします',
  'いらっしゃいませ', 'すみません', 'アイスティー', 'ミルクティー', 'ください', 'かしこまりました', 'を',
  '会う', '何時', 'どこ', '図書館', '前', '来週', 'に', 'で', '駅',
];

function readPointer(value, pointer) {
  return pointer.slice(1).split('/').reduce((entry, component) => entry[component], value);
}

test('поиск нормализует японские и русские запросы, сохраняя точное совпадение', () => {
  assert.equal(normalizeGlossaryQuery('　 ﾐﾙｸﾃｨｰ\t  ЧАЙ　'), 'ミルクティー чай');
  assert.equal(normalizeGlossaryQuery(null), '');
  assert.equal(normalizeGlossaryQuery('\uD800'), '');
  const [universityStudent] = lookup('大学生');
  assert.equal(universityStudent.reading, 'だいがくせい');
  assert.deepEqual(lookup(' だいがくせい　'), [universityStudent]);
  assert.deepEqual(lookup('СТУДЕНТ　 УНИВЕРСИТЕТА'), [universityStudent]);
  assert.deepEqual(lookup('わたし'), lookup('私'));
  assert.deepEqual(lookup(' ﾐﾙｸﾃｨｰ '), lookup('чай с молоком'));
  assert.equal(lookup('何時')[0].reading, 'なんじ');
  assert.equal(lookup('частица темы')[0].reading, 'わ');
  for (const unknown of ['大学', 'でしょ', 'お茶', 'чай?', ' ', null]) {
    assert.deepEqual(lookup(unknown), []);
  }
});

test('короткий русский запрос оставляет оба значения чая в устойчивом порядке', () => {
  const tea = lookup('чай');
  assert.deepEqual(tea.map(entry => entry.term), ['アイスティー', 'ミルクティー']);
  assert.deepEqual(lookup('ЧАЙ', 100), tea);
  assert.deepEqual(lookup('чай', 1), tea.slice(0, 1));
  assert.deepEqual(lookup('чай', 0), []);
});

test('распознанная форма получает собственное чтение, анализ и позицию', () => {
  const [base] = lookup('会う');
  assert.equal(base.reading, 'あう');
  assert.equal(base.matchedForm, undefined);
  assert.deepEqual(base.forms.map(form => [form.text, form.reading]), [
    ['会います', 'あいます'], ['会いますか', 'あいますか'], ['会いましょう', 'あいましょう'],
  ]);
  for (const [form, reading, position] of [
    ['会います', 'あいます', '/lessons/2/points/0/pattern'],
    ['会いますか', 'あいますか', '/lessons/2/examples/0/ja'],
    ['会いましょう', 'あいましょう', '/lessons/2/points/2/pattern'],
    ['ですか', 'ですか', '/lessons/0/examples/1/ja'],
  ]) {
    const [match] = lookup(form);
    assert.equal(match.term, form === 'ですか' ? 'です' : '会う');
    assert.equal(match.matchedForm, form);
    assert.equal(match.matchedReading, reading);
    assert.ok(match.analysis.length > 0);
    assert.equal(match.source.position, position);
    assert.ok(readPointer(course, position).includes(form));
    assert.deepEqual(lookup(reading), [match]);
  }
  assert.deepEqual(lookup('会い'), []);
});

test('знакомый глагол распознаётся по проверенным основам и ссылается отдельно на слово и правило', () => {
  const [base] = lookup('会う');
  for (const [form, reading, reference] of [
    ['会いません', 'あいません', '023.html'],
    ['会いました', 'あいました', '025.html'],
    ['会いませんでした', 'あいませんでした', '025.html'],
    ['会わない', 'あわない', '038.html'],
    ['会わなかった', 'あわなかった', '038.html'],
    ['会った', 'あった', '038.html'],
    ['会って', 'あって', '038.html'],
  ]) {
    const [match] = lookup(form);
    assert.equal(match.term, base.term);
    assert.equal(match.matchedForm, form);
    assert.equal(match.matchedReading, reading);
    assert.ok(match.morphology.label);
    assert.ok(match.analysis.length > 0);
    assert.equal(match.morphology.reference.url, 'https://www.coelang.tufs.ac.jp/mt/ja/gmod/contents/explanation/' + reference);
    assert.deepEqual(match.source, base.source);
    assert.deepEqual(match.forms, base.forms);
    assert.deepEqual(lookup(reading), [match]);
  }
  assert.equal(lookup('会います')[0].morphology, undefined);
  assert.equal(lookup('お願いした')[0].matchedReading, 'おねがいした');
  assert.equal(lookup('よろしくお願いします')[0].morphology, undefined);
  for (const unknown of ['会い', '昨日会いました', '食べました', '仮存会いました']) assert.deepEqual(lookup(unknown), []);

  const changed = structuredClone(course);
  changed.lessons[2].points[0].pattern = '約束';
  assert.deepEqual(openCourseGlossary(changed)('会いました'), []);
});

test('24 статьи ссылаются на конкретные японские реплики, правила и публичную строку для 駅', () => {
  const lessons = new Set();
  for (const term of terms) {
    const [entry] = lookup(term);
    assert.equal(entry.term, term);
    assert.ok(entry.meaning && entry.partOfSpeech && entry.reading);
    const { kind, title, version, lessonId, lessonTitle, position } = entry.source;
    assert.equal(kind, 'course');
    assert.equal(title, 'Стартовый курс NihongoAI');
    assert.equal(version, course.version);
    assert.equal(lessonTitle, course.lessons.find(lesson => lesson.id === lessonId).title);
    lessons.add(lessonId);
    if (term === '駅') {
      assert.equal(position, '/lessons/2/exercises/2/ja');
      assert.equal(entry.reading, 'えき');
    } else {
      assert.match(position, /^\/lessons\/\d\/(?:examples\/\d\/ja|points\/\d\/pattern)$/u);
    }
    assert.ok(readPointer(course, position).includes(term === '会う' ? '会います' : term));
  }
  assert.deepEqual([...lessons], ['introductions', 'cafe-order', 'meeting-plans']);
});

test('другая версия и исчезнувшие японские позиции не создают неподтверждённые статьи и формы', () => {
  assert.deepEqual(openCourseGlossary({ ...course, version: 'fixture-v1' })('大学生'), []);
  const changed = structuredClone(course);
  changed.lessons[0].examples[1].ja = 'レンです。';
  changed.lessons[2].points[2].pattern = '約束';
  const lookupChanged = openCourseGlossary(changed);
  assert.deepEqual(lookupChanged('大学生'), []);
  assert.deepEqual(lookupChanged('会いましょう'), []);
  const [verb] = lookupChanged('会う');
  assert.deepEqual(verb.forms.map(form => form.text), ['会います', '会いますか']);
  assert.equal(lookupChanged('高校生')[0].reading, 'こうこうせい');
});
