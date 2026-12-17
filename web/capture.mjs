import {FilesetResolver,PoseLandmarker} from './vendor/vision.mjs'
import {solve} from './rig.mjs'
async function seek(video,t){
 if(Math.abs(video.currentTime-t)<.00001&&video.readyState>=2&&!video.seeking)return
 await new Promise((resolve,reject)=>{
 const clean=()=>{clearTimeout(id);video.removeEventListener('seeked',ok)}
 const ok=()=>{clean();resolve()}
 const id=setTimeout(()=>{clean();reject(Error('Декодер не нашёл кадр. Перекодируйте в MP4/H.264 с постоянной частотой.'))},8000)
 video.addEventListener('seeked',ok);video.currentTime=t
 })
}
export async function extract(video,fps,name,progress){
 const vision=await FilesetResolver.forVisionTasks('./vendor/wasm')
 const model=await PoseLandmarker.createFromOptions(vision,{baseOptions:{modelAssetPath:'./vendor/pose.task',delegate:'CPU'},runningMode:'VIDEO',numPoses:1,minPoseDetectionConfidence:.45,minTrackingConfidence:.5,minPosePresenceConfidence:.45})
 const samples=[],n=Math.ceil(video.duration*fps-1e-5)
 const img=document.createElement('canvas')
 const scale=Math.min(1,1280/Math.max(video.videoWidth,video.videoHeight))
 img.width=Math.round(video.videoWidth*scale);img.height=Math.round(video.videoHeight*scale)
 const ctx=img.getContext('2d')
 try{
 for(let i=0;i<n;i++){
 await seek(video,i/fps)
 ctx.drawImage(video,0,0,img.width,img.height)
 const result=model.detectForVideo(img,Math.round(i*1000/fps))
 const w=result.worldLandmarks[0],s=result.landmarks[0]
 const key=[11,12,13,14,15,16,23,24,25,26,27,28,31,32]
 const pack=p=>[p.x,p.y,p.z,p.visibility??1].map(x=>Number(x.toFixed(6)))
 samples.push(w&&s?{world:w.map(pack),image:s.map(pack),score:key.reduce((a,k)=>a+(s[k].visibility??0),0)/key.length}:null)
 progress(i+1,n)
 if(i%3===0)await new Promise(r=>setTimeout(r,0))
 }
 }finally{model.close()}
 const data=solve(samples,video.videoWidth/video.videoHeight,fps,name)
 if(n<2)throw Error('Слишком короткая запись')
 return data
}
