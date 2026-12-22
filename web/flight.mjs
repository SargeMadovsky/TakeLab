// Flight is inferred from unedited image tracks. Tags belong to the
// processed frames only, like IK contacts and hand support.
const phases=new WeakMap()
export const flightPhase=frame=>phases.get(frame)
export const clearance=frame=>phases.get(frame)?.height??0
const percentile=(values,q)=>values.sort((a,b)=>a-b)[Math.floor(values.length*q)]

function observation(clip,k,slope){
 const image=clip.samples[k]?.image
 if(!image||!clip.frames[k].score||clip.analysis&&k>=clip.analysis.a&&k<=clip.analysis.b)return null
 // Measure heights from the inclined floor line, when one is set.
 const y=p=>p[1]+p[0]*clip.aspect*slope
 const mid=(i,d)=>(image[i][d]+image[i+1][d])*.5
 const hip=(y(image[23])+y(image[24]))*.5,rise=hip-(y(image[11])+y(image[12]))*.5
 const length=Math.hypot((mid(23,0)-mid(11,0))*clip.aspect,rise)
 if(length<.035||rise<.25*length||Math.min(image[23][3],image[24][3])<.3)return null
 const feet=[]
 for(let side=0;side<2;side++){
   const ankle=image[27+side]
   const tips=[image[29+side],image[31+side]].filter(p=>p[3]>=.3&&p[1]>=0&&p[1]<=1)
   if(ankle[3]<.3||y(ankle)<=hip||!tips.length)return null
   feet.push({ankle:y(ankle),sole:Math.max(...tips.map(y))})
 }
 return {hip,length,feet,bottom:Math.max(feet[0].sole,feet[1].sole)}
}

function ground(rows){
 const level=fn=>percentile(rows.map(fn),.7)
 return {hip:level(r=>r.hip),feet:[0,1].map(i=>({
   ankle:level(r=>r.feet[i].ankle),sole:level(r=>r.feet[i].sole)
 }))}
}

// Look for an upward excursion of BOTH feet bounded by observed ground
// on each side. Compare each foot to its own resting line (perspective).
export function findFlights(clip,slope=0){
 const fps=clip.fps,rows=clip.samples.map((_,k)=>observation(clip,k,slope)),events=[]
 const radius=Math.ceil(.72*fps),min=Math.max(2,Math.ceil(.12*fps))
 for(let first=0;first<rows.length;){
   if(!rows[first]){first++;continue}
   let end=first
   while(end<rows.length&&rows[end])end++
   const unit=percentile(rows.slice(first,end).map(r=>r.length),.5)
   for(let k=first+min;k<end-min;k++){
     const lo=Math.max(first,k-radius),hi=Math.min(end,k+radius+1)
     const row=rows[k]
     if(row.bottom>rows[k-1].bottom||row.bottom>=rows[k+1].bottom)continue
     const left=ground(rows.slice(lo,k)),right=ground(rows.slice(k+1,hi))
     if(Math.min(left.hip,right.hip)-row.hip<unit*.3)continue
     const gap=(i,base,field)=>Math.min(...base.feet.map((f,j)=>f[field]-rows[i].feet[j][field]))
     const clear=(i,base)=>gap(i,base,'sole')>unit*.12&&gap(i,base,'ankle')>unit*.1
     if([left,right].some(g=>gap(k,g,'sole')<unit*.4||gap(k,g,'ankle')<unit*.4))continue
     let takeoff=k,landing=k
     while(takeoff>lo&&clear(takeoff,left))takeoff--
     while(landing<hi-1&&clear(landing,right))landing++
     if(landing-takeoff-1<min||landing-takeoff>fps*1.1||
        takeoff-lo<min-1||hi-1-landing<min-1||takeoff<=(events.at(-1)?.landing??-1))continue
     if(rows.slice(takeoff+1,landing).some(r=>r.bottom<row.bottom))continue
     events.push({takeoff,landing})
     k=landing
   }
   first=end
 }
 return events
}

export function tagFlights(frames,events,poses,lift){
 for(const event of events){
   for(let k=event.takeoff;k<=event.landing;k++){
     const phase=k===event.takeoff?'takeoff':k===event.landing?'landing':'air'
     const height=phase==='air'?Math.max(0,Math.min(...[12,13,20,21].map(i=>poses[k].t[i].y))-.035-lift):0
     phases.set(frames[k],{event,phase,height})
   }
 }
}
