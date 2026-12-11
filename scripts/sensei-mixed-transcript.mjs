const normalizeText = text => text.normalize('NFKC').toLowerCase();
const characters = text => [...normalizeText(text).replace(/[^\p{L}\p{M}\p{N}]/gu, '')];

export function validTranscriptReferences(references, maximumErrorRate) {
  if (references === undefined) return maximumErrorRate === undefined;
  return Array.isArray(references) && references.length >= 1 && references.length <= 5 &&
    references.every(reference => typeof reference === 'string' && reference.length <= 500 &&
      reference.isWellFormed() && characters(reference).length > 0) &&
    (maximumErrorRate === undefined ||
      Number.isFinite(maximumErrorRate) && maximumErrorRate >= 0 && maximumErrorRate <= 1);
}

function characterDistance(reference, decoded) {
  let previous = Uint32Array.from({ length: reference.length + 1 }, (_, index) => index);
  let current = new Uint32Array(previous.length);
  for (const [index, character] of decoded.entries()) {
    current[0] = index + 1;
    for (let position = 1; position < current.length; position++) {
      const substitute = Number(character !== reference[position - 1]);
      current[position] = Math.min(previous[position] + 1, current[position - 1] + 1, previous[position - 1] + substitute);
    }
    [previous, current] = [current, previous];
  }
  return previous[reference.length];
}

function measureCharacterErrors(text, references, maximumErrorRate) {
  if (!references) return {};
  const decoded = characters(text);
  let best;
  for (const reference of references) {
    const expected = characters(reference);
    const characterErrors = characterDistance(expected, decoded);
    const characterErrorRate = characterErrors / expected.length;
    if (!best || characterErrorRate < best.characterErrorRate) {
      best = { referenceCharacters: expected.length, characterErrors, characterErrorRate };
    }
  }
  return maximumErrorRate === undefined ? best : {
    ...best, characterErrorMatches: best.characterErrorRate <= maximumErrorRate,
  };
}

export function assessMixedTranscript(text, item) {
  const content = normalizeText(text);
  const runs = content.replace(/[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Cyrillic}]/gu, '')
    .match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+|\p{Script=Cyrillic}+/gu) ?? [];
  const detectedScripts = runs.map(run => /^\p{Script=Cyrillic}/u.test(run) ? { script: 'ru', minimum: 3 } : { script: 'ja', minimum: 2 })
    .filter(({ minimum }, index) => runs[index].length >= minimum)
    .map(({ script }) => script).filter((script, index, scripts) => script !== scripts[index - 1]);
  const orderMatches = detectedScripts.length === item.scripts.length &&
    detectedScripts.every((script, index) => script === item.scripts[index]);
  const anchorMatches = (item.anchors ?? []).map(choices => choices.some(anchor => content.includes(normalizeText(anchor))));
  const characterCheck = measureCharacterErrors(content, item.references, item.maximumCharacterErrorRate);
  const matches = orderMatches && anchorMatches.every(Boolean) && characterCheck.characterErrorMatches !== false;
  return { outcome: matches ? 'pass' : 'mismatch', detectedScripts, orderMatches, anchorMatches, ...characterCheck };
}
