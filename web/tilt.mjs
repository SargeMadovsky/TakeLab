// Level a take whose floor line is inclined in the picture. This is an edit
// layer: source poses and landmarks stay as recorded.
import {Vector3 as V,Quaternion as Q,Matrix4} from './vendor/three.module.js'

const up=new V(0,1,0),feet=[12,13,20,21]
const median=a=>a.sort((x,y)=>x-y)[a.length>>1]
// Radians, positive when the floor rises towards the right edge.
export function tiltAngle(s){
 const deg=s.tilt??0
 if(!Number.isFinite(deg)||Math.abs(deg)>15||s.tiltBody!==undefined&&typeof s.tiltBody!=='boolean')
   throw Error('Ошибка наклона пола')
 return deg*Math.PI/180
}
const heading=z=>{
 const x=up.clone().cross(z).normalize()
 return new Q().setFromRotationMatrix(new Matrix4().makeBasis(x,z.clone().cross(x),z))
}
// The solver keeps soles level across the foot, so turn only their direction.
function turnFoot(r,turn){
 const z=new V(0,0,1).applyQuaternion(r),next=z.clone().applyQuaternion(turn)
 const flat=Math.min(Math.hypot(z.x,z.z),Math.hypot(next.x,next.z))
 if(flat<.05)return turn.clone().multiply(r)
 const level=heading(next).multiply(heading(z).invert())
 return turn.clone().slerp(level,Math.min(1,flat*2)).multiply(r)
}
export function levelFloor(clip,frames,state,fk){
 const angle=tiltAngle(state)
 if(!angle)return frames
 const spin=a=>new Q().setFromAxisAngle(new V(0,0,1),-a)
 const poses=frames.map(fk),move=(k,a)=>poses[k].h[1].clone().applyQuaternion(spin(a)).sub(poses[k].h[1])
 let weight=()=>1,side=k=>move(k,angle).x
 if(clip.analysis){
   // A detected roll is already placed on the floor, with a fade at both
   // joins. Carry only the sideways offset across it, without a jump.
   const {a,b}=clip.analysis,fade=Math.max(1,clip.fps*.14),free=side
   const before=frames.slice(0,a).some(f=>f.score>0),after=frames.slice(b+1).some(f=>f.score>0)
   const left=free(before?a:b),right=after?free(b):left
   weight=k=>1-Math.max(0,Math.min(1,before?(k-a)/fade:1,after?(b-k)/fade:1))
   side=k=>k<a&&before||k>b&&after?free(k):left+(right-left)*Math.max(0,Math.min(1,(k-a)/(b-a)))
 }
 const out=frames.map((f,k)=>{
   const part=angle*weight(k),hip=f.hip.slice()
   if(!state.tiltBody){
     hip[1]-=f.root[0]*Math.tan(part)
     return {...f,hip}
   }
   const p=poses[k],rot=f.rot.slice(),turn=spin(part)
   const root=[f.root[0]+side(k),f.root[1],f.root[2]]
   hip[1]+=move(k,part).y
   rot[1]=p.r[0].clone().invert().multiply(turn).multiply(p.r[1]).normalize().toArray()
   for(const i of [12,20])
     rot[i]=turn.clone().multiply(p.r[i-1]).invert().multiply(turnFoot(p.r[i],turn)).normalize().toArray()
   return {...f,root,hip,rot}
 })
 // Keep the initial support height that was measured before the correction.
 const seen=frames.flatMap((f,k)=>f.score>0?[k]:[]).slice(0,Math.max(1,Math.round(.25*clip.fps)))
 const low=({t})=>Math.min(...feet.map(i=>t[i].y))
 const base=seen.length?median(seen.map(k=>low(fk(out[k]))))-median(seen.map(k=>low(poses[k]))):0
 out.forEach((f,k)=>{f.hip[1]-=base*weight(k)})
 return out
}
