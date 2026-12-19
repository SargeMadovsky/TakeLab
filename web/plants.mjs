// Contact detection and two-bone IK adapted from 2T3 Mocap (MIT).
// Copyright (c) 2026 Blue Lune AI / David. See licenses/2t3-mocap.txt.
import {Vector3 as V,Quaternion as Q} from './vendor/three.module.js'
import {findFlights,tagFlights,flightPhase} from './flight.mjs'

const delta=(a,b)=>a.clone().sub(b)
const median=a=>a.sort((x,y)=>x-y)[a.length>>1]
const project=(v,n)=>v.addScaledVector(n,-v.dot(n))
const arc=(a,b)=>new Q().setFromUnitVectors(a.normalize(),b.normalize())
const tags=new WeakMap()
export const supports=f=>tags.get(f)||[]
export const inSupport=(clip,k)=>!!clip.analysis&&k>=clip.analysis.a&&k<=clip.analysis.b
// Earlier projects applied the floor to the entire take. For new captures
// keep normal processing outside the detected support, including jumps.
export function fullSupport(clip){
 if(!clip.analysis)return false
 return clip.solver!==4||!clip.frames.some((f,k)=>f.score>0&&!inSupport(clip,k))
}
export const canPlant=(clip,s)=>!fullSupport(clip)&&!s.stationary&&!(s.poseKeys&&s.guided!==false)

// Use measured image speed when available. The FK height gate also rejects
// a stationary raised foot, e.g. at the apex of a kick.
function segments(clip,frames,poses,foot,fixes,lift){
 const side=foot===12?0:1, fps=clip.fps
 const point=frames.map((f,k)=>{
   if(f.score<.55||inSupport(clip,k)||flightPhase(f))return null
   const p=poses[k], ankle=p.h[foot]
   // On toe support the ankle can be high while the toe is on the floor.
   const sole=Math.min(p.t[foot].y,p.t[foot+1].y)-.035
   if(p.h[3].y<=p.h[1].y||ankle.y-lift>.26||Math.abs(sole-lift)>.095)return null
   if(clip.twoT3?.contacts && !clip.twoT3.contacts[side][k])return null
   if(!clip.samples)return ankle
   const image=clip.samples[k]?.image, a=image?.[27+side], b=image?.[31+side]
   if(!a||!b||Math.min(a[3],b[3])<.55)return null
   return new V((a[0]+b[0])*.5*clip.aspect,(a[1]+b[1])*.5,0)
 })
 for(const c of fixes){
   if(c.type==='plant'||c.bone===1||c.bone>=foot-2&&c.bone<=foot+1)
     point.fill(null,c.a,c.b+1+(c.type==='plant'?4:0))
 }
 const n=point.length, speed=point.map((x,k)=>{
   if(!x)return Infinity
   const a=point[Math.max(0,k-1)],b=point[Math.min(n-1,k+1)]
   if(!a||!b)return Infinity
   // Express speeds as body heights per second.
   let height=1.76
   if(clip.samples){
     const img=clip.samples[k].image, h=img[23],s=img[11]
     if(!h||!s)return Infinity
     height=Math.max(.15,3.8*Math.hypot((s[0]-h[0])*clip.aspect,s[1]-h[1]))
   }
   return a.distanceTo(b)*fps/(height*(k===0||k===n-1?1:2))
 })
 const sorted=speed.filter(Number.isFinite).sort((a,b)=>a-b)
 const limit=Math.min(.21,Math.max(.08,2.5*(sorted[Math.floor(sorted.length*.2)]||0)))
 const mask=new Uint8Array(n)
 for(const dir of [1,-1]){
   let on=false
   for(let i=0;i<n;i++){
     const k=dir===1?i:n-1-i
     on=speed[k]<limit*(on?1.6:1)
     if(on)mask[k]=1
   }
 }
 const out=[]
 for(let a=0;a<n;){
   if(!mask[a]){a++;continue}
   let end=a+1
   while(end<n&&mask[end])end++
   if(end-a>=Math.max(3,Math.ceil(fps*.1))){
     const group=poses.slice(a,end)
     const target=new V(...['x','y','z'].map(axis=>median(group.map(p=>p.h[foot][axis]))))
     // Hold a representative orientation, put the lower toe point on the plane.
     const pose=poses[(a+end)>>1],rot=pose.r[foot]
     const drop=pose.h[foot].y-Math.min(pose.t[foot].y,pose.t[foot+1].y)
     target.y=lift+Math.max(.065,.035+drop)
     if(group.every(p=>p.h[foot].distanceTo(target)<.16))
       out.push({a,b:end-1,foot,target,rot})
   }
   a=end
 }
 return out
}

