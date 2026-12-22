import {bones,fk} from './rig.mjs'
import {supports} from './plants.mjs'
import {flightPhase} from './flight.mjs'
import {recoveredIndices} from './recovery.mjs'
import {beyondLimits} from './limits.mjs'
export function review(frames,s,fps,rejected=[],recovery){
const report={firstSourceFrame:s.a,lastSourceFrame:s.b,fps,total:frames.length,noDetection:[],visibilityBelow065:[],rotationStepsOver45deg:[],feetMinHeightCm:[],plantDriftCm:[]}
if(s.poseKeys&&s.guided!==false)report.manualPoseKeys=s.poseKeys.map(p=>p.k).filter(k=>k>=s.a&&k<=s.b)
if(rejected.length)report.rejected=rejected.filter(k=>k>=s.a&&k<=s.b)
const poses=frames.map(fk)
const flights=[...new Set(frames.map(f=>flightPhase(f)?.event).filter(Boolean))]
if(flights.length)report.flights=flights
if(recovery){
 const recovered=new Set(recoveredIndices(recovery))
 report.recovered=[...recovered].filter(k=>k>=s.a&&k<=s.b)
 report.unrecovered=frames.flatMap((f,i)=>!f.score&&!recovered.has(i+s.a)?[i+s.a]:[])
}
frames.forEach((f,k)=>{
 if(!f.score){if(!report.rejected?.includes(s.a+k))report.noDetection.push(s.a+k)}
 else if(f.score<.65)report.visibilityBelow065.push(s.a+k)
 if(k)f.rot.forEach((q,j)=>{
 const angle=360/Math.PI*Math.acos(Math.min(1,Math.abs(q.reduce((a,x,i)=>a+x*frames[k-1].rot[j][i],0))))
 if(angle>45)report.rotationStepsOver45deg.push({frame:k+s.a,bone:bones[j].name,angle:+angle.toFixed(2)})
 })
 report.feetMinHeightCm.push(+((Math.min(...[12,13,20,21].map(i=>poses[k].t[i].y))-.035)*100).toFixed(2))
})
for(const fix of s.fixes.filter(x=>x.type==='plant')){
 const a=Math.max(fix.a,s.a),b=Math.min(fix.b,s.b)
 if(b<a)continue
 const first=poses[a-s.a].h[fix.bone]
 const drift=poses.slice(a-s.a,b-s.a+1).map(p=>p.h[fix.bone].distanceTo(first))
 report.plantDriftCm.push({a,b,bone:bones[fix.bone].name,max:+(Math.max(...drift)*100).toFixed(3)})
}
 if(s.limitJoints)report.beyondJointLimits=frames.flatMap((f,k)=>f.score?beyondLimits(poses[k]).map(({bone,excess})=>
   ({frame:k+s.a,bone:bones[bone].name,excess})):[])
 if(s.autoPlant){
   report.autoPlantDriftCm=[]
   for(const bone of [12,20]){
     for(let a=0;a<frames.length;){
       if(!supports(frames[a]).includes(bone)){a++;continue}
       let b=a,max=0
       while(b+1<frames.length&&supports(frames[b+1]).includes(bone)){
         b++
         max=Math.max(max,poses[b].h[bone].distanceTo(poses[a].h[bone]))
       }
       report.autoPlantDriftCm.push({a:a+s.a,b:b+s.a,bone:bones[bone].name,max:+(max*100).toFixed(3)})
       a=b+1
     }
   }
 }
 return report
}
