import {Vector3 as V, Quaternion as Q, Matrix4, Euler} from './vendor/three.module.js'
import {assistedFrames} from './assistant.mjs'
import {limbObservations,stabilizeRotations} from './rtm-limbs.mjs'
import {findRoll,solveRoll,tagSupport} from './roll.mjs'
import {canPlant,inSupport,stabilize} from './plants.mjs'
import {levelFloor} from './tilt.mjs'
import {limitJoints,limitKnees} from './limits.mjs'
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
// RTMW3D-X may fit a whole body to a sliver of the person at the edge,
// including on a full-frame fallback with no person box. Require evidence
// on the torso itself: a clipped hand or foot is not a lost pose.
export function croppedTorso(sample,aspect){
 const {image,det,score}=sample
 const core=[11,12,23,24].map(i=>image[i])
 const offset=axis=>(core[0][axis]+core[1][axis]-core[2][axis]-core[3][axis])*.5
 const span=Math.hypot(offset(0)*aspect,offset(1))
 for(const axis of [0,1]){
   const size=axis?1:aspect
   // Limit the band both by image size and projected trunk length.
   const band=Math.min(.05,.2*span/size)
   const margin=Math.min(.08,.35*span/size)
   for(const end of [0,1]){
     const distance=p=>end?1-p[axis]:p[axis]
     const near=core.map(distance)
     if(near.filter(d=>d<0).length>=2)return true
     if(near.every(d=>d<=band)&&core.some(p=>p[3]<.65))return true
     // Widen the search only if both the box and the pose are weak.
     if(!(det<.5&&score<.55))continue
     const pair=[0,2].some(i=>Math.max(near[i],near[i+1])<=margin)
     const clipped=[0,7,8,13,14,25,26].some(i=>distance(image[i])<0)
     if(pair||(Math.min(...near)<=margin&&clipped))return true
   }
 }
 return false
}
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

// Reconcile the world landmark direction with its visible projection.
// Rotate only in the camera plane, preserving segment length and depth.
// Foreshortened, hidden and contradictory observations receive little weight.
function projectedLimb(a,b,from,to,aspect){
 const visibility=Math.min(from[3],to[3])
 if(!(visibility>.65))return b
 const dir=sub(b,a),x=(to[0]-from[0])*aspect,y=from[1]-to[1]
 const angle=Math.atan2(dir.x*y-dir.y*x,dir.x*x+dir.y*y)
 if(Math.abs(angle)<1e-6||Math.abs(angle)>=Math.PI/2)return b
 const weight=Math.min(1,(Math.PI/2-Math.abs(angle))/(Math.PI/6),(visibility-.65)/.2,Math.hypot(x,y)/.07,
   Math.hypot(dir.x,dir.y)/.15)
 const correction=.8*weight*angle/(1+(angle/.65)**4)
 return dir.applyAxisAngle(v(0,0,1),correction).add(a)
}

// Repair only a short excursion bracketed by reliable measurements of
// the same joint. A hidden wrist must not discard a visible kick.
function repairLimbs(frames,observations,fps){
 const window=Math.max(1,Math.round(.13*fps))
 for(const [bone,from,to] of [[7,11,13],[8,13,15],[15,12,14],[16,14,16],
                              [10,23,25],[11,25,27],[12,29,31],[18,24,26],[19,26,28],[20,30,32]]){
   let last=-1
   for(let k=0;k<frames.length;k++){
     const img=observations[k]?.image
     if(!img||Math.min(img[from][3],img[to][3])<.55)continue
     const start=last
     last=k
     if(start<0||k-start<2||k-start>window+1)continue
     const a=q().fromArray(frames[start].rot[bone]),b=q().fromArray(frames[k].rot[bone])
     if(a.angleTo(b)>Math.PI/3)continue
     for(let j=start+1;j<k;j++){
       const f=frames[j]
       if(!f)continue
       const estimate=a.clone().slerp(b,(j-start)/(k-start))
       if(estimate.angleTo(q().fromArray(f.rot[bone]))>Math.PI/4)f.rot[bone]=estimate.toArray()
     }
   }
 }
}

