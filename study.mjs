import { execFileSync, spawn } from 'node:child_process';
import { join } from 'node:path';
import { existsSync, lstatSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
const app = join(import.meta.dirname, 'app');
const profile = join(process.env.LOCALAPPDATA, 'NihongoAI', 'Study', 'profile');
const buildId = 'bb7a919ff5df85037ed361fc5a8a8cba27ba6139440dd048a63bb1a311481b80';
const port = '4178';
const url = 'http://127.0.0.1:' + port;
const env = { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP,
  NIHONGO_DATA_DIR: profile, NIHONGO_PORT: port, NIHONGO_TUTOR_MODE: 'local',
  NIHONGO_DEEPSEEK_ENABLED: '0', NIHONGO_SQLITE_LAN: '0' };
async function ready() {
  const res = await fetch(url + '/api/health', { signal: AbortSignal.timeout(1500), redirect: 'error' }).catch(() => null);
  if (!res) return false;
  const health = await res.json();
  if (!res.ok || health.status !== 'ready' || health.buildId !== buildId) throw Error('Порт 4178 занят другой программой.');
  return true;
}
function show() {
  console.log('NihongoAI · ' + url + '/');
  if (process.argv.includes('--open')) {
    execFileSync(join(env.SystemRoot, 'System32', 'rundll32.exe'), ['url.dll,FileProtocolHandler', url + '/'], { env });
  }
}
if (!process.env.LOCALAPPDATA) throw Error('Нет папки Windows для данных профиля.');
const database = join(profile, 'progress.sqlite');
if (existsSync(profile) && (!lstatSync(profile).isDirectory() || !lstatSync(database, {throwIfNoEntry:false})?.isFile())) {
  throw Error('Проверьте папку профиля. Автоматическое создание поверх существующих данных отключено.');
}
if (await ready()) {
  show();
} else {
  execFileSync(process.execPath, ['scripts/verify-build.mjs'], { cwd: app, env, stdio: 'inherit' });
  if (existsSync(database)) {
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(database, { readOnly: true });
    let version;
    try { version = db.prepare('PRAGMA user_version').get().user_version; } finally { db.close(); }
    if (version < 50) {
      const { backupProfile } = await import('./app/lib/backup.mjs');
      const target = join(profile, '..', 'backups', 'before-v50-' + Date.now());
      await backupProfile(profile, target);
      console.log('Резервная копия до обновления сохранена в ' + target);
    }
  }
  const child = spawn(process.execPath, ['server.mjs'], { cwd: app, env, stdio: 'inherit' });
  try {
    const deadline = Date.now() + 30000;
    while (!(await ready())) {
      if (child.exitCode !== null || Date.now() > deadline) throw Error('Не удалось открыть приложение.');
      await sleep(250);
    }
    console.log('Оставьте это окно открытым во время занятия. Для остановки нажмите Ctrl+C.');
    show();
  } catch (error) {
    child.kill();
    throw error;
  }
}
