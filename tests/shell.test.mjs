import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
async function setup(path,hash='') {
 const source=(await readFile(new URL('../web/shell.js',import.meta.url),'utf8')).replaceAll('export function','function');
 const links=['/','/course','/library'].map(href=>({href,attrs:{},getAttribute:()=>href,setAttribute(k,v){this.attrs[k]=v;},removeAttribute(k){delete this.attrs[k];}}));
 let destination=null;const location={pathname:path,hash,replace:value=>{destination=value;},reload(){}};
 const document={documentElement:{dataset:{}},querySelector:()=>null,querySelectorAll:()=>links};
 const storage={getItem:()=>null,setItem(){}};
 const handlers={};const window={addEventListener:(name,fn)=>{handlers[name]=fn;}};
 const context={location,document,window,localStorage:storage,sessionStorage:storage,navigator:{}};runInNewContext(source,context);return {get destination(){return destination;},links,document,location,handlers};
}
test('legacy hashes only redirect from root to explicit local targets',async()=>{
 assert.equal((await setup('/','#catalog')).destination,'/library#catalog');
 assert.equal((await setup('/','#lesson')).destination,'/course');
 assert.equal((await setup('/','#main')).destination,null);
 assert.equal((await setup('/','#https://example.test')).destination,null);
 assert.equal((await setup('/course','#lesson')).destination,null);
});
test('navigation reflects current page and theme initializes safely',async()=>{
 const {links,document}=await setup('/course');assert.equal(links[1].attrs['aria-current'],'page');assert.equal(links[0].attrs['aria-current'],undefined);assert.equal(document.documentElement.dataset.theme,'dark');
});

test('legacy hash changes after initial load redirect without affecting skip links',async()=>{
 const page=await setup('/');page.location.hash='#catalog';page.handlers.hashchange();assert.equal(page.destination,'/library#catalog');
 const skip=await setup('/');skip.location.hash='#main';skip.handlers.hashchange();assert.equal(skip.destination,null);
 const other=await setup('/course');other.location.hash='#catalog';other.handlers.hashchange();assert.equal(other.destination,null);
});

test('same-page legacy redirects still initialize theme and navigation',async()=>{
 const page=await setup('/','#plan');assert.equal(page.destination,'/');assert.equal(page.document.documentElement.dataset.theme,'dark');assert.equal(page.links[0].attrs['aria-current'],'page');
});
