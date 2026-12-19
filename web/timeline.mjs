import {supports} from './plants.mjs'
import {flightPhase} from './flight.mjs'
const $=id=>document.getElementById(id)
const board=new Image()
board.src='jab-frames.png'
function sample(ctx,fraction,x,y,w,h){
 if(!board.naturalWidth)return
 const k=fraction<.07?0:fraction<.16?1:fraction<.24?2:fraction<.30?3:fraction<.38?4:
   fraction<.56?5:fraction<.65?6:fraction<.79?7:fraction<.94?2:1
 const a=board.width/4,b=board.height/2
 const ratio=Math.min(1.25,Math.max(.86,w/h)),sw=Math.min(a-4,b*ratio-4),sh=Math.min(b-4,sw/ratio)
 ctx.drawImage(board,(k%4+.5)*a-sw/2,(Math.floor(k/4)+.5)*b-sh/2,sw,sh,x,y,w,h)
}
function demoPhoto(fraction){
 const el=$('demoPhoto'),w=el.width=el.clientWidth*devicePixelRatio,h=el.height=el.clientHeight*devicePixelRatio
 if(!w||!h)return
 const width=Math.min(w,h*1.04),height=Math.min(h,w/.86)
 sample(el.getContext('2d'),fraction,(w-width)/2,(h-height)/2,width,height)
}
const edges=[[7,8],[7,11],[8,12],[11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,24],[23,25],[25,27],[27,31],[24,26],[26,28],[28,32]]
function overlay(sample){
 const v=$('video'),canvas=$('overlayVideo')
 canvas.hidden=!sample||!$('showVideoRig').checked||v.hidden
 if(canvas.hidden)return
 const w=canvas.width=canvas.clientWidth*devicePixelRatio,h=canvas.height=canvas.clientHeight*devicePixelRatio
 const s=Math.min(w/v.videoWidth,h/v.videoHeight),dw=s*v.videoWidth,dh=s*v.videoHeight
 const p=i=>[(w-dw)/2+dw*sample.image[i][0],(h-dh)/2+dh*sample.image[i][1]]
 const ctx=canvas.getContext('2d')
 ctx.lineCap='round'
 for(const [a,b] of edges){
   const color=b<11?'white':b%2?'#69dfba':'#75b7ff'
   ctx.beginPath();ctx.moveTo(...p(a));ctx.lineTo(...p(b))
   ctx.lineWidth=4*devicePixelRatio;ctx.strokeStyle='#0d161cab';ctx.stroke()
   ctx.lineWidth=1.8*devicePixelRatio;ctx.strokeStyle=color;ctx.stroke()
   for(const j of [a,b]){
     ctx.beginPath();ctx.arc(...p(j),3.8*devicePixelRatio,0,7)
     ctx.fillStyle='#14171b';ctx.fill();ctx.stroke()
   }
 }
}

