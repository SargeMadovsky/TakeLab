// A knee is a hinge, while monocular depth can place it behind the line from
// the hip to the ankle. Swivel the knee about that line until it no longer
// bends backwards. The hip, the ankle and the sole keep their places.
import {Vector3 as V,Quaternion as Q} from './vendor/three.module.js'
import {inSupport} from './plants.mjs'

const down=new V(0,-1,0),rad=Math.PI/180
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

// Modify local rotations in place. Frames rejected by the callback, such as
// operator poses, are neither changed nor used.
export function limitKnees(clip,frames,fk,skip=()=>false){
 const poses=frames.map(fk),sigma=Math.max(1,.05*clip.fps),radius=Math.ceil(2.5*sigma)
 const knees=poses.map(p=>[10,18].map(i=>kneeAngle(p,i)))
 // Two knees bent backwards mean a pelvis facing the wrong way, as does a
 // deep bend. Neither can be repaired by moving a knee.
 const usable=knees.map((pair,k)=>frames[k].score>0&&!inSupport(clip,k)&&!skip(k)&&
   poses[k].h[3].y>poses[k].h[1].y&&!pair.every(({angle,bend})=>Math.abs(angle)>Math.PI/2&&bend>8*rad))
 for(const [side,thigh] of [10,18].entries()){
   let last=0
   const turns=knees.map((pair,k)=>{
     let {angle,bend}=pair[side]
     // Return on the same side after the bend plane crosses straight back.
     if(Math.abs(last)>Math.PI/2&&Math.abs(angle-last)>Math.PI&&Math.abs(angle)>Math.PI/2)angle+=2*Math.PI*Math.sign(last)
     last=angle
     const share=Math.min(1,Math.max(0,(60*rad-bend)/(25*rad)))
     return {angle,share,turn:-Math.sign(angle)*Math.max(0,Math.abs(angle)-Math.PI/2),
       weight:usable[k]?share*Math.sin(bend)**2:0}
   })
   if(!turns.some(t=>t.turn&&t.weight))continue
   for(const [k,f] of frames.entries()){
     if(!usable[k])continue
     let sum=0,turn=0
     for(let n=Math.max(0,k-radius);n<=Math.min(frames.length-1,k+radius);n++){
       const w=turns[n].weight*Math.exp(-.5*((n-k)/sigma)**2)
       sum+=w;turn+=w*turns[n].turn
     }
     // A straight leg has no measurable bend plane.
     if(sum<1e-6)continue
     // Neighbours must not push this knee past its own limit.
     const {angle,share}=turns[k],most=Math.max(Math.PI/2,Math.abs(angle))
     turn=share*Math.max(-most-angle,Math.min(most-angle,turn/sum))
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
