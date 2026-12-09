import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
test('practice file can be selected again without clearing the checked candidate',async()=>{
 const source=await readFile(new URL('../web/settings.js',import.meta.url),'utf8');const snippet=source.slice(source.indexOf('const practiceStore='));
 const nodes=Object.fromEntries(['export','file','apply','status'].map(name=>[`#practice-settings-${name}`,{handlers:{},addEventListener(type,fn){this.handlers[type]=fn;}}]));
 const file=nodes['#practice-settings-file'],apply=nodes['#practice-settings-apply'];let restores=0;
 file.files=[{size:2,text:async()=>'{ }'}];file.value='backup.json';
 const context={transferOwners:new Map(),lockingSupported:true,document:{querySelector:s=>nodes[s]},localStorage:{},fetch(){},createPracticeOffline:()=>({read:()=>({}),restore:async()=>{restores++;return {packs:1,events:1};}}),decodePracticeBackup:()=>({packs:[{}],events:[{}]}),mergePracticeBackup(){}};
 runInNewContext(snippet,context);await file.handlers.change();assert.equal(file.value,'');assert.equal(apply.disabled,false);await apply.handlers.click();assert.equal(restores,1);
 file.value='backup.json';await file.handlers.change();assert.equal(file.value,'');assert.equal(apply.disabled,false);await apply.handlers.click();assert.equal(restores,2);
});
