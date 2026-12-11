import assert from 'node:assert/strict';
import test from 'node:test';
import { assessMixedTranscript, validTranscriptReferences } from '../scripts/sensei-mixed-transcript.mjs';

const mixed = { scripts: ['ru', 'ja'], anchors: [['привет'], ['元気']] };

test('прежний контроль смешанной речи проверяет порядок и якоря', () => {
  assert.deepEqual(assessMixedTranscript('Привет. 元気です。', mixed), {
    outcome: 'pass', detectedScripts: ['ru', 'ja'], orderMatches: true, anchorMatches: [true, true],
  });
  assert.equal(assessMixedTranscript('元気です。 Привет.', mixed).outcome, 'mismatch');
  assert.equal(assessMixedTranscript('Привет. さようなら。', mixed).outcome, 'mismatch');
});

test('точное сопоставление проверяет не только порядок и якоря, но и лишний текст', () => {
  const text = 'Привет hello hello. 元気です。';
  const references = ['ПРИВЕТ。元気です！'];
  const measured = assessMixedTranscript(text, { ...mixed, references });
  assert.equal(measured.outcome, 'pass');
  assert.equal(measured.characterErrors, 10);
  assert.equal(measured.referenceCharacters, 10);
  assert.equal(measured.characterErrorRate, 1);
  assert.equal(Object.hasOwn(measured, 'characterErrorMatches'), false);

  const checked = assessMixedTranscript(text, { ...mixed, references, maximumCharacterErrorRate: 0.2 });
  assert.equal(checked.outcome, 'mismatch');
  assert.equal(checked.characterErrorMatches, false);
  assert.doesNotMatch(JSON.stringify(checked), /Привет|hello|元気/u);
});

test('сравнение игнорирует пробелы, регистр и пунктуацию и принимает размеченные варианты', () => {
  const references = ['До встречи. バスです。', 'До встречи。 ﾊﾞｽです！'];
  const result = assessMixedTranscript('ДО ВСТРЕЧИ — バスです。', { scripts: ['ru', 'ja'], references,
    maximumCharacterErrorRate: 0 });
  assert.equal(result.outcome, 'pass');
  assert.equal(result.characterErrors, 0);
  assert.equal(result.characterErrorMatches, true);

  const alternative = assessMixedTranscript('Билет, １７ 時です。', { scripts: ['ru', 'ja'],
    references: ['Билет, 18 時です。', 'Билет, 17 時です。'], maximumCharacterErrorRate: 0 });
  assert.equal(alternative.characterErrors, 0);
  assert.equal(alternative.outcome, 'pass');
});

test('порог требует хотя бы одну пригодную для сравнения расшифровку', () => {
  assert.equal(validTranscriptReferences(undefined, undefined), true);
  assert.equal(validTranscriptReferences(['Привет、元気です'], 0.1), true);
  for (const [references, maximum] of [[undefined, 0.1], [[], undefined], [['…'], 0.1], [['\ud800'], undefined],
    [['Привет'], NaN], [['Привет'], -1], [['Привет'], 1.1], [['Привет'], '0.2']]) {
    assert.equal(validTranscriptReferences(references, maximum), false);
  }
});
