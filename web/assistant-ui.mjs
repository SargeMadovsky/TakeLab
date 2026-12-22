import {post} from './rtm.mjs'
import {candidates,buildLayer} from './assistant.mjs'
import {fk} from './rig.mjs'
import {validateChanges} from './assistant-check.mjs'

const links=[[7,15],[10,18],[7,10],[15,18],[7,8],[8,9],[15,16],[16,17],[10,11],[11,12],[18,19],[19,20],[4,5]]
const joints={7:11,15:12,8:13,16:14,9:15,17:16,10:23,18:24,11:25,19:26,12:27,20:28,4:7,5:0}
async function sheet(clip,windows,video,signal){
 const {seek}=await import('./capture.mjs')
 const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d')
 const w=224,h=208
 canvas.width=w*3;canvas.height=h*windows.length
 ctx.fillStyle='#131b25';ctx.fillRect(0,0,canvas.width,canvas.height)
 for(const [i,{a,b,bones}] of windows.entries()){
   for(const [col,k] of [a,Math.round((a+b)*.5),b].entries()){
     signal?.throwIfAborted()
     const sample=clip.samples?.[k],left=col*w,top=i*h
     ctx.save();ctx.translate(left,top);ctx.beginPath();ctx.rect(0,0,w-1,h-1);ctx.clip()
     let project
     if(video){
       await seek(video,k/clip.fps)
       const scale=Math.min(w/video.videoWidth,h/video.videoHeight)
       const dw=video.videoWidth*scale,dh=video.videoHeight*scale
       ctx.drawImage(video,(w-dw)/2,(h-dh)/2,dw,dh)
       if(sample)project=j=>[(w-dw)/2+sample.image[joints[j]][0]*dw,(h-dh)/2+sample.image[joints[j]][1]*dh]
     }else{
       const pose=fk(clip.frames[k]).h,base=pose[1]
       project=j=>[w/2+(pose[j].x-base.x)*83,h/2-(pose[j].y-base.y)*83]
     }
     if(project)for(const [j,l] of links){
       ctx.beginPath();ctx.moveTo(...project(j));ctx.lineTo(...project(l))
       ctx.strokeStyle=bones.includes(j)?'#ffb03e':'#45e3ee'
       ctx.lineWidth=bones.includes(j)?2.5:1;ctx.stroke()
     }
     ctx.fillStyle='#ffffff';ctx.font='bold 12px sans-serif';ctx.fillText('P'+(i+1)+' / '+k,5,15)
     ctx.restore()
   }
 }
 return canvas.toDataURL('image/jpeg',.88)
}

export async function reviewClip(clip,state,video,options,signal){
 const list=candidates(clip,state.a,state.b)
 const windows=list.length?list:[{a:state.a,b:state.b,bones:[]}]
 const data={...options,fps:clip.fps,candidates:list.map(({a,b,area,jumpDeg,returnDeg,confidence,lost})=>
   ({start:a,end:b,area,jumpDeg,returnDeg,confidence,lost}))}
 if(options.vision)data.image=await sheet(clip,windows,video,signal)
 signal?.throwIfAborted()
 const response=await post('review',JSON.stringify(data),signal)
 return validateChanges(clip,state,buildLayer(clip,list,response))
}
const $=id=>document.getElementById(id)
const regions={leftArm:'Левая рука',rightArm:'Правая рука',leftLeg:'Левая нога',rightLeg:'Правая нога',neck:'Шея',spine:'Корпус'}
const actions={keep:'оставить',bridge:'восстановить',soften:'смягчить'}
export function panel(onReview,onToggle,onGo){
 let caps={}
 const mode=()=>$('aiMode').value
 function show(){
   const local=mode()==='local',gpt=mode()==='gpt'
   $('aiLocal').hidden=!local
   $('aiCloud').hidden=!gpt
   $('consent').checked=false
   $('aiNotice').textContent=gpt?caps.gpt?'Передача только после разрешения на один запрос.':'GPT отключён. Нужны OPENAI_API_KEY и TAKELAB_ALLOW_OPENAI=1.':
     local?'Сервер на 127.0.0.1 с поддержкой Chat Completions и JSON Schema.':
     caps.qwen?'Локально на CPU. Кадры останутся на этом компьютере.':'Для установки выполните python scripts/setup_models.py --ai'
   $('aiAuto').disabled=gpt
   if(gpt)$('aiAuto').checked=false
 }
 $('aiMode').onchange=show
 $('aiRun').onclick=onReview
 $('aiApply').onchange=()=>onToggle($('aiApply').checked)
 const engineInfo=()=>{
   $('engineInfo').textContent=!caps.rtm?'RTMW3D-X не установлен. Выполните python scripts/setup_models.py':
     $('engine').value==='rtm'?'DirectML · при недоступности GPU используется CPU.':'MediaPipe Full · в браузере на CPU.'
 }
 $('engine').onchange=engineInfo
 post('status','{}').then(data=>{
   caps=data
   if(!data.rtm)$('engine').value='mp'
   show();engineInfo()
 }).catch(e=>{$('engineInfo').textContent=e.message})
 return {
   options(){
     const type=mode()
     if(type==='gpt'&&(!caps.gpt||!$('consent').checked))throw Error('Для GPT включите доступ и подтвердите отправку одного запроса.')
     const opts={mode:type,model:type==='gpt'?$('gptId').value.trim():$('localId').value.trim(),
        consent:type==='gpt'&&$('consent').checked,vision:$('aiVision').checked,port:Number($('aiPort').value),goal:$('aiGoal').value.trim()}
     $('consent').checked=false
     return opts
   },
   setBusy(value){
     $('aiOptions').disabled=value
     $('aiRun').textContent=value?'Остановить проверку':'Проверить выделение'
   },
   update(clip,state){
     const layer=clip.assistant
     $('aiBadge').textContent=layer?(state.assisted?'Включён':'Проверено'):'Проверка движения'
     $('aiSwitch').hidden=!layer
     $('aiApply').checked=!!state.assisted
     $('aiList').replaceChildren()
     $('aiReport').textContent=''
     if(!layer)return
     const count=layer.choices.filter(c=>c.action!=='keep').length
     $('aiReport').textContent=layer.model+' · '+(layer.vision?'с изображением':'по данным')+' · '+
       (layer.choices.length?'правки '+count+' из '+layer.choices.length:'Нет коротких скачков для правки')+
       (count?(state.assisted?' · включены':' · выключены'):'')
     for(const p of layer.choices){
       const button=document.createElement('button')
       button.textContent=regions[p.area]+' · '+(p.a+1)+(p.b>p.a+2?'–'+(p.b-1):'')+' · '+(p.proposed?'отклонено проверкой':actions[p.action])
       if(p.strength)button.textContent+=' '+Math.round(p.strength*100)+'%'
       button.onclick=()=>onGo(Math.round((p.a+p.b)/2))
       $('aiList').append(button)
     }
   }
 }
}
