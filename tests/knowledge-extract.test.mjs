import assert from 'node:assert/strict';
import test from 'node:test';
import { extractSource, sourceFormats } from '../lib/knowledge-extract.mjs';

const read = (format, text) => extractSource(format, Buffer.from(text));
const issue = (code, line) => line === undefined ? { code } : { code, line };
const timed = (text, startMs, endMs) => ({ text, position: { kind: 'time', startMs, endMs } });
const paragraph = (text, startLine, endLine) => ({ text, position: { kind: 'lines', startLine, endLine } });
const report = (status, fragments, issues) => ({ extractorVersion: 'knowledge-text-v1', status, fragments, issues });

test('заявленные форматы не обрабатываются как текст без поддержки', () => {
  assert.deepEqual(Object.keys(sourceFormats).filter(key => sourceFormats[key] === 'supported'), ['txt', 'md', 'srt', 'vtt']);
  for (const format of ['pdf', 'epub', 'docx', 'xlsx', 'png', 'jpg', 'mp3', 'wav', 'mp4', 'apkg', 'html', 'zip', 'unknown']) {
    assert.equal(sourceFormats[format], 'unsupported');
    assert.deepEqual(extractSource(format, Buffer.of(0xff)), report('unsupported', [], [issue('unsupported_format')]));
  }
  assert.deepEqual(read('__proto__', 'text'), report('unsupported', [], [issue('unsupported_format')]));
});

test('абзацы TXT с BOM сохраняют смешанные переносы и исходные номера строк', () => {
  const text = '\ufeff\r\n  こんにちは\r\nМир!  \n\t \rПоследняя строка\rещё строка\n';
  assert.deepEqual(read('txt', text), report('extracted', [
    paragraph('  こんにちは\r\nМир!  ', 2, 3),
    paragraph('Последняя строка\rещё строка', 5, 6),
  ], []));
});

test('Markdown и HTML-подобный текст остаются литеральными', () => {
  const text = '# か\u3099\n[ссылка](https://example.invalid)\n\n<script>пример</script>\n&amp; `код`';
  const expected = report('extracted', [
    paragraph('# か\u3099\n[ссылка](https://example.invalid)', 1, 2),
    paragraph('<script>пример</script>\n&amp; `код`', 4, 5),
  ], []);
  assert.deepEqual(read('md', text), expected);
  assert.deepEqual(read('md', text), expected);
  assert.deepEqual(extractSource('md', new TextEncoder().encode(text).buffer), expected);
});

test('пустые, нетекстовые или невалидные UTF-8 входы отклоняются явно', () => {
  for (const value of ['', '\ufeff', ' \r\n\t']) {
    assert.deepEqual(read('txt', value), report('failed', [], [issue('empty_source')]));
  }
  for (const bytes of [Buffer.of(0xef, 0xbb), Buffer.of(0xc0, 0x80), Buffer.of(0xed, 0xa0, 0x80), Buffer.of(0xff, 0xfe, 0x61, 0)]) {
    assert.deepEqual(extractSource('srt', bytes), report('failed', [], [issue('invalid_utf8')]));
  }
  assert.deepEqual(read('md', 'text\0data'), report('failed', [], [issue('invalid_text_character')]));
  assert.deepEqual(extractSource('txt', 'text'), report('failed', [], [issue('invalid_bytes')]));
});

test('SRT сохраняет многострочный текст, стрелки и пересекающиеся интервалы', () => {
  const text = '\ufeff1\r\n00:00:00,498 --> 00:00:02,827\r\n <i>日本語</i> \r\nтекст --> реплика\r\n\r\n' +
    '2\n00:00:02,100\t-->\t00:00:03,000\nДальше';
  assert.deepEqual(read('srt', text), report('extracted', [
    timed(' <i>日本語</i> \r\nтекст --> реплика', 498, 2827),
    timed('Дальше', 2100, 3000),
  ], []));
});

