import { mkdir, readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { ROUTES } from '../routes.mjs';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
export const ASSETS=['shell.js','app.js','offline.js','offline-course.js','offline-course-idb.js','offline-practice-idb.js','offline-reviews.js','offline-backup.js','settings.js','audio.js','listening-practice.js','listening-detail.js','listening-backup.js','dialogue-backup.js','browser-transfer.js','script-pending.js','kana.js','kanji.js','kanji-strokes-data.js','kanji-draw.js','pronunciation.js','dialogue.js','diagnostics.js','grammar.js','dictionary.js','reading.js','writing.js','progress.js','tutor.js','plan.js','style.css','lesson.js','review.js','manifest.webmanifest','icon-192.png','icon-512.png'];
const MARKERS=['<!-- PAGE_TITLE -->','<!-- PAGE_SCRIPTS -->','<!-- PAGE_CONTENT -->'];
export async function build({sourceDir=join(root,'web'),outputDir=join(root,'dist')}={}) {
  // Preflight every input before touching the previous build.
  const names=['index.html',...ASSETS,...ROUTES.map(route=>`pages/${route.slug}.html`),'sw.js'];
  const contents=await Promise.all(names.map(name=>readFile(join(sourceDir,name))));
  const inputs=new Map(names.map((name,index)=>[name,contents[index]]));
  const template=inputs.get('index.html').toString('utf8');
  for(const marker of MARKERS) if(template.split(marker).length!==2) throw new Error(`Invalid shell marker: ${marker}`);
  const hash=createHash('sha256');
  for(let i=0;i<names.length;i++)hash.update(names[i]).update(contents[i]);
  // Route metadata is a build input, too: a script or route change invalidates shell cache.
  hash.update(JSON.stringify(ROUTES));
  const version=hash.digest('hex').slice(0,20);
  const files=ASSETS.map(name=>({name,data:inputs.get(name)}));
  for(const route of ROUTES) {
    const scripts=`<script type="module" src="/shell.js"></script><script type="module" src="/${route.script}"></script>`;
    const html=template.replace('<!-- PAGE_TITLE -->',route.title).replace('<!-- PAGE_SCRIPTS -->',scripts).replace('<!-- PAGE_CONTENT -->',()=>inputs.get(`pages/${route.slug}.html`).toString('utf8'));
    files.push({name:route.output,data:html});
  }
  files.push({name:'sw.js',data:inputs.get('sw.js').toString('utf8').replace('__SHELL_VERSION__',version)});
  // Root is the entry point; publish it last.
  files.sort((a,b)=>(a.name==='index.html'?1:0)-(b.name==='index.html'?1:0));
  await mkdir(outputDir,{recursive:true});
  for(const file of files) {
    const target=join(outputDir,file.name),temporary=join(outputDir,`.build-${randomUUID()}.tmp`);
    try {await writeFile(temporary,file.data,{flag:'wx'});await rename(temporary,target);}
    finally {await unlink(temporary).catch(error=>{if(error.code!=='ENOENT')throw error;});}
  }
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {await build();console.log('Сборка интерфейса готова: dist/');}
