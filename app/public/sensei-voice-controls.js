const commands = new Map([
  ['повтори', 'repeat'],
  ['повторите', 'repeat'],
  ['повтори реплику', 'repeat'],
  ['повторите реплику', 'repeat'],
  ['скажи еще раз', 'repeat'],
  ['скажите еще раз', 'repeat'],
  ['еще раз', 'repeat'],
  ['можно еще раз', 'repeat'],
  ['медленнее', 'slow-repeat'],
  ['помедленнее', 'slow-repeat'],
  ['говори медленнее', 'slow-repeat'],
  ['говорите медленнее', 'slow-repeat'],
  ['скажи помедленнее', 'slow-repeat'],
  ['скажите помедленнее', 'slow-repeat'],
  ['повтори медленнее', 'slow-repeat'],
  ['повторите медленнее', 'slow-repeat'],
  ['подсказка', 'hint'],
  ['подскажи', 'hint'],
  ['подскажите', 'hint'],
  ['дай подсказку', 'hint'],
  ['дайте подсказку', 'hint'],
  ['можно подсказку', 'hint'],
  ['дай подумать', 'pause'],
  ['дайте подумать', 'pause'],
  ['можно подумать', 'pause'],
  ['пауза', 'pause'],
  ['можно паузу', 'pause'],
]);

export function conversationVoiceCommand(text) {
  if (typeof text !== 'string' || text.length > 240) return null;
  const phrase = text.normalize('NFKC').toLocaleLowerCase('ru').replaceAll('ё', 'е')
    .replace(/[\p{P}\s]+/gu, ' ').trim().replace(/^пожалуйста | пожалуйста$/gu, '');
  return commands.get(phrase) ?? null;
}