function bend(f,p,shift,task){
 const {foot:i,target,rot}=task
 const hip=p.h[i-2].clone().add(shift),knee=p.h[i-1].clone().add(shift),ankle=p.h[i].clone().add(shift)
 const upper=delta(knee,hip), lower=delta(ankle,knee)
 const u=upper.length(),l=lower.length(),e=delta(target,hip)
 const d=Math.min(u+l,Math.max(Math.abs(u-l)+1e-6,e.length()))
 e.normalize()
 let pole=project(upper.clone(),delta(ankle,hip).normalize())
 if(pole.length()<.012) pole=task.pole?.clone()||new V(0,0,1).applyQuaternion(p.r[1])
 project(pole,e)
 if(pole.length()<1e-6)pole=project(Math.abs(e.z)<.9?new V(0,0,1):new V(1,0,0),e)
 task.pole=pole.normalize()
 const x=(u*u-l*l+d*d)/(2*d)
 // At full extension roundoff in u²-x² otherwise creates a fictitious bend.
 const bendHeight=u+l-d<=1e-12?0:Math.sqrt(Math.max(0,u*u-x*x))
 const thigh=e.clone().multiplyScalar(x).addScaledVector(pole,bendHeight)
 const turn=arc(upper,thigh.clone())
 const r1=turn.clone().multiply(p.r[i-2])
 const r2=arc(lower.applyQuaternion(turn),e.multiplyScalar(d).sub(thigh)).multiply(turn).multiply(p.r[i-1])
 const local=[p.r[1].clone().invert().multiply(r1),r1.invert().multiply(r2),r2.invert().multiply(rot)]
 local.forEach((q,j)=>{f.rot[i-2+j]=new Q().fromArray(f.rot[i-2+j]).slerp(q.normalize(),task.weight).normalize().toArray()})
}

export function stabilize(clip,frames,state,fk){
 const events=clip.samples&&clip.solver===4&&clip.engine?.flight===1?findFlights(clip):[]
 const poses=frames.map(fk),lift=state.lift/100
 tagFlights(frames,events,poses,lift)
 const tasks=[12,20].flatMap(i=>segments(clip,frames,poses,i,state.fixes,lift))
 const ramp=Math.max(1,Math.round(clip.fps*.08))
 const active=frames.map(()=>[])
 for(const t of tasks){
   for(let k=Math.max(0,t.a-ramp);k<=Math.min(frames.length-1,t.b+ramp);k++){
     const gap=Math.max(t.a-k,k-t.b,0)
     if(gap&&(flightPhase(frames[k])||inSupport(clip,k)||frames[k].score<.55||poses[k].h[t.foot].distanceTo(t.target)>.16||
       state.fixes.some(c=>c.a<=k&&k<=c.b+4)))continue
     const weight=1-gap/(ramp+1)
     const list=active[k],idx=list.findIndex(x=>x.task.foot===t.foot)
     if(idx<0)list.push({task:t,weight})
     else if(list[idx].weight<weight)list[idx]={task:t,weight}
   }
 }
 for(const [k,list] of active.entries()){
   if(!list.length)continue
   const f=frames[k],p=poses[k],shift=new V()
   // Move the pelvis only as far as needed to make both goals reachable.
   for(let iter=0;iter<4;iter++){
     const correction=new V()
     let count=0
     for(const {task:{foot:i,target}} of list){
       const reach=p.h[i-2].distanceTo(p.h[i-1])+p.h[i-1].distanceTo(p.h[i])
       const v=delta(target,p.h[i-2]).sub(shift),d=v.length()
       if(d>reach){correction.addScaledVector(v,(d-reach)/d);count++}
     }
     if(!count)break
     shift.addScaledVector(correction,1/count).clampLength(0,.08)
   }
   shift.multiplyScalar(Math.max(...list.map(x=>x.weight)))
   f.hip=new V(...f.hip).add(shift.clone().applyQuaternion(p.r[0].clone().invert())).toArray()
   for(const {task,weight} of list){
     task.weight=weight
     bend(f,p,shift,task)
   }
   tags.set(f,list.filter(x=>x.weight===1).map(x=>x.task.foot))
 }
 if(events.length)settle(clip,frames,state,fk,events,lift)
}

// Resolve penetration one leg at a time, retaining the crouch and the
// ankle orientation. A locked foot and operator edits take priority.
function settle(clip,frames,state,fk,events,lift){
 const radius=Math.round(.6*clip.fps)
 const floor=(p,i)=>Math.min(p.t[i].y,p.t[i+1].y)-.035-lift
 for(const {takeoff,landing} of events){
   for(const [start,dir] of [[takeoff,-1],[landing,1]]){
     for(let d=0;d<=radius;d++){
       const k=start+dir*d,f=frames[k]
       if(!f?.score||inSupport(clip,k)||(d&&flightPhase(f)))break
       if(state.fixes.some(c=>k>=c.a&&k<=c.b+(c.type==='plant'?4:0)))continue
       const p=fk(f),low=Math.min(floor(p,12),floor(p,20))
       // Near full extension a small change of ankle height can swing the
       // knee by tens of degrees. Transfer the last part of push-off to
       // the pelvis if neither foot is locked.
       const share=dir<0&&!supports(f).length?Math.max(0,1-d/(.12*clip.fps)):0
       const contact=Math.min(1,Math.max(0,.06*clip.fps-d+1))
       const shift=low<0&&low>-.2?-low*share:low>0&&low<.15&&!supports(f).length?-low*contact:0
       f.hip[1]+=shift
       for(const foot of [12,20]){
         const dy=-floor(p,foot)-shift
         if(dy<.0001||dy>.2||supports(f).includes(foot))continue
         const target=p.h[foot].clone()
         target.y+=dy
         const weight=Math.min(1,(radius-d)/(.12*clip.fps))
         bend(f,p,new V(),{foot,target,rot:p.r[foot],weight})
       }
     }
   }
 }
}