export function solve(samples,aspect,fps,name,solver=4,evidence,flow,engine){
 const edges=solver===4&&engine?.id==='rtmw3d-x'&&engine.edgeFilter!==undefined
 if(edges&&engine.edgeFilter!==1)throw Error('Неподдерживаемая версия фильтра границ RTMW3D-X')
 // Keep the original array for inspection and deterministic replay.
 const usable=edges?samples.map(s=>(s&&croppedTorso(s,aspect))?null:s):samples
 if(edges&&samples.some(Boolean)&&!usable.some(Boolean))
   throw Error('Тело обрезано у границы кадра. Выберите участок, где человек виден целиком.')
 const observations=solver>=2?filterTrack(usable,aspect,fps):samples
 const stabilizeLimbs=solver===4&&engine?.id==='rtmw3d-x'&&engine.limbStabilization!==undefined
 if(stabilizeLimbs&&engine.limbStabilization!==1)throw Error('Неподдерживаемая версия стабилизации RTMW3D-X')
 if(stabilizeLimbs&&(!Number.isFinite(fps)||fps<=0))throw Error('Неверная частота кадров')
 const out=[], good=observations.filter(Boolean)
 if(!good.length)throw Error('Человек не найден. Проверьте, что он целиком в кадре.')
 // Scale from image-space torso length. Perspective and camera travel are unknown.
 const xy=(s,i)=>v(s.image[i][0]*aspect,-s.image[i][1],0)
 const center=(s,i)=>mix(xy(s,i),xy(s,i+1))
 const origin=center(good[0],23)
 const scale=.46/Math.max(.055,median(good.map(s=>center(s,11).distanceTo(center(s,23)))))
 const prev={}
 for(const s of stabilizeLimbs?limbObservations(observations,fps):observations){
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
 const limb=(i,start,end,parent)=>toward(i,a[start],solver===4?
   projectedLimb(a[start],a[end],s.image[start],s.image[end],aspect):a[end],parent)
 for(let side=0;side<2;side++){
 const i=7+8*side, k=side, j=i+3
 r[i]=limb(i,11+k,13+k,upper)
 r[i+1]=limb(i+1,13+k,15+k,upper.clone().multiply(r[i]))
 r[j]=limb(j,23+k,25+k,base)
 r[j+1]=limb(j+1,25+k,27+k,base.clone().multiply(r[j]))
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
 if(solver===4)repairLimbs(out,observations,fps)
 if(stabilizeLimbs)stabilizeRotations(out,fps)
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
 if(engine)clip.engine=engine
 if(solver===3||solver===4){
   const roll=findRoll(samples,aspect,fps,rejected,solver===4)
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
 return flow?applyFlow(clip,flow):clip
}
// Optional replayable correction layer on a freshly solved clip. Copy only
// touched rotations. Interpolated/held poses may share arrays with anchors.
export function applyFlow(clip,flow){
 if(clip.solver!==4||clip.flow||flow.version!==1||!Array.isArray(flow.spans)||!Array.isArray(flow.turns))
   throw Error('Неподдерживаемая версия оптического потока')
 const frames=clip.frames.slice()
 const valid=k=>Number.isInteger(k)&&frames[k]?.score>0&&!inSupport(clip,k)
 const put=(k,j,r)=>{
   if(frames[k]===clip.frames[k])frames[k]={...frames[k],rot:frames[k].rot.slice()}
   frames[k].rot[j]=r.normalize().toArray()
 }
 for(const {a,b,bone} of flow.spans){
   if(![7,15].includes(bone)||!valid(a)||!valid(b)||b<=a+1||b-a>Math.ceil(.18*clip.fps))
     throw Error('Неверный интервал оптического потока')
   for(let k=a+1;k<b;k++){
     if(!valid(k))throw Error('Нет позы для поправки оптического потока')
     for(const j of [bone,bone+1])put(k,j,q().fromArray(clip.frames[a].rot[j])
       .slerp(q().fromArray(clip.frames[b].rot[j]),(k-a)/(b-a)))
   }
 }
 for(const {k,bone,delta} of flow.turns){
   if(!valid(k)||![7,8,10,11,15,16,18,19].includes(bone)||!Number.isFinite(delta)||Math.abs(delta)>.26)
     throw Error('Неверный поворот оптического потока')
   const {r}=fk(frames[k])
   const world=turn(0,0,delta).multiply(r[bone])
   put(k,bone,r[bones[bone].parent].clone().invert().multiply(world))
   // Keep the next segment's absolute orientation, including the foot.
   if(bone!==8&&bone!==16)put(k,bone+1,world.clone().invert().multiply(r[bone+1]))
 }
 return {...clip,frames,flow}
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
function adaptiveBlend(x,center,other,w,fps,step,image,neighbor){
 if(!center.score||!other.score)return blend(x,other,w)
 const gain=(speed,limit)=>w/(1+(speed*fps/(step*limit))**4)
 const pos=key=>{
   const a=v(...center[key]),b=v(...other[key])
   return mix(v(...x[key]),b,gain(a.distanceTo(b),.8)).toArray()
 }
 const rot=x.rot.map((r,j)=>{
   const b=q().fromArray(other.rot[j])
   // A fast channel should bypass smoothing only when both observations
   // support it. Marginal confidence often means a depth estimate changed.
   const visibility=image?.[endpoint[j]]?.[3]??1
   const confidence=Math.min(visibility,neighbor?.[endpoint[j]]?.[3]??visibility)
   const trust=neighbor?Math.max(0,Math.min(1,(confidence-.65)/.25)):Number(visibility>=.55)
   const fast=gain(q().fromArray(center.rot[j]).angleTo(b),3)
   const weight=trust===1?fast:w+trust*(fast-w)
   return q().fromArray(r).slerp(b,weight).toArray()
 })
 return {root:pos('root'),hip:pos('hip'),rot,score:x.score}
}
export function edit(clip,state){
 const {smooth,stationary,lift,fixes}=state
 const source=levelFloor(clip,state.assisted?assistedFrames(clip,clip.assistant):clip.frames,state,fk)
 const raw=state.poseKeys&&state.guided!==false?guidedFrames(source,state.poseKeys):source
 const keys=state.guided!==false&&state.poseKeys
 const first=keys&&keys[0].k,last=keys&&keys.at(-1).k
 const smoothed=raw.map((f,i)=>{
 let x=blend(f,f,0),weight=1
 for(let k=1;k<=smooth;k++)for(const n of [i-k,i+k])if(raw[n]){
 if(keys && (i>=first && i<=last)!==(n>=first && n<=last))continue
 const w=Math.exp(-2*k*k/((smooth+.2)**2));weight+=w
 const adaptive=state.adaptive&&!(clip.solver===4&&inSupport(clip,i))
 x=adaptive?adaptiveBlend(x,f,raw[n],w/weight,clip.fps,k,clip.samples?.[i]?.image,
   clip.solver===4?clip.samples?.[n]?.image:null):blend(x,raw[n],w/weight)
 }
 return x
 })
 if(state.limitJoints||state.limitKnees)(state.limitJoints?limitJoints:limitKnees)(clip,smoothed,fk,k=>keys&&k>=first&&k<=last)
 const result=smoothed.map((x,i)=>{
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
