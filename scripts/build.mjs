import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
await mkdir(new URL('../dist/',import.meta.url),{recursive:true});
const hash = createHash('sha256');
for (const name of ['index.html','app.js','offline.js','offline-reviews.js','audio.js','kana.js','pronunciation.js','dialogue.js','diagnostics.js','grammar.js','dictionary.js','reading.js','progress.js','tutor.js','plan.js','style.css','lesson.js','review.js','manifest.webmanifest','icon-192.png','icon-512.png']) {
  const contents = await readFile(new URL('../web/'+name,import.meta.url));
  hash.update(name).update(contents);
  await writeFile(new URL('../dist/'+name,import.meta.url),contents);
}
const worker = await readFile(new URL('../web/sw.js',import.meta.url),'utf8');
await writeFile(new URL('../dist/sw.js',import.meta.url),worker.replace('__SHELL_VERSION__',hash.update(worker).digest('hex').slice(0,20)));
console.log('Сборка интерфейса готова: dist/');
