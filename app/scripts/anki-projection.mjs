import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

export const rejectAnkiCommand = code => ({ formatVersion: 1, status: 'rejected', code });

export function prepareAnkiProjection(script, profile, sha, isValid) {
  const child = spawnSync(process.env.NIHONGO_PYTHON || 'python',
    [join(import.meta.dirname, script), profile, sha],
    { windowsHide: true, timeout: 120_000, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  if (child.error) {
    switch (child.error.code) {
      case 'ENOENT': return rejectAnkiCommand('python_unavailable');
      case 'ENOBUFS': return rejectAnkiCommand('projection_size_limit');
      case 'ETIMEDOUT': return rejectAnkiCommand('projection_timeout');
      default: return rejectAnkiCommand('projection_failed');
    }
  }
  let projection;
  try {
    projection = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(child.stdout));
  } catch {
    return rejectAnkiCommand('projection_failed');
  }
  if (child.status !== 0) {
    return projection?.status === 'rejected' && typeof projection.code === 'string' &&
      /^[a-z][a-z0-9_]{0,63}$/u.test(projection.code)
      ? rejectAnkiCommand(projection.code) : rejectAnkiCommand('projection_failed');
  }
  return isValid(projection, sha) ? projection : rejectAnkiCommand('invalid_projection');
}
