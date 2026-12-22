import {review} from './qa.mjs'
import {flightPhase} from './flight.mjs'
import {checkRecovery,recoveredIndices} from './recovery.mjs'
import {checkAssistant} from './assistant.mjs'
import {panel,reviewClip} from './assistant-ui.mjs'
import {canPlant,fullSupport,supports} from './plants.mjs'
import {tiltAngle} from './tilt.mjs'
import {importTwoT3} from './two-t3.mjs'
import {demo,bones,edit} from './rig.mjs'
import {workspace,scenes,icon,pressed} from './studio.mjs'
import {timeline} from './timeline.mjs'
import {flatStudio,checkFlat} from './flat.mjs'
import {characterUI} from './character-ui.mjs'
const $=s=>document.getElementById(s), video=$('video')
let timer,previous
function status(message,err=false){
 const box=$('status')
 box.textContent=message;box.classList.toggle('error',err);box.classList.add('show')
 clearTimeout(timer)
 timer=setTimeout(()=>box.classList.remove('show'),err?7500:3200)
}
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
const ui=workspace(),stage=scenes()
let clip,st,processed,cursor=0,playing=false,stamp=0,start=0,loaded=false,busy=false,sourceName='',abort=false
let flat,redo=[]
const get=()=>({clip,processed,st,cursor,loaded,busy,recovered,flat,playing})
const jump=i=>{pause();frame(i)}
const strip=timeline(get,jump)
flat=flatStudio({get,save,status,jump,pause,refresh:()=>{history();draw();frame(cursor)},ui})
for(let i=1;i<bones.length;i++)$('bone').add(new Option(bones[i].name,i))
$('bone').value=7
function pause(){
 const wasPlaying=playing
 playing=false;video.pause();icon($('play'),'Play')
 if(clip)syncVideo()
 if(wasPlaying&&flat.active)flat.show()
}
function toggle(){
 if(busy)return
 if(playing)return pause()
 playing=true;stamp=performance.now();start=cursor>=st.b||cursor<st.a?st.a:cursor;icon($('play'),'Pause')
 if(loaded){
   video.currentTime=start/clip.fps
   video.playbackRate=+$('speed').value
   video.play().catch(()=>{if(playing&&loaded){pause();status('Не удалось запустить видео',true)}})
 }
}
function frame(i){
 cursor=Math.min(clip.frames.length-1,Math.max(0,i))
 $('scrub').value=cursor
 const f=($('raw').checked?clip.frames:processed)[cursor]
 if(!flat.active)stage.pose(f)
 flat.show()
 strip.position()
 const sec=cursor/clip.fps
 $('time').innerHTML='<b>'+String(cursor).padStart(4,'0')+'</b> / '+String(clip.frames.length-1).padStart(4,'0')+'<span>   │  '+String(Math.floor(sec/60)).padStart(2,'0')+':'+(sec%60).toFixed(3).padStart(6,'0')+'</span>'
 const guided=st.poseKeys&&st.guided!==false&&!$('raw').checked&&cursor>=st.poseKeys[0].k&&cursor<=st.poseKeys.at(-1).k
 $('measure').textContent=guided?'РУЧНАЯ КОРРЕКЦИЯ':recovered.has(cursor)?'ВОССТАНОВЛЕНО':clip.rejected?.includes(cursor)?'ОТБРОШЕНО':clip.source==='demo'?'ИСТОЧНИК · 22 КОСТИ':!f.score?'НЕТ ПОЗЫ':'ВИДИМОСТЬ '+Math.round(f.score*100)+'%'
 if(clip.twoT3&&!clip.twoT3.confidence&&!guided)$('measure').textContent='2T3 · БЕЗ ОЦЕНКИ ВИДИМОСТИ'
 const phase=flightPhase(f)?.phase
 if(phase)$('measure').textContent={takeoff:'ОТТАЛКИВАНИЕ',air:'ПОЛЁТ',landing:'ПРИЗЕМЛЕНИЕ'}[phase]+' · '+Math.round(f.score*100)+'%'
 $('measure').dataset.state=recovered.has(cursor)?'restored':!f.score?'bad':'ok'
 if(clip.source==='demo')$('measure').textContent=''
 syncVideo()
}
function syncVideo(){
 if(!loaded||busy||playing||video.seeking)return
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
$('split').onclick=matchCamera
$('speed').onchange=()=>{if(playing){stamp=performance.now();start=cursor;video.playbackRate=+$('speed').value}}
function draw(){strip.draw()}
function tracks(){stage.tracks($('raw').checked?clip.frames:processed,$('contacts').checked,$('trails').checked)}
$('contacts').onchange=$('trails').onchange=tracks
function history(){
 $('undo').disabled=flat.active?!flat.canUndo():!st.fixes.length
 $('redo').disabled=flat.active?!flat.canRedo():!redo.length
 $('undoFix').disabled=!st.fixes.length
}
function update(){
 processed=edit(clip,st)
 $('autoPlant').disabled=!canPlant(clip,st)
 $('adaptive').disabled=!st.smooth
 $('limitKnees').disabled=!!st.limitJoints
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
   if(!$('raw').checked){
     const events=[...new Set(processed.slice(st.a,st.b+1).map(f=>flightPhase(f)?.event).filter(Boolean))]
     for(const {takeoff,landing} of events)info.textContent+=' · Полёт '+(takeoff+1)+'–'+(landing-1)+', приземление '+landing
   }
 }
 $('smVal').textContent=st.smooth+' кадр.';$('hiVal').textContent=st.lift+' см'
 $('tiltVal').textContent=(st.tilt||0)+'°';$('tiltBody').disabled=!st.tilt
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
 stage.bounds(clip.source==='demo'?null:$('raw').checked?clip.frames:processed)
 tracks();flat.invalidate();history()
 draw();frame(cursor)
}
function valid(c,s){
 checkFlat(c.projection2d,c.frames?.length)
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
 if(c.recovery!==undefined)checkRecovery(c,c.recovery)
 if(s){
 tiltAngle(s)
 if([s.autoPlant,s.adaptive,s.limitKnees,s.limitJoints].some(x=>x!==undefined&&typeof x!=='boolean'))throw Error('Ошибка параметров обработки')
 const interval=x=>Number.isInteger(x.a)&&Number.isInteger(x.b)&&x.a>=0&&x.a<=x.b&&x.b<c.frames.length
 if(!interval(s)||s.a===s.b||!Number.isInteger(s.smooth)||s.smooth<0||s.smooth>6||!Number.isFinite(s.lift)||!Array.isArray(s.fixes)||s.fixes.length>200||!s.fixes.every(x=>interval(x)&&Number.isInteger(x.bone)&&x.bone>=1&&x.bone<22&&(x.type==='plant'||(x.type==='joint'&&v(x.deg,3)))))throw Error('Ошибка параметров правки')
 }
}
function init(c,s){
 valid(c,s)
 recovered=new Set(recoveredIndices(c.recovery))
 $('consent').checked=false
 // Outside the first and the last pose of a video the person is not visible.
 const seen=c.samples?c.frames.flatMap((f,k)=>f.score?[k]:[]):[],last=c.frames.length-1
 const [a,b]=seen.length>1?[seen[0],seen.at(-1)]:[0,last]
 pause();redo=[];clip=c;st=s||{a,b,smooth:c.bones||c.twoT3?0:2,lift:0,stationary:false,fixes:[],
   adaptive:!!c.samples&&!fullSupport(c),autoPlant:!!c.samples&&!fullSupport(c),limitKnees:!!c.samples&&!fullSupport(c),limitJoints:!!c.samples&&!fullSupport(c)}
 assistant.update(clip,st)
 for(const id of ['adaptive','autoPlant','limitKnees','limitJoints'])$(id).checked=!!st[id]
 $('guideSwitch').hidden=!st.poseKeys
 $('guided').checked=!!st.poseKeys&&st.guided!==false
 $('smooth').value=st.smooth;$('lift').value=st.lift;$('stationary').checked=st.stationary;$('raw').checked=false
 $('tilt').value=st.tilt??0;$('tiltBody').checked=!!st.tiltBody
 $('title').textContent=c.name;$('kind').textContent=c.source==='demo'?'Демо':c.twoT3?'2T3':'Дубль'
 $('magnification').value=1;cursor=st.a
 if(video.hidden){
   $('sourceLabel').textContent=c.source==='demo'?'Jab · раскадровка':'Загрузить видео'
   $('videoMeta').textContent=c.source==='demo'?'Демо · 30 к/с':'Нет видео'
 }
 flat.restore(c.projection2d)
 update()
 const follow=!!(st.poseKeys||c.analysis)
 if($('follow').checked||follow){$('follow').checked=follow;stage.follow(follow)}
 stage.fit()
}
function tick(now){
 if(playing){
 let k=loaded?Math.floor(video.currentTime*clip.fps+1e-4):start+Math.floor((now-stamp)/1000*clip.fps*Number($('speed').value))
 if(k>st.b||loaded&&video.ended){
   const repeat=pressed('loop')
   pause();frame(repeat?st.a:st.b);if(repeat)toggle()
 }else if(k>=st.a&&cursor!==k)frame(k)
 }
 requestAnimationFrame(tick)
}
init(demo());frame(40);requestAnimationFrame(tick)
const characters=characterUI(stage,{status,save,pause,motion})
characters.builtin()
$('first').onclick=()=>jump(st.a);$('last').onclick=()=>jump(st.b)
$('demo').onclick=()=>{
 if(busy)return
 detachVideo();init(demo());frame(40);characters.builtin();matchCamera()
 $('source').textContent='Демонстрационный дубль с раскадровкой.'
}
$('play').onclick=toggle
$('back').onclick=()=>{pause();frame(cursor-1)};$('next').onclick=()=>{pause();frame(cursor+1)}

