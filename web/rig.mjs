import {Vector3 as V, Quaternion as Q, Matrix4, Euler} from './vendor/three.module.js'
import {findRoll,solveRoll,tagSupport} from './roll.mjs'
import {canPlant,stabilize} from './plants.mjs'
const v=(...x)=>new V(...x), q=()=>new Q(), up=v(0,1,0), right=v(1,0,0)
export const bones=[]
function bone(name,parent,head,tail){bones.push({name,parent,head,tail})}
bone('Root',-1,[0,0,0],[0,0,.14])
bone('Hips',0,[0,.96,0],[0,1.07,0])
bone('Spine',1,[0,1.07,0],[0,1.24,0])
bone('Chest',2,[0,1.24,0],[0,1.46,0])
bone('Neck',3,[0,1.46,0],[0,1.55,0])
bone('Head',4,[0,1.55,0],[0,1.76,0])
for(const s of [1,-1]){
 let i=bones.length,p=s===1?'Left':'Right'
 bone(p+'Shoulder',3,[.045*s,1.42,0],[.19*s,1.42,0])
 bone(p+'UpperArm',i,[.19*s,1.42,0],[.48*s,1.42,0])
 bone(p+'LowerArm',i+1,[.48*s,1.42,0],[.74*s,1.42,0])
 bone(p+'Hand',i+2,[.74*s,1.42,0],[.86*s,1.42,0])
 bone(p+'UpperLeg',1,[.095*s,.96,0],[.095*s,.52,0])
 bone(p+'LowerLeg',i+4,[.095*s,.52,0],[.095*s,.085,0])
 bone(p+'Foot',i+5,[.095*s,.085,0],[.095*s,.035,.145])
 bone(p+'Toes',i+6,[.095*s,.035,.145],[.095*s,.035,.225])
}
const sub=(a,b)=>a.clone().sub(b),mix=(a,b,t=.5)=>a.clone().lerp(b,t)
const axis=bones.map(b=>sub(v(...b.tail),v(...b.head)))
function frame(x,y,old){
 if(y.length()<.01||x.length()<.01)return old||q()
 y.normalize();const z=x.cross(y)
 if(z.length()<.005)return old||q()
 z.normalize();return q().setFromRotationMatrix(new Matrix4().makeBasis(y.clone().cross(z),y,z))
}
const turn=(x,y,z)=>q().setFromEuler(new Euler(x,y,z,'XYZ'))
function toward(i,a,b,parent){
 const d=sub(b,a).applyQuaternion(parent.clone().invert())
 if(d.length()<.012)return q()
 return q().setFromUnitVectors(axis[i].clone().normalize(),d.normalize())
}
export function fk(f){
 let h=[],t=[],r=[]
 bones.forEach((b,i)=>{
 let a=b.parent,j=q().fromArray(f.rot[i])
 r[i]=a<0?j:r[a].clone().multiply(j)
 h[i]=a<0?v(...f.root):sub(v(...b.head),v(...bones[a].head)).add(i===1?v(...f.hip):v()).applyQuaternion(r[a]).add(h[a])
 t[i]=axis[i].clone().applyQuaternion(r[i]).add(h[i])
 })
 return {h,t,r}
}
export function demo(){
 const frames=[]
 for(let k=0;k<=90;k++){
 const t=k/90, hit=Math.exp(-Math.pow((t-.47)/.136,2)), w=Math.sin(t*Math.PI*2), u=1-hit
 const f={root:[.105*hit,0,0],hip:[0,-.12+.012*w-.03*hit,0],rot:bones.map(()=>q().toArray()),score:1}
 const set=(i,...a)=>f.rot[i]=turn(...a).toArray()
 set(1,0,1.1-.15*hit,0);set(2,.07+.06*hit,-.14*hit,-.04*hit);set(3,.06,-.17*hit,-.025*hit);set(4,-.11,.25+.42*hit,.025*hit)
 const pose=fk(f)
 const chain=(i,base,a,b)=>{
 const r=toward(i,v(),a,base)
 f.rot[i]=r.toArray()
 const l=toward(i+1,v(),b,base.clone().multiply(r))
 f.rot[i+1]=l.toArray()
 return base.clone().multiply(r).multiply(l)
 }
 chain(7,pose.r[3],v(.15*u+.29*hit,-.25*u+.065*hit,.05*u+.045*hit),v(.10*u+.26*hit,.235*u+.055*hit,-.065*u+.035*hit))
 chain(15,pose.r[3],v(.105,-.26,.023),v(.072+.04*hit,.24,.042))
 for(const [i,s] of [[10,1],[18,-1]]){
 const d=sub(v(.335*s,.085,-.155*s),pose.h[i]),n=d.clone().normalize()
 const pole=v(1,0,-s*.32)
 pole.addScaledVector(n,-pole.dot(n)).normalize()
 const a=(.44**2-.435**2+d.lengthSq())/(2*d.length())
 const upper=n.multiplyScalar(a).addScaledVector(pole,Math.sqrt(Math.max(0,.44**2-a*a)))
 const r=chain(i,pose.r[1],upper,sub(d,upper))
 f.rot[i+2]=r.invert().multiply(turn(-.025,s===1?1.4:.82,0)).toArray()
 }
 frames.push(f)
 }
 return {version:1,name:'Jab_01',source:'demo',fps:30,frames}
}
function median(values){const a=values.slice().sort((a,b)=>a-b);return a[Math.floor(a.length/2)]}
// Reject short breaks in a low-confidence track before interpolation.
// Raw landmarks are always retained for inspection and a fresh solve.
function filterTrack(samples,aspect,fps){
 const tracks=samples.map((s,k)=>{
   if(!s)return null
   const mid=i=>mix(v(...s.image[i].slice(0,2)),v(...s.image[i+1].slice(0,2))).multiply(v(aspect,-1,1))
   const hips=mid(23),chest=mid(11)
   return {s,k,hips,axis:sub(chest,hips).normalize()}
 }).filter(Boolean)
 const filtered=samples.slice()
 // A simultaneous implausible jump of both wrists in an inverted, low
 // confidence track often signals a limb swap. Reacquire only a few frames
 // later, after the hip axis agrees with the last reliable direction.
 for(let i=1;i<tracks.length-1;i++){
   const a=tracks[i-1],b=tracks[i]
   if(!filtered[a.k]||b.k!==a.k+1||a.axis.y>-.5||b.s.score>=.7)continue
   const distance=j=>xy(b.s,j).distanceTo(xy(a.s,j))
   function xy(s,j){return v(s.image[j][0]*aspect,-s.image[j][1],0)}
   const trunk=xy(a.s,11).distanceTo(xy(a.s,23))
   if(trunk<.06 || Math.min(distance(15),distance(16))<trunk*1.25)continue
   const facing=s=>s.world[23][2]-s.world[24][2]
   const start=facing(a.s)
   if(Math.abs(start)<.1)continue
   for(let j=i+1;j<tracks.length && tracks[j].k-a.k<=fps*.2;j++){
     const end=tracks[j]
     if(start*facing(end.s)>.015 && end.axis.y>-.4){
       // Keep genuine fast reaches when torso tracking remains consistent.
       const suspect=tracks.slice(i,j)
       if(!suspect.some(t=>start*facing(t.s)<.005)||suspect.some(t=>t.s.score>=.7))break
       for(let n=i;n<j;n++)filtered[tracks[n].k]=null
       break
     }
   }
 }
 for(let i=1;i<tracks.length;i++){
   const a=tracks[i-1],b=tracks[i],c=tracks[i+1]
   const gap=(b.k-a.k)/fps
   // A track that leaves at one edge can reappear on a different object.
   if(gap<.35 && Math.abs(a.hips.x-b.hips.x)>.65*aspect && b.s.score<.7){
     filtered[b.k]=null
   }else if(c && (c.k-a.k)/fps<.2 && a.axis.dot(c.axis)>.1 &&
     a.axis.dot(b.axis)<-.45 && b.axis.dot(c.axis)<-.45 && b.s.score<.7){
     filtered[b.k]=null
   }
 }
 return filtered.some(Boolean)?filtered:samples
}

