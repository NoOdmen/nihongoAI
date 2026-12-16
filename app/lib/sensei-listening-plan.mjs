const ladder = ['choice', 'comprehension', 'retell', 'noise'];
const supplemental = ['colloquial', 'dictation'];
const titles = {
  choice: 'Выбор ответа',
  comprehension: 'Понимание смысла',
  retell: 'Пересказ',
  noise: 'Аудирование с фоном',
  colloquial: 'Разговорные сокращения',
  dictation: 'Диктант',
};

export function recommendSenseiListening(banks, evidence) {
  const catalog = new Map([...ladder, ...supplemental].map(mode => {
    const { version, items } = banks?.[mode] ?? {};
    const byId = new Map((Array.isArray(items) ? items : []).map(item => [item.id, item]));
    return [mode, { version, byId, visited: new Set(), recent: [] }];
  }));
  const chronological = (Array.isArray(evidence) ? evidence : []).filter(attempt =>
    Number.isSafeInteger(attempt?.sequence) && attempt.sequence >= 0 &&
    (attempt.correct === null || typeof attempt.correct === 'boolean')
  ).sort((left, right) => left.sequence - right.sequence);

  for (const { sceneId, contentVersion, correct, sequence } of chronological) {
    for (const { version, byId, visited, recent } of catalog.values()) {
      if (typeof version !== 'string' || version !== contentVersion || !byId.has(sceneId) || visited.has(sceneId)) continue;
      visited.add(sceneId);
      if (correct !== null) {
        recent.push({ sceneId, correct, sequence });
        if (recent.length > 3) recent.shift();
      }
    }
  }

  const signal = latestSignal(catalog);
  const noiseSignal = ladder[signal?.step] === 'noise';
  const noiseTrouble = noiseSignal && signal.direction < 0;
  const choiceTrouble = signal?.step === 0 && signal.direction < 0;
  const confirmedClean = noiseTrouble ? ladder.findLastIndex(mode => mode !== 'noise' &&
    catalog.get(mode).recent.filter(attempt => attempt.correct).length >= 2 &&
    unusedItems(catalog.get(mode)).length > 0) : -1;
  const target = noiseTrouble ? Math.max(0, confirmedClean) :
    signal ? Math.max(0, Math.min(ladder.length - 1, signal.step + signal.direction)) : 0;
  const candidates = choiceTrouble ? ['choice', 'colloquial', ...ladder.slice(1), 'dictation'] :
    [...ladder.keys()].sort((left, right) =>
      Math.abs(left - target) - Math.abs(right - target) || left - right
    ).map(step => ladder[step]).concat(supplemental);
  for (const mode of candidates) {
    const { version, byId, visited, recent } = catalog.get(mode);
    if (typeof version !== 'string' || !version) continue;
    const unused = unusedItems({ byId, visited });
    if (!unused.length) continue;
    const strongerNoise = mode === 'noise' && noiseSignal && signal.direction > 0;
    const item = mode === 'noise' ? chooseNoise(unused, strongerNoise) : unused[0];
    const lastGoodNoise = strongerNoise ? byId.get(recent.findLast(attempt => attempt.correct)?.sceneId) : undefined;
    const reason = recommendationReason(mode, target, signal, item, lastGoodNoise, confirmedClean);
    return { mode, version, itemId: item.id, reason };
  }
  return null;
}

function unusedItems({ byId, visited }) {
  return [...byId.values()].filter(item => !visited.has(item.id));
}

function latestSignal(catalog) {
  let signal = null;
  for (const [step, mode] of ladder.entries()) {
    const { recent } = catalog.get(mode);
    if (recent.length < 2) continue;
    const successCount = recent.filter(attempt => attempt.correct).length;
    const failureCount = recent.length - successCount;
    if (successCount < 2 && failureCount < 2) continue;
    const sequence = recent.at(-1).sequence;
    if (!signal || sequence > signal.sequence) {
      signal = { step, direction: successCount >= 2 ? 1 : -1, sequence };
    }
  }
  return signal;
}

function backgroundRatio(item) {
  const ratio = item?.noise?.snrDb;
  return Number.isFinite(ratio) ? ratio : null;
}

function chooseNoise(unused, stronger) {
  const rank = item => {
    const ratio = backgroundRatio(item);
    return ratio === null ? Infinity : stronger ? ratio : -ratio;
  };
  return unused.sort((left, right) => rank(left) - rank(right))[0];
}

function recommendationReason(mode, target, signal, item, lastGoodNoise, confirmedClean) {
  const targetMode = ladder[target];
  if (mode !== targetMode) {
    if (mode === 'colloquial' && target === 0 && signal?.step === 0 && signal.direction < 0) {
      return 'В режиме «Выбор ответа» сейчас нет новых заданий. Попробуйте разговорные сокращения, где тоже есть варианты ответа.';
    }
    const remaining = ladder.includes(mode) ? 'Ближайшее доступное задание' : 'Можно продолжить';
    return 'В режиме «' + titles[targetMode] + '» сейчас нет новых заданий. ' + remaining + ' — «' + titles[mode] + '».';
  }
  if (!signal) return 'Начните с короткой записи и выберите ответ по смыслу.';
  const sourceTitle = titles[ladder[signal.step]];
  if (signal.direction < 0) {
    if (sourceTitle === titles.noise) {
      const clean = confirmedClean < 0 ? 'Начните с короткой записи без фона и выберите ответ по смыслу.' :
        'Вернитесь к чистой речи в режиме «' + titles[mode] + '», где уже были верные ответы.';
      return 'Как минимум в двух недавних заданиях с фоном первый ответ был неверным. ' + clean;
    }
    const closer = target === signal.step ? 'Попробуйте ещё одну короткую запись с выбором ответа.' :
      'Попробуйте более простое задание в режиме «' + titles[mode] + '».';
    return 'В режиме «' + sourceTitle + '» среди последних оценённых первых попыток было как минимум два неверных ответа. ' + closer;
  }
  if (mode === 'noise' && target === signal.step) {
    const ratio = backgroundRatio(item);
    const previous = backgroundRatio(lastGoodNoise);
    const description = ratio === null || previous === null ? 'с фоном' : ratio < previous ? 'с более заметным фоном' :
      ratio === previous ? 'с таким же балансом речи и фона' : 'с более мягким фоном';
    return 'Вы верно ответили минимум на два недавних задания с фоном с первой попытки. Попробуйте новую запись ' + description + '.';
  }
  const next = mode === 'noise' ? 'Попробуйте запись с самым мягким из доступных фонов.' :
    'Попробуйте следующий режим «' + titles[mode] + '».';
  return 'В режиме «' + sourceTitle + '» среди последних оценённых первых попыток было как минимум два верных ответа. ' + next;
}
