import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { assessmentContentHash } from '../lib/course-assessment.mjs';

const root = resolve(import.meta.dirname, '..');
const routeFile = 'lesson-routes.json';
const practiceFile = 'recovery-practice-basics.json';

function runValidation(directory) {
  const result = spawnSync(process.execPath, [join(root, 'scripts', 'content-validate.mjs'), directory], {
    cwd: root, encoding: 'utf8', windowsHide: true,
  });
  assert.ifError(result.error);
  return result;
}

function mutateJson(t, directory, file, mutate) {
  const path = join(directory, 'knowledge', file);
  const original = readFileSync(path, 'utf8');
  t.after(() => writeFileSync(path, original));
  const content = JSON.parse(original.replace(/^\uFEFF/u, ''));
  mutate(content);
  writeFileSync(path, JSON.stringify(content), 'utf8');
  return content;
}

function mutateEdition(t, directory, file, version, mutate) {
  mutateJson(t, directory, 'sources.json', registry => {
    const source = registry.sources.find(item => item.id === 'nihongoai-' + file.replace(/\.json$/u, ''));
    mutate(source.editions.find(edition => edition.version === version));
  });
}

function removeRegisteredFragment(edition, id) {
  const chapter = edition.chapters.find(item => item.fragments.some(fragment => fragment.id === id));
  chapter.fragments = chapter.fragments.filter(fragment => fragment.id !== id);
}

function expectFailure(directory, pattern) {
  const result = runValidation(directory);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stderr, pattern);
}

test('CLI проверяет тот же учебный контент, который загружает приложение', async t => {
  const fixtures = join(root, '.checkpoint');
  mkdirSync(fixtures, { recursive: true });
  const directory = mkdtempSync(join(fixtures, 'content-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  cpSync(join(root, 'knowledge'), join(directory, 'knowledge'), { recursive: true });
  cpSync(join(root, 'public', 'audio'), join(directory, 'public', 'audio'), { recursive: true });
  copyFileSync(join(root, 'public', 'course.json'), join(directory, 'public', 'course.json'));

  const result = runValidation(directory);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Учебный контент проверен/u);

  await t.test('отклоняет карточку с битой ссылкой при действительном хеше выпуска', context => {
    const routes = mutateJson(context, directory, routeFile, content => {
      content.routes[0].kanji.cards[0].wordId = 'missing-word-in-this-route';
    });
    mutateEdition(context, directory, routeFile, routes.version, edition => {
      edition.sha256 = assessmentContentHash(routes);
    });
    expectFailure(directory, /Неполная карточка кандзи/u);
  });

  await t.test('отклоняет выпуск с запретом поставки в реестре', context => {
    const { version } = JSON.parse(readFileSync(join(root, 'knowledge', routeFile), 'utf8').replace(/^\uFEFF/u, ''));
    mutateEdition(context, directory, routeFile, version, edition => {
      edition.rights.redistribution = false;
    });
    expectFailure(directory, /Для задания отсутствует допуск/u);
  });

  await t.test('отклоняет урок без отложенной проверки при согласованном реестре', context => {
    let removedId;
    const routes = mutateJson(context, directory, routeFile, content => {
      const [route] = content.routes;
      removedId = route.delayed.id;
      delete route.delayed;
    });
    mutateEdition(context, directory, routeFile, routes.version, edition => {
      removeRegisteredFragment(edition, removedId);
      edition.sha256 = assessmentContentHash(routes);
    });
    expectFailure(directory, /Некорректный или повторный идентификатор: undefined/u);
  });

  await t.test('отклоняет пропажу блока обязательной диагностической пары при согласованном реестре', context => {
    let removedId;
    const practice = mutateJson(context, directory, practiceFile, content => {
      removedId = content.blocks.pop().id;
    });
    mutateEdition(context, directory, practiceFile, practice.version, edition => {
      removeRegisteredFragment(edition, removedId);
      edition.sha256 = assessmentContentHash(practice);
    });
    expectFailure(directory, /Для части диагностических пар отсутствуют блоки/u);
  });
});