$('in').onclick=()=>{pause();st.a=Math.min(cursor,st.b-1);update()};$('out').onclick=()=>{pause();st.b=Math.max(cursor,st.a+1);update()}
$('all').onclick=()=>{pause();st.a=0;st.b=clip.frames.length-1;update()}
for(const k of ['smooth','lift','stationary'])$(k).oninput=()=>{st.smooth=+$('smooth').value;st.lift=+$('lift').value;st.stationary=$('stationary').checked;update()}
$('tilt').oninput=$('tiltBody').onchange=()=>{st.tilt=+$('tilt').value;st.tiltBody=$('tiltBody').checked;$('raw').checked=false;update()}
$('guided').onchange=()=>{st.guided=$('guided').checked;$('raw').checked=false;update()}
for(const id of ['adaptive','autoPlant','limitKnees','limitJoints'])$(id).onchange=()=>{st[id]=$(id).checked;$('raw').checked=false;update()}
$('raw').onchange=()=>{update();if($('raw').checked)status('Просмотр исходной позы. Экспорт всегда включает правки.')}
document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>stage.view(b.dataset.view))
$('home').onclick=stage.reset
$('follow').onchange=()=>stage.follow($('follow').checked)
function fix(c){pause();if(st.fixes.length>=200)return status('Лимит правок',true);redo=[];st.fixes.push({...c,a:st.a,b:st.b});$('raw').checked=false;update();status('Правка применена. Кнопка «Весь клип» восстановит границы экспорта.')}
$('apply').onclick=()=>fix({type:'joint',bone:+$('bone').value,deg:['rx','ry','rz'].map(id=>Math.max(-180,Math.min(180,+$(id).value||0)))})
document.querySelectorAll('[data-foot]').forEach(b=>b.onclick=()=>fix({type:'plant',bone:+b.dataset.foot}))
function undoFix(){if(st.fixes.length){pause();redo.push(st.fixes.pop());update()}}
$('undoFix').onclick=undoFix
$('undo').onclick=()=>flat.active?flat.undo():undoFix()
$('redo').onclick=()=>{if(flat.active)flat.redo();else if(redo.length){pause();st.fixes.push(redo.pop());update()}}
function save(blob,suffix,name=clip.name){
 const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=String(name).replace(/[^а-яёa-z0-9_-]/gi,'_').slice(0,56)+suffix;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}
