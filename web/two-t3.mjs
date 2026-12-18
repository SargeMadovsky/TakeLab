import {Quaternion} from './vendor/three.module.js'
import {readGLB} from './character.mjs'

// Only the original 2T3 humanoid export. No scene instantiation or resource loads.
const limbs=['Shoulder','Arm','ForeArm','Hand','UpLeg','Leg','Foot','ToeBase']
const names=['Hips','Spine','Spine1','Spine2','Neck','Head',
 ...['Left','Right'].flatMap(side=>limbs.map(name=>side+name))]
const fail=message=>{throw Error('2T3 · '+message)}
const integer=x=>Number.isSafeInteger(x)&&x>=0
function readReport(report,file,n,rate){
 if(!report)return {}
 const person=report.people?.find(p=>p.files?.includes(file))
 if(!person||person.frames!==n||!integer(person.start)||!Number.isFinite(report.fps)||
    Math.abs(report.fps-rate)>.001||!Array.isArray(person.contacts)||person.contacts.length!==2||
    !person.contacts.every(a=>Array.isArray(a)&&a.length===n&&a.every(x=>x===0||x===1)))
   fail('Выберите отчёт от того же GLB с исходным именем файла.')
 const body=person.confidence?.body?.slice(person.start,person.start+n)
 if(body&&(!Array.isArray(body)||body.length!==n||body.some(v=>!Number.isFinite(v)||v<0||v>1)))
   fail('Ошибка оценок видимости в отчёте.')
 return {body,contacts:person.contacts,start:person.start}
}
export function importTwoT3(buffer,file,report){
 const {json:g,bin}=readGLB(buffer)
 if(g.asset?.generator!=='ComfyUI-2T3-Mocap'||g.animations?.length!==1||
    g.buffers?.length!==1||g.buffers[0].uri!==undefined)fail('Нужен исходный GLB из 2T3 Mocap Export.')
 const anim=g.animations[0],nodes=g.nodes
 const ids=names.map(name=>nodes.findIndex(node=>node.name===name))
 if(ids.includes(-1))fail('Выберите скелет humanoid или humanoid (fingers).')
 const parents=[-1,0,1,2,3,4,...[6,14].flatMap(j=>[3,j,j+1,j+2,0,j+4,j+5,j+6])]
 for(const [j,id] of ids.entries()){
   const node=nodes[id]
   if((j&&!nodes[ids[parents[j]]].children?.includes(id))||node.matrix||node.rotation||node.scale||
      !Array.isArray(node.translation)||node.translation.length!==3||!node.translation.every(Number.isFinite))
     fail('Скелет изменён. Загрузите оригинал из 2T3.')
 }
 const length=j=>Math.hypot(...nodes[ids[j]].translation)
 const legs=(length(11)+length(12)+length(19)+length(20))/2
 if(legs<.1||legs>4)fail('Некорректная длина ног.')
 const scale=.875/legs
 function values(index,width){
   const a=g.accessors[index],v=g.bufferViews[a?.bufferView]
   const start=v?.byteOffset??0,offset=a?.byteOffset??0
   if(!a||!v||v.buffer!==0||v.byteStride||a.sparse||a.componentType!==5126||
      a.type!==({1:'SCALAR',3:'VEC3',4:'VEC4'})[width]||!integer(a.count)||a.count<2||a.count>3601||
      !integer(start)||!integer(offset)||!integer(v.byteLength)||start+v.byteLength>bin.length||
      offset+a.count*width*4>v.byteLength||(start+offset)%4)fail('Ошибка буфера ключей или длины клипа.')
   const data=new Float32Array(bin.buffer,bin.byteOffset+start+offset,a.count*width)
   if(!data.every(Number.isFinite))fail('В ключах есть пропуск.')
   return data
 }
 let input
 function channel(id,path){
   const ch=anim.channels.find(c=>c.target.node===id&&c.target.path===path)
   const s=anim.samplers[ch?.sampler]
   if(!s||s.interpolation!=='LINEAR'||(input!==undefined&&input!==s.input))fail('Неподдерживаемые каналы анимации.')
   input=s.input
   return values(s.output,path==='rotation'?4:3)
 }
 const hips=channel(ids[0],'translation'),rot=ids.map(id=>channel(id,'rotation'))
 const times=values(input,1),n=times.length,duration=times[n-1],rate=(n-1)/duration,fps=Math.round(rate)
 if(hips.length!==3*n||rot.some(a=>a.length!==4*n)||!Number.isFinite(rate)||fps<1||fps>120||
    times.some((t,i)=>Math.abs(t-i/rate)>.0001))fail('Нужна равномерная частота от 1 до 120 кадров/с.')
 const meta=readReport(report,file,n,rate)
 const count=Math.round(duration*fps)+1
 if(count<2||count>3601)fail('Допустимо от 2 до 3601 кадра.')
 const contacts=meta.contacts?[[],[]]:undefined
 const frames=Array.from({length:count},(_,k)=>{
   const t=k*(n-1)/(count-1),a=Math.floor(t),b=Math.min(n-1,a+1),w=t-a
   const r=rot.map(data=>{
     const q=i=>{
       const v=new Quaternion().fromArray(data,4*i)
       if(Math.abs(v.length()-1)>.001)fail('Некорректный поворот.')
       return v.normalize()
     }
     return q(a).slerp(q(b),w)
   })
   const h=i=>scale*((1-w)*hips[3*a+i]+w*hips[3*b+i])
   const j=Math.round(t)
   contacts?.forEach((c,i)=>c.push(meta.contacts[i][j]))
   // TakeLab has a separate Root and two spine joints instead of three.
   const angles=[new Quaternion(),r[0],r[1],r[2].multiply(r[3]),...r.slice(4)]
   return {root:[h(0)-scale*hips[0],0,h(2)-scale*hips[2]],hip:[0,h(1)-.96,0],
     rot:angles.map(q=>q.toArray()),score:meta.body?.[j]??1}
 })
 return {version:1,source:'video',name:file.replace(/\.glb$/i,''),fps,frames,
   twoT3:{file,scale,originalFps:rate,contacts,start:meta.start,confidence:!!meta.body}}
}
