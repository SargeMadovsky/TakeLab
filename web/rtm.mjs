// COCO WholeBody subset from rtm_worker.py -> 33 landmarks expected by solve().
const ids=[0,1,1,1,2,2,2,3,4,23,24,5,6,7,8,9,10,25,26,27,28,29,30,11,12,13,14,15,16,19,22,17,20]
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x))
const median=a=>a.slice().sort((x,y)=>x-y)[Math.floor(a.length/2)]
const round=x=>Math.round(x*1e6)/1e6
export async function post(path,body,signal){
 const r=await fetch('/studio/'+path,{method:'POST',headers:{'X-TakeLab':'1'},body,signal})
 const data=await r.json().catch(()=>null)
 if(!r.ok||!data)throw Error(data?.error||'Нет связи с локальным сервером TakeLab. Перезапустите программу.')
 return data
}
export async function pose(canvas,signal){
 const png=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))
 if(!png)throw Error('Не удалось прочитать кадр.')
 return post('pose',png,signal)
}

export function convertRTM(rows,aspect,fps){
 const points=rows.map(({points:p})=>ids.map(i=>p[i]))
 const x=(k,i)=>points[k][i][0]*aspect
 const y=(k,i)=>points[k][i][1]
 const z=(k,i)=>points[k][i][2]
 const mid=(fn,k,i)=>(fn(k,i)+fn(k,i+1))*.5
 const lengths=points.map((p,k)=>Math.hypot(mid(x,k,11)-mid(x,k,23),mid(y,k,11)-mid(y,k,23)))
 const visible=lengths.filter((v,k)=>rows[k].det&&v>.035)
 if(!visible.length)throw Error('RTMW3D-X не нашёл человека. Проверьте кадр или выберите MediaPipe.')
 const length=median(visible),scale=.46/length
 const radius=Math.max(1,Math.round(.08*fps))
 // The Z head is relative, not in the same units as crop pixels. Calibrate
 // X/Y once per clip, then use short robust depth deltas along each chain.
 const smooth=(k,fn,r=radius)=>{
   const a=[]
   for(let j=Math.max(0,k-r);j<=Math.min(rows.length-1,k+r);j++)
     if(rows[j].det)a.push(fn(j))
   return a.length?median(a):fn(k)
 }
 // Recover the direction of near-profile shoulders from several independent
 // cues. A steady turn may switch side, an isolated noisy Z bin may not.
 const sides=points.map((p,k)=>{
   const feet=((x(k,31)-x(k,29))+(x(k,32)-x(k,30)))*scale*.5
   const nose=(x(k,0)-mid(x,k,7))*scale
   const across=(z(k,11)-z(k,12)+z(k,23)-z(k,24))*.5
   return clamp(feet/.14,-1,1)+clamp(nose/.085,-1,1)+clamp(across/.15,-1,1)
 })
 let side=0
 const samples=points.map((p,k)=>{
   const det=rows[k].det
   const confidence=([u,v,,s])=>(u<0||u>1||v<0||v>1) ? .04 : clamp(s/.72,.02,det?1:.42)
   const image=p.map(t=>[t[0],t[1],t[2],round(confidence(t))])
   const score=round([11,12,13,14,15,16,23,24,25,26,27,28].reduce((a,i)=>a+image[i][3],0)/12)
   if(!det&&(score<.18||lengths[k]<.25*length||lengths[k]>2*length))return null
   const vote=smooth(k,j=>sides[j],Math.round(fps*.19))
   const upright=mid(y,k,23)-mid(y,k,11)>.55*length
   if(!side||(det&&upright&&Math.abs(vote)>.75))side=Math.sign(vote)||1
   const depth=Array(33).fill(0)
   const delta=(i,parent,limit)=>{
     const raw=j=>z(j,i)-z(j,parent)
     return clamp(smooth(k,raw)*.8+raw(k)*.2,-limit,limit)
   }
   const chest=clamp(smooth(k,j=>mid(z,j,11)-mid(z,j,23)),-.32,.32)
   for(const [i,size,d] of [[11,.36,chest],[23,.19,0],[7,.145,chest]]){
     const width=Math.hypot(x(k,i)-x(k,i+1),y(k,i)-y(k,i+1))*scale
     const extent=Math.sqrt(Math.max(0,size**2-width**2))
     const dz=side*.5*(.8*extent+.2*Math.abs(delta(i,i+1,size)))
     depth[i]=d+dz;depth[i+1]=d-dz
   }
   for(let i=0;i<2;i++){
     for(const [end,start,max] of [[13,11,.32],[15,13,.27],[25,23,.44],[27,25,.43],[29,27,.09],[31,29,.24]]){
       depth[end+i]=depth[start+i]+delta(end+i,start+i,max)
     }
   }
   const world=p.map((_,i)=>[round((x(k,i)-mid(x,k,23))*scale),round((y(k,i)-mid(y,k,23))*scale),round(depth[i]),image[i][3]])
   return {image,world,score,det}
 })
 return stabilizeRTM(samples,fps)
}

// A discrete depth bin is less reliable than the measured image bearing.
// Use a short symmetric time window, never reaching across missing detections.
export function stabilizeRTM(samples,fps){
 const radius=Math.max(1,Math.ceil(fps*.08))
 return samples.map((s,k)=>{
   if(!s)return null
   const world=s.world.map((v,j)=>{
     const result=v.slice()
     for(let axis=0;axis<3;axis++){
       let sum=v[axis],total=1
       for(const sign of [-1,1]){
         for(let n=1;n<=radius;n++){
           const p=samples[k+sign*n]
           if(!p||!!p.det!==!!s.det)break
           const weight=Math.exp(-.5*(n/(fps*(axis===2 ? .048 : .025)))**2)*(.4+.6*p.world[j][3])
           sum+=p.world[j][axis]*weight;total+=weight
         }
       }
       result[axis]=round(sum/total)
     }
     return result
   })
   for(const j of [29,30]){
     const dx=world[j+2][0]-world[j][0],dy=world[j+2][1]-world[j][1]
     const visible=Math.min(world[j][3],world[j+2][3])
     // Suppress unstable heel-to-toe depth when the foot is seen side-on.
     const profile=Math.min(1,Math.abs(world[23][2]-world[24][2])/.16)
     const gain=1-profile*Math.min(1,Math.hypot(dx,dy)/.1)*(1-.65*visible)
     world[j+2][2]=round(world[j][2]+gain*(world[j+2][2]-world[j][2]))
   }
   return {...s,world}
 })
}