// A second decoder samples a bounded number of thumbnails without seeking the actor's video.
export function timeline(get,seek){
 const canvas=$('wave'),range=$('scrub'),needle=$('needle')
 let frames=[],decoder,seconds=false,min=0,max=0,lastFraction=-1
 function connect(url){
   if(decoder){decoder.onloadeddata=decoder.onseeked=null;decoder.removeAttribute('src');decoder.load()}
   frames=[];decoder=null
   if(!url)return
   const v=decoder=document.createElement('video')
   v.muted=true;v.preload='auto'
   const count=30
   v.onloadeddata=()=>{
     if(!Number.isFinite(v.duration))return
     const grab=()=>{
       if(v!==decoder)return
       const c=document.createElement('canvas')
       c.width=128;c.height=116
       const ctx=c.getContext('2d'),scale=Math.max(c.width/v.videoWidth,c.height/v.videoHeight)
       const w=scale*v.videoWidth,h=scale*v.videoHeight
       ctx.drawImage(v,(128-w)/2,(116-h)/2,w,h)
       frames.push(c)
       if(frames.length%6===0)draw()
       if(frames.length<count)v.currentTime=frames.length*v.duration/count
       else{v.onseeked=v.onloadeddata=null;v.removeAttribute('src');v.load();decoder=null}
     }
     v.onseeked=grab;grab()
   }
   v.src=url
 }
 function position(refresh=false){
   const {clip,cursor,loaded}=get()
   if(!clip)return
   if(cursor<min||cursor>max)draw()
   needle.style.left='clamp(9px,'+100*(cursor-min)/Math.max(1,max-min)+'%,calc(100% - 9px))'
   needle.dataset.frame=seconds?(cursor/clip.fps).toFixed(2):cursor
   const fraction=cursor/(clip.frames.length-1)
   const show=clip.source==='demo'&&$('video').hidden
   $('demoPhoto').hidden=!show
   $('emptyVideo').hidden=show||!$('video').hidden
   $('pending').hidden=$('video').hidden||loaded||!$('progress').hidden
   $('showVideoRig').disabled=!loaded||!clip.samples
   if(show&&(refresh||fraction!==lastFraction))demoPhoto(fraction)
   lastFraction=fraction
   overlay(loaded?clip.samples?.[cursor]:null)
 }
 function draw(){
   const {clip,cursor,processed,st,recovered,loaded,flat}=get()
   if(!clip||!canvas.clientWidth||!processed)return
   const n=clip.frames.length-1,width=canvas.clientWidth,height=canvas.clientHeight
   const zoom=+$('magnification').value,len=Math.min(n,Math.max(1,Math.ceil(n/zoom)))
   min=Math.max(0,Math.min(n-len,cursor-Math.floor(len/2)));max=min+len
   range.min=min;range.max=max;range.value=cursor
   const ctx=canvas.getContext('2d'),ratio=Math.min(devicePixelRatio,2)
   canvas.width=width*ratio;canvas.height=height*ratio;ctx.scale(ratio,ratio)
   const x=k=>(k-min)*width/len,unit=width/len
   const fill=(color,x,y,w,h)=>{ctx.fillStyle=color;ctx.fillRect(x,y,w,h)}
   const y=height*.21,flatMode=flat?.active,h=height*(flatMode?.54:.37)
   const tick=Math.max(1,Math.ceil(len/Math.max(2,width/112)))
   fill('#15171a',0,y,width,height-y)
   ctx.font='12px Consolas,monospace';ctx.textAlign='center'
   for(let i=min;i<=max;i++){
     const l=x(i),major=i%tick===0
     if(major){
       ctx.fillStyle='#abb1bc';ctx.fillText(seconds?(i/clip.fps).toFixed(2):String(i).padStart(2,'0'),Math.min(width-14,Math.max(14,l)),14)
       fill('#303237',l,y,1,height)
     }
     fill('#70757d',l,y-(major?7:3),1,major?7:3)
   }
   const wave=!flatMode&&($('graph').checked||clip.source!=='demo'&&!(loaded&&frames.length))
   const count=Math.min(len+1,Math.max(1,Math.floor(width/(flatMode?62:66))))
   const cell=width/count
   for(let i=0;i<count&&!wave;i++){
     const t=(i+.5)/count,k=Math.round(min+t*len),l=cell*i
     if(flatMode)flat.thumbnail(ctx,k,l,y+2,cell-2,h-4)
     else if(loaded&&frames.length){
       const img=frames[Math.min(frames.length-1,Math.floor(k/n*30))]
       ctx.drawImage(img,l,y+2,cell-2,h-4)
     }else if(clip.source==='demo')sample(ctx,k/n,l,y+2,cell-2,h-4)
   }
   $('rowName').textContent=flatMode?'Спрайты':wave?'Движение':clip.source==='demo'?'Демо':'Видео'
   const a=y+h,row=(height-a)/2
   for(let j=0;j<2&&!flatMode;j++)fill('#24272a',0,a+j*row+row*.25,width,row*.5)
   if(flatMode)fill('#465059',0,a+row,width,1)
   for(let i=min;i<=max;i++){
     const f=clip.frames[i],g=clip.frames[Math.max(0,i-1)],l=x(i)-unit/2
     const warn=recovered.has(i)?'#bd9fff':f.score===0?'#f06b5e':f.score<.65?'#ffc376':null
     if(wave){
       const v=Math.min(h-5,5+f.rot.reduce((s,r,j)=>s+Math.acos(Math.min(1,Math.abs(r.reduce((s,x,k)=>s+x*g.rot[j][k],0)))),0)*clip.fps*1.2)
       fill(warn||'#83bcbf',l,y+(h-v)/2,Math.max(1,unit*.78),v)
     }else if(warn)fill(warn,l,a-4,Math.ceil(unit),3)
     if(flatMode){
       if(flat.hasKey(i)){
         ctx.save();ctx.translate(x(i),a+row);ctx.rotate(Math.PI/4);fill('#cbf86e',-4,-4,8,8);ctx.restore()
       }
     }else if(!$('raw').checked){
       const phase=flightPhase(processed[i])?.phase
       if(phase==='air')fill('#bca5ff',l,a+row-1,Math.ceil(unit),2)
       if(phase==='takeoff'||phase==='landing')fill(phase==='takeoff'?'#bca5ff':'#cbf86e',x(i)-1,a+row*.25,3,row*1.5)
       for(const bone of supports(processed[i])){
       const c=bone===12?'#69dfba':'#75b7ff',top=a+row*(bone===12?.5:1.5)
       fill(c+'42',l,top-row*.25,Math.ceil(unit),row*.5);fill(c,l,top-1,Math.ceil(unit),2)
       }
     }
   }
   for(const fix of st.fixes)fill('#ffac60',x(fix.a)-unit/2,height-3,(fix.b-fix.a+1)*unit,3)
   if(st.a>min)fill('#080a0fb0',0,y,x(st.a),height)
   if(st.b<max)fill('#080a0fb0',x(st.b),y,width,height)
 }
 new ResizeObserver(()=>{draw();position(true)}).observe($('strip'))
 new ResizeObserver(()=>position(true)).observe($('monitor'))
 board.onload=()=>{draw();position(true)}
 $('showVideoRig').onchange=()=>position()
 $('graph').onchange=draw
 range.oninput=e=>seek(+e.target.value)
 $('magnification').oninput=()=>{draw();position()}
 for(const id of ['more','less'])$(id).onclick=()=>{
   $('magnification').value=+$('magnification').value+(id==='more'?.5:-.5)
   $('magnification').oninput()
 }
 $('rulerMode').onclick=()=>{seconds=!seconds;$('rulerMode').firstElementChild.textContent=seconds?'Время':'Кадры';draw();position()}
 return {draw,connect,position}
}
