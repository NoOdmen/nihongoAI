import test from 'node:test';
import assert from 'node:assert/strict';
import { suggestionView } from '../web/plan.js';
test('plan actions use safe explicit local links and distinguish lesson from error practice',()=>{
  assert.deepEqual(suggestionView({kind:'lesson',id:'starter-time-ni',title:'Время',action:'resume',reason:'Есть попытка'}),{title:'Продолжить урок «Время»',href:'/course?lesson=starter-time-ni',reason:'Есть попытка'});
  assert.equal(suggestionView({kind:'practice_error',lessonId:'starter-time-ni',exerciseId:'starter-time-ni-1',title:'Время',reason:'Ошибка'}).href,'/course?lesson=starter-time-ni&exercise=starter-time-ni-1');
  assert.equal(suggestionView({kind:'lesson',id:'starter-time-ni',exerciseId:'starter-time-ni-2',title:'Время',action:'resume'}).href,'/course?lesson=starter-time-ni&exercise=starter-time-ni-2');
  assert.equal(suggestionView({kind:'review',count:2,reason:'Срок'}).href,'/reviews');
  assert.deepEqual(suggestionView({kind:'new_cards',count:3,reason:'Доступны'}),{title:'Начать новые карточки: 3',href:'/reviews',reason:'Доступны'});
  assert.equal(suggestionView({kind:'lesson',id:'https://evil',title:'x'}),null);
  assert.equal(suggestionView({kind:'disputed',id:'starter-time-ni'}),null);
});
