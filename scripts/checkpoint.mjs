import { execFile, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const maximumOutput = 24 * 1024 * 1024;
const quickTests = ['tests/course.test.mjs'];
const integrationTests = [
  'tests/http.test.mjs', 'tests/lesson-route-http.test.mjs', 'tests/recovery-topic-http.test.mjs',
];
const domains = [
  {
    paths: /^(?:lib\/recovery-(?:flow|speaking)\.mjs|public\/recovery(?:-audio|-practice)?\.js)$/,
    reason: 'затронуты диагностика или практика восстановления',
    tests: [
      'tests/recovery-flow.test.mjs', 'tests/recovery-topic-http.test.mjs', 'tests/recovery-practice-http.test.mjs',
      'tests/recovery-speaking-http.test.mjs', 'tests/recovery-listening-http.test.mjs',
    ],
  },
  {
    paths: /^(?:lib\/(?:study-plan|n5-workload)\.mjs)$/,
    reason: 'затронуты учебный план или расчёт нагрузки',
    tests: ['tests/study-plan.test.mjs', 'tests/study-plan-http.test.mjs', 'tests/n5-workload-http.test.mjs'],
  },
  {
    paths: /^(?:lib\/backup\.mjs|scripts\/(?:progress|knowledge)\.mjs)$/,
    reason: 'затронуты команды работы с профилем',
    tests: ['tests/backup.test.mjs', 'tests/knowledge-backup.test.mjs', 'tests/knowledge-cli.test.mjs'],
  },
];
const nodeTest = /^tests\/[a-z0-9][a-z0-9.-]*\.test\.mjs$/u;
const docsFile = /^(?:docs\/.+|[^/]+)\.md$/u;

function run(root, command, args) {
  return spawnSync(command, args, {
    cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: maximumOutput,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function readGit(root, args) {
  const result = run(root, 'git', args);
  if (result.status !== 0 || result.error) throw new Error('Git не смог прочитать изменения или указанный диапазон.');
  return result.stdout;
}

function commitRef(root, ref) {
  if (typeof ref !== 'string' || !ref || ref.startsWith('-')) throw new Error('Укажите ссылку на коммит.');
  return readGit(root, ['rev-parse', '--verify', '--end-of-options', ref + '^{commit}']).trim();
}

function diffRevision(root, { base, range }) {
  if (base && range) throw new Error('Выберите один параметр, --base или --range.');
  if (base) return commitRef(root, base);
  if (!range) return null;
  const match = /^([^.\s]+(?:\.[^.\s]+)*)(\.{2,3})([^.\s]+(?:\.[^.\s]+)*)$/u.exec(range);
  if (!match) throw new Error('Укажите диапазон вида A..B или A...B.');
  return commitRef(root, match[1]) + match[2] + commitRef(root, match[3]);
}

function diffPaths(root, args) {
  const fields = readGit(root, ['diff', '--name-status', '-z', '--find-renames', ...args, '--']).split('\0');
  fields.pop();
  const paths = [];
  for (let index = 0; index < fields.length;) {
    const status = fields[index++];
    paths.push(fields[index++]);
    if (/^[RC]/u.test(status)) paths.push(fields[index++]);
  }
  return paths;
}

export function collectChangedPaths(root, options = {}) {
  const revision = diffRevision(root, options);
  const committed = revision ? diffPaths(root, [revision, ...(options.base ? ['HEAD'] : [])]) : [];
  const index = diffPaths(root, ['--cached']);
  const worktree = diffPaths(root, []);
  const untracked = readGit(root, ['ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean);
  return [...new Set([...committed, ...index, ...worktree, ...untracked])].sort();
}

export function selectCheckpoint(paths) {
  const tests = new Set(quickTests);
  const reasons = new Set();
  let tier = 'quick';
  for (const path of paths) {
    const domain = domains.find(item => item.paths.test(path));
    if (domain) {
      tier = 'integration';
      reasons.add(domain.reason);
      for (const test of domain.tests) tests.add(test);
    } else if (nodeTest.test(path)) {
      if (path.endsWith('-http.test.mjs')) tier = 'integration';
      reasons.add('изменён файл проверки Node.js');
      tests.add(path);
    } else if (docsFile.test(path)) {
      reasons.add('изменена документация');
    } else {
      return { tier: 'full', tests: [], reasons: ['системные изменения или неопределённые связи'] };
    }
  }
  if (!reasons.size) reasons.add('содержательных изменений Git нет');
  return { tier, tests: [...tests], reasons: [...reasons] };
}

function argumentsFrom(args) {
  const result = {};
  for (let index = 0; index < args.length; index++) {
    const flag = args[index];
    if (flag === '--full') {
      result.full = true;
    } else if (flag === '--plan') {
      result.planOnly = true;
    } else if (['--base', '--range', '--suite'].includes(flag) &&
      args[index + 1] && !args[index + 1].startsWith('-') && !result[flag.slice(2)]) {
      result[flag.slice(2)] = args[++index];
    } else {
      throw new Error('Допустимые параметры: --base, --range, --full, --plan или --suite.');
    }
  }
  if (result.suite && !['quick', 'integration', 'full'].includes(result.suite)) {
    throw new Error('Неизвестный уровень проверки.');
  }
  return result;
}

function verificationPlan(root, paths, options) {
  const selected = selectCheckpoint(paths);
  const requested = options.full ? 'full' : options.suite;
  if (requested === 'full' || (!requested && selected.tier === 'full') ||
      (!requested && selected.tests.some(path => !existsSync(join(root, path))))) {
    return {
      tier: 'full', tests: [], reasons: requested ? ['запрошена полная регрессия'] :
        selected.tier === 'full' ? selected.reasons : ['связанный тест удалён или перемещён'],
    };
  }
  if (requested === 'quick') return { tier: 'quick', tests: quickTests, reasons: ['явно выбран быстрый набор'] };
  if (requested === 'integration') {
    return { tier: 'integration', tests: integrationTests, reasons: ['явно выбран интеграционный набор'] };
  }
  return selected;
}

function makeChecks(root, { tier, tests }, paths, options) {
  const revision = diffRevision(root, options);
  const checks = [
    { title: 'Пробелы в рабочем дереве', command: 'git', args: ['diff', '--check', '--'] },
    { title: 'Пробелы в индексе', command: 'git', args: ['diff', '--cached', '--check', '--'] },
  ];
  if (revision) {
    checks.push({ title: 'Пробелы в выбранной истории', command: 'git',
      args: ['diff', '--check', revision, ...(options.base ? ['HEAD'] : []), '--'] });
  }
  for (const [index, path] of paths.filter(path => /\.(?:m?js|cjs)$/u.test(path) && existsSync(join(root, path))).entries()) {
    checks.push({ title: 'Синтаксис изменённого файла №' + (index + 1), command: process.execPath,
      args: ['--check', resolve(root, path)] });
  }
  if (tier !== 'full') {
    checks.push({ title: 'Выбранные тесты Node.js', command: process.execPath, args: ['--test', ...tests], format: 'node' });
    return checks;
  }

  const python = process.env.NIHONGO_CHECKPOINT_PYTHON || 'python';
  checks.push(
    { title: 'Полный verify: тесты Node.js и сборка', command: process.execPath, args: ['scripts/verify.mjs'], format: 'node' },
    { title: 'Версия Python-пакета Anki', command: python, args: ['-c',
      "import importlib.metadata as m; raise SystemExit(0 if m.version('anki') == '26.11' else 1)"] },
    { title: 'Тесты Anki', command: python,
      args: ['-m', 'scripts.checkpoint_unittest', 'test_anki_*.py'], format: 'python' },
    { title: 'Тесты Word', command: python,
      args: ['-m', 'scripts.checkpoint_unittest', 'test_knowledge_docx*.py'], format: 'python' },
  );
  return checks;
}

function nodeTestCounts(output) {
  const count = field => Number(output.match(new RegExp('^(?:ℹ|#) ' + field + ' (\\d+)$', 'mu'))?.[1] ?? 0);
  return { tests: count('tests'), passed: count('pass'), failed: count('fail'), skipped: count('skipped'),
    cancelled: count('cancelled'), todo: count('todo') };
}

export function nodeFailureLocations(root, stdout) {
  const lines = stdout.split(/\r?\n/u);
  const footer = lines.findLastIndex((line, index) => /^ℹ duration_ms \d+(?:\.\d+)?$/u.test(line) &&
    /^ℹ fail \d+$/u.test(lines[index - 4]) && /^ℹ cancelled \d+$/u.test(lines[index - 3]) &&
    /^ℹ skipped \d+$/u.test(lines[index - 2]) && /^ℹ todo \d+$/u.test(lines[index - 1]));
  if (footer === -1 || !/^ℹ fail [1-9]\d*$/u.test(lines[footer - 4]) || lines[footer + 1] !== '' ||
      lines[footer + 2] !== '✖ failing tests:') return [];

  const testLocation = /^test at (tests[\\/](?:[a-z0-9][a-z0-9._-]*[\\/])*[a-z0-9][a-z0-9._-]*\.test\.mjs):([1-9]\d{0,6})(?::([1-9]\d{0,6}))?$/u;
  const locations = new Set();
  for (let index = footer + 3; index < lines.length - 1; index++) {
    if (lines[index - 1] !== '' || !lines[index + 1].startsWith('✖ ')) continue;
    const match = testLocation.exec(lines[index]);
    if (!match) continue;
    const [, reportedPath, line, column] = match;
    const path = reportedPath.replaceAll('\\', '/');
    const location = path + ':' + line + (column ? ':' + column : '');
    if (locations.has(location)) continue;

    try {
      const file = realpathSync(join(root, path));
      // Skip aliases and links to other locations, even if they point inside the repository.
      if (relative(realpathSync(root), file).replaceAll('\\', '/') !== path || !statSync(file).isFile()) continue;
      const sourceLine = readFileSync(file, 'utf8').split(/\r?\n/u)[Number(line) - 1];
      if (sourceLine === undefined || column && Number(column) > sourceLine.length + 1) continue;
    } catch {
      continue;
    }
    locations.add(location);
    if (locations.size === 5) break;
  }
  return [...locations];
}

export function pythonTestReport(root, stdout, pattern) {
  const marker = 'NIHONGO_CHECKPOINT_UNITTEST ';
  const line = stdout.trimEnd();
  if (!line.startsWith(marker) || line.length > 1600 || /[\r\n]/u.test(line)) return null;

  let report;
  try {
    report = JSON.parse(line.slice(marker.length));
  } catch {
    return null;
  }
  const { tests, skipped, ids } = report ?? {};
  if (![tests, skipped].every(count => Number.isSafeInteger(count) && count >= 0) ||
      !Array.isArray(ids) || ids.length > 5) return null;

  const prefix = pattern.slice(0, -'*.py'.length);
  const knownIds = new Set();
  for (const id of ids) {
    if (typeof id !== 'string') continue;
    const match = /^(test_[a-z0-9_]{1,91})\.[A-Za-z_][A-Za-z0-9_]{0,95}\.test_[A-Za-z0-9_]{1,91}$/u.exec(id);
    if (!match || !match[1].startsWith(prefix)) continue;
    const path = 'tests/' + match[1] + '.py';
    try {
      const file = realpathSync(join(root, path));
      if (relative(realpathSync(root), file).replaceAll('\\', '/') === path && statSync(file).isFile()) knownIds.add(id);
    } catch {
      continue;
    }
  }
  return { tests, skipped, ids: [...knownIds] };
}

function safeFailure(output, error) {
  const markers = ['SyntaxError', 'AssertionError', 'ERR_MODULE_NOT_FOUND', 'ModuleNotFoundError',
    'PackageNotFoundError', 'EACCES', 'ENOENT', 'ETIMEDOUT', 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'];
  return markers.find(marker => error?.code === marker || output.includes(marker)) ?? 'команда завершилась с ошибкой';
}

function runCheck(root, check) {
  return new Promise(resolveResult => {
    const child = execFile(check.command, check.args, {
      cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: maximumOutput,
    }, (error, stdout, stderr) => {
      resolveResult({ status: !error ? 0 : Number.isInteger(error.code) ? error.code : null, error, stdout, stderr });
    });
    child.stdin?.end();
  });
}

export async function runChecks(checks, execute, parallel) {
  async function sequence(group) {
    for (const check of group) {
      if (!await execute(check)) return false;
    }
    return true;
  }
  const split = checks.findIndex(check => check.args[0] === 'scripts/verify.mjs');
  if (!parallel || split < 0) return sequence(checks);
  if (!await sequence(checks.slice(0, split))) return false;
  // Verify builds in a temporary directory. Keep the Anki dependency check before Python tests.
  const results = await Promise.allSettled([
    sequence([checks[split]]), sequence(checks.slice(split + 1)),
  ]);
  for (const result of results) if (result.status === 'rejected') throw result.reason;
  return results.every(result => result.value);
}

async function main(root, args) {
  const started = performance.now();
  const logDir = join(root, '.checkpoint');
  const log = join(logDir, new Date().toISOString().replaceAll(':', '-') + '-' + randomUUID().slice(0, 8) + '.log');
  mkdirSync(logDir, { recursive: true });
  const report = line => {
    appendFileSync(log, line + '\n', 'utf8');
    console.log(line);
  };
  let failed = false;
  try {
    const options = argumentsFrom(args);
    const paths = collectChangedPaths(root, options);
    const plan = verificationPlan(root, paths, options);
    const checks = makeChecks(root, plan, paths, options);
    const titles = { quick: 'быстрый', integration: 'интеграционный', full: 'полный' };
    report('Checkpoint · ' + titles[plan.tier] + ' набор · путей Git ' + paths.length + '.');
    report('Причина: ' + plan.reasons.join(', ') + '.');
    report('Снимок: текущее рабочее дерево. Пути из индекса и истории служат для выбора проверок.');
    if (plan.tests.length) report('Выбрано файлов Node.js: ' + plan.tests.length + '.');
    if (options.planOnly) {
      for (const check of checks) report('Запланировано · ' + check.title);
      report('Проверки не запускались.');
    } else {
      const parallel = plan.tier === 'full' && process.env.NIHONGO_CHECKPOINT_SERIAL !== '1';
      if (parallel) report('Параллельная проверка Node.js и Python.');
      failed = !await runChecks(checks, async check => {
        const time = performance.now();
        const result = await runCheck(root, check);
        const output = (result.stdout ?? '') + '\n' + (result.stderr ?? '');
        const pythonReport = check.format === 'python' ?
          pythonTestReport(root, result.stdout ?? '', check.args.at(-1)) : null;
        const counts = pythonReport ?? (check.format === 'node' ? nodeTestCounts(output) : null);
        const missingPythonReport = check.format === 'python' && pythonReport === null;
        const empty = counts && counts.tests === 0;
        const skipped = counts && ((counts.skipped ?? 0) + (counts.cancelled ?? 0) + (counts.todo ?? 0));
        const ok = result.status === 0 && !result.error && !missingPythonReport && !empty && !skipped;
        if (ok && check.args[0] === 'scripts/verify.mjs') {
          const identity = /^Verified build SHA-256 ([0-9a-f]{64})\r?$/mu.exec(output);
          if (identity) report('Проверена сборка SHA-256 ' + identity[1]);
        }
        const summary = counts ? ' · тестов ' + counts.tests +
          (counts.passed === undefined ? '' : ', прошло ' + counts.passed + ', ошибок ' + counts.failed) +
          ', пропущено ' + skipped : '';
        const failure = missingPythonReport && result.status === 0 ? 'нет итогового отчёта unittest' :
          empty && (check.format === 'node' || result.status === 0 || result.status === 5) ? 'тесты не обнаружены' :
          skipped && result.status === 0 ?
          'есть пропущенные проверки' : safeFailure(output, result.error);
        report((ok ? 'Пройдено' : 'Сбой') + ' · ' + check.title + ' · ' + Math.round(performance.now() - time) + ' мс' +
          summary + (ok ? '' : ' · ' + failure + ' · код ' + (result.status ?? 'нет')));
        if (!ok) {
          if (check.format === 'node' && result.status !== 0) {
            const locations = nodeFailureLocations(root, result.stdout ?? '');
            if (locations.length) report('Не пройдены · ' + locations.join(', '));
          }
          if (result.status === 1 && pythonReport?.ids.length) report('Не пройдены · ' + pythonReport.ids.join(', '));
        }
        return ok;
      }, parallel);
      if (failed) report('Сбой проверки. Зависимые шаги остановлены.');
    }
    if (plan.tier !== 'full') report('Полный verify, сборка выпуска и Python-наборы не запускались.');
    report('Браузер, PostgreSQL и физические устройства проверяются отдельными сценариями.');
  } catch (error) {
    failed = true;
    report('Сбой подготовки: ' + (error instanceof Error && !error.code ? error.message : 'не удалось подготовить проверки.'));
  }
  report('Время запуска ' + Math.round(performance.now() - started) + ' мс.');
  console.log('Локальный журнал: ' + log);
  return failed ? 1 : 0;
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.cwd(), process.argv.slice(2));
}
