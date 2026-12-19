import {edit,fk} from './rig.mjs'
import {Quaternion} from './vendor/three.module.js'

const ends={7:[11,13],8:[13,15],15:[12,14],16:[14,16],10:[23,25],11:[25,27],12:[29,31],18:[24,26],19:[26,28],20:[30,32]}

// Evaluate the actual output including smoothing and contacts. Do not let an
// apparent improvement in smoothness hide a visible change in limb direction.
export function evaluate(clip,frames,{a,b,bones},radius){
 let spikes=0,peak=0,cost=0,projection=0,n=0
 const first=Math.max(1,a-radius),last=Math.min(frames.length-1,b+radius)
 for(let k=first;k<=last;k++){
   const img=clip.samples?.[k]?.image
   const pose=img?fk(frames[k]):null
   for(const j of bones){
     const angle=new Quaternion().fromArray(frames[k].rot[j]).angleTo(new Quaternion().fromArray(frames[k-1].rot[j]))*180/Math.PI
     if(angle>45)spikes++
     peak=Math.max(peak,angle)
     cost+=angle*angle
     if(!img||!ends[j])continue
     const [p,q]=ends[j].map(i=>img[i])
     if(Math.min(p[3],q[3])<.65)continue
     const x=(q[0]-p[0])*clip.aspect,y=p[1]-q[1]
     if(Math.hypot(x,y)<.035)continue
     const v=pose.t[j].clone().sub(pose.h[j])
     projection+=Math.abs(Math.atan2(x*v.y-y*v.x,x*v.x+y*v.y))*180/Math.PI
     n++
   }
 }
 return {spikes,peak,cost,projection:n?projection/n:0,n}
}

// IK can move the root or other joints well outside a small correction.
// Check the final skeleton, including the whole contact interval.
export function excessiveChange(original,trial,p,radius){
 for(let k=0;k<trial.length;k++){
   const near=k>p.a-radius && k<p.b+radius
   const a=fk(original[k]),b=fk(trial[k])
   for(let j=1;j<a.h.length;j++){
     const allowed=near ? .12 : .001
     if(a.h[j].distanceTo(b.h[j])>allowed||a.t[j].distanceTo(b.t[j])>allowed)return true
   }
 }
 return false
}

export function validateChanges(clip,state,layer){
 const original=edit(clip,{...state,assisted:false})
 let previous=original
 const checked={...layer,choices:[]}
 for(const p of layer.choices){
   checked.choices.push(p)
   if(p.action==='keep')continue
   const before=evaluate(clip,previous,p,state.smooth)
   // Back off a large proposal without relaxing any of the safety checks.
   const index=checked.choices.length-1
   let accepted=false
   for(const strength of [1,.5,.25]){
     checked.choices[index]=strength===1?p:{...p,strength}
     const result=edit({...clip,assistant:checked},{...state,assisted:true})
     const after=evaluate(clip,result,p,state.smooth)
     if(after.spikes>before.spikes||after.peak>before.peak+1||after.cost>=before.cost*.99||
        after.projection>before.projection+2||excessiveChange(previous,result,p,state.smooth))continue
     previous=result;accepted=true;break
   }
   if(!accepted)checked.choices[index]={...p,proposed:p.action,action:'keep'}
 }
 return checked
}
