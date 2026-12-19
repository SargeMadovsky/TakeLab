// RTMW3D-X supplies independent per-frame depth bins. Estimate the
// direction of each segment without touching the recorded observations.
import {Quaternion} from './vendor/three.module.js'

const segments=[[11,13,.29],[13,15,.26],[23,25,.44],[25,27,.435],[27,29,.1],[29,31,.21]]

// Symmetric window in seconds. Stop at the first missing observation on
// either side so that only the recovery layer can bridge a hole.
function windowed(track,k,sigma,add){
 const radius=Math.ceil(2.5*sigma)
 add(track[k],1)
 for(const sign of [-1,1]){
   for(let d=1;d<=radius;d++){
     const sample=track[k+sign*d]
     if(!sample)break
     add(sample,Math.exp(-.5*(d/sigma)**2))
   }
 }
}

export function limbObservations(samples,fps){
 const result=samples.map(s=>s&&{...s,world:s.world.slice()})
 for(const [from,to,length] of segments){
   const tracks=[0,1].map(side=>samples.map(s=>{
     if(!s)return null
     const a=s.world[from+side],b=s.world[to+side]
     return {z:b[2]-a[2],confidence:Math.min(a[3],b[3])}
   }))
   for(const [side,track] of tracks.entries()){
     for(const [k,p] of track.entries()){
       if(!p)continue
       let sum=0,z=0
       windowed(track,k,(from<23 ? .035 : .02)*fps,(v,w)=>{
         const weight=w*(.1+v.confidence**2)
         z+=weight*v.z
         sum+=weight
       })
       const depth=Math.max(-length,Math.min(length,z/sum))
       const world=result[k].world,a=world[from+side],b=world[to+side]
       world[to+side]=[b[0],b[1],a[2]+depth,b[3]]
     }
   }
 }
 return result
}

// Symmetric spherical smoothing follows the short arc between adjacent
// samples, including turns that cover more than 180° across a window.
export function stabilizeRotations(frames,fps){
 for(const bone of [7,8,10,11,12,15,16,18,19,20]){
   const raw=frames.map(f=>f&&new Quaternion().fromArray(f.rot[bone]))
   let track=raw
   const arm=[7,8,15,16].includes(bone)
   // Each pass has variance 1/2 frame². Shorter leg windows retain takeoff
   // and landing. Bound the work even for non-standard input frame rates.
   const passes=Math.min(32,Math.max(1,Math.round(2*(fps*(arm ? .06 : .02))**2)))
   for(let pass=0;pass<passes;pass++){
     track=track.map((v,k)=>{
       if(!v)return null
       const a=v.clone().slerp(track[k-1]||v,.5)
       const b=v.clone().slerp(track[k+1]||v,.5)
       return a.slerp(b,.5).normalize()
     })
   }
   const speeds=raw.map((v,k)=>v&&{speed:Math.max(v.angleTo(raw[k-1]||v),v.angleTo(raw[k+1]||v))*fps})
   for(const [k,q] of track.entries()){
     if(!q)continue
     let speed=0
     windowed(speeds,k,.055*fps,(v,w)=>{speed=Math.max(speed,v.speed*w)})
     // Local angular speed in rad/s. Preserve slower movement exactly.
     const strength=Math.min(1,Math.max(0,(speed-8)/10))
     frames[k].rot[bone]=raw[k].slerp(q,strength).normalize().toArray()
   }
 }
}
