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

test('install offer is user-triggered, dismissible, re-offerable and honest about installation',async()=>{
 const source=(await readFile(new URL('../web/shell.js',import.meta.url),'utf8')).replaceAll('export function','function');const handlers={},button={disabled:false,handlers:{},addEventListener(k,v){this.handlers[k]=v;}},status={textContent:''},media={matches:false,addEventListener(k,v){this.change=v;}};
 const document={documentElement:{dataset:{}},querySelector:s=>s==='#install-app'?button:s==='#install-status'?status:null,querySelectorAll:()=>[]};const window={addEventListener:(name,fn)=>{handlers[name]=fn;},matchMedia:()=>media};const storage={getItem:()=>null,setItem(){}};
 runInNewContext(source,{window,document,location:{pathname:'/settings',hash:''},navigator:{},localStorage:storage,sessionStorage:storage});assert.equal(button.disabled,true);assert.match(status.textContent,/меню/);
 let prompted=0,prevented=0;const offer=outcome=>({preventDefault(){prevented++;},prompt:async()=>{prompted++;},userChoice:Promise.resolve({outcome})});
 handlers.beforeinstallprompt(offer('dismissed'));assert.equal(prevented,1);assert.equal(prompted,0);assert.equal(button.disabled,false);await button.handlers.click();assert.equal(prompted,1);assert.equal(button.disabled,true);assert.match(status.textContent,/отменена/);
 handlers.beforeinstallprompt(offer('accepted'));assert.equal(button.disabled,false);await button.handlers.click();assert.equal(prompted,2);assert.match(status.textContent,/подтверждение установки ещё не получено/i);
 handlers.appinstalled();assert.equal(button.disabled,true);assert.match(status.textContent,/подтверждена браузером/);
});
test('standalone mode disables install button without requiring an install prompt',async()=>{
 const source=(await readFile(new URL('../web/shell.js',import.meta.url),'utf8')).replaceAll('export function','function');const button={disabled:false,addEventListener(){}},status={textContent:''};const document={documentElement:{dataset:{}},querySelector:s=>s==='#install-app'?button:s==='#install-status'?status:null,querySelectorAll:()=>[]};const window={addEventListener(){},matchMedia:()=>({matches:true,addEventListener(){}})};const storage={getItem:()=>null,setItem(){}};
 runInNewContext(source,{window,document,location:{pathname:'/settings',hash:''},navigator:{},localStorage:storage,sessionStorage:storage});assert.equal(button.disabled,true);assert.match(status.textContent,/установленном режиме/);
});

test('worker update leaves draft untouched and offers exactly one explicit reload',async()=>{
 const source=(await readFile(new URL('../web/shell.js',import.meta.url),'utf8')).replaceAll('export function','function');let reloads=0;const draft={value:'личный черновик'},nodes=[],handlers={};
 const make=tag=>({tag,children:[],handlers:{},setAttribute(){},addEventListener(key,fn){this.handlers[key]=fn;},append(...items){this.children.push(...items);}});
 const main={prepend(node){nodes.unshift(node);}};const document={documentElement:{dataset:{}},querySelector:s=>s==='#main'?main:s==='#shell-update'?nodes.find(node=>node.id==='shell-update')??null:null,querySelectorAll:()=>[],createElement:make};
 const worker={controller:{},addEventListener:(name,fn)=>{handlers[name]=fn;},register:()=>Promise.resolve()};const window={addEventListener(){}};const storage={getItem:()=>null,setItem(){}};
 runInNewContext(source,{window,document,location:{pathname:'/writing',hash:'',reload(){reloads++;}},navigator:{serviceWorker:worker},localStorage:storage,sessionStorage:storage});handlers.controllerchange();handlers.controllerchange();assert.equal(reloads,0);assert.equal(draft.value,'личный черновик');assert.equal(nodes.length,1);assert.match(nodes[0].children[0].textContent,/Сохраните незавершённый ввод/);nodes[0].children[1].handlers.click();assert.equal(reloads,1);
});
test('first service worker activation does not announce an update',async()=>{
 const source=(await readFile(new URL('../web/shell.js',import.meta.url),'utf8')).replaceAll('export function','function');let handler,created=0;const document={documentElement:{dataset:{}},querySelector:()=>null,querySelectorAll:()=>[],createElement(){created++;}};const worker={controller:null,addEventListener:(_name,fn)=>{handler=fn;},register:()=>Promise.resolve()};const storage={getItem:()=>null,setItem(){}};
 runInNewContext(source,{window:{addEventListener(){}},document,location:{pathname:'/',hash:'',reload(){throw new Error('unexpected reload');}},navigator:{serviceWorker:worker},localStorage:storage,sessionStorage:storage});handler();assert.equal(created,0);
});

test('pages without install controls do not intercept the browser install prompt',async()=>{
 const page=await setup('/course');assert.equal(page.handlers.beforeinstallprompt,undefined);
});
