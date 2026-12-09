import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,mkdir,readFile,writeFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ASSETS,build } from '../scripts/build.mjs';
import { ROUTES } from '../routes.mjs';

test('missing asset, page, or worker leaves previous build untouched',async t=>{
  const root=await mkdtemp(join(tmpdir(),'nihongo-build-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const web=join(root,'web'),dist=join(root,'dist');await mkdir(join(web,'pages'),{recursive:true});await mkdir(dist);
  const outputs=[...ASSETS,...ROUTES.map(r=>r.output),'sw.js'];
  for(const name of outputs) await writeFile(join(dist,name),'previous '+name);
  await writeFile(join(web,'index.html'),'<title><!-- PAGE_TITLE --></title><!-- PAGE_SCRIPTS --><!-- PAGE_CONTENT -->');
  for(const name of ASSETS)if(name!=='writing.js') await writeFile(join(web,name),'new '+name);
  for(const route of ROUTES)await writeFile(join(web,'pages',route.slug+'.html'),`<main>${route.slug}</main>`);
  await writeFile(join(web,'sw.js'),'const VERSION="__SHELL_VERSION__";');
  async function unchanged(){for(const name of outputs)assert.equal(await readFile(join(dist,name),'utf8'),'previous '+name);}
  await assert.rejects(build({sourceDir:web,outputDir:dist}),{code:'ENOENT'});await unchanged();
  await writeFile(join(web,'writing.js'),'new writing.js');await rm(join(web,'pages','course.html'));
  await assert.rejects(build({sourceDir:web,outputDir:dist}),{code:'ENOENT'});await unchanged();
  await writeFile(join(web,'pages','course.html'),'<main>course</main>');await rm(join(web,'sw.js'));
  await assert.rejects(build({sourceDir:web,outputDir:dist}),{code:'ENOENT'});await unchanged();
  await writeFile(join(web,'sw.js'),'const VERSION="__SHELL_VERSION__";');await build({sourceDir:web,outputDir:dist});
  assert.match(await readFile(join(dist,'index.html'),'utf8'),/<main>home<\/main>/);
  assert.match(await readFile(join(dist,'course.html'),'utf8'),/<main>course<\/main>/);
  assert.match(await readFile(join(dist,'sw.js'),'utf8'),/^const VERSION="[a-f0-9]{20}";$/);
});
