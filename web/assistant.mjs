import {Quaternion} from './vendor/three.module.js'

const areas={leftArm:[7,8],rightArm:[15,16],leftLeg:[10,11,12],rightLeg:[18,19,20],neck:[4,5],spine:[1,2,3]}
const landmarks={leftArm:[11,13,15],rightArm:[12,14,16],leftLeg:[23,25,27,31],rightLeg:[24,26,28,32],neck:[7,8],spine:[11,12,23,24]}
const quat=r=>new Quaternion().fromArray(r)
const rotation=(frame,bone)=>quat(frame.rot[bone])
const degrees=(a,b)=>a.angleTo(b)*180/Math.PI
const limit=fps=>Math.max(2,Math.ceil(.18*fps))
const clash=(x,y)=>x.a<y.b&&y.a<x.b&&(x.area===y.area||x.area==='spine'||y.area==='spine')
const actions=['keep','soften','bridge']
const reasons=['stable','uncertain','real_motion','tracking_error','reviewed']

// The model can select only bounded, locally reproducible corrections.
// Score interior rotations against a shortest-arc path between fixed endpoints.
export function candidates(clip,first=0,last=clip.frames.length-1){
 const {frames,fps,samples}=clip,pool=[]
 for(const [area,bones] of Object.entries(areas)){
   for(let a=first;a+2<=last;a++){
     if(!frames[a].score)continue
     for(let b=a+2;b<=Math.min(last,a+limit(fps));b++){
       if(!frames[b].score)continue
       const affected=[]
       let jump=0,span=0,lost=0,confidence=1
       for(let i=a+1;i<b;i++){
         const s=samples?.[i]
         if(frames[i].score===0||s?.det===0)lost++
         const v=s?Math.min(...landmarks[area].map(j=>s.image[j][3])):frames[i].score
         confidence=Math.min(confidence,v)
       }
       for(const j of bones){
         const start=rotation(frames[a],j),end=rotation(frames[b],j),diff=degrees(start,end)
         if(diff>62)continue
         let peak=0,step=0
         for(let k=a+1;k<=b;k++){
           const actual=rotation(frames[k],j)
           step=Math.max(step,degrees(actual,rotation(frames[k-1],j)))
           peak=Math.max(peak,degrees(actual,start.clone().slerp(end,(k-a)/(b-a))))
         }
         if(step<42||peak<Math.max(43,diff*1.35)||(!lost&&confidence>.8&&peak<85))continue
         affected.push(j)
         span=Math.max(span,diff);jump=Math.max(jump,peak)
       }
       if(affected.length)pool.push({a,b,area,bones:affected,jumpDeg:Math.round(jump),returnDeg:Math.round(span),
         confidence:Math.round(confidence*100),lost,rank:jump-span*.35-(b-a)*5+lost*3})
     }
   }
 }
 const out=[]
 for(const p of pool.sort((x,y)=>y.rank-x.rank)){
   if(!out.some(t=>clash(p,t)))out.push(p)
   if(out.length===8)break
 }
 return out.sort((x,y)=>x.a-y.a)
}

export function checkAssistant(layer,n,fps){
 if(layer===undefined)return
 const bad=()=>{throw Error('Неверный слой ИИ-ассистента')}
 if(!layer||layer.version!==1||!['qwen','local','gpt'].includes(layer.mode)||
   typeof layer.model!=='string'||layer.model.length>100||typeof layer.vision!=='boolean'||
   !reasons.includes(layer.assessment)||!Array.isArray(layer.choices)||layer.choices.length>8)bad()
 for(const [i,row] of layer.choices.entries()){
   if(!row||!Number.isInteger(row.a)||!Number.isInteger(row.b)||row.a<0||row.b>=n||
     row.b<row.a+2||row.b-row.a>limit(fps)||!actions.includes(row.action)||
     (row.strength!==undefined&&![.25,.5].includes(row.strength))||
     !Object.hasOwn(areas,row.area)||!Array.isArray(row.bones)||!row.bones.length||row.bones.length>3||
     !row.bones.every(j=>areas[row.area].includes(j))||new Set(row.bones).size!==row.bones.length||
     layer.choices.slice(0,i).some(y=>clash(row,y)))bad()
 }
}

// Apply before user keys and IK. A rejected/low-trust estimate is never
// reclassified as an observation. No changes to root, time or bone lengths.
export function assistedFrames(clip,layer){
 if(!layer)return clip.frames
 const {frames,fps}=clip
 checkAssistant(layer,frames.length,fps)
 const out=frames.slice()
 for(const {a,b,bones,action,strength=1} of layer.choices){
   if(action==='keep')continue
   for(let k=a+1;k<b;k++){
     if(out[k]===frames[k])out[k]={...frames[k],rot:frames[k].rot.slice()}
     for(const j of bones){
       const target=rotation(frames[a],j).slerp(rotation(frames[b],j),(k-a)/(b-a))
       out[k].rot[j]=rotation(frames[k],j).slerp(target,strength*(action==='bridge'?1:.5)).normalize().toArray()
     }
   }
 }
 return out
}
export function buildLayer(clip,proposals,response){
 const {mode,model,vision,assessment}=response
 if(response.choices?.length!==proposals.length)throw Error('Неполный ответ модели')
 const choices=proposals.map(({a,b,area,bones},i)=>{
   const {action}=response.choices[i]
   return {a,b,area,bones,action}
 })
 const layer={version:1,mode,model,vision,assessment,choices}
 checkAssistant(layer,clip.frames.length,clip.fps)
 return layer
}
