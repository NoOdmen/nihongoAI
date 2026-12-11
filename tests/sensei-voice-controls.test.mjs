import assert from 'node:assert/strict';
import test from 'node:test';
import { conversationVoiceCommand } from '../public/sensei-voice-controls.js';

test('Голосовые просьбы распознаются по всей фразе, включая вежливые формы', () => {
  for (const [phrase, action] of [
    [' Пожалуйста, повторите реплику! ', 'repeat'],
    ['Можно ещё раз?', 'repeat'],
    ['Повтори медленнее, пожалуйста.', 'slow-repeat'],
    ['Скажите помедленнее', 'slow-repeat'],
    ['Пожалуйста, дай подсказку.', 'hint'],
    ['Дайте подумать.', 'pause'],
  ]) assert.equal(conversationVoiceCommand(phrase), action);
  for (const phrase of ['не повтори', 'Не давай подсказку.', 'повтори, что я сказал',
    'повтори アイスティー', '冷たい紅茶をお願いします', 'Мне нужна пауза перед отправкой ответа', 'Пожалуйста.', null]) {
    assert.equal(conversationVoiceCommand(phrase), null);
  }
});
