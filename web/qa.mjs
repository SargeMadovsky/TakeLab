import {bones,fk} from './rig.mjs'
export function review(frames,s,fps,rejected=[]){
const report={firstSourceFrame:s.a,lastSourceFrame:s.b,fps,total:frames.length,noDetection:[],visibilityBelow065:[],rotationStepsOver45deg:[],feetMinHeightCm:[],plantDriftCm:[]}
if(s.poseKeys&&s.guided!==false)report.manualPoseKeys=s.poseKeys.map(p=>p.k).filter(k=>k>=s.a&&k<=s.b)
if(rejected.length)report.rejected=rejected.filter(k=>k>=s.a&&k<=s.b)
const poses=frames.map(fk)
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
return report
}
