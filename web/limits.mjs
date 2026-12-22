// Limits of human joints. Monocular depth can produce poses that no body can
// take. Correct them so that the points seen in the video move the least.
import {Vector3 as V,Quaternion as Q} from './vendor/three.module.js'
import {inSupport} from './plants.mjs'

const down=new V(0,-1,0),forward=new V(0,0,1),rad=Math.PI/180
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x))
const arc=(a,b)=>new Q().setFromUnitVectors(a,b)
// Degrees: the widest range measured in healthy adults, not the average.
// Hip: Svenningsen 1989, adduction Roaas 1982, abduction NASA-STD-3000.
// Knee flexion and dorsiflexion: Roaas 1982. Knee rotation: the total range of
// Osternig 1980 is allowed each way, as the foot adds to it and the neutral
// position is unknown.
// Plantar flexion, elbow and neck: NASA-STD-3000. See licenses/SOURCES.txt.
export const ranges={
 hip:{flexion:155,extension:35,abduction:56,adduction:45,internal:71,external:56},
 knee:{flexion:160,rotation:59},
 ankle:{dorsal:40,plantar:91},
 elbow:{flexion:166},
 neck:{flexion:84,extension:103,side:77,rotation:109}
}
const direction=(p,i)=>p.t[i].clone().sub(p.h[i]).normalize()

// Angle of the bend plane about the thigh: 0 is a natural bend, ±π straight
// back. The bend itself is the angle between the thigh and the shin.
export function kneeAngle(p,thigh){
 const inverse=p.r[1].clone().invert()
 const upper=direction(p,thigh).applyQuaternion(inverse)
 const lower=direction(p,thigh+1).applyQuaternion(inverse)
   .applyQuaternion(new Q().setFromUnitVectors(down,upper).invert())
 return {angle:Math.atan2(lower.x,-lower.z),bend:lower.angleTo(down)}
}

// Average corrections over neighbouring frames, weighted by reliability.
function average(turns,k,fps){
 const sigma=Math.max(1,.05*fps),radius=Math.ceil(2.5*sigma)
 let sum=0,turn=0
 for(let n=Math.max(0,k-radius);n<=Math.min(turns.length-1,k+radius);n++){
   const w=turns[n].weight*Math.exp(-.5*((n-k)/sigma)**2)
   sum+=w;turn+=w*turns[n].turn
 }
 return sum<1e-6?0:turn/sum
}

// Swivel a knee about the line from the hip to the ankle until its bend plane
// is within the given range. The hip, the ankle and the sole keep their places.
// Modify local rotations in place. Frames rejected by the callback, such as
// operator poses, are neither changed nor used. A strict limit also holds for
// deep bends and leaves only errors of the whole pelvis, above 30–60°.
export function limitKnees(clip,frames,fk,skip=()=>false,inward=90,outward=90,strict=false){
 const poses=frames.map(fk)
 const knees=poses.map(p=>[10,18].map(i=>kneeAngle(p,i)))
 // Two knees bent backwards mean a pelvis facing the wrong way, as does a
 // deep bend. Neither can be repaired by moving a knee.
 const usable=knees.map((pair,k)=>frames[k].score>0&&!inSupport(clip,k)&&!skip(k)&&
   poses[k].h[3].y>poses[k].h[1].y&&!pair.every(({angle,bend})=>Math.abs(angle)>Math.PI/2&&bend>8*rad))
 for(const [side,thigh] of [10,18].entries()){
   // A positive angle turns the left knee inwards and the right one outwards.
   const [low,high]=(side?[-inward,outward]:[-outward,inward]).map(x=>x*rad)
   let last=0
   const turns=knees.map((pair,k)=>{
     let {angle,bend}=pair[side]
     // Return on the same side after the bend plane crosses straight back.
     if(Math.abs(last)>Math.PI/2&&Math.abs(angle-last)>Math.PI&&Math.abs(angle)>Math.PI/2)angle+=2*Math.PI*Math.sign(last)
     last=angle
     const turn=clamp(angle,low,high)-angle
     const share=strict?clamp(2-Math.abs(turn)/rad/30,0,1):Math.min(1,Math.max(0,(60*rad-bend)/(25*rad)))
     return {angle,share,turn,
       weight:usable[k]?share*Math.sin(bend)**2:0}
   })
   if(!turns.some(t=>t.turn&&t.weight))continue
   for(const [k,f] of frames.entries()){
     if(!usable[k])continue
     // Neighbours must not push this knee past its own limit.
     const {angle,share}=turns[k],most=strict?0:Math.abs(angle)
     const turn=share*clamp(average(turns,k,clip.fps),Math.min(low,-most)-angle,Math.max(high,most)-angle)
     if(Math.abs(turn)<1e-4)continue
     const p=poses[k],swivel=new Q().setFromAxisAngle(p.h[thigh+2].clone().sub(p.h[thigh]).normalize(),turn)
     const [a,b]=[thigh,thigh+1].map(i=>{
       const d=direction(p,i)
       return new Q().setFromUnitVectors(d,d.clone().applyQuaternion(swivel)).multiply(p.r[i])
     })
     const local=[p.r[1].clone().invert().multiply(a),a.clone().invert().multiply(b),b.clone().invert().multiply(p.r[thigh+2])]
     local.forEach((q,j)=>{f.rot[thigh+j]=q.normalize().toArray()})
   }
 }
}

