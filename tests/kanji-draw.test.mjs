import test from 'node:test';
import assert from 'node:assert/strict';
import { createDrawingController,createDrawingPanel } from '../web/kanji-draw.js';

function fixture(){
  const handlers=new Map(),resize=new Set(),draws=[];
  let rect={left:0,top:0,width:100,height:100};
  const ctx={setTransform(){},clearRect(){draws.length=0;},beginPath(){},moveTo(x,y){draws.push(['M',x,y]);},lineTo(x,y){draws.push(['L',x,y]);},stroke(){}};
  const canvas={width:0,height:0,getContext:()=>ctx,getBoundingClientRect:()=>rect,addEventListener:(name,fn)=>handlers.set(name,fn),removeEventListener:name=>handlers.delete(name),setPointerCapture(){},hasPointerCapture:()=>false};
  const viewport={devicePixelRatio:1,addEventListener:(_,fn)=>resize.add(fn),removeEventListener:(_,fn)=>resize.delete(fn)};
  return {canvas,viewport,handlers,draws,resize,setRect:value=>{rect=value;},event:(x,y,id=1)=>({pointerId:id,pointerType:'pen',button:0,isPrimary:true,clientX:x,clientY:y,preventDefault(){}})};
}
test('pointer drawing cancels incomplete strokes, undo/clear and normalizes resize',()=>{
  const f=fixture(),changes=[];const controller=createDrawingController(f.canvas,f.viewport,value=>changes.push(value));
  f.handlers.get('pointerdown')(f.event(25,25));f.handlers.get('pointermove')(f.event(50,50));f.handlers.get('pointercancel')(f.event(50,50));
  assert.equal(changes.at(-1).hasStrokes,false);assert.equal(f.draws.length,0);
  f.handlers.get('pointerdown')(f.event(25,25));f.handlers.get('pointerup')(f.event(50,50));assert.equal(changes.at(-1).hasStrokes,true);
  f.setRect({left:0,top:0,width:200,height:200});for(const fn of f.resize)fn();assert.deepEqual(f.draws[0],['M',50,50]);
  controller.undo();assert.equal(changes.at(-1).hasStrokes,false);
  f.handlers.get('pointerdown')(f.event(10,10));f.handlers.get('pointerup')(f.event(20,20));controller.clear();assert.equal(changes.at(-1).hasStrokes,false);
  controller.dispose();assert.equal(f.handlers.size,0);assert.equal(f.resize.size,0);
});
test('reference starts hidden and is shown only by explicit button',()=>{
  const previousDocument=globalThis.document,previousWindow=globalThis.window;const f=fixture();
  class Element {
    constructor(tag){this.tag=tag;this.children=[];this.handlers={};this.attributes={};this.hidden=false;this.textContent='';}
    append(...items){this.children.push(...items);}
    setAttribute(k,v){this.attributes[k]=v;}
    addEventListener(k,v){this.handlers[k]=v;}
  }
  globalThis.document={createElement:tag=>tag==='canvas'?Object.assign(f.canvas,{tag,className:'',setAttribute(){}}):new Element(tag),createElementNS:(_,tag)=>new Element(tag),createTextNode:text=>({textContent:text})};
  globalThis.window=f.viewport;
  try {
    const panel=createDrawingPanel('hon','本'),nodes=panel.section.children;
    const button=nodes.find(x=>x.tag==='button' && x.textContent==='Показать эталон для сверки');
    const reference=nodes.find(x=>x.tag==='div');assert.equal(reference.hidden,true);assert.equal(button.attributes['aria-expanded'],'false');
    button.handlers.click();assert.equal(reference.hidden,false);assert.equal(button.attributes['aria-expanded'],'true');
    button.handlers.click();assert.equal(reference.hidden,true);
    assert.equal(createDrawingPanel('hon','猫'),null);panel.dispose();
  } finally {globalThis.document=previousDocument;globalThis.window=previousWindow;}
});

test('resize observer does not rewrite unchanged canvas dimensions',()=>{
  const f=fixture();let width=0,height=0,writes=0,callback;
  Object.defineProperties(f.canvas,{width:{get:()=>width,set:v=>{width=v;writes++;}},height:{get:()=>height,set:v=>{height=v;writes++;}}});
  f.viewport.ResizeObserver=class {constructor(fn){callback=fn;} observe(){} disconnect(){}};
  const controller=createDrawingController(f.canvas,f.viewport);
  const afterInitial=writes;callback();callback();assert.equal(writes,afterInitial);
  f.setRect({left:0,top:0,width:200,height:200});callback();assert.equal(writes,afterInitial+2);
  controller.dispose();
});
