import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const worker = fileURLToPath(new URL('../scripts/knowledge_extract_docx.py', import.meta.url));
const extractorVersion = 'knowledge-docx-v1';
const resultStatuses = new Set(['extracted', 'failed', 'unsupported']);
const codePattern = /^[a-z][a-z0-9_-]{0,63}$/u;
const maxTextBytes = 2 * 1024 * 1024;
const maxFragments = 10_000;
const isIndex = value => Number.isSafeInteger(value) && value > 0;

export function docxPythonCommand() {
  return process.env.NIHONGO_PYTHON?.trim() || 'python';
}

function runPython(python, args, { timeout, maxBuffer, input }) {
  return new Promise(resolve => {
    const child = execFile(python, ['-I', ...args], {
      timeout, maxBuffer, encoding: 'buffer', windowsHide: true, killSignal: 'SIGKILL',
    }, (error, stdout) => resolve({ error, stdout }));
    child.stdin?.on('error', () => {});
    child.stdin?.end(input);
  });
}

export async function docxAvailable(python) {
  try {
    const { error, stdout } = await runPython(python, [worker, '--probe'], { timeout: 5000, maxBuffer: 4096 });
    return !error && stdout.toString('utf8').trim() === 'true';
  } catch {
    return false;
  }
}

function failed(code) {
  return { extractorVersion, status: 'failed', fragments: [], issues: [{ code }] };
}

function validResult(value) {
  if (!value || value.extractorVersion !== extractorVersion || !resultStatuses.has(value.status) ||
      !Array.isArray(value.fragments) || value.fragments.length > maxFragments ||
      !Array.isArray(value.issues) || value.issues.length > 1000 ||
      (value.fragments.length > 0) !== (value.status === 'extracted')) return false;

  let index = 0;
  let total = 0;
  for (const fragment of value.fragments) {
    const { text, position } = fragment ?? {};
    if (typeof text !== 'string' || !text.isWellFormed() || !text.trim() || text.includes('\u0000') ||
        position?.kind !== 'docx-paragraph' || !isIndex(position.index) || position.index <= index) return false;
    total += Buffer.byteLength(text);
    if (total > maxTextBytes) return false;
    index = position.index;
  }
  return value.issues.every(issue => issue && typeof issue.code === 'string' &&
    issue.code.trim() === issue.code && codePattern.test(issue.code) &&
    (issue.paragraph === undefined || isIndex(issue.paragraph)));
}

export async function extractDocx(python, bytes) {
  let operation;
  try {
    operation = await runPython(python, [worker], { timeout: 30_000, maxBuffer: 16 * 1024 * 1024, input: bytes });
  } catch {
    return failed('docx_worker_start_failed');
  }
  const { error, stdout } = operation;
  if (error?.code === 'ENOENT') {
    return { extractorVersion, status: 'unsupported', fragments: [], issues: [{ code: 'docx_python_missing' }] };
  }
  if (error?.code === 'EACCES') return failed('docx_worker_start_failed');
  if (error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return failed('docx_worker_output_limit');
  if (error?.killed) return failed('docx_worker_timeout');
  if (error) return failed('docx_worker_failed');
  try {
    const result = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(stdout));
    if (validResult(result)) {
      return {
        extractorVersion,
        status: result.status,
        fragments: result.fragments.map(({ text, position }) => ({ text, position: { kind: 'docx-paragraph', index: position.index } })),
        issues: result.issues.map(({ code, paragraph }) => paragraph === undefined ? { code } : { code, paragraph }),
      };
    }
  } catch { /* Unusable output is recorded against this job. */ }
  return failed('docx_result_invalid');
}
