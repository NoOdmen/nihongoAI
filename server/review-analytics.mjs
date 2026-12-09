// FSRS log records the pre-rating state. Aggregate only; never expose card IDs.
export function reviewAnalytics(rows,now,status='available') {
  const start=new Date(now.getFullYear(),now.getMonth(),now.getDate()-29);
  const result={status:status==='unavailable'?'unavailable':rows.length?'available':'no_data',windowDays:30,startDate:localDay(start),endDate:localDay(now),activeDays:0,review:{total:0,remembered:0,forgot:0,unknownRating:0},newCards:0,learning:0,relearning:0,unknownPhase:0,excludedInvalidOrFuture:0};
  const days=new Set();
  for(const row of rows){
    let log;try{log=JSON.parse(row.log_json);}catch{result.excludedInvalidOrFuture++;continue;}
    if(!log || typeof log!=='object' || Array.isArray(log) || typeof log.reviewTime!=='string' || !/T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(log.reviewTime)){result.excludedInvalidOrFuture++;continue;}
    const time=new Date(log.reviewTime);
    if(!Number.isFinite(time.getTime()) || time>now){result.excludedInvalidOrFuture++;continue;}
    if(time<start)continue;
    days.add(localDay(time));
    const phase=phaseOf(log);
    if(phase==='review'){
      result.review.total++;
      const grade=typeof row.rating==='string'?row.rating:({1:'again',2:'hard',3:'good',4:'easy'})[log.rating];
      if(grade==='again')result.review.forgot++;
      else if(['hard','good','easy'].includes(grade))result.review.remembered++;
      else result.review.unknownRating++;
    } else result[phase]++;
  }
  result.activeDays=days.size;return result;
}
function localDay(date){return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;}
function phaseOf(log){
  // In FSRS 7, relearning uses scheduleStatus "learning" and state 3.
  if(log.state===0 && log.scheduleStatus==='new')return 'newCards';
  if(log.state===2 && log.scheduleStatus==='review')return 'review';
  if(log.state===1 && log.scheduleStatus==='learning')return 'learning';
  if(log.state===3 && log.scheduleStatus==='learning')return 'relearning';
  // Older records may retain a phase but omit the numeric state.
  if(log.state===undefined && log.scheduleStatus==='new')return 'newCards';
  if(log.state===undefined && log.scheduleStatus==='review')return 'review';
  return 'unknownPhase';
}
