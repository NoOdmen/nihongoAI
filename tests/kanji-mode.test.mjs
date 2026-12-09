import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
class Node {
  constructor(tag='',text=''){this.tag=tag;this.textContent=text;this.children=[];this.handlers={};this.attributes={};this.value='';}
  append(...items){this.children.push(...items);}
  replaceChildren(...items){this.children=items;}
  setAttribute(k,v){this.attributes[k]=v;}
  addEventListener(k,v){this.handlers[k]=v;}
}
const walk=node=>[node,...node.children.filter(item=>item instanceof Node).flatMap(walk)];
test('memory mode hides glyphs and reading quiz until deliberate reveal',async()=>{
  let source=await readFile(new URL('../web/kanji.js',import.meta.url),'utf8');
  source=source.replace(/^import .*;\s*$/gm,'').replace(/^export /gm,'');
  const content=new Node('div'),status=new Node('p');
  const question={wordId:'hon',word:'本',meaning:'книга',reading:'ほん',options:['ほん','ねこ','みず','わたし']};
  const selected={wordId:'neko',word:'猫',meaning:'кошка',reading:'ねこ',options:['ほん','ねこ','みず','わたし']};
  const document={querySelector:s=>s==='#kanji-content'?content:status,createElement:t=>new Node(t),createTextNode:text=>({textContent:text})};
  const drawing=new Node('section');drawing.textContent='Рисование по памяти';
  const context={document,location:{search:'?word=neko'},URLSearchParams,window:{addEventListener(){}},localStorage:{getItem:()=>null},fetch:async()=>({ok:true,json:async()=>({lesson:{description:'описание',sources:'источник',questions:[question,selected]},state:{attempts:[]}})}),getKanjiStrokes:()=>null,createDrawingPanel:()=>({section:drawing,dispose(){}}),crypto:{randomUUID:()=> 'id'}};
  runInNewContext(source,context);await new Promise(ok=>setImmediate(ok));
  assert.ok(walk(content).some(node=>node.textContent.includes('Как читается слово 猫')));
  const memory=walk(content).find(node=>node.tag==='button' && node.textContent==='Письмо по памяти');memory.handlers.click();
  const visible=walk(content).map(node=>node.textContent).join(' ');
  assert.doesNotMatch(visible,/本|猫/);assert.match(visible,/кошка — ねこ/);assert.doesNotMatch(visible,/Как читается/);
  assert.match(status.textContent,/Эталон скрыт/);
});
