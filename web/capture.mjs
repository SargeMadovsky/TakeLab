import {FilesetResolver,PoseLandmarker} from './vendor/vision.mjs'
import {solve,applyFlow} from './rig.mjs'
import {estimateFlow} from './flow.mjs'
import {recover} from './recovery.mjs'
import {silhouette} from './roll.mjs'
import {pose,convertRTM} from './rtm.mjs'
export async function seek(video,t){
 if(Math.abs(video.currentTime-t)<.00001&&video.readyState>=2&&!video.seeking)return
 await new Promise((resolve,reject)=>{
 const clean=()=>{clearTimeout(id);video.removeEventListener('seeked',ok)}
 const ok=()=>{clean();resolve()}
 const id=setTimeout(()=>{clean();reject(Error('Декодер не нашёл кадр. Перекодируйте в MP4/H.264 с постоянной частотой.'))},8000)
 video.addEventListener('seeked',ok);video.currentTime=t
 })
}
const key=[11,12,13,14,15,16,23,24,25,26,27,28,31,32]
const pack=p=>[p.x,p.y,p.z,p.visibility??1].map(x=>Number(x.toFixed(6)))
function read(result){
 const world=result.worldLandmarks[0],s=result.landmarks[0]
 return world&&s?{world:world.map(pack),image:s.map(pack),score:key.reduce((a,k)=>a+(s[k].visibility??0),0)/key.length}:null
}

// Probe a second view only for a persistent left/right ambiguity. A turn,
// a side view, a short gesture or a badly cropped body is insufficient.
function facing(img,aspect){
 const height=(img[23][1]+img[24][1]-img[11][1]-img[12][1])*.5
 const shoulders=(img[11][0]-img[12][0])*aspect
 const hips=(img[23][0]-img[24][0])*aspect
 return height>.06&&Math.abs(shoulders)>.32*height&&hips*shoulders>0?Math.sign(shoulders):0
}
export function retryFacing(samples,aspect){
 if(samples.length<4)return 0
 let direction=0,weak=0
 for(const s of samples){
   if(!s)continue
   const p=s.image,d=facing(p,aspect)
   if(!d)continue
   if(direction&&direction!==d)return 0
   direction=d
   const arms=[0,1].map(i=>(p[13+i][3]+p[15+i][3])*.5)
   if(Math.min(...arms)<.25&&Math.max(...arms)>.55&&
      [11,12,23,24,27,28].every(i=>p[i][3]>.65))weak++
 }
 return weak>=.65*samples.length?direction:0
}

// Undo both the image transform and anatomical side swap. Reflection
// about image centre followed by rotation is its own inverse.
export function unmirror(sample,aspect,angle){
 const c=Math.cos(angle),s=Math.sin(angle)
 function transform(points,origin,scale){
   return points.map((_,i)=>{
     const j=i===0?0:i<=6?i+(i<=3?3:-3):i+(i%2?1:-1)
     const [x,y,z,v]=points[j],dx=(x-origin)*scale,dy=y-origin
     return [origin-(c*dx+s*dy)/scale,origin-s*dx+c*dy,z,v]
   })
 }
 return {score:sample.score,image:transform(sample.image,.5,aspect),world:transform(sample.world,0,1)}
}

function alternative(original,s,aspect,d){
 if(!s||s.score<original.score+.04||facing(s.image,aspect)!==-d)return false
 if([13,14,15,16].some(i=>s.image[i][3]<.35))return false
 // Check that the second pass found the same body and kept visible feet.
 const p=original.image
 const height=(p[23][1]+p[24][1]-p[11][1]-p[12][1])*.5
 for(const i of [27,28]){
   if(p[i][3]<.8)continue
   const ankle=s.image[i===27?28:27]
   if(Math.hypot((ankle[0]-p[i][0])*aspect,ankle[1]-p[i][1])>.3*height)return false
 }
 return [11,23].every(i=>{
   const offset=j=>(p[i][j]+p[i+1][j]-s.image[i][j]-s.image[i+1][j])*.5
   return Math.hypot(offset(0)*aspect,offset(1))<.25*height
 })
}

