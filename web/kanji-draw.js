import { getKanjiStrokes } from './kanji-strokes-data.js';

// Coordinates are normalized and kept only in this controller's memory.
export function createDrawingController(canvas, viewport, onChange=()=>{}) {
  const context=canvas.getContext('2d');
  if(!context) throw new Error('Canvas unavailable');
  let strokes=[],active=null,disposed=false;
  const clamp=value=>Math.max(0,Math.min(1,value));
  const point=event=>{
    const rect=canvas.getBoundingClientRect();
    if(!rect.width || !rect.height) return null;
    return [clamp((event.clientX-rect.left)/rect.width),clamp((event.clientY-rect.top)/rect.height)];
  };
  function draw() {
    if(disposed)return;
    const rect=canvas.getBoundingClientRect();
    if(!rect.width || !rect.height)return;
    const ratio=Math.max(1,Math.min(2,viewport.devicePixelRatio || 1));
    const width=Math.round(rect.width*ratio),height=Math.round(rect.height*ratio);
    if(canvas.width!==width)canvas.width=width;
    if(canvas.height!==height)canvas.height=height;
    context.setTransform(ratio,0,0,ratio,0,0);context.clearRect(0,0,rect.width,rect.height);
    context.strokeStyle='#111111';context.lineWidth=3;context.lineCap='round';context.lineJoin='round';
    for(const stroke of [...strokes,...(active?[active.points]:[])]) {
      if(!stroke.length)continue;
      context.beginPath();context.moveTo(stroke[0][0]*rect.width,stroke[0][1]*rect.height);
      if(stroke.length===1)context.lineTo(stroke[0][0]*rect.width+0.01,stroke[0][1]*rect.height+0.01);
      else for(const [x,y] of stroke.slice(1))context.lineTo(x*rect.width,y*rect.height);
      context.stroke();
    }
  }
  const notify=()=>onChange({hasStrokes:strokes.length>0,active:!!active});
  function down(event) {
    if(disposed || active || event.isPrimary===false || (event.pointerType==='mouse' && event.button!==0) || strokes.length>=256)return;
    const start=point(event);if(!start)return;
    event.preventDefault();active={id:event.pointerId,points:[start]};
    try {canvas.setPointerCapture(event.pointerId);} catch {}
    draw();notify();
  }
  function move(event) {
    if(!active || active.id!==event.pointerId)return;
    event.preventDefault();const p=point(event);
    if(p && active.points.length<4096)active.points.push(p);
    draw();
  }
  function end(event,cancelled=false) {
    if(!active || active.id!==event.pointerId)return;
    event.preventDefault();
    if(!cancelled) {const p=point(event);if(p && active.points.length<4096)active.points.push(p);strokes.push(active.points);}
    active=null;
    try {if(canvas.hasPointerCapture(event.pointerId))canvas.releasePointerCapture(event.pointerId);} catch {}
    draw();notify();
  }
  const up=event=>end(event,false), cancel=event=>end(event,true);
  canvas.addEventListener('pointerdown',down);canvas.addEventListener('pointermove',move);canvas.addEventListener('pointerup',up);canvas.addEventListener('pointercancel',cancel);canvas.addEventListener('lostpointercapture',cancel);
  viewport.addEventListener('resize',draw);
  const observer=viewport.ResizeObserver ? new viewport.ResizeObserver(draw) : null;
  observer?.observe(canvas);draw();notify();
  return {
    undo(){if(active)return;strokes.pop();draw();notify();},
    clear(){if(active)return;strokes=[];draw();notify();},
    dispose(){
      if(disposed)return;disposed=true;observer?.disconnect();viewport.removeEventListener('resize',draw);
      canvas.removeEventListener('pointerdown',down);canvas.removeEventListener('pointermove',move);canvas.removeEventListener('pointerup',up);canvas.removeEventListener('pointercancel',cancel);canvas.removeEventListener('lostpointercapture',cancel);
      if(active){try{if(canvas.hasPointerCapture(active.id))canvas.releasePointerCapture(active.id);}catch{}}
      active=null;strokes=[];context.clearRect(0,0,canvas.width,canvas.height);
    },
  };
}

export function createDrawingPanel(wordId,expectedKanji) {
  const data=getKanjiStrokes(wordId);
  if(!data || data.kanji!==expectedKanji)return null;
  const el=(tag,text)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
  const section=el('section');section.append(el('h3','Напишите по памяти'));
  section.append(el('p','Нарисуйте знак мышью, пальцем или пером. Эталон скрыт до вашего запроса. Рисунок хранится только на этой странице и очищается при выборе другого слова, смене режима или проверке чтения. Автоматической оценки нет.'));
  const canvas=el('canvas');canvas.width=300;canvas.height=300;canvas.className='kanji-draw-canvas';canvas.setAttribute('aria-label','Поле для рисования знака по памяти');
  section.append(canvas,el('p',data.directions ? 'Рисование требует визуального ввода. Описание направления черт доступно вместе с эталоном.' : 'Рисование требует визуального ввода; невизуальных описаний направления черт для этого знака пока нет. Кнопки отмены, очистки и показа эталона доступны с клавиатуры.'));
  const undo=el('button','Отменить последнюю черту');undo.type='button';
  const clear=el('button','Очистить рисунок');clear.type='button';
  const show=el('button','Показать эталон для сверки');show.type='button';show.setAttribute('aria-expanded','false');
  const reference=el('div');reference.hidden=true;
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox',data.viewBox);svg.setAttribute('width','160');svg.setAttribute('height','160');svg.setAttribute('role','img');svg.setAttribute('aria-label',`Визуальный эталон ${data.kanji}`);
  for(const d of data.paths) {const path=document.createElementNS('http://www.w3.org/2000/svg','path');path.setAttribute('d',d);path.setAttribute('fill','none');path.setAttribute('stroke','currentColor');path.setAttribute('stroke-width','3');path.setAttribute('stroke-linecap','round');path.setAttribute('stroke-linejoin','round');svg.append(path);}
  const credits=el('p','© Ulrich Apel / KanjiVG. Черты извлечены из исходного SVG (адаптация). ');
  const source=el('a','Исходный SVG');source.href=data.source;source.target='_blank';source.rel='noopener noreferrer';
  const license=el('a',data.license);license.href=data.licenseUrl;license.target='_blank';license.rel='noopener noreferrer';
  credits.append(source,document.createTextNode(' · '),license);reference.append(svg);
  if(data.directions) {const list=el('ol');for(const description of data.directions)list.append(el('li',description));reference.append(list);}
  reference.append(credits);
  const status=el('p','');status.setAttribute('role','status');
  let controller;
  try {controller=createDrawingController(canvas,window,({hasStrokes,active})=>{undo.disabled=!hasStrokes || active;clear.disabled=!hasStrokes || active;});}
  catch {undo.disabled=true;clear.disabled=true;status.textContent='Рисование недоступно в этом браузере.';}
  undo.addEventListener('click',()=>controller?.undo());clear.addEventListener('click',()=>controller?.clear());
  show.addEventListener('click',()=>{reference.hidden=!reference.hidden;show.setAttribute('aria-expanded',String(!reference.hidden));show.textContent=reference.hidden?'Показать эталон для сверки':'Скрыть эталон';});
  section.append(undo,document.createTextNode(' '),clear,document.createTextNode(' '),show,status,reference);
  return {section,dispose:()=>controller?.dispose()};
}
