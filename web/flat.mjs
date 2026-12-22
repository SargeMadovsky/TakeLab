import {joints,project,corrected,rig,puppet} from './sprite.mjs'
const $=id=>document.getElementById(id)
const rates=[8,10,12,15,24,30,60]
const angles=[0,90,-90,180,45]
export function checkFlat(p,count){
 if(p===undefined)return
 const validKey=k=>k&&Number.isInteger(k.joint)&&Object.hasOwn(joints,k.joint)&&Number.isInteger(k.frame)&&k.frame>=0&&k.frame<count&&[k.x,k.y].every(v=>Number.isFinite(v)&&Math.abs(v)<=512)
 if(!p||p.version!==1||!rates.includes(p.rate)||!angles.includes(p.angle)||typeof p.lock!=='boolean'||
    [p.active,p.center].some(v=>v!==undefined&&typeof v!=='boolean')||
    !['ren','custom'].includes(p.avatar)||!Array.isArray(p.keys)||p.keys.length>2000||!p.keys.every(validKey)||
    new Set(p.keys.map(k=>k.frame+'-'+k.joint)).size!==p.keys.length||
    p.avatar==='custom'&&(typeof p.filename!=='string'||!p.filename||p.filename.length>256))throw Error('Некорректные параметры или ключи проекции 2D')
}
function canvas(el,zoom=1){
 const d=Math.min(2,devicePixelRatio),w=Math.round(el.clientWidth*d),h=Math.round(el.clientHeight*d)
 if(el.width!==w||el.height!==h){el.width=w;el.height=h}
 const ctx=el.getContext('2d'),size=Math.min(w,h)*zoom
 ctx.resetTransform();ctx.clearRect(0,0,w,h)
 ctx.translate((w-size)/2,(h-size)/2);ctx.scale(size/256,size/256)
 return ctx
}
export function flatStudio({get,save,status,pause,refresh,ui}){
 let state=null,cache,cacheKey,image,filename,draft,edit,undo=[],redo=[],editing=false,token=0
 const root=$('conversion'),pad=$('rig2')
 const visible=()=>document.body.classList.contains('flatMode')
 for(const [id,name] of Object.entries(joints))$('joint2').add(new Option(name,id))
 $('joint2').value='9'
 function invalidate(){cache=null}
 function options(){
   return {version:1,angle:+$('camera2').value,rate:+$('fps2').value,lock:$('lock2').checked,center:$('center2').checked,
     avatar:$('avatar').value,filename:$('avatar').value==='custom'?(draft?.name||filename):undefined,keys:state?.keys||[]}
 }
 function sample(k,p,exact=false){
   const {processed,clip}=get()
   const sig=p.angle+'/'+p.lock+'/'+p.center
   if(!cache||sig!==cacheKey){cache=project(processed,p);cacheKey=sig}
   const j=exact?k:Math.round(Math.round(k*p.rate/clip.fps)*clip.fps/p.rate)
   const index=Math.max(0,Math.min(clip.frames.length-1,j))
   return corrected(cache.poses,index,p.keys)
 }
 function character(ctx,pts,p){
   if(p.avatar==='custom'&&draft&&p!==state)return puppet(ctx,pts,cache.unit,draft.bitmap)
   if(p.avatar==='custom'&&(!image||filename!==p.filename)){
     ctx.fillStyle='#f4c880';ctx.font='8px sans-serif';ctx.textAlign='center'
     ctx.fillText('Загрузите исходный PNG',128,122);ctx.fillText(p.filename,128,137,211);return
   }
   puppet(ctx,pts,cache.unit,p.avatar==='custom'?image:null)
 }
 function show(){
   const {clip,cursor,playing}=get()
   if(!clip)return
   if(!root.hidden){
     const p=options(),pts=sample(cursor,p)
     character(canvas($('preview2')),pts,p)
   }
   if(!visible()||!state)return
   const step=clip.fps/state.rate
   const pts=sample(cursor,state,!playing),selected=+$('joint2').value
   const ctx=canvas(pad),sprite=canvas($('sprite2'),+$('scale2').value)
   if($('onion').checked){
     ctx.globalAlpha=.24
     for(const d of [-1,1]){
       const k=Math.round(cursor+step*d)
       if(k>=0&&k<clip.frames.length)rig(ctx,sample(k,state,true),0,d<0?'#75b7ff':'#ffa872')
     }
     ctx.globalAlpha=1
   }
   rig(ctx,pts,selected)
   $('angle2d').textContent=joints[selected]
   $('dropKey').disabled=!state.keys.some(k=>k.frame===cursor&&k.joint===selected)
   $('name2').textContent=state.avatar==='custom'?state.filename:'Рэн · 2D'
   character(sprite,pts,state)
   if($('bones2').checked)rig(sprite,pts)
   if($('bounds').checked){
     sprite.setLineDash([4,3]);sprite.strokeStyle='#b7c1d092';sprite.lineWidth=.65
     sprite.strokeRect(.5,.5,255,255);sprite.setLineDash([])
   }
   if($('pivot').checked){
     sprite.strokeStyle='#cbf86e';sprite.lineWidth=.8
     sprite.beginPath();sprite.arc(128,246,4,0,7);sprite.stroke()
     sprite.moveTo(120,246);sprite.lineTo(136,246);sprite.moveTo(128,238);sprite.lineTo(128,254);sprite.stroke()
   }
 }
 function change(active,redraw=true){
   draft?.bitmap.close();draft=null
   root.hidden=true
   document.body.classList.toggle('flatMode',active)
   $('three').setAttribute('aria-pressed',String(!active))
   $('two').setAttribute('aria-pressed',String(active))
   $('two').querySelector('span').textContent=state?'Проекция 2D':'Создать 2D'
   $('motionTitle').textContent=active?'Движение 2D':'Движение 3D'
   $('atlas').disabled=$('atlasInfo').disabled=!state
   if(redraw)refresh()
 }
 function configure(){
   pause();ui.expand(null);ui.close();editing=visible()
   change(false)
   root.hidden=false;$('two').setAttribute('aria-pressed','true')
   const p=state||{angle:0,lock:true,rate:10,avatar:'ren',center:$('follow').checked}
   $('center2').checked=!!p.center
   $('avatar').options[1].disabled=!image
   $('avatar').options[1].textContent=filename||'Свой персонаж'
   $('camera2').value=p.angle;$('lock2').checked=p.lock;$('fps2').value=p.rate
   $('avatar').value=p.avatar==='custom'&&image?'custom':'ren'
   show()
 }
 $('two').onclick=()=>{if(!state)configure();else{pause();change(true)}}
 $('three').onclick=()=>{pause();change(false)}
 $('edit2').onclick=$('config2').onclick=configure
 $('cancel2').onclick=$('back2').onclick=()=>{change(editing);$('two').focus()}
 $('create2').onclick=()=>{
   state=options()
   if(draft&&state.avatar==='custom'){
     image?.close();image=draft.bitmap;filename=draft.name;draft=null
   }
   change(true);pad.focus({preventScroll:true})
 }
 $('load2').onclick=$('choose2').onclick=$('name2').onclick=()=>$('parts').click()
 $('parts').onchange=async e=>{
   const file=e.target.files[0];e.target.value=''
   if(!file)return
   const id=++token
   try{
     if(!/\.png$/i.test(file.name)||file.size>16000000)throw Error('Выберите PNG по шаблону до 16 МБ')
     const bitmap=await createImageBitmap(file)
     if(id!==token){bitmap.close();return}
     if(bitmap.width!==bitmap.height||bitmap.width>4096||bitmap.width<128){
       bitmap.close();throw Error('Нужен квадратный PNG от 128 до 4096 пикселей')
     }
     if(root.hidden)configure()
     draft?.bitmap.close();draft={bitmap,name:file.name}
     const custom=$('avatar').options[1];custom.disabled=false;custom.textContent=file.name
     $('avatar').value='custom';show()
   }catch(err){status(err.message,true)}
 }
 for(const id of ['camera2','fps2','lock2','center2','avatar','joint2','scale2','onion','bounds','bones2','pivot'])$(id).onchange=show
 for(const id of ['rig2','sprite2','preview2'])new ResizeObserver(show).observe($(id))
 const pos=e=>{
   const r=pad.getBoundingClientRect(),m=Math.min(r.width,r.height)
   return [(e.clientX-r.left-r.width/2)*256/m+128,(e.clientY-r.top-r.height/2)*256/m+128]
 }
 function remember(){
   if(!state)return
   undo.push(state.keys);if(undo.length>60)undo.shift()
   redo=[]
 }
 function write(frame,joint,x,y,first=true){
   const next=state.keys.filter(k=>k.frame!==frame||k.joint!==joint)
   if(next.length>=2000)return status('Лимит 2000 ключей',true)
   if(first)remember()
   const base=cache.poses[frame][joint]
   next.push({joint,frame,x:Math.max(-512,Math.min(512,x-base[0])),y:Math.max(-512,Math.min(512,y-base[1]))})
   state.keys=next
 }
 pad.onpointerdown=e=>{
   pause()
   const [x,y]=pos(e),frame=get().cursor,pts=sample(frame,state,true)
   let joint=0,best=13
   for(const i of Object.keys(joints)){
     const d=Math.hypot(pts[i][0]-x,pts[i][1]-y)
     if(d<best){joint=+i;best=d}
   }
   if(!joint)return
   $('joint2').value=joint
   edit={frame,joint,dx:pts[joint][0]-x,dy:pts[joint][1]-y,changed:false}
   pad.setPointerCapture(e.pointerId);show()
 }
 pad.onpointermove=e=>{
   if(!edit||!pad.hasPointerCapture(e.pointerId))return
   const [x,y]=pos(e)
   write(edit.frame,edit.joint,x+edit.dx,y+edit.dy,!edit.changed);edit.changed=true;show()
 }
 pad.onlostpointercapture=()=>{edit=null;refresh()}
 function adjust(x,y){
   pause()
   const k=get().cursor,j=+$('joint2').value,pt=sample(k,state,true)[j]
   write(k,j,pt[0]+x,pt[1]+y);refresh()
 }
 pad.onkeydown=e=>{
   const d={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]}[e.key]
   if(!d)return
   e.preventDefault();adjust(...d)
 }
 $('key2').onclick=()=>adjust(0,0)
 $('dropKey').onclick=()=>{
   remember();state.keys=state.keys.filter(k=>k.frame!==get().cursor||k.joint!==+$('joint2').value);refresh()
 }
 function history(from,to){
   if(!from.length)return
   to.push(state.keys);state.keys=from.pop();refresh()
 }
 function export2(json){
   if(!state)return
   if(state.avatar==='custom'&&(!image||filename!==state.filename))return status('Загрузите 2D-персонажа из проекта',true)
   pause()
   const {clip,st}=get(),rate=state.rate
   const count=Math.max(1,Math.ceil((st.b-st.a)*rate/clip.fps-1e-6)),cols=Math.min(8,count)
   if(count>128)return status('Более 128 спрайтов. Сократите выделение или уменьшите частоту 2D.',true)
   const c=document.createElement('canvas'),ctx=c.getContext('2d'),frames=[]
   c.width=256*cols;c.height=256*Math.ceil(count/cols)
   for(let i=0;i<count;i++){
     const k=Math.min(st.b,st.a+Math.round(i*clip.fps/rate))
     const x=i%cols*256,y=Math.floor(i/cols)*256
     frames.push({x,y,w:256,h:256,sourceFrame:k,time:i/rate,pivot:[128,246]})
     if(!json){ctx.save();ctx.translate(x,y);ctx.beginPath();ctx.rect(0,0,256,256);ctx.clip()
       character(ctx,sample(k,state,true),state);ctx.restore()}
   }
   const suffix='_2D_'+rate+'fps'
   if(json)save(new Blob([JSON.stringify({rate,width:c.width,height:c.height,frames})],{type:'application/json'}),suffix+'.json')
   else c.toBlob(blob=>save(blob,suffix+'.png'))
   status(count+' спрайтов · '+rate+' к/с')
 }
 $('atlas').onclick=()=>export2(false);$('atlasInfo').onclick=()=>export2(true)
 return {
   show,invalidate,get active(){return visible()},
   restore(p){
     state=p?structuredClone(p):null
     token++;undo=[];redo=[];edit=null;invalidate()
     if(!state||filename!==state.filename){
       image?.close();image=null;filename=null
       $('avatar').options[1].disabled=true
     }
     change(!!p?.active,false)
   },
   project:()=>state?{...state,active:visible()}:undefined,
   hasKey:i=>state?.keys.some(k=>k.frame===i),
   canUndo:()=>undo.length>0,canRedo:()=>redo.length>0,
   undo:()=>history(undo,redo),redo:()=>history(redo,undo),
   thumbnail(ctx,k,x,y,w,h){
     const size=Math.min(w,h)
     ctx.fillStyle='#2a2d31';ctx.fillRect(x,y,w,h);ctx.save()
     ctx.translate(x+(w-size)/2,y+(h-size)/2);ctx.scale(size/256,size/256)
     ctx.beginPath();ctx.rect(0,0,256,256);ctx.clip()
     character(ctx,sample(k,state),state);ctx.restore()
   }
 }
}
