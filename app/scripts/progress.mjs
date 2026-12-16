import { backupProfile, restoreProfile, transferLocalProfile } from '../lib/backup.mjs';
import { defaultProfileDir } from '../lib/profile.mjs';

const [action, ...paths] = process.argv.slice(2);
try {
  if (((action === 'backup-all' && paths.length === 1) || (action === 'restore-all' && paths.length === 2)) && paths.every(Boolean)) {
    const restoring = action === 'restore-all';
    await transferLocalProfile(restoring ? paths[0] : defaultProfileDir(), paths.at(-1), restoring,
      ({ filename, schema }) => console.log(filename + ' · схема ' + schema + ' · SHA-256 и целостность проверены'));
    console.log(restoring ? 'Обе базы восстановлены в новом каталоге.' : 'Комплект двух баз сохранён.');
  } else if (action === 'backup' && paths.length === 1 && paths[0]) {
    const path = await backupProfile(defaultProfileDir(), paths[0]);
    console.log('Резервная копия — ' + path);
  } else if (action === 'restore' && paths.length === 2 && paths.every(Boolean)) {
    const path = await restoreProfile(paths[0], paths[1]);
    console.log('Профиль восстановлен — ' + path);
  } else {
    throw new Error(
      'Использование:\n' +
      '  node scripts/progress.mjs backup-all <новый каталог копии>\n  node scripts/progress.mjs restore-all <копия> <новый каталог профиля>\n  node scripts/progress.mjs backup <новый каталог копии>\n' +
      '  node scripts/progress.mjs restore <каталог копии> <новый каталог профиля>',
    );
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
