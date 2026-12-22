// Contact detection and two-bone IK adapted from 2T3 Mocap (MIT).
// Copyright (c) 2026 Blue Lune AI / David. See licenses/2t3-mocap.txt.
import {Vector3 as V,Quaternion as Q} from './vendor/three.module.js'
import {findFlights,tagFlights,flightPhase} from './flight.mjs'
import {tiltAngle} from './tilt.mjs'
import {ranges} from './limits.mjs'

const delta=(a,b)=>a.clone().sub(b)
const median=a=>a.sort((x,y)=>x-y)[a.length>>1]
const project=(v,n)=>v.addScaledVector(n,-v.dot(n))
const arc=(a,b)=>new Q().setFromUnitVectors(a.normalize(),b.normalize())
const tags=new WeakMap()
// Locked feet with their fade weights, including the ramps around a support.
export const plants=f=>tags.get(f)||[]
export const supports=f=>plants(f).filter(x=>x.weight===1).map(x=>x.foot)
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

// World rotations of the thigh and shin that bring the ankle to the target.
// With a toe, turn the knee to the edge of its rotation range around it.
export function solveLeg(hip,knee,ankle,target,fallback,straight=.012,toe){
 const upper=delta(knee,hip), lower=delta(ankle,knee)
 const u=upper.length(),l=lower.length(),e=delta(target,hip)
 const d=Math.min(u+l,Math.max(Math.abs(u-l)+1e-6,e.length()))
 e.normalize()
 let pole=project(upper.clone(),delta(ankle,hip).normalize())
 if(pole.length()<straight) pole=fallback.clone()
 project(pole,e)
 if(pole.length()<1e-6)pole=project(Math.abs(e.z)<.9?new V(0,0,1):new V(1,0,0),e)
 pole.normalize()
 if(toe&&project(toe,e).length()>.3){
   const angle=pole.angleTo(toe),excess=angle-ranges.knee.rotation*Math.PI/180
   if(excess>0)pole.applyAxisAngle(pole.clone().cross(toe).dot(e)<0?e.clone().negate():e,excess)
 }
 const x=(u*u-l*l+d*d)/(2*d)
 // At full extension roundoff in u²-x² otherwise creates a fictitious bend.
 const bendHeight=u+l-d<=1e-12?0:Math.sqrt(Math.max(0,u*u-x*x))
 const thigh=e.clone().multiplyScalar(x).addScaledVector(pole,bendHeight)
 const turn=arc(upper,thigh.clone())
 return {pole,thigh:turn,shin:arc(lower.applyQuaternion(turn),e.multiplyScalar(d).sub(thigh)).multiply(turn)}
}

function bend(f,p,shift,task){
 const {foot:i,target,rot}=task
 const [hip,knee,ankle]=[i-2,i-1,i].map(j=>p.h[j].clone().add(shift))
 const {pole,thigh,shin}=solveLeg(hip,knee,ankle,target,task.pole||new V(0,0,1).applyQuaternion(p.r[1]),undefined,
   task.limit&&new V(0,0,1).applyQuaternion(rot))
 task.pole=pole
 const r1=thigh.multiply(p.r[i-2]),r2=shin.multiply(p.r[i-1])
 const local=[p.r[1].clone().invert().multiply(r1),r1.invert().multiply(r2),r2.invert().multiply(rot)]
 local.forEach((q,j)=>{f.rot[i-2+j]=new Q().fromArray(f.rot[i-2+j]).slerp(q.normalize(),task.weight).normalize().toArray()})
}

export function stabilize(clip,frames,state,fk){
 const events=clip.samples&&clip.solver===4&&clip.engine?.flight===1?findFlights(clip,Math.tan(tiltAngle(state))):[]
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
     task.weight=weight;task.limit=state.limitJoints
     bend(f,p,shift,task)
   }
   tags.set(f,list.map(({task,weight})=>({foot:task.foot,weight})))
 }
 if(events.length)settle(clip,frames,state,fk,events,lift)
 if(clip.samples&&clip.solver===4&&clip.engine?.stepFloor===1)
   clearSteps(clip,frames,state,fk,lift)
}

