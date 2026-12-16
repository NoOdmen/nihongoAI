const extractorVersion = 'knowledge-text-v1';
const maxSourceBytes = 16 * 1024 * 1024;
const maxFragments = 10_000;
const maxIssues = 1_000;

export const sourceFormats = Object.freeze({
  txt: 'supported', md: 'supported', srt: 'supported', vtt: 'supported',
  pdf: 'unsupported', epub: 'unsupported', docx: 'unsupported', xlsx: 'unsupported',
  png: 'unsupported', jpg: 'unsupported', mp3: 'unsupported', wav: 'unsupported', mp4: 'unsupported',
  apkg: 'unsupported', html: 'unsupported', zip: 'unsupported', unknown: 'unsupported',
});

const srtIndex = /^[\t ]*[0-9]+[\t ]*$/u;
const timingLine = /^[\t ]*([^\t ]+)[\t ]+-->[\t ]+([^\t ]+)/u;
const srtTimestamp = /^([0-9]{2}):([0-9]{2}):([0-9]{2}),([0-9]{3})$/u;
const vttTimestamp = /^(?:([0-9]{2,}):)?([0-9]{2}):([0-9]{2})\.([0-9]{3})$/u;
const vttMagic = /^WEBVTT(?:[\t ].*)?$/su;
const vttMetadata = /^(?:NOTE(?:[\t ].*)?|(?:STYLE|REGION)[\t ]*)$/su;

function result(status, fragments, issues) {
  return { extractorVersion, status, fragments, issues };
}

function failed(code, line) {
  return result('failed', [], [line === undefined ? { code } : { code, line }]);
}

function* sourceLines(text) {
  let start = 0;
  let number = 1;
  for (let end = 0; end < text.length; end++) {
    const character = text.charCodeAt(end);
    if (character !== 10 && character !== 13) continue;
    yield { number, start, end, value: text.slice(start, end) };
    if (character === 13 && text.charCodeAt(end + 1) === 10) end++;
    start = end + 1;
    number++;
  }
  if (start < text.length) yield { number, start, end: text.length, value: text.slice(start) };
}

function* blocks(lines, isSeparator) {
  let block;
  for (const line of lines) {
    if (isSeparator(line.value)) {
      if (block) yield block;
      block = undefined;
      continue;
    }
    if (!block) block = { first: line };
    else if (!block.second) block.second = line;
    else if (!block.third) block.third = line;
    block.last = line;
  }
  if (block) yield block;
}

function* paragraphs(text) {
  for (const { first, last } of blocks(sourceLines(text), value => !value.trim())) {
    yield {
      text: text.slice(first.start, last.end),
      position: { kind: 'lines', startLine: first.number, endLine: last.number },
    };
  }
}

function timestampMs(value, webVtt) {
  const parts = (webVtt ? vttTimestamp : srtTimestamp).exec(value);
  if (!parts) return undefined;
  const [, hours = '0', minutes, seconds, millis] = parts;
  const minuteCount = Number(minutes);
  const secondCount = Number(seconds);
  if (minuteCount > 59 || secondCount > 59) return undefined;
  const time = Number(hours) * 3_600_000 + minuteCount * 60_000 + secondCount * 1_000 + Number(millis);
  return Number.isSafeInteger(time) ? time : undefined;
}

function cueTiming(line, webVtt) {
  if (webVtt && /^[\t ]/u.test(line.value)) return undefined;
  const parts = timingLine.exec(line.value);
  if (!parts) return undefined;
  const tail = line.value.slice(parts[0].length);
  if (webVtt ? tail.includes('-->') : /[^\t ]/u.test(tail)) return undefined;
  const startMs = timestampMs(parts[1], webVtt);
  const endMs = timestampMs(parts[2], webVtt);
  return startMs !== undefined && endMs !== undefined && endMs > startMs ? { startMs, endMs } : undefined;
}

