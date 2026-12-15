import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { transferLocalProfile } from '../lib/backup.mjs';
import { openKnowledgeStore } from '../lib/knowledge-store.mjs';
import { deepPracticeCourseOrigin, practiceResumeHref, readSenseiBudget, recordSenseiWork, senseiBalance,
  senseiSessionHref, studyStep } from '../public/sensei-session.js';
import { practicePanels, wishesLink } from '../public/wishes.js';
import { launch } from '../scripts/qa-server.mjs';

const root = resolve(import.meta.dirname, '..');
const page = 'requests';
const block = 'practice-n4-minna-14-reading';
const wishesReading = 'practice-n5-wishes-reading';
const origin = '#/recovery-practice/' + block + '?from=course';
const accepts = id => id === block;
const topicId = 'n4-requests-help-and-actions';
const run = '1797150000000-1caaef4f-2099-4095-9d26-af150f506c95';
const session = { duration: 20, remaining: 7, start: 17, run, reviewOnly: false, finished: false };
const step = { kind: 'recovery-practice', action: 'course', blockId: block, topicId, level: 'N4', skillId: 'reading',
  practice: { page, action: 'start', phase: 'intro' } };
const params = href => new URLSearchParams(href.split('?')[1]);
const escape = text => String(text).replaceAll('&', '&amp;');

function panelLink(plan, budget) {
  const html = practicePanels(plan, escape, Boolean(budget), budget);
  const link = /id="requests-plan-title">[^<]+<\/h2>\s*<p>[^<]+<\/p>\s*<a[^>]+href="([^"]+)"/u.exec(html)?.[1];
  return link?.replaceAll('&amp;', '&');
}

function readReturn(href) {
  const query = params(href);
  const current = query.get('origin');
  if (current) assert.equal(deepPracticeCourseOrigin(page, current, accepts), current);
  return { href: current, budget: readSenseiBudget(query, 'session'), courseBudget: current && readSenseiBudget(params(current), 'session') };
}

test('Дополнительные кнопки дня и главной сохраняют блок, run и остаток без квитанции блока', () => {
  const planned = studyStep(step, {}, { ...session, step: randomUUID(), cost: 5, item: 0 });
  assert.ok(params(params(planned.href).get('origin')).has('step'));
  const saved = practiceResumeHref(page, planned.href, accepts);
  const plan = { requests: { title: 'Просьбы', description: 'Продолжите вопрос.', action: 'resume', returnHref: saved } };
  assert.equal(panelLink(plan), saved);
  const returned = readReturn(panelLink(plan));
  assert.ok(returned.href.startsWith(origin + '&'));
  assert.deepEqual(returned.budget, session);
  assert.deepEqual(returned.courseBudget, session);
  for (const href of [saved, returned.href]) {
    assert.ok(['step', 'cost', 'item'].every(field => !params(href).has(field)));
  }
});

test('Дополнительная кнопка Sensei использует текущий run и не увеличивает остаток того же run', () => {
  const saved = practiceResumeHref(page, studyStep(step, {}, session).href, accepts);
  const plan = { requests: { title: 'Просьбы', description: 'Продолжите вопрос.', action: 'resume', returnHref: saved } };
  const newRun = '1797150001000-1caaef4f-2099-4095-9d26-af150f506c95';
  const current = { ...session, remaining: 12, run: newRun };
  for (const budget of [current, { ...session, remaining: 4 }, { ...session, remaining: 13 }]) {
    const expected = { ...budget, remaining: budget.run === run ? Math.min(budget.remaining, session.remaining) : budget.remaining };
    const returned = readReturn(panelLink(plan, budget));
    assert.ok(returned.href.startsWith(origin + '&'));
    assert.deepEqual(returned.budget, expected);
    assert.deepEqual(returned.courseBudget, expected);
  }
});