// A moving foot can cross the floor even when the opposite ankle has a
// good lock. Correct only the offending leg, preserving ankle X/Z.
function clearSteps(clip,frames,state,fk,lift){
 const valid=(f,k)=>f.score>=.55&&clip.samples[k]?.image&&!flightPhase(f)&&!inSupport(clip,k)&&
   !state.fixes.some(c=>k>=c.a&&k<=c.b+(c.type==='plant'?4:0))
 const usable=frames.map(valid),slope=Math.tan(tiltAngle(state))*clip.aspect
 const stride=Math.max(1,Math.round(.07*clip.fps))
 const radius=Math.max(stride+1,Math.round(.38*clip.fps))
 // Only infer clearance for a moving ankle that rises relative to a
 // stationary one. Estimate the neutral height difference on both sides
 // of the step; fixed screen heights are unreliable in perspective.
 function swing(k,side){
   const ankle=i=>clip.samples[i].image[27+side]
   const other=i=>clip.samples[i].image[28-side]
   const height=i=>other(i)[1]-ankle(i)[1]+(other(i)[0]-ankle(i)[0])*slope
   const img=clip.samples[k].image
   const unit=Math.hypot((img[11][0]-img[23][0])*clip.aspect,img[11][1]-img[23][1])
   if(unit<.05||Math.min(ankle(k)[3],other(k)[3])<.4)return 0
   const ends=[]
   let rise=Infinity
   for(const dir of [-1,1]){
     let neutral=height(k)
     for(let d=1;d<=radius;d++){
       const i=k+dir*d
       if(!usable[i]||Math.min(ankle(i)[3],other(i)[3])<.4)break
       if(d===stride)ends.push(i)
       neutral=Math.min(neutral,height(i))
     }
     rise=Math.min(rise,(height(k)-neutral)/unit)
   }
   if(ends.length!==2)return 0
   const travel=fn=>Math.abs(fn(ends[0])[0]-fn(ends[1])[0])*clip.aspect/unit
   const moving=Math.max(0,Math.min(1,(travel(ankle)-travel(other)-.06)/.2))
   return .025*moving*Math.min(1,Math.max(0,(rise-.04)/.14))
 }
 // During a brief break in support, the toe may turn while the ankle
 // stays still. Restore height only within reach and between two locks.
 function supportDrop(k,foot,y){
   const side=foot===12?0:1,img=clip.samples[k].image
   const dist=(a,b)=>Math.hypot((a[0]-b[0])*clip.aspect,a[1]-b[1])
   const unit=dist(img[11],img[23]),ref=img[27+side]
   if(ref[3]<.55||!swing(k,1-side))return 0
   const limit=Math.round(.15*clip.fps)
   const edges=[],positions=[ref]
   let gap=0
   for(const dir of [-1,1]){
     let i=k
     do{
       i+=dir
       if(!usable[i]||++gap>limit+1)return 0
       const ankle=clip.samples[i].image[27+side]
       if(ankle[3]<.55)return 0
       positions.push(ankle)
     }while(!supports(frames[i]).includes(foot))
     const edge=fk(frames[i])
     edges.push([Math.abs(i-k),Math.min(edge.t[foot].y,edge.t[foot+1].y)-.035-lift,positions.at(-1)])
   }
   // Use the endpoints as the reference. A single noisy ankle sample
   // in the middle should not be mistaken for a sustained step.
   const [[a,from,start],[b,to,end]]=edges
   if(dist(start,end)>.07*unit||positions.some(x=>dist(start,x)>.15*unit))return 0
   const level=Math.max(0,(from*b+to*a)/(a+b))
   return Math.max(0,y-level)
 }
 for(let k=0;k<frames.length;k++){
   if(!usable[k])continue
   const f=frames[k],p=fk(f)
   if(p.h[3].y-p.h[1].y<.2)continue
   for(const foot of [12,20]){
     if(supports(f).includes(foot))continue
     const y=Math.min(p.t[foot].y,p.t[foot+1].y)-.035-lift
     if(y<-.12||y>.08)continue
     const drop=y>0&&!supports(f).length?supportDrop(k,foot,y):0
     const dy=drop?-drop:Math.max(0,swing(k,foot===12?0:1)-y)
     if(Math.abs(dy)<.0001)continue
     // A toe pointing down can penetrate even with a raised ankle. Undo
     // part of that pitch before asking the knee for additional flexion.
     const toe=delta(p.t[foot+1],p.h[foot]),base=delta(p.t[foot],p.h[foot])
     const axis=delta(toe,base)
     const horizontal=Math.hypot(axis.x,axis.z)
     let rot=p.r[foot],rise=0
     if(axis.y*dy<0&&horizontal>1e-5){
       const lever=drop?base.length():Math.hypot(toe.x,toe.z)
       const angle=Math.sign(dy)*Math.min(.22,Math.atan2(Math.abs(axis.y),horizontal),
         (drop?1:.65)*Math.abs(dy)/Math.max(.1,lever))
       const pitch=new Q().setFromAxisAngle(new V(-axis.z,0,axis.x).normalize(),angle)
       const low=Math.min(base.y,toe.y)
       rise=Math.min(base.applyQuaternion(pitch).y,toe.applyQuaternion(pitch).y)-low
       rot=pitch.multiply(rot)
     }
     const target=p.h[foot].clone()
     if(drop){
       // Let a raised toe settle before extending the support leg.
       // Leave the last 1.5 cm of reach to avoid snapping the knee.
       const hip=p.h[foot-2],knee=p.h[foot-1]
       const reach=hip.distanceTo(knee)+knee.distanceTo(target)-.015
       const v=delta(hip,target)
       const room=Math.sqrt(Math.max(0,reach*reach-v.x*v.x-v.z*v.z))-v.y
       target.y-=Math.max(0,Math.min(drop+rise,room))
       if(target.y===p.h[foot].y&&rise===0)continue
     }else target.y+=Math.max(0,dy-rise)
     bend(f,p,new V(),{foot,target,rot,weight:1})
   }
 }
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
