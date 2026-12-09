import {withOfflineLock} from './offline.js';
// Explicitly selected private cards only. Nothing here intercepts or caches HTTP requests.
const MAX_CARDS=10;
const RATINGS=new Set(['again','hard','good','easy']);
const idValid=value=>typeof value==='string' && value.length>0 && value.length<=256;
const versionValid=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
const clientValid=value=>typeof value==='string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
export function selectedCard(input) {
  if (!input || !idValid(input.id) || (!versionValid(input.version) || !versionValid(input.scheduleRevision)) || !['front','back','deck'].every(key=>typeof input[key]==='string' && input[key].length<=20000)) throw new RangeError('Invalid selected card');
  return {id:input.id,version:input.version,scheduleRevision:input.scheduleRevision,deck:input.deck,front:input.front,back:input.back};
}
export function pendingRating(card, rating, clientId, now=Date.now()) {
  const selected=selectedCard(card);
  if (!RATINGS.has(rating) || !clientValid(clientId) || !Number.isSafeInteger(now) || now<0) throw new RangeError('Invalid rating');
  return {clientId,cardId:selected.id,expectedCardVersion:selected.version,expectedScheduleRevision:selected.scheduleRevision,rating,createdAt:now,status:'pending'};
}
export function openOfflineReviews(indexedDB) {
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('nihongo-offline-reviews',1);
    request.onupgradeneeded=()=>{
      const db=request.result;
      db.createObjectStore('cards',{keyPath:'id'});
      const events=db.createObjectStore('events',{keyPath:'clientId'});
      events.createIndex('cardId','cardId',{unique:true});
    };
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{
      const db=request.result;
      const transaction=(names,mode,action)=>new Promise((done,fail)=>{
        const tx=db.transaction(names,mode); let value;
        tx.oncomplete=()=>done(value); tx.onerror=()=>fail(tx.error); tx.onabort=()=>fail(tx.error || new Error('Transaction aborted'));
        try {action(tx,result=>{value=result;});} catch(error){tx.abort();fail(error);}
      });
      resolve({
        async select(input) {
          const card=selectedCard(input);
          return transaction(['cards','events'],'readwrite',(tx,done)=>{
            const cards=tx.objectStore('cards'), events=tx.objectStore('events');
            const existing=cards.get(card.id); existing.onsuccess=()=>{
              const pending=events.index('cardId').get(card.id); pending.onsuccess=()=>{
                if (pending.result && (existing.result?.version!==card.version || existing.result?.scheduleRevision!==card.scheduleRevision)) {tx.abort(); return;}
                const count=cards.count(); count.onsuccess=()=>{
                  if (!existing.result && count.result>=MAX_CARDS) {tx.abort();return;}
                  cards.put({...card,used:false}); done(card);
                };
              };
            };
          });
        },
        listCards:()=>transaction(['cards'],'readonly',(tx,done)=>{const req=tx.objectStore('cards').getAll();req.onsuccess=()=>done(req.result);}),
        listEvents:()=>transaction(['events'],'readonly',(tx,done)=>{const req=tx.objectStore('events').getAll();req.onsuccess=()=>done(req.result);}),
        async enqueue(cardId,rating,clientId) {
          return transaction(['cards','events'],'readwrite',(tx,done)=>{
            const get=tx.objectStore('cards').get(cardId); get.onsuccess=()=>{
              try {
                if (get.result?.used) throw new Error('Card already submitted');
                const event=pendingRating(get.result,rating,clientId); const events=tx.objectStore('events');
                const all=events.getAll(); all.onsuccess=()=>{event.createdAt=Math.max(event.createdAt,...all.result.map(row=>row.createdAt+1));events.add(event);done(event);};
              } catch {tx.abort();}
            };
          });
        },
        markBlocked:id=>transaction(['events'],'readwrite',(tx,done)=>{const store=tx.objectStore('events');const req=store.get(id);req.onsuccess=()=>{if(req.result)store.put({...req.result,status:'blocked'});done();};}),
        confirmEvent:event=>transaction(['cards','events'],'readwrite',(tx,done)=>{
          const cards=tx.objectStore('cards');const request=cards.get(event.cardId);
          request.onsuccess=()=>{if(request.result)cards.put({...request.result,used:true});tx.objectStore('events').delete(event.clientId);done();};
        }),
        async removeCard(id) {
          if (!idValid(id)) throw new RangeError('Invalid card');
          return transaction(['cards','events'],'readwrite',(tx,done)=>{
            const pending=tx.objectStore('events').index('cardId').get(id);pending.onsuccess=()=>{if(pending.result){tx.abort();return;}tx.objectStore('cards').delete(id);done();};
          });
        },
        mergeSnapshot:(expectedCards,expectedEvents,newCards,newEvents)=>transaction(['cards','events'],'readwrite',(tx,done)=>{
          const cards=tx.objectStore('cards'),events=tx.objectStore('events');const a=cards.getAll(),b=events.getAll();let left=2;
          const finish=()=>{if(--left)return;if(JSON.stringify(a.result)!==JSON.stringify(expectedCards)||JSON.stringify(b.result)!==JSON.stringify(expectedEvents)){tx.abort();return;}for(const card of newCards)cards.add(card);for(const event of newEvents)events.add(event);done();};
          a.onsuccess=finish;b.onsuccess=finish;
        }),
        async purge() {return transaction(['cards','events'],'readwrite',(tx,done)=>{tx.objectStore('cards').clear();tx.objectStore('events').clear();done();});},
        close:()=>db.close()
      });
    };
  });
}
// The caller chooses when to synchronize; a local rating is never represented as scheduled.
export async function replayOfflineReviews(store, fetcher, {includeHeld=false}={}) {
  return withOfflineLock(()=>replayOfflineReviewsUnlocked(store,fetcher,includeHeld));
}
async function replayOfflineReviewsUnlocked(store, fetcher, includeHeld) {
  const events=(await store.listEvents()).sort((a,b)=>a.createdAt-b.createdAt || a.clientId.localeCompare(b.clientId));
  let sent=0,held=false;
  for (const event of events) {
    if(event.status==='held' && !includeHeld){held=true;continue;}
    if (event.status==='blocked') return {sent,blocked:true};
    if (!clientValid(event.clientId) || !idValid(event.cardId) || !versionValid(event.expectedCardVersion) || !versionValid(event.expectedScheduleRevision) || !RATINGS.has(event.rating)) {await store.markBlocked(event.clientId);return {sent,blocked:true};}
    let response;
    try {response=await fetcher('/api/v1/reviews/rate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:event.cardId,clientId:event.clientId,rating:event.rating,expectedCardVersion:event.expectedCardVersion,expectedScheduleRevision:event.expectedScheduleRevision})});}
    catch {return {sent,offline:true};}
    if (response.status===400 || response.status===409) {await store.markBlocked(event.clientId);return {sent,blocked:true};}
    if (!response.ok) return {sent,offline:true};
    let result; try {result=await response.json();} catch {return {sent,offline:true};}
    if (typeof result?.dueAt!=='string' || !Number.isFinite(Date.parse(result.dueAt))) return {sent,offline:true};
    await store.confirmEvent(event); sent++;
  }
  return held?{sent,blocked:false,held:true}:{sent,blocked:false};
}
export { MAX_CARDS };

// A saved card alone does not mean the shell can start after a cold reload.
export async function shellReady(serviceWorker, Channel=MessageChannel, timeout=3000) {
  const controller=serviceWorker?.controller;
  if (!controller || controller.state !== 'activated') return false;
  return new Promise(resolve=>{
    const channel=new Channel(); let settled=false;
    const finish=value=>{if(settled)return;settled=true;clearTimeout(timer);channel.port1.close();resolve(value);};
    const timer=setTimeout(()=>finish(false),timeout);
    channel.port1.onmessage=event=>finish(event.data?.ready===true);
    channel.port1.onmessageerror=()=>finish(false);
    try {controller.postMessage({type:'SHELL_READINESS'},[channel.port2]);} catch {finish(false);}
  });
}