function looksLikeSrtTiming(line) {
  const parts = timingLine.exec(line.value);
  return parts && srtTimestamp.test(parts[1]) && srtTimestamp.test(parts[2]);
}

// For WebVTT an arrow in payload is invalid. In SRT literal arrows are allowed,
// but another numbered timing line indicates a missing block separator.
function unexpectedArrow(text, first, last, webVtt) {
  const content = text.slice(first.start, last.end);
  if (!content.includes('-->')) return undefined;
  let previous;
  for (const line of sourceLines(content)) {
    if (line.value.includes('-->') && (webVtt || (previous && srtIndex.test(previous.value) && looksLikeSrtTiming(line)))) {
      return first.number + line.number - 1;
    }
    previous = line;
  }
  return undefined;
}

function* timedFragments(text, webVtt) {
  const lines = sourceLines(text);
  if (webVtt) {
    const header = lines.next().value;
    if (!header || !vttMagic.test(header.value)) {
      yield { code: 'invalid_vtt_header', line: 1 };
      return;
    }
    const separator = lines.next().value;
    if (!separator || separator.value !== '') {
      yield { code: 'invalid_vtt_header_separator', line: separator?.number ?? header.number };
      return;
    }
  }

  let previousStart = 0;
  for (const { first, second, third, last } of blocks(lines, webVtt ? value => value === '' : value => !value.trim())) {
    if (webVtt && vttMetadata.test(first.value) && !(second && cueTiming(second, true))) {
      const arrow = unexpectedArrow(text, first, last, true);
      if (arrow !== undefined) yield { code: 'invalid_vtt_metadata', line: arrow };
      continue;
    }
    if (!webVtt && !srtIndex.test(first.value)) {
      yield { code: 'invalid_srt_index', line: first.number };
      continue;
    }
    const timingFirst = webVtt && first.value.includes('-->');
    const timeLine = timingFirst ? first : second;
    const timing = timeLine && cueTiming(timeLine, webVtt);
    if (!timing) {
      yield { code: 'invalid_cue_timing', line: timeLine?.number ?? first.number };
      continue;
    }
    const firstPayload = timingFirst ? second : third;
    if (!firstPayload || !text.slice(firstPayload.start, last.end).trim()) {
      yield { code: 'empty_cue', line: timeLine.number };
      continue;
    }
    const arrow = unexpectedArrow(text, firstPayload, last, webVtt);
    if (arrow !== undefined) {
      yield { code: 'invalid_cue_payload', line: arrow };
      continue;
    }
    if (webVtt && timing.startMs < previousStart) {
      yield { code: 'unordered_vtt_timing', line: timeLine.number };
      continue;
    }
    previousStart = timing.startMs;
    yield { text: text.slice(firstPayload.start, last.end), position: { kind: 'time', ...timing } };
  }
}

export function extractSource(format, bytes) {
  if (typeof format !== 'string' || !Object.hasOwn(sourceFormats, format) || sourceFormats[format] !== 'supported') {
    return result('unsupported', [], [{ code: 'unsupported_format' }]);
  }
  if (!ArrayBuffer.isView(bytes) && !(bytes instanceof ArrayBuffer)) return failed('invalid_bytes');
  if (bytes.byteLength > maxSourceBytes) return failed('source_size_limit');

  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return failed('invalid_utf8');
  }
  if (!text.trim()) return failed('empty_source');
  if (text.includes('\0')) return failed('invalid_text_character');

  const fragments = [];
  const issues = [];
  const pieces = format === 'txt' || format === 'md' ? paragraphs(text) : timedFragments(text, format === 'vtt');
  for (const piece of pieces) {
    if (piece.code) {
      if (issues.length === maxIssues) return failed('issue_limit', piece.line);
      issues.push(piece);
    } else {
      if (fragments.length === maxFragments) return failed('fragment_limit');
      fragments.push(piece);
    }
  }
  if (fragments.length) return result('extracted', fragments, issues);
  return issues.length ? result('failed', [], issues) : failed('empty_source');
}