function motion(){
 return {version:1,name:clip.name,source:clip.source,fps:clip.fps,bones,frames:processed.slice(st.a,st.b+1)}
}
$('motion').onclick=()=>save(new Blob([JSON.stringify(motion())]),'_Motion.json')
$('qa').onclick=()=>save(new Blob([JSON.stringify(review(motion().frames,st,clip.fps,clip.rejected,clip.recovery),null,2)]),'_QA.json')
function snapshot(){return {...clip,state:st,character:characters.project(),projection2d:flat.project()}}
$('save').onclick=()=>save(new Blob([JSON.stringify(snapshot())]),'.take.json')
$('previous').onclick=()=>{
 if(!previous||busy)return
 const current=snapshot(),c=previous
 loaded=!video.hidden&&c.name===sourceName&&Math.abs(video.duration-c.frames.length/c.fps)<=2/c.fps
 video.controls=!loaded
 init(c,c.state)
 characters.restore(c.character,fullSupport(c))
 previous=current
 $('previous').textContent='Вернуть дубль · '+current.name
 status('Дубль восстановлен. Текущий вариант доступен в меню проекта.')
}
$('load').onclick=()=>$('proj').click()
function detachVideo(){
 loaded=false;video.hidden=true;video.controls=false;strip.connect(null);ui.layout()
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
 pause();loaded=false;$('track').disabled=true;strip.connect(null);video.hidden=true
 if(video.src)URL.revokeObjectURL(video.src)
 video.onloadeddata=()=>{
 const ok=video.duration>0&&video.duration<=60
 $('source').textContent=file.name+' · '+video.videoWidth+' × '+video.videoHeight+' · '+video.duration.toFixed(2)+' с'
 $('track').disabled=!ok;video.hidden=false;video.controls=true;ui.layout()
 $('sourceLabel').textContent=file.name
 $('videoMeta').textContent=video.videoWidth+' × '+video.videoHeight+' · '+video.duration.toFixed(2)+' с'
 if(ok)strip.connect(video.src)
 strip.position(true)
 if(ok && clip.source==='video' && clip.name===sourceName && Math.abs(video.duration-clip.frames.length/clip.fps)<=2/clip.fps){
 loaded=true;video.controls=false;matchCamera();frame(cursor);syncVideo();status('Исходное видео синхронизировано с проектом.');return
 }
 status(ok?'Пока показан предыдущий клип. Нажмите «Распознать в 3D» для нового видео.':'Нужен фрагмент до 60 секунд',!ok)
 }
 video.onerror=()=>{detachVideo();strip.position(true);status('Видео не читается браузером. Используйте MP4/H.264 или WebM.',true)}
 sourceName=file.name.replace(/\.[^.]*$/,'');video.src=URL.createObjectURL(file);e.target.value=''
}
$('track').onclick=async()=>{
 if(busy){abort=true;trackController?.abort();return}
 trackController=new AbortController()
 let auto=false
 const wasLoaded=loaded
 busy=true;pause();video.controls=false;loaded=false;abort=false
 $('track').setAttribute('aria-label','Остановить распознавание')
 const controls=['load','choose','bake','fps','importT3','useFlow','useRecovery','engine','aiRun','aiOptions']
 for(const k of controls)$(k).disabled=true
 $('track').querySelector('span').textContent='Остановить';$('progress').hidden=false;strip.position();$('progress').value=0
 try{
 status('Запуск локальной модели…')
 const {extract}=await import('./capture.mjs')
 const c=await extract(video,+$('fps').value,sourceName,(i,n,retry)=>{
 if(abort)throw Error('Обработка остановлена')
 const phase=retry==='recovery'?'Восстановление поз':retry==='flow'?'Оптический поток':retry?'Проверка сторон тела':'Извлечение позы'
 $('progress').value=i/n;status(phase+' · '+i+' / '+n)
 },$('useFlow').checked,$('useRecovery').checked,$('engine').value,trackController.signal)
 if(abort)throw Error('Обработка остановлена')
 const before=snapshot()
 loaded=true;init(c);video.controls=false
 previous=before
 $('previous').hidden=false
 $('previous').textContent='Вернуть дубль · '+before.name
 $('engineInfo').textContent=(c.engine.id==='rtmw3d-x'?'RTMW3D-X':'MediaPipe Full')+' · '+c.engine.backend+' · '+c.frames.length+' кадров'
 auto=$('aiAuto').checked&&$('aiMode').value!=='gpt'
 characters.capture(fullSupport(c))
 matchCamera()
 const weak=c.frames.filter(f=>f.score<.65).length
 const adjusted=new Set(c.flow?.turns.map(t=>t.k))
 for(const {a,b} of c.flow?.spans??[])for(let k=a+1;k<b;k++)adjusted.add(k)
 const result=(adjusted.size?' Кадров с поправками суставов — '+adjusted.size+'.':'')+
   (recovered.size?' Восстановлено поз — '+recovered.size+'. Они отмечены фиолетовым.':'')+
   (st.a||st.b<c.frames.length-1?' Края без позы не вошли в выделение '+st.a+'–'+st.b+'.':'')
 status('Движение извлечено.'+result+(weak>c.frames.length/2?' На большей части записи тело видно плохо. Сравните позы с видео.':' Проверьте результат рядом с видео.'),weak>c.frames.length/2)
 }catch(e){loaded=wasLoaded;video.controls=!loaded;status(abort?'Обработка остановлена':e.message,true)}finally{
 busy=false;for(const k of controls)$(k).disabled=false
 $('track').querySelector('span').textContent='Распознать в 3D';$('progress').hidden=true;frame(cursor)
 $('track').setAttribute('aria-label','Распознать движение в 3D')
 trackController=null
 }
 if(auto)await runAssistant()
}
$('bake').onclick=async()=>{
 pause();$('bake').disabled=true;$('track').disabled=true;$('load').disabled=true;$('choose').disabled=$('importT3').disabled=$('aiRun').disabled=true
 try{
 status('Blender записывает ключи и экспортирует скелет…')
 const data=motion()
 const r=await fetch('/bake',{method:'POST',headers:{'X-TakeLab':'1','Content-Type':'application/json'},body:JSON.stringify({motion:data,qa:review(data.frames,st,clip.fps,clip.rejected,clip.recovery)})})
 if(!r.ok)throw Error('Blender не завершил экспорт. Проверьте окно запуска. HTTP '+r.status)
 save(await r.blob(),'_3D.zip');status('В архиве — Take.fbx, Take.blend, Motion.json и QA.json')
 }catch(e){status(e.message,true)}finally{$('bake').disabled=false;$('load').disabled=false;$('choose').disabled=$('importT3').disabled=$('aiRun').disabled=false;$('track').disabled=video.hidden||!video.duration||video.duration>60}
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
 if($('mapDialog').open||e.defaultPrevented||['INPUT','SELECT','TEXTAREA'].includes(e.target.tagName))return
 if(e.code==='Space'&&e.target.tagName==='BUTTON')return
 if(e.ctrlKey&&e.code==='KeyZ'){e.preventDefault();$(e.shiftKey?'redo':'undo').click();return}
 if(e.code==='Space'){e.preventDefault();toggle()}
 if(e.key==='ArrowLeft')$('back').click();if(e.key==='ArrowRight')$('next').click()
}
