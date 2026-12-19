import {review} from './qa.mjs'
import {checkRecovery,recoveredIndices} from './recovery.mjs'
import {checkAssistant} from './assistant.mjs'
import {panel,reviewClip} from './assistant-ui.mjs'
import {canPlant,fullSupport,supports} from './plants.mjs'
import {importTwoT3} from './two-t3.mjs'
import {demo,bones,edit} from './rig.mjs'
import {viewer} from './view.mjs'
import {characterUI} from './character-ui.mjs'
const $=s=>document.getElementById(s), video=$('video'), status=(s,err=false)=>{$('status').textContent=s;$('status').classList.toggle('error',err)}
let recovered=new Set()
let reviewController,trackController
const assistant=panel(runAssistant,enabled=>{
 pause();st.assisted=enabled;$('raw').checked=false;update();assistant.update(clip,st)
 status(enabled?'Слой ИИ включён.':'Слой ИИ выключен. Другие правки сохранены.')
},i=>{pause();frame(i)})
async function runAssistant(){
 if(reviewController){reviewController.abort();return}
 if(busy)return
 const controller=reviewController=new AbortController()
 const controls=['load','choose','track','bake','importT3','in','out','all','aiApply','save']
 const restore=controls.map(id=>$(id).disabled)
 controls.forEach(id=>$(id).disabled=true)
 busy=true;pause();assistant.setBusy(true)
 try{
   const options=assistant.options()
   $('local').textContent=options.mode==='gpt'?'● OpenAI API':'● Локально'
   status('ИИ проверяет движение…')
   $('aiReport').textContent='Анализирую выделение…'
   const layer=await reviewClip(clip,st,loaded?video:null,options,controller.signal)
   controller.signal.throwIfAborted()
   clip.assistant=layer
   st.assisted=layer.choices.some(p=>p.action!=='keep')
   $('raw').checked=false
   update();assistant.update(clip,st)
   status('ИИ · '+$('aiReport').textContent)
 }catch(e){
   const message=controller.signal.aborted?'Проверка остановлена.':e.message
   assistant.update(clip,st);status(message,true)
   $('aiReport').textContent=message
 }finally{
   controls.forEach((id,i)=>$(id).disabled=restore[i])
   busy=false;reviewController=null;assistant.setBusy(false);$('local').textContent='● Локально';syncVideo()
 }
}
window.addEventListener('error',e=>status(e.message,true))
const stage=viewer($('stage'))
let clip,st,processed,cursor=0,playing=false,stamp=0,start=0,loaded=false,busy=false,sourceName='',abort=false
for(let i=1;i<bones.length;i++)$('bone').add(new Option(bones[i].name,i))
$('bone').value=7
function pause(){playing=false;$('play').textContent='▶︎'}
function toggle(){
 if(busy)return
 if(playing)return pause()
 playing=true;stamp=performance.now();start=cursor>=st.b||cursor<st.a?st.a:cursor;$('play').textContent='Ⅱ'
}
function frame(i){
 cursor=Math.min(clip.frames.length-1,Math.max(0,i))
 $('scrub').value=cursor
 const f=($('raw').checked?clip.frames:processed)[cursor]
 stage.pose(f)
 $('time').textContent=String(cursor).padStart(4,'0')+'  /  '+(cursor/clip.fps).toFixed(2)+' с'
 const guided=st.poseKeys&&st.guided!==false&&!$('raw').checked&&cursor>=st.poseKeys[0].k&&cursor<=st.poseKeys.at(-1).k
 $('measure').textContent=guided?'РУЧНАЯ КОРРЕКЦИЯ':recovered.has(cursor)?'ВОССТАНОВЛЕНО':clip.rejected?.includes(cursor)?'ОТБРОШЕНО':clip.source==='demo'?'ИСТОЧНИК · 22 КОСТИ':!f.score?'НЕТ ПОЗЫ':'ВИДИМОСТЬ '+Math.round(f.score*100)+'%'
 if(clip.twoT3&&!clip.twoT3.confidence&&!guided)$('measure').textContent='2T3 · БЕЗ ОЦЕНКИ ВИДИМОСТИ'
 syncVideo()
}
function syncVideo(){
 if(!loaded||busy||video.seeking)return
 const t=cursor/clip.fps
 if(Math.abs(video.currentTime-t)>.0001)video.currentTime=t
}
video.addEventListener('seeked',syncVideo)
function matchCamera(){
 $('projection').value='orthographic'
 stage.projection($('projection').value)
 stage.view(0)
 stage.fit()
}
function splitVideo(split){
 $(split?'workspace':'monitor').append(video)
 $('monitor').hidden=split||video.hidden
 $('split').textContent=split?'Свернуть видео':'Видео рядом с 3D'
 if(split&&loaded)matchCamera()
}
$('split').onclick=()=>splitVideo(video.parentElement.id!=='workspace')
$('speed').onchange=()=>{if(playing){stamp=performance.now();start=cursor}}
function draw(){
 const c=$('wave'),ctx=c.getContext('2d'),n=clip.frames.length
 c.width=c.clientWidth*2;c.height=108
 const w=c.width/n
 ctx.fillStyle='#10141a';ctx.fillRect(0,0,c.width,108);ctx.fillStyle='#283846';ctx.fillRect(st.a*w,0,(st.b-st.a+1)*w,108)
 for(let i=0;i<n;i++){
 const f=clip.frames[i],g=clip.frames[Math.max(0,i-1)]
 let h=Math.min(88,7+f.rot.reduce((s,r,j)=>s+Math.acos(Math.min(1,Math.abs(r.reduce((s,x,k)=>s+x*g.rot[j][k],0)))),0)*clip.fps*3)
 ctx.fillStyle=recovered.has(i)?'#bd9fff':f.score===0?'#f06b5e':f.score<.65?'#ffc376':i>=st.a&&i<=st.b?'#83bcbf':'#394856'
 ctx.fillRect(i*w,54-h/2,Math.max(1,w*.74),h)
 if(!$('raw').checked)for(const bone of supports(processed[i])){
   ctx.fillStyle=bone===12?'#8df4b5':'#85bcff'
   ctx.fillRect(i*w,bone===12?0:6,Math.ceil(w),4)
 }
 }
 for(const c of st.fixes){ctx.fillStyle='#ffac60';ctx.fillRect(c.a*w,98,(c.b-c.a+1)*w,5)}
}
function update(){
 processed=edit(clip,st)
 $('autoPlant').disabled=!canPlant(clip,st)
 $('adaptive').disabled=!st.smooth
 const info=$('plantInfo')
 info.hidden=!st.autoPlant&&!$('autoPlant').disabled
 if(!info.hidden){
   const counts=[12,20].map(i=>processed.slice(st.a,st.b+1).filter(f=>supports(f).includes(i)).length)
   info.textContent=st.stationary?'Для автоопоры выключите режим «На месте».':
     fullSupport(clip)?'Автоопора стоп приостановлена на участке опоры на руки.':
     $('autoPlant').disabled?'Для автоопоры отключите ручные позы.':
     $('raw').checked?'Показан исходник без автоопоры.':
     counts.some(Boolean)?'Опора в выделении, кадров · левая (зелёная) '+counts[0]+' · правая (синяя) '+counts[1]:
     'В выделении нет уверенной опоры.'
 }
 $('smVal').textContent=st.smooth+' кадр.';$('hiVal').textContent=st.lift+' см'
 $('range').textContent=st.a+' — '+st.b+'  ·  '+((st.b-st.a)/clip.fps).toFixed(3)+' с  ·  '+clip.fps+' fps'
 const sel=clip.frames.slice(st.a,st.b+1),lost=sel.filter(f=>!f.score).length,low=sel.filter(f=>f.score&&f.score<.65).length
 const rejected=clip.rejected?.filter(i=>i>=st.a&&i<=st.b).length||0
 $('quality').textContent=clip.source==='demo'?'Синтетическое движение':'Пропуски '+(lost-rejected)+(rejected?' · отброшено '+rejected:'')+' · низкая видимость '+low
 $('quality').className=lost||low?'warn':''
 if(clip.recovery&&lost){
   const n=[...recovered].filter(i=>i>=st.a&&i<=st.b).length
   $('quality').textContent='Пропуски '+(lost-rejected)+' · отброшено '+rejected+' · восстановлено '+n+' из '+lost+' · низкая видимость '+low
 }
 if(clip.twoT3&&!clip.twoT3.confidence)$('quality').textContent='2T3 · без оценки видимости'
 if(st.poseKeys&&st.guided!==false&&!$('raw').checked)$('quality').textContent+=' · ручные позы '+st.poseKeys.filter(p=>p.k>=st.a&&p.k<=st.b).length
 $('edits').textContent=st.fixes.length?st.fixes.map(c=>bones[c.bone].name+' ['+c.a+'–'+c.b+'] '+(c.deg?c.deg.join('/'):'опора')).join(' · '):'Выделите интервал кнопками начала и конца. Опора фиксирует лодыжку сдвигом тела.'
 $('undo').disabled=!st.fixes.length
 draw();frame(cursor)
}
function valid(c,s){
 checkAssistant(c.assistant,c.frames?.length,c.fps)
 if(s?.assisted!==undefined&&(typeof s.assisted!=='boolean'||s.assisted&&!c.assistant))throw Error('Ошибка состояния ассистента')
 if(c.twoT3?.contacts&&(!Array.isArray(c.twoT3.contacts)||c.twoT3.contacts.length!==2||
   !c.twoT3.contacts.every(row=>Array.isArray(row)&&row.length===c.frames.length&&row.every(x=>x===0||x===1))))
   throw Error('Ошибка опор в проекте 2T3')
 const v=(a,n)=>Array.isArray(a)&&a.length===n&&a.every(Number.isFinite)
 if(c.version!==1||!Number.isInteger(c.fps)||c.fps<1||c.fps>120||!Array.isArray(c.frames)||c.frames.length<2||c.frames.length>3601||!c.frames.every(f=>v(f.root,3)&&v(f.hip,3)&&f.rot.length===22&&f.rot.every(r=>v(r,4)&&Math.abs(Math.hypot(...r)-1)<.01)&&Number.isFinite(f.score)))throw Error('Неподдерживаемый файл движения')
 if(c.analysis){
   const {a,b,mid,on,off}=c.analysis
   if(![a,b,mid,on,off].every(i=>Number.isInteger(i)&&i>=0&&i<c.frames.length)||a>on||on>=off||off>b||mid<a||mid>b)throw Error('Ошибка интервала опоры')
 }
 if(c.rejected!==undefined&&(!Array.isArray(c.rejected)||new Set(c.rejected).size!==c.rejected.length||c.rejected.length>c.frames.length||c.rejected.some(i=>!Number.isInteger(i)||!c.frames[i]||c.frames[i].score!==0)))throw Error('Ошибка маски отсчётов')
 if(s){
 if([s.autoPlant,s.adaptive].some(x=>x!==undefined&&typeof x!=='boolean'))throw Error('Ошибка параметров обработки')
 const interval=x=>Number.isInteger(x.a)&&Number.isInteger(x.b)&&x.a>=0&&x.a<=x.b&&x.b<c.frames.length
 if(!interval(s)||s.a===s.b||!Number.isInteger(s.smooth)||s.smooth<0||s.smooth>6||!Number.isFinite(s.lift)||!Array.isArray(s.fixes)||s.fixes.length>200||!s.fixes.every(x=>interval(x)&&Number.isInteger(x.bone)&&x.bone>=1&&x.bone<22&&(x.type==='plant'||(x.type==='joint'&&v(x.deg,3)))))throw Error('Ошибка параметров правки')
 }
}
function init(c,s){
 valid(c,s)
 if(c.recovery!==undefined)checkRecovery(c,c.recovery)
 recovered=new Set(recoveredIndices(c.recovery))
 $('consent').checked=false
 pause();clip=c;st=s||{a:0,b:c.frames.length-1,smooth:c.bones||c.twoT3?0:2,lift:0,stationary:false,fixes:[],
   adaptive:!!c.samples&&!fullSupport(c),autoPlant:!!c.samples&&!fullSupport(c)}
 assistant.update(clip,st)
 for(const id of ['adaptive','autoPlant'])$(id).checked=!!st[id]
 $('guideSwitch').hidden=!st.poseKeys
 $('guided').checked=!!st.poseKeys&&st.guided!==false
 $('smooth').value=st.smooth;$('lift').value=st.lift;$('stationary').checked=st.stationary;$('raw').checked=false
 $('title').textContent=c.name;$('kind').textContent=c.source==='demo'?'ДЕМО':'ЗАПИСЬ';$('scrub').max=c.frames.length-1;cursor=st.a;update()
 const follow=!!(st.poseKeys||c.analysis)
 if($('follow').checked||follow){$('follow').checked=follow;stage.follow(follow)}
}
function tick(now){
 if(playing){
 const n=st.b-st.a+1
 const k=st.a+((start-st.a+Math.floor((now-stamp)/1000*clip.fps*Number($('speed').value)))%n)
 if(cursor!==k)frame(k)
 }
 requestAnimationFrame(tick)
}
init(demo());frame(40);requestAnimationFrame(tick)
const characters=characterUI(stage,{status,save,pause,motion})
new ResizeObserver(draw).observe($('strip'))
$('play').onclick=toggle
$('back').onclick=()=>{pause();frame(cursor-1)};$('next').onclick=()=>{pause();frame(cursor+1)}
$('scrub').oninput=e=>{pause();frame(+e.target.value)}
$('in').onclick=()=>{pause();st.a=Math.min(cursor,st.b-1);update()};$('out').onclick=()=>{pause();st.b=Math.max(cursor,st.a+1);update()}
$('all').onclick=()=>{pause();st.a=0;st.b=clip.frames.length-1;update()}
for(const k of ['smooth','lift','stationary'])$(k).oninput=()=>{st.smooth=+$('smooth').value;st.lift=+$('lift').value;st.stationary=$('stationary').checked;update()}
$('guided').onchange=()=>{st.guided=$('guided').checked;$('raw').checked=false;update()}
for(const id of ['adaptive','autoPlant'])$(id).onchange=()=>{st[id]=$(id).checked;$('raw').checked=false;update()}
$('raw').onchange=()=>{update();if($('raw').checked)status('Просмотр исходной позы. Экспорт всегда включает правки.')}
document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>stage.view(b.dataset.view))
$('home').onclick=stage.reset
$('follow').onchange=()=>stage.follow($('follow').checked)
function fix(c){pause();if(st.fixes.length>=200)return status('Лимит правок',true);st.fixes.push({...c,a:st.a,b:st.b});$('raw').checked=false;update();status('Правка применена. Кнопка «Весь клип» восстановит границы экспорта.')}
$('apply').onclick=()=>fix({type:'joint',bone:+$('bone').value,deg:['rx','ry','rz'].map(id=>Math.max(-180,Math.min(180,+$(id).value||0)))})
document.querySelectorAll('[data-foot]').forEach(b=>b.onclick=()=>fix({type:'plant',bone:+b.dataset.foot}))
$('undo').onclick=()=>{st.fixes.pop();update()}
function save(blob,suffix,name=clip.name){
 const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=String(name).replace(/[^а-яёa-z0-9_-]/gi,'_').slice(0,56)+suffix;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}