async function retry(video,model,canvas,samples,fps,d,progress){
 const {width:w,height:h}=canvas,aspect=video.videoWidth/video.videoHeight
 const ctx=canvas.getContext('2d'),out=[]
 let hits=0,gap=0
 for(let i=0;i<samples.length;i++){
   progress(i+1,samples.length,true)
   let best=null
   if(samples[i]){
     await seek(video,i/fps)
     for(const angle of [0,-.2,.2,-.4,.4,.1,-.1]){
       ctx.save()
       ctx.fillStyle='#808080'
       ctx.fillRect(0,0,w,h)
       ctx.translate(w/2,h/2);ctx.rotate(angle);ctx.scale(-1,1)
       ctx.drawImage(video,-w/2,-h/2,w,h)
       ctx.restore()
       const raw=read(model.detect(canvas))
       if(!raw)continue
       const s=unmirror(raw,aspect,angle)
       if(alternative(samples[i],s,aspect,d)){best=s;break}
     }
   }
   out.push(best)
   if(best){hits++;gap=0}
   else if(++gap>fps*.18)return null
   if(i%3===0)await new Promise(r=>setTimeout(r,0))
 }
 // Never splice opposite body orientations frame by frame.
 return hits>=samples.length*.85?out:null
}

export async function extract(video,fps,name,progress,useFlow=true,useRecovery=true,engine='rtm',signal){
 const rtm=engine==='rtm'
 const vision=rtm?null:await FilesetResolver.forVisionTasks('./vendor/wasm')
 const create=runningMode=>PoseLandmarker.createFromOptions(vision,{baseOptions:{modelAssetPath:'./vendor/pose.task',delegate:'CPU'},runningMode,numPoses:1,minPoseDetectionConfidence:.45,minTrackingConfidence:.5,minPosePresenceConfidence:.45})
 const model=rtm?null:await create('VIDEO')
 const rows=[],n=Math.ceil(video.duration*fps-1e-5)
 let samples=[]
 const img=document.createElement('canvas')
 const scale=Math.min(1,1280/Math.max(video.videoWidth,video.videoHeight))
 img.width=Math.round(video.videoWidth*scale);img.height=Math.round(video.videoHeight*scale)
 const ctx=img.getContext('2d')
 // Keep only a small luma plane for each frame, capped at 48 MiB per take.
 const small=document.createElement('canvas'),luma=[]
 const resize=Math.min(1,288/Math.max(img.width,img.height),Math.sqrt(48*1024**2/(img.width*img.height*n)))
 const w=small.width=Math.max(1,Math.floor(img.width*resize)),h=small.height=Math.max(1,Math.floor(img.height*resize))
 const low=small.getContext('2d',{willReadFrequently:true})
 try{
 for(let i=0;i<n;i++){
 await seek(video,i/fps)
 ctx.drawImage(video,0,0,img.width,img.height)
 low.drawImage(img,0,0,w,h)
 const rgba=low.getImageData(0,0,w,h).data,plane=new Uint8Array(w*h)
 for(let j=0;j<plane.length;j++)plane[j]=(rgba[4*j]+2*rgba[4*j+1]+rgba[4*j+2])>>2
 luma.push(plane)
 if(rtm)rows.push(await pose(img,signal))
 else samples.push(read(model.detectForVideo(img,Math.round(i*1000/fps))))
 progress(i+1,n)
 if(i%3===0)await new Promise(r=>setTimeout(r,0))
 }
 }finally{model?.close()}
 if(n<2)throw Error('Слишком короткая запись')
 const aspect=video.videoWidth/video.videoHeight
 if(rtm)samples=convertRTM(rows,aspect,fps)
 const d=rtm?0:retryFacing(samples,aspect)
 let second=null
 if(d){
   const probe=await create('IMAGE')
   try{second=await retry(video,probe,img,samples,fps,d,progress)}
   finally{probe.close()}
 }
 const source=rtm?{id:'rtmw3d-x',backend:rows.at(-1).backend,adapter:1,limbStabilization:1,edgeFilter:1}:{id:'mediapipe',backend:'WASM'}
 source.flight=1
 source.stepFloor=1
 const clip=solve(second||samples,aspect,fps,name,4,
   interval=>silhouette(luma,w,h,fps,interval),undefined,source)
 if(second)clip.firstPass=samples
 let result=clip
 if(useFlow){
   progress(0,n,'flow')
   const flow=await estimateFlow(clip,luma,w,h,progress)
   progress(n,n,'flow')
   result=applyFlow(clip,flow)
 }
 if(!useRecovery)return result
 progress(0,n,'recovery')
 const restored=await recover(result,useFlow?luma:null,w,h,progress)
 progress(n,n,'recovery')
 return restored
}
