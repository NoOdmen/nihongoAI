import {readFile} from "node:fs/promises";
import test from "node:test";
import assert from "node:assert/strict";
import {runInNewContext} from "node:vm";

const source = await readFile(new URL("scroll.js", import.meta.url), "utf8");
const {scenarios, resolveRoute, stageTrack, checkAnswer, today, map, lesson} =
  runInNewContext(`${source}\nScrollDesign`, {URLSearchParams});

test("the scene exposes one primary action and one current stage", () => {
  const scene = today(scenarios.cafe);
  assert.match(scene, /href="#lesson">Продолжить/);
  assert.equal(scene.match(/class="action action-primary"/g).length, 1);
  assert.match(scene, /Шаг 3 из 5 · 8 мин/);
  assert.equal((stageTrack(3).match(/aria-current="step"/g) ?? []).length, 1);
  assert.match(scene, /aria-label="12 карточек к повторению"/);
  assert.match(today(scenarios.requests), /aria-label="2 карточки к повторению"/);
  assert.match(today(scenarios.delayed), /aria-label="1 карточка к повторению"/);
  assert.match(today(scenarios.words), /Изучить слова/);
  assert.doesNotMatch(today(scenarios.gap), /href="#lesson"/);
});

test("map and accessible list open the same scenario on direct navigation", () => {
  const markup = map("cafe");
  for (const [id, scenario] of Object.entries(scenarios)) {
    const fragment = `#lesson/${id}`;
    const opening = markup.split(`href="${fragment}"`).length - 1;
    assert.equal(opening, scenario.lesson ? 2 : 0);
    if (!scenario.lesson) continue;
    const route = resolveRoute(fragment, "cafe");
    assert.equal(route.page, "lesson");
    assert.equal(route.selectedId, id);
    assert.equal(route.activeId, "cafe");
    assert.match(lesson(scenario, {}), /<h1 id="scroll-title"/);
  }
  assert.equal(resolveRoute("#lesson/constructor", "cafe").selectedId, "cafe");
  assert.equal(resolveRoute("#lesson/requests/extra", "cafe").page, "today");
});

test("browsing a building and returning keeps the active learning position", () => {
  const active = resolveRoute("#today/requests", "cafe");
  assert.equal(active.activeId, "requests");
  const preview = resolveRoute("#lesson/delayed", active.activeId);
  assert.equal(preview.selectedId, "delayed");
  const returned = resolveRoute("#today", preview.activeId);
  assert.equal(returned.selectedId, "requests");
  assert.match(today(scenarios[returned.selectedId]), /Просьба о помощи/);
});

test("the address carries the active example across a reload", () => {
  const afterReload = resolveRoute("#lesson/delayed?active=requests", "cafe");
  assert.equal(afterReload.activeId, "requests");
  assert.equal(afterReload.selectedId, "delayed");
  assert.equal(resolveRoute("#map?active=requests", "cafe").selectedId, "requests");
  assert.equal(resolveRoute("#today/words?active=requests", "cafe").activeId, "words");
  assert.equal(resolveRoute("#map?active=constructor", "cafe").selectedId, "cafe");
});

test("a choice reveals its key only after an attempt and allows a second attempt", () => {
  const task = scenarios.cafe;
  assert.doesNotMatch(lesson(task, {}), /Образец/);
  assert.equal(checkAnswer(task.lesson, ""), "");
  const answer = task.lesson.choices[1];
  const result = checkAnswer(task.lesson, answer);
  assert.equal(result, "incorrect");
  assert.match(lesson(task, {answer, result}), /Попробуй ещё раз/);
  assert.match(lesson(task, {answer, result}), /data-action="retry"/);
  assert.equal(checkAnswer(task.lesson, task.lesson.answer), "correct");
});

test("writing renders furigana and an unrecognized phrase as review", () => {
  const task = scenarios.requests;
  assert.match(lesson(task, {}), /<ruby>入口<rt>いりぐち<\/rt><\/ruby>/);
  assert.doesNotMatch(lesson(task, {}), /箱を運びます/);
  assert.equal(checkAnswer(task.lesson, "はい、はこをはこびます！"), "correct");
  const answer = '<img src="network" onerror="bad()">';
  const result = checkAnswer(task.lesson, answer);
  assert.equal(result, "review");
  const reviewed = lesson(task, {answer, result});
  assert.doesNotMatch(reviewed, /<img src="network"/);
  assert.match(reviewed, /&lt;img src=/);
  assert.doesNotMatch(today(task, {result}), /Задание выполнено/);
});

test("absence of audio allows an explicit text path without credit for listening", () => {
  const task = scenarios.listening;
  assert.match(lesson(task, {}), /data-action="audio"/);
  assert.doesNotMatch(lesson(task, {}), /入<rt>|name="answer"/);
  assert.match(lesson(task, {audioError: true}), /data-action="transcript"/);
  assert.doesNotMatch(lesson(task, {audioError: true}), /入<rt>/);
  assert.match(lesson(task, {audioFallback: true}), /入<rt>/);
  const completed = {audioFallback: true, result: "correct", answer: task.lesson.answer};
  assert.match(lesson(task, completed), /Проверка слуха остаётся открытой/);
  assert.doesNotMatch(today(task, completed), /Задание выполнено/);
  const incorrect = {audioFallback: true, result: "incorrect", answer: task.lesson.choices[1]};
  assert.match(lesson(task, incorrect), /Попробуй ещё раз/);
  assert.match(lesson(task, incorrect), /Проверка слуха остаётся открытой/);
  assert.doesNotMatch(lesson(task, incorrect), /Выполнено по тексту/);
});
