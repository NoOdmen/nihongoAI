import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/main.mjs';

test('review API reveals and schedules a local Anki card', async t => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'nihongo-review-http-'));
  const server = createApp({dataRoot});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(dataRoot, {recursive:true, force:true});
  });
  const base = `http://127.0.0.1:${server.address().port}/api/v1/reviews`;
  const post = (route, payload, headers = {}) => fetch(base + route, {
    method:'POST', headers:{'Content-Type':'application/json', ...headers}, body:JSON.stringify(payload),
  });
  assert.equal((await (await fetch(base)).json()).card, null);
  await writeFile(join(dataRoot, 'anki-cards.json'), JSON.stringify({
    cards:[{id:'one', deck:'Учебная', front:'本', back:'книга'}],
  }));
  const {card} = await (await fetch(base)).json();
  assert.deepEqual(card, {id:'one', deck:'Учебная', front:'本'});
  assert.deepEqual(await (await post('/reveal', {id:card.id})).json(), {back:'книга'});
  const rating = {id:card.id, clientId:'review-1', rating:'good'};
  assert.equal((await post('/rate', rating, {Origin:'http://example.test'})).status, 403);
  const first = await post('/rate', rating);
  assert.equal(first.status, 200);
  const {dueAt} = await first.json();
  assert.ok(Date.parse(dueAt) > Date.now());
  assert.equal((await (await post('/rate', rating)).json()).dueAt, dueAt);
  assert.equal((await (await fetch(base)).json()).card, null);
});
