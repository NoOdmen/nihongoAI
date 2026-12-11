import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';

export async function launch(root, dataDir, port = '0', tutorMode, extraEnv = {}) {
  const child = spawn(process.execPath, [resolve(root, 'server.mjs')], {
    cwd: root,
    env: {
      SystemRoot: process.env.SystemRoot,
      ...extraEnv,
      NIHONGO_DATA_DIR: dataDir,
      NIHONGO_PORT: port,
      ...(tutorMode ? { NIHONGO_TUTOR_MODE: tutorMode } : {}),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let errors = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { errors += chunk; });
  const lines = createInterface({ input: child.stdout });
  const closed = new Promise((resolveClose, reject) => {
    child.once('close', resolveClose);
    child.once('error', reject);
  });
  const url = await new Promise((resolveStart, reject) => {
    lines.on('line', line => {
      const address = line.match(/http:\/\/127\.0\.0\.1:\d+/u)?.[0];
      if (address) resolveStart(address);
    });
    closed.then(code => reject(new Error('Ошибка запуска, код ' + code + '\n' + errors)), reject);
  });
  return {
    url,
    async stop() {
      child.kill();
      await closed;
    },
  };
}