// Heading of the foot about the shin and its pitch. Heading 0 points where
// the knee of a leg without axial rotation would point.
function footAngles(p,thigh){
 const pelvis=p.r[1].clone(),turn=i=>{
   pelvis.multiply(arc(down,direction(p,i).applyQuaternion(pelvis.clone().invert())))
 }
 turn(thigh);turn(thigh+1)
 const toe=forward.clone().applyQuaternion(pelvis.invert().multiply(p.r[thigh+2]))
 return {heading:Math.atan2(toe.x,toe.z),pitch:Math.asin(clamp(toe.y,-1,1))}
}

// Turn a bone in world space, together with everything attached to it.
function rotate(f,p,i,parent,world){
 f.rot[i]=p.r[parent].clone().invert().multiply(world).multiply(p.r[i]).normalize().toArray()
}

function hipAngles(p,thigh){
 const sign=thigh===10?1:-1,d=direction(p,thigh).applyQuaternion(p.r[1].clone().invert())
 let flex=Math.atan2(d.z,-d.y)/rad
 if(flex<-120)flex+=360
 return {sign,d,flex,side:Math.asin(clamp(sign*d.x,-1,1))/rad}
}

// A leg raised beyond the range of the hip takes the pelvis with it. The
// thighs and the trunk keep their directions. A larger error means that the
// pelvis itself was not recognized.
function limitHip(f,p,thigh){
 const {flexion,extension,abduction,adduction}=ranges.hip,{sign,d,flex,side}=hipAngles(p,thigh)
 const x=clamp(flex,-extension,flexion)*rad,y=clamp(side,-adduction,abduction)*rad
 if(x===flex*rad&&y===side*rad)return false
 const near=new V(sign*Math.sin(y),-Math.cos(x)*Math.cos(y),Math.sin(x)*Math.cos(y))
 const turn=arc(near,d),share=clamp((60-near.angleTo(d)/rad)/30,0,1)
 turn.slerpQuaternions(new Q(),turn.clone(),share)
 f.rot[1]=new Q().fromArray(f.rot[1]).multiply(turn).normalize().toArray()
 turn.invert()
 for(const i of [2,10,18])f.rot[i]=turn.clone().multiply(new Q().fromArray(f.rot[i])).normalize().toArray()
 return true
}

function limitHinge(f,p,upper,most){
 const a=direction(p,upper),b=direction(p,upper+1),excess=a.angleTo(b)-most*rad
 if(excess>0)rotate(f,p,upper+1,upper,new Q().setFromAxisAngle(a.cross(b).normalize(),-excess))
}

// Flexion, side bend and rotation of the head relative to the chest.
function neckAngles(p){
 const q=p.r[3].clone().invert().multiply(p.r[5]),d=new V(0,1,0).applyQuaternion(q)
 if(q.w<0)q.set(-q.x,-q.y,-q.z,-q.w)
 return [Math.atan2(d.z,d.y),Math.asin(clamp(d.x,-1,1)),2*Math.atan2(q.y,q.w)]
}

function limitNeck(f,p){
 const {flexion,extension,side,rotation}=ranges.neck,values=neckAngles(p)
 const [x,y,z]=[[-extension,flexion],[-side,side],[-rotation,rotation]].map(([a,b],i)=>clamp(values[i],a*rad,b*rad))
 if(x===values[0]&&y===values[1]&&z===values[2])return
 const near=new V(Math.sin(y),Math.cos(x)*Math.cos(y),Math.sin(x)*Math.cos(y))
 const head=arc(new V(0,1,0),near).multiply(new Q().setFromAxisAngle(new V(0,1,0),z))
 f.rot[5]=new Q().fromArray(f.rot[4]).invert().multiply(head).normalize().toArray()
}