test('Ручные старые практики и отложенные проверки не получают возврат из другой темы или прошлого занятия', () => {
  const summary = { title: 'Просьбы', description: 'Продолжите вопрос.', action: 'resume' };
  for (const returnHref of [undefined, 'https://example.test/requests',
    '#/requests?' + new URLSearchParams({ origin: '#/recovery-practice/' + wishesReading + '?from=course' }),
    '#/wishes?' + new URLSearchParams({ origin }),
    '#/requests?' + new URLSearchParams({ origin: origin + '&purpose=n4-entry' })]) {
    assert.equal(panelLink({ requests: { ...summary, returnHref } }), '#/requests');
  }
  const historical = practiceResumeHref(page, studyStep(step, {}, session).href, accepts);
  assert.equal(panelLink({ requests: { ...summary, action: 'delayed', returnHref: historical } }), '#/requests');
  const manual = readReturn(panelLink({ requests: summary }, session));
  assert.equal(manual.href, null);
  assert.deepEqual(manual.budget, session);
});

test('Прямая кнопка внутри открытого блока возвращает к этому чтению курса', () => {
  const live = { ...session, remaining: session.start };
  const receipt = { step: randomUUID(), cost: 5, item: 0 };
  const buttonHref = (source, budget = live) => wishesLink('primary', topicId, () => senseiSessionHref(budget), source)
    .match(/href="([^"]+)"/u)[1].replaceAll('&amp;', '&');
  const from = studyStep({ ...step, practice: undefined }, {}, { ...live, ...receipt }).href;
  const link = buttonHref(from);
  const returned = readReturn(link);
  assert.ok(returned.href.startsWith(origin + '&'));
  assert.deepEqual(returned.budget, live);
  assert.deepEqual(returned.courseBudget, { ...live, ...receipt });
  const profileId = randomUUID();
  for (let attempt = 0; attempt < 2; attempt++) {
    recordSenseiWork(profileId, returned.courseBudget, block);
    assert.equal(senseiBalance(profileId, live).remaining, live.remaining - receipt.cost);
  }
  const portable = readReturn(practiceResumeHref(page, link, accepts));
  assert.deepEqual(portable.courseBudget, live);
  const otherSession = { ...session, run: '1797150001000-1caaef4f-2099-4095-9d26-af150f506c95' };
  assert.deepEqual(readReturn(buttonHref(from, otherSession)).courseBudget, otherSession);
  for (const alternate of [from.replace('?from=course&', '?'), from.replace(block, wishesReading),
    from + '&purpose=n4-entry', from + '&view=example']) {
    assert.equal(readReturn(buttonHref(alternate)).href, null);
  }
});

