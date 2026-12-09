import { mkdir, copyFile } from 'node:fs/promises';
await mkdir(new URL('../dist/',import.meta.url),{recursive:true});
for (const name of ['index.html','app.js','style.css','lesson.js','review.js']) await copyFile(new URL('../web/'+name,import.meta.url),new URL('../dist/'+name,import.meta.url));
console.log('Сборка интерфейса готова: dist/');