// Heading of the foot measured from the middle of its range, and half of the
// range. With a straight leg the heading of the knee is unknown and may be
// anywhere in the range of the hip.
function footRange(p,thigh){
 const {internal,external}=ranges.hip,{angle,bend}=kneeAngle(p,thigh),{heading,pitch}=footAngles(p,thigh)
 const known=clamp((bend/rad-10)/20,0,1),sign=thigh===10?1:-1
 const x=heading+known*angle-(1-known)*sign*(external-internal)/2*rad
 return {heading:Math.atan2(Math.sin(x),Math.cos(x)),pitch,
   half:((1-known)*(internal+external)/2+ranges.knee.rotation)*rad}
}

// Turn a foot back to the knee and limit its pitch.
function limitFeet(clip,frames,fk,skip){
 const poses=frames.map(fk)
 for(const thigh of [10,18]){
   let last=0
   const turns=poses.map((p,k)=>{
     let {heading,pitch,half}=footRange(p,thigh)
     // Return on the same side after the foot crosses straight back.
     if(Math.abs(heading-last)>Math.PI&&Math.abs(last)>Math.PI/2)heading+=2*Math.PI*Math.sign(last)
     last=heading
     return {a:-half-heading,b:half-heading,pitch,turn:clamp(heading,-half,half)-heading,
       weight:skip(k)?0:Math.cos(pitch)**2}
   })
   for(const [k,f] of frames.entries()){
     if(skip(k))continue
     const {a,b,pitch}=turns[k],p=poses[k]
     // A foot in line with the shin has no heading.
     const turn=clamp(average(turns,k,clip.fps),a,b)*Math.min(1,Math.cos(pitch)/.3)
     const tilt=clamp(pitch,-ranges.ankle.plantar*rad,ranges.ankle.dorsal*rad)-pitch
     if(Math.abs(turn)<1e-4&&!tilt)continue
     const shin=direction(p,thigh+1).negate(),toe=forward.clone().applyQuaternion(p.r[thigh+2])
     const world=new Q().setFromAxisAngle(shin,turn)
     if(tilt)world.multiply(new Q().setFromAxisAngle(toe.cross(shin).normalize(),tilt))
     rotate(f,p,thigh+2,thigh+1,world)
   }
 }
}

export function limitJoints(clip,frames,fk,skip=()=>false){
 const fixed=k=>inSupport(clip,k)||skip(k)
 for(const [k,f] of frames.entries()){
   if(fixed(k))continue
   let p=fk(f)
   for(const thigh of [10,18])if(limitHip(f,p,thigh))p=fk(f)
   for(const [upper,most] of [[7,ranges.elbow.flexion],[15,ranges.elbow.flexion],[10,ranges.knee.flexion],[18,ranges.knee.flexion]])limitHinge(f,p,upper,most)
   limitNeck(f,p)
 }
 limitKnees(clip,frames,fk,skip,ranges.hip.internal,ranges.hip.external,true)
 limitFeet(clip,frames,fk,fixed)
}

// Joints of a pose that are outside their ranges, with the excess in degrees.
export function beyondLimits(p){
 const out=[],check=(bone,x,low,high)=>{
   const excess=Math.max(low-x,x-high)
   if(excess>1)out.push({bone,excess:+excess.toFixed(1)})
 }
 const {hip,knee,ankle,elbow,neck}=ranges,[flex,side,turn]=neckAngles(p).map(x=>x/rad)
 check(5,flex,-neck.extension,neck.flexion)
 check(5,side,-neck.side,neck.side)
 check(5,turn,-neck.rotation,neck.rotation)
 for(const i of [7,15])check(i+1,direction(p,i).angleTo(direction(p,i+1))/rad,0,elbow.flexion)
 for(const i of [10,18]){
   const {sign,flex,side}=hipAngles(p,i),{angle,bend}=kneeAngle(p,i),{heading,pitch,half}=footRange(p,i)
   check(i,flex,-hip.extension,hip.flexion)
   check(i,side,-hip.adduction,hip.abduction)
   // A straight leg has no bend plane.
   if(bend>30*rad)check(i,sign*angle/rad,-hip.external,hip.internal)
   check(i+1,bend/rad,0,knee.flexion)
   if(Math.cos(pitch)>.3)check(i+2,heading/rad,-half/rad,half/rad)
   check(i+2,pitch/rad,-ankle.plantar,ankle.dorsal)
 }
 return out
}