test('Сервер сохраняет проверенное место в общем профиле и резерве, изолирует урок и отклоняет подмену', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'nihongo-practice-return-'));
  const originalDir = join(dir, 'profile');
  const backupDir = join(dir, 'backup');
  const restoredDir = join(dir, 'restored');
  let server = await launch(root, originalDir);
  t.after(async () => {
    await server?.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  const request = async (path, command) => {
    const response = await fetch(server.url + '/api/' + path, command ? {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command),
    } : undefined);
    return { status: response.status, data: await response.json() };
  };
  const views = async () => {
    const paths = ['study-plan?mode=today', 'study-plan?mode=today&home=1', 'sensei-session?minutes=20&remaining=7&run=' + run];
    return Promise.all(paths.map(async path => {
      const { status, data } = await request(path);
      assert.equal(status, 200, path);
      return data;
    }));
  };
  const command = ({ profileId, attemptContext, version, revision }, action, fields) =>
    ({ profileId, attemptContext, version, revision, requestId: randomUUID(), action, ...fields });
  const manual = await request('wishes');
  assert.equal((await request('wishes', command(manual.data, 'start'))).status, 200);
  const initial = await request(page);
  const planned = studyStep(step, {}, { ...session, step: randomUUID(), cost: 5, item: 0 });
  const valid = practiceResumeHref(page, planned.href, accepts);
  for (const returnHref of [planned.href, 'https://example.test/requests',
    '#/requests?' + new URLSearchParams({ origin: '#/recovery-practice/' + wishesReading + '?from=course' }),
    '#/requests?' + new URLSearchParams({ origin: origin + '&view=example' }),
    '#/requests?' + new URLSearchParams({ origin: origin + '&unrecognised=1' }),
    '#/wishes?' + new URLSearchParams({ origin })]) {
    assert.equal((await request(page, command(initial.data, 'start', { returnHref }))).status, 400, returnHref);
  }
  assert.deepEqual((await request(page)).data, initial.data);
  const start = command(initial.data, 'start', { returnHref: valid });
  const accepted = await request(page, start);
  assert.equal(accepted.status, 200);
  assert.equal(accepted.data.step, 'question');
  assert.deepEqual(await request(page, start), accepted);
  assert.equal((await request(page, { ...start, returnHref: practiceResumeHref(page, planned.href, accepts, { ...session, remaining: 6 }) })).status, 409);

  for (const plan of await views()) {
    assert.equal(plan.requests.action, 'resume');
    assert.equal(plan.requests.returnHref, valid);
    assert.equal(plan.wishes.action, 'resume');
    assert.equal(plan.wishes.returnHref, undefined);
  }

  const lowerBudget = practiceResumeHref(page, undefined, accepts, { ...session, remaining: 4 });
  const helped = await request(page, command(accepted.data, 'help', { returnHref: lowerBudget }));
  assert.equal(helped.status, 200);
  const saved = practiceResumeHref(page, valid, accepts, { ...session, remaining: 4 });
  assert.ok((await views()).every(plan => plan.requests.returnHref === saved));
  const courseBefore = (await request('progress/export')).data.recoveryPractice;
  assert.ok(helped.data.actions.includes('answer'));
  const answered = await request(page, command(helped.data, 'answer', {
    questionId: helped.data.question.id, answer: helped.data.question.options?.[0] ?? '手伝ってください。', returnHref: valid,
  }));
  assert.equal(answered.status, 200);
  assert.equal(answered.data.step, 'feedback');
  assert.deepEqual((await request('progress/export')).data.recoveryPractice, courseBefore);
  assert.ok((await views()).every(plan => plan.requests.returnHref === saved));

  const originOnly = '#/' + page + '?' + new URLSearchParams({ origin });
  const continued = await request(page, command(answered.data, 'next', { returnHref: originOnly }));
  assert.equal(continued.status, 200);
  assert.equal(continued.data.step, 'question');
  assert.notEqual(continued.data.question.id, answered.data.question.id);
  assert.ok((await views()).every(plan => plan.requests.returnHref === saved));

  await server.stop();
  server = undefined;
  openKnowledgeStore(join(originalDir, 'knowledge.sqlite')).close();
  await transferLocalProfile(originalDir, backupDir, false);
  await transferLocalProfile(backupDir, restoredDir, true);
  server = await launch(root, restoredDir);
  const restored = await request(page);
  assert.equal(restored.data.profileId, accepted.data.profileId);
  assert.notEqual(restored.data.attemptContext, accepted.data.attemptContext);
  assert.equal(restored.data.question.id, continued.data.question.id);
  assert.equal(restored.data.step, continued.data.step);
  assert.equal((await request(page, start)).status, 409);
  assert.ok((await views()).every(plan => plan.requests.returnHref === saved));

  const catalogs = await Promise.all(['start', 'core', 'application'].map(async name =>
    JSON.parse(await readFile(join(root, 'knowledge', page + '-' + name + '.json'), 'utf8')).items));
  const bank = new Map(catalogs.flat().map(item => [item.id, item]));
  let practice = restored.data;
  for (let remaining = bank.size * 2; practice.step !== 'summary'; remaining--) {
    assert.ok(remaining > 0);
    const item = bank.get(practice.question.id);
    const action = practice.actions.includes('easy') ? 'easy'
      : practice.step === 'feedback' ? 'next' : item.kind === 'speak' ? 'reveal' : 'answer';
    const details = action === 'answer' ? { questionId: item.id, answer: item.answers[0] } : {};
    const response = await request(page, command(practice, action, details));
    assert.equal(response.status, 200);
    practice = response.data;
  }
  assert.ok(practice.actions.includes('test'));
  assert.ok((await views()).every(plan => plan.requests.returnHref === saved));
  assert.equal((await request(page, command(practice, 'test'))).status, 200);
  assert.ok((await views()).every(plan => plan.requests.action === 'resume' && !plan.requests.returnHref));

  await server.stop();
  server = undefined;
  server = await launch(root, join(dir, 'other'));
  assert.notEqual((await request(page)).data.profileId, restored.data.profileId);
  assert.ok((await views()).every(plan => !plan.requests?.returnHref && !plan.wishes?.returnHref));
});