test('SRT пропускает испорченные блоки и продолжает со следующего разделителя', () => {
  const text = [
    '1\n00:60:00,000 --> 00:60:01,000\nМинута вне диапазона',
    '2\n00:00:02,000 --> 00:00:01,000\nИнтервал в обратном порядке',
    '3\n00:00:03,000 --> 00:00:04,000',
    '00:00:04,000 --> 00:00:05,000\nНет счётчика',
    '5\n00:00:05,000 --> 00:00:07,000\nПервый текст\n6\n00:60:06,000 --> 00:00:08,000\nНет разделителя, интервал повреждён',
    '7\n00:00:08,000 --> 00:00:09,000\nГотово',
  ].join('\n\n');
  assert.deepEqual(read('srt', text), report('extracted', [timed('Готово', 8000, 9000)], [
    issue('invalid_cue_timing', 2), issue('invalid_cue_timing', 6), issue('empty_cue', 10),
    issue('invalid_srt_index', 12), issue('invalid_cue_payload', 19),
  ]));
});

test('WebVTT извлекает реплики с именами, настройками и двумя видами меток времени', () => {
  const text = [
    '\ufeffWEBVTT Синтетическая запись',
    'REGION\r\nid:dialogue',
    'STYLE\r\n::cue { color: lime; }',
    'NOTE Черновик\r\nЭтот комментарий без реплик',
    'моя-реплика\r\n00:00.010 --> 00:01.005 align:start\r\n<v Говорящий>行こう &amp; да\r\n  ',
    '00:00:00.600 --> 00:00:02.099 region:dialogue\r\nОтвечаю',
    '100:00:00.000 --> 100:00:00.999\r\nПоздно',
  ].join('\r\n\r\n');
  assert.deepEqual(read('vtt', text), report('extracted', [
    timed('<v Говорящий>行こう &amp; да\r\n  ', 10, 1005), timed('Отвечаю', 600, 2099),
    timed('Поздно', 360_000_000, 360_000_999),
  ], []));
});

test('WebVTT различает заголовок, повреждённые интервалы, содержимое и порядок реплик', () => {
  assert.deepEqual(read('vtt', 'WEBVTT-не-сигнатура\n\n'), report('failed', [], [issue('invalid_vtt_header', 1)]));
  assert.deepEqual(read('vtt', 'WEBVTT\n00:00.000 --> 00:01.000\nТекст'),
    report('failed', [], [issue('invalid_vtt_header_separator', 2)]));
  assert.deepEqual(read('vtt', 'WEBVTT\n\nNOTE только комментарий'), report('failed', [], [issue('empty_source')]));
  const text = [
    'WEBVTT',
    '00:01.000 --> 00:02.000\nПервый',
    'NOTE повреждённый --> комментарий',
    'поздно\n00:00.000 --> 00:00.100\nНачало до предыдущей реплики',
    '00:02.000 --> 00:02.000\nНулевая длительность',
    '00:02.000 --> 00:03.000\nДве --> части',
    '9999999999999:00:00.000 --> 9999999999999:01:00.000\nВне точного диапазона',
    '00:04.000 --> 00:05.001\nСнова',
  ].join('\n\n');
  assert.deepEqual(read('vtt', text), report('extracted', [timed('Первый', 1000, 2000), timed('Снова', 4000, 5001)], [
    issue('invalid_vtt_metadata', 6), issue('unordered_vtt_timing', 9), issue('invalid_cue_timing', 12),
    issue('invalid_cue_payload', 16), issue('invalid_cue_timing', 18),
  ]));
});

test('пределы входа и результата завершают обработку без частичного результата', () => {
  const maxBytes = 16 * 1024 * 1024;
  assert.deepEqual(extractSource('txt', Buffer.alloc(maxBytes + 1)), report('failed', [], [issue('source_size_limit')]));
  assert.deepEqual(extractSource('txt', Buffer.alloc(maxBytes, 0x0a)), report('failed', [], [issue('empty_source')]));
  assert.equal(read('md', 'x\n\n'.repeat(10_000)).fragments.length, 10_000);
  assert.deepEqual(read('md', 'x\n\n'.repeat(10_001)), report('failed', [], [issue('fragment_limit')]));
  assert.deepEqual(read('srt', 'ошибка\n\n'.repeat(1_001)), report('failed', [], [issue('issue_limit', 2001)]));
});