function motion(){
 return {version:1,name:clip.name,source:clip.source,fps:clip.fps,bones,frames:processed.slice(st.a,st.b+1)}
}
$('motion').onclick=()=>save(new Blob([JSON.stringify(motion())]),'_Motion.json')
$('qa').onclick=()=>save(new Blob([JSON.stringify(review(motion().frames,st,clip.fps,clip.rejected,clip.recovery),null,2)]),'_QA.json')
$('save').onclick=()=>save(new Blob([JSON.stringify({...clip,state:st,character:characters.project()})]),'.take.json')
$('load').onclick=()=>$('proj').click()
function detachVideo(){
 loaded=false;video.hidden=true;$('split').hidden=true;splitVideo(false)
 if(video.src){video.onerror=video.onloadeddata=null;URL.revokeObjectURL(video.src);video.removeAttribute('src');video.load()}
 $('track').disabled=true
}
$('importT3').onclick=()=>$('t3Files').click()
$('t3Files').onchange=async e=>{
 try{
   const files=[...e.target.files]
   if(!files.length)return
   const glb=files.find(f=>/\.glb$/i.test(f.name)),report=files.find(f=>/\.json$/i.test(f.name))
   if(!glb||files.length!==(report?2:1)||files.some(f=>f.size>48000000))
     throw Error('Выберите один GLB 2T3 и при желании его _report.json. До 48 МБ на файл.')
   const c=importTwoT3(await glb.arrayBuffer(),glb.name,report?JSON.parse(await report.text()):null)
   valid(c);detachVideo();init(c);characters.capture(false)
   $('source').textContent='2T3 · '+glb.name+(report?' · с отчётом':' · без отчёта')+' · 22 кости'
   status('Движение 2T3 загружено. Пальцы рук и предметы в клип не входят.')
 }catch(err){status(err.message,true)}finally{e.target.value=''}
}
$('proj').onchange=async e=>{
 try{
 const file=e.target.files[0];if(!file)return
 if(file.size>48000000)throw Error('Файл больше 48 МБ')
 const c=JSON.parse(await file.text());valid(c,c.state)
 if(c.state?.poseKeys)edit(c,{...c.state,guided:true})
 detachVideo();$('source').textContent='Проект открыт. Исходное видео не встроено.'
 init(c,c.state);status('Движение загружено');characters.restore(c.character,fullSupport(c))
 }catch(e){status(e.message,true)}finally{e.target.value=''}
}
$('choose').onclick=()=>$('videoFile').click()
$('videoFile').onchange=e=>{
 const file=e.target.files[0];if(!file)return
 pause();loaded=false;$('track').disabled=true
 if(video.src)URL.revokeObjectURL(video.src)
 video.onloadeddata=()=>{
 const ok=video.duration>0&&video.duration<=60
 $('source').textContent=file.name+' · '+video.videoWidth+' × '+video.videoHeight+' · '+video.duration.toFixed(2)+' с'
 $('track').disabled=!ok;video.hidden=false;$('split').hidden=false;splitVideo(false)
 if(ok && clip.source==='video' && clip.name===sourceName && Math.abs(video.duration-clip.frames.length/clip.fps)<=2/clip.fps){
 loaded=true;syncVideo();status('Исходное видео синхронизировано с проектом.');return
 }
 status(ok?'Пока показан предыдущий клип. Нажмите «Извлечь движение» для нового видео.':'Нужен фрагмент до 60 секунд',!ok)
 }
 video.onerror=()=>status('Видео не читается браузером. Используйте MP4/H.264 или WebM.',true)
 sourceName=file.name.replace(/\.[^.]*$/,'');video.src=URL.createObjectURL(file);e.target.value=''
}
$('track').onclick=async()=>{
 if(busy){abort=true;trackController?.abort();return}
 trackController=new AbortController()
 let auto=false
 busy=true;pause();loaded=false;abort=false
 const controls=['load','choose','bake','fps','importT3','useFlow','useRecovery','engine','aiRun','aiOptions']
 for(const k of controls)$(k).disabled=true
 $('track').textContent='Остановить';$('progress').hidden=false;$('progress').value=0
 try{
 status('Запуск локальной модели…')
 const {extract}=await import('./capture.mjs')
 const c=await extract(video,+$('fps').value,sourceName,(i,n,retry)=>{
 if(abort)throw Error('Обработка остановлена')
 const phase=retry==='recovery'?'Восстановление поз':retry==='flow'?'Оптический поток':retry?'Проверка сторон тела':'Извлечение позы'
 $('progress').value=i/n;status(phase+' · '+i+' / '+n)
 },$('useFlow').checked,$('useRecovery').checked,$('engine').value,trackController.signal)
 if(abort)throw Error('Обработка остановлена')
 loaded=true;init(c)
 $('engineInfo').textContent=(c.engine.id==='rtmw3d-x'?'RTMW3D-X':'MediaPipe Full')+' · '+c.engine.backend+' · '+c.frames.length+' кадров'
 auto=$('aiAuto').checked&&$('aiMode').value!=='gpt'
 characters.capture(fullSupport(c))
 matchCamera()
 const weak=c.frames.filter(f=>f.score<.65).length
 const adjusted=new Set(c.flow?.turns.map(t=>t.k))
 for(const {a,b} of c.flow?.spans??[])for(let k=a+1;k<b;k++)adjusted.add(k)
 const result=(adjusted.size?' Кадров с поправками суставов — '+adjusted.size+'.':'')+
   (recovered.size?' Восстановлено поз — '+recovered.size+'. Они отмечены фиолетовым.':'')
 status('Движение извлечено.'+result+(weak>c.frames.length/2?' На большей части записи тело видно плохо. Сравните позы с видео.':' Проверьте результат в режиме «Видео рядом с 3D».'),weak>c.frames.length/2)
 }catch(e){status(abort?'Обработка остановлена':e.message,true)}finally{
 busy=false;for(const k of controls)$(k).disabled=false
 $('track').textContent='Извлечь движение';$('progress').hidden=true;frame(cursor)
 trackController=null
 }
 if(auto)await runAssistant()
}
$('bake').onclick=async()=>{
 pause();$('bake').disabled=true;$('track').disabled=true;$('load').disabled=true;$('choose').disabled=$('importT3').disabled=true
 try{
 status('Blender записывает ключи и экспортирует скелет…')
 const data=motion()
 const r=await fetch('/bake',{method:'POST',headers:{'X-TakeLab':'1','Content-Type':'application/json'},body:JSON.stringify({motion:data,qa:review(data.frames,st,clip.fps,clip.rejected,clip.recovery)})})
 if(!r.ok)throw Error('Blender не завершил экспорт. Проверьте окно запуска. HTTP '+r.status)
 save(await r.blob(),'_3D.zip');status('В архиве — Take.fbx, Take.blend, Motion.json и QA.json')
 }catch(e){status(e.message,true)}finally{$('bake').disabled=false;$('load').disabled=false;$('choose').disabled=$('importT3').disabled=false;$('track').disabled=video.hidden||!video.duration||video.duration>60}
}
$('sheet').onclick=()=>{
 pause()
 const fps=+$('rate').value, n=Math.max(1,Math.ceil((st.b-st.a)/clip.fps*fps-1e-6))
 if(n>128)return status('Более 128 кадров. Сократите выделение или уменьшите частоту.',true)
 const fs=Array.from({length:n},(_,i)=>processed[Math.min(st.b,st.a+Math.round(i*clip.fps/fps))])
 stage.sheet(fs).toBlob(blob=>save(blob,'_'+fps+'fps_'+n+'frames.png'))
 frame(cursor);status(n+' кадров при '+fps+' fps, 256 × 256. Чтение по строкам слева направо.')
}
document.onkeydown=e=>{
 if($('mapDialog').open||['INPUT','SELECT','BUTTON','TEXTAREA'].includes(e.target.tagName))return
 if(e.code==='Space'){e.preventDefault();toggle()}
 if(e.key==='ArrowLeft')$('back').click();if(e.key==='ArrowRight')$('next').click()
}