export function solve(samples,aspect,fps,name,solver=3,evidence){
 const observations=solver>=2?filterTrack(samples,aspect,fps):samples
 const out=[], good=observations.filter(Boolean)
 if(!good.length)throw Error('Человек не найден. Проверьте, что он целиком в кадре.')
 // Scale from image-space torso length. Perspective and camera travel are unknown.
 const xy=(s,i)=>v(s.image[i][0]*aspect,-s.image[i][1],0)
 const center=(s,i)=>mix(xy(s,i),xy(s,i+1))
 const origin=center(good[0],23)
 const scale=.46/Math.max(.055,median(good.map(s=>center(s,11).distanceTo(center(s,23)))))
 const prev={}
 for(const s of observations){
 if(!s){out.push(null);continue}
 const a=s.world.map(([x,y,z])=>v(x,-y,-z)),pel=mix(a[23],a[24]),ch=mix(a[11],a[12]),ears=mix(a[7],a[8])
 const torso=sub(ch,pel),axisY=torso.clone().normalize()
 // Preserve the upright prior during ordinary steps. Release it progressively
 // during inversion, otherwise hips never turn beyond the horizontal.
 const t=solver>=2?Math.max(0,Math.min(1,(.65-axisY.y)/1.2)):0
 const inversion=t*t*(3-2*t)
 const base=frame(sub(a[23],a[24]),mix(up,axisY,.4+.6*inversion),prev.base)
 const upper=frame(sub(a[11],a[12]),torso,prev.upper)
 prev.base=base;prev.upper=upper
 let r=bones.map(()=>q())
 r[1]=base;r[2]=q().slerp(base.clone().invert().multiply(upper),.45)
 r[3]=base.clone().multiply(r[2]).invert().multiply(upper)
 const head=frame(sub(a[7],a[8]),sub(ears,ch),upper)
 r[4]=q().slerp(upper.clone().invert().multiply(head),.45)
 r[5]=upper.clone().multiply(r[4]).invert().multiply(head)
 for(let side=0;side<2;side++){
 const i=7+8*side, k=side, j=i+3
 r[i]=toward(i,a[11+k],a[13+k],upper)
 r[i+1]=toward(i+1,a[13+k],a[15+k],upper.clone().multiply(r[i]))
 r[j]=toward(j,a[23+k],a[25+k],base)
 r[j+1]=toward(j+1,a[25+k],a[27+k],base.clone().multiply(r[j]))
 const footDir=sub(a[31+k],a[29+k])
 const footFrame=frame(up.clone().cross(footDir),up.clone(),base)
 const footRot=footFrame.clone().multiply(turn(-Math.atan2(footDir.y,Math.hypot(footDir.x,footDir.z))-.18,0,0))
 r[j+2]=base.clone().multiply(r[j]).multiply(r[j+1]).invert().multiply(footRot)
 // A foot in the air has no measured contact normal. Follow the shin during a roll.
 if(inversion)r[j+2].slerp(q(),inversion)
 }
 const delta=sub(center(s,23),origin).multiplyScalar(scale)
 out.push({rot:r.map(b=>b.toArray()),root:[delta.x,0,0],hip:[0,delta.y,0],score:s.score})
 }
 // Initial support height. The take must begin with both feet on the ground.
 const floor=median(out.filter(Boolean).slice(0,Math.max(1,Math.round(.25*fps))).map(f=>Math.min(...[12,13,20,21].map(i=>fk(f).t[i].y-.035))))
 let last=-1
 for(let k=0;k<out.length;k++)if(out[k]){
 out[k].hip[1]-=floor
 for(let j=last+1;j<k;j++){const z=last<0?out[k]:blend(out[last],out[k],(j-last)/(k-last));out[j]={...z,score:0}}
 last=k
 }
 for(let k=last+1;k<out.length;k++)out[k]={...out[last],score:0}
 const rejected=observations.flatMap((s,k)=>!s&&samples[k]?[k]:[])
 const clip={version:1,name,source:'video',fps,frames:out,samples,aspect,solver,rejected}
 if(solver===3){
   const roll=findRoll(samples,aspect,fps,rejected)
   if(roll){
     const data=typeof evidence==='function'?evidence(roll):evidence
     const built=solveRoll(clip,bones,fk,roll,data?.contour)
     if(built){
       const {a,b}=roll
       clip.analysis=roll
       if(data)clip.evidence=data
       // Preserve the trajectory of an existing take at both joins.
       const start=out[a].root[0]-built[a].root[0]
       const end=built[b].root[0]+start-out[b].root[0]
       for(let k=b+1;k<out.length;k++)out[k]={...out[k],root:[out[k].root[0]+end,0,0]}
       const holdLeft=a<fps*.35&&out.slice(0,a).every(f=>f.score<.65)
       const holdRight=out.length-1-b<fps*.4&&out.slice(b+1).every(f=>f.score<.65)
       const fade=Math.max(1,fps*.14)
       for(let k=a;k<=b;k++){
         built[k].root[0]+=start
         const w=Math.min(1,holdLeft?1:(k-a)/fade,holdRight?1:(b-k)/fade)
         const source=k>b-fade?{...out[k],root:[out[k].root[0]+end,0,0]}:out[k]
         out[k]=blend(source,built[k],w)
       }
       for(let k=0;k<out.length;k++){
         if(!(holdLeft&&k<a||holdRight&&k>b))continue
         if(out[k].score)rejected.push(k)
         out[k]={...out[k<a?a:b],score:0}
       }
       rejected.sort((a,b)=>a-b)
     }
   }
 }
 return clip
}
function blend(a,b,t){return {root:mix(v(...a.root),v(...b.root),t).toArray(),hip:mix(v(...a.hip),v(...b.hip),t).toArray(),score:a.score,rot:a.rot.map((r,i)=>q().fromArray(r).slerp(q().fromArray(b.rot[i]),t).toArray())}}
// Explicit operator-supplied pose keys are an optional, reversible layer.
function guidedFrames(frames,keys){
 if(!Array.isArray(keys)||keys.length<2||keys.length>frames.length)throw Error('Ошибка опорных поз')
 const raw=frames.slice()
 for(let n=0;n<keys.length;n++){
   const b=keys[n],a=keys[n-1]
   const vector=(v,k)=>Array.isArray(v)&&v.length===k&&v.every(Number.isFinite)
   if(!Number.isInteger(b.k)||b.k<0||b.k>=frames.length||(a&&a.k>=b.k)||
      !vector(b.root,3)||!vector(b.hip,3)||!Array.isArray(b.rot)||b.rot.length!==bones.length||
      !b.rot.every(r=>vector(r,4)&&Math.abs(Math.hypot(...r)-1)<.0001))throw Error('Ошибка опорной позы')
   if(!a)continue
   for(let k=a.k;k<=b.k;k++)raw[k]={...blend(a,b,(k-a.k)/(b.k-a.k)),score:frames[k].score}
 }
 return raw
}
// Reduce the smoothing window per channel during fast motion. Measure the
// excursion on either side separately so peaks survive direction changes.
const endpoint=[23,24,11,12,7,8,11,13,15,19,25,27,31,31,12,14,16,20,26,28,32,32]
function adaptiveBlend(x,center,other,w,fps,step,image){
 if(!center.score||!other.score)return blend(x,other,w)
 const gain=(speed,limit)=>w/(1+(speed*fps/(step*limit))**4)
 const pos=key=>{
   const a=v(...center[key]),b=v(...other[key])
   return mix(v(...x[key]),b,gain(a.distanceTo(b),.8)).toArray()
 }
 const rot=x.rot.map((r,j)=>{
   const b=q().fromArray(other.rot[j])
   const visible=(image?.[endpoint[j]]?.[3]??1)>=.55
   const weight=visible?gain(q().fromArray(center.rot[j]).angleTo(b),3):w
   return q().fromArray(r).slerp(b,weight).toArray()
 })
 return {root:pos('root'),hip:pos('hip'),rot,score:x.score}
}
export function edit(clip,state){
 const {smooth,stationary,lift,fixes}=state
 const raw=state.poseKeys&&state.guided!==false?guidedFrames(clip.frames,state.poseKeys):clip.frames
 const keys=state.guided!==false&&state.poseKeys
 const first=keys&&keys[0].k,last=keys&&keys.at(-1).k
 const result=raw.map((f,i)=>{
 let x=blend(f,f,0),weight=1
 for(let k=1;k<=smooth;k++)for(const n of [i-k,i+k])if(raw[n]){
 if(keys && (i>=first && i<=last)!==(n>=first && n<=last))continue
 const w=Math.exp(-2*k*k/((smooth+.2)**2));weight+=w
 x=state.adaptive?adaptiveBlend(x,f,raw[n],w/weight,clip.fps,k,clip.samples?.[i]?.image):blend(x,raw[n],w/weight)
 }
 x.hip[1]+=lift/100
 for(const c of fixes.filter(c=>c.type==='joint'&&c.a<=i&&c.b>=i)){
 const ramp=Math.min(3,Math.ceil((c.b-c.a+1)/2))
 const fade=Math.min(1,c.a===0?1:(i-c.a+1)/ramp,c.b===raw.length-1?1:(c.b-i+1)/ramp)
 x.rot[c.bone]=q().fromArray(x.rot[c.bone]).multiply(turn(...c.deg.map(t=>t*fade*Math.PI/180))).toArray()
 }
 return x
 })
 for(const c of fixes.filter(c=>c.type==='plant')){
 const anchor=fk(result[c.a]).h[c.bone]
 let correction=v()
 for(let i=c.a+1;i<=Math.min(result.length-1,c.b+4);i++){
 if(i<=c.b)correction=sub(anchor,fk(result[i]).h[c.bone])
 const d=correction.clone().multiplyScalar(i<=c.b?1:1-(i-c.b)/5)
 result[i].root[0]+=d.x;result[i].root[2]+=d.z;result[i].hip[1]+=d.y
 }
 }
 const start=result[state.a].root
 const frames=result.map(x=>({...x,root:stationary?[0,0,0]:sub(v(...x.root),v(...start)).toArray()}))
 if(state.autoPlant&&canPlant(clip,state))stabilize(clip,frames,state,fk)
 if(clip.analysis&&!keys&&!stationary&&!fixes.length)tagSupport(frames,clip.analysis)
 return frames
}
