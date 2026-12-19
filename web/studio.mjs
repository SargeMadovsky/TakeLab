import {viewer} from './view.mjs'
import {Box3} from './vendor/three.module.js'
import {fk} from './rig.mjs'

const $=id=>document.getElementById(id)
const all=selector=>[...document.querySelectorAll(selector)]
export const pressed=id=>$(id).getAttribute('aria-pressed')==='true'
export function icon(button,name){
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
 svg.setAttribute('aria-hidden','true')
 svg.setAttribute('class','ico '+name)
 const use=document.createElementNS(svg.namespaceURI,'use')
 use.setAttribute('href','icons.svg#'+name)
 svg.append(use)
 if(button.tagName==='I')button.replaceWith(svg)
 else if(button.querySelector('.ico'))button.querySelector('.ico').replaceWith(svg)
 else button.prepend(svg)
}

export function workspace(){
 for(const i of all('i[data-icon]'))icon(i,i.dataset.icon)
 const ws=$('workspace'), panes=all('[data-pane]'),options=all('[data-pane]>article')
 let popup,opener,manual='auto'
 function close(restore=false){
   if(!popup)return
   popup.hidden=true
   opener.setAttribute('aria-expanded','false')
   if(restore)opener.focus({preventScroll:true})
   popup=opener=null
 }
 function settings(node,visible){
   node.hidden=!visible
   for(const b of all('[data-open="'+node.id+'"]'))b.setAttribute('aria-expanded',String(visible))
   $('allOptions').textContent=options.every(n=>!n.hidden)?'Скрыть настройки':'Показать настройки'
 }
 for(const button of all('[data-open]')){
   const node=$(button.dataset.open)
   button.setAttribute('aria-controls',node.id)
   button.setAttribute('aria-expanded','false')
   button.addEventListener('click',()=>{
     const show=node.hidden
     close()
     if(node.tagName==='ARTICLE'){settings(node,show);return}
     if(!show)return
     popup=node;opener=button
     button.setAttribute('aria-expanded','true')
     node.hidden=false
     const r=button.getBoundingClientRect(),w=node.offsetWidth,h=node.offsetHeight
     node.style.left=Math.max(8,Math.min(innerWidth-w-8,r.left+r.width/2-w/2))+'px'
     node.style.top=Math.max(8,r.bottom+h+8>innerHeight?r.top-h-5:r.bottom+5)+'px'
     node.querySelector('button:enabled, summary, select')?.focus({preventScroll:true})
   })
 }
 for(const b of all('[data-close]'))b.onclick=()=>{
   const n=b.closest('article');settings(n,false);document.querySelector('[data-open="'+n.id+'"]').focus()
 }
 document.addEventListener('pointerdown',e=>{
   if(popup&&!popup.contains(e.target)&&!e.target.closest('[data-open]'))close()
 })
 document.addEventListener('click',e=>{
   if(!popup||!e.target.closest('.pop button'))return
   if(!['assistantMenu','trim'].includes(popup.id))close()
 })
 window.addEventListener('resize',()=>close())
 function expand(p){
   for(const node of panes){
     const on=node===p&&!p.classList.contains('full')
     node.classList.toggle('full',on)
     const b=node.querySelector('[data-expand]')
     icon(b,on?'Minimize':'Maximize');b.setAttribute('aria-pressed',String(on))
   }
 }
 for(const p of panes){
   p.querySelector('[data-expand]').onclick=()=>expand(p)
   p.querySelector('.cap').ondblclick=e=>{if(!e.target.closest('button, select'))expand(p)}
 }
 document.addEventListener('keydown',e=>{
   if(e.key!=='Escape'||$('mapDialog').open)return
   if(popup)close(true)
   else if(!$('conversion').hidden)$('cancel2').click()
   else if(ws.querySelector('.full'))expand(null)
   else options.forEach(n=>settings(n,false))
 })
 function layout(value=manual){
   manual=value
   const wide=value==='wide'||value==='auto'&&!$('video').hidden&&$('video').videoWidth/$('video').videoHeight>1.35
   ws.classList.toggle('wide',wide)
   ws.removeAttribute('style')
   for(const b of all('[data-layout]'))b.setAttribute('aria-pressed',String(b.dataset.layout===value))
 }
 all('[data-layout]').forEach(b=>b.onclick=()=>{expand(null);layout(b.dataset.layout)})
 $('allOptions').onclick=()=>{const on=options.some(n=>n.hidden);options.forEach(n=>settings(n,on))}
 for(const h of all('[data-handle]')){
   h.onpointerdown=e=>{
     const sizes=panes.map(p=>p.offsetWidth),j=Number(h.dataset.handle),sum=sizes[j]+sizes[j+1]
     const start=e.clientX,initial=sizes[j],min=Math.min(sum/2,Math.max(240,ws.clientWidth*.18))
     h.setPointerCapture(e.pointerId)
     h.onpointermove=event=>{
       if(!h.hasPointerCapture(event.pointerId))return
       sizes[j]=Math.min(sum-min,Math.max(min,initial+event.clientX-start))
       sizes[j+1]=sum-sizes[j]
       sizes.forEach((v,i)=>ws.style.setProperty(['--left','--mid','--right'][i],v+'fr'))
     }
   }
   h.ondblclick=()=>layout()
 }
 for(const [id,file,trigger] of [['sourcePane','videoFile','choose'],['characterPane','modelFile','chooseModel']]){
   $(id).ondragover=e=>e.preventDefault()
   $(id).ondrop=e=>{
     e.preventDefault()
     if($(trigger).disabled||e.dataTransfer.files.length!==1)return
     const input=$(file==='modelFile'&&/\.png$/i.test(e.dataTransfer.files[0].name)?'parts':file)
     input.files=e.dataTransfer.files;input.dispatchEvent(new Event('change'))
   }
 }
 for(const [from,to] of Object.entries({openFile:'load',openT3:'importT3',sourceLabel:'choose',emptyVideo:'choose',emptyModel:'chooseModel',undoFix:'undo'})){
   $(from).onclick=()=>$(to).click()
 }
 $('bigTimeline').onclick=()=>document.body.classList.toggle('largeTimeline')
 $('loop').onclick=()=>$('loop').setAttribute('aria-pressed',String(!pressed('loop')))
 return {layout,expand,settings,close}
}

export function scenes(){
 const title=(a,e)=>Math.abs(e)>.001?(e>1.56?'Сверху':'Свободно'):({0:'Спереди',90:'Слева','-90':'Справа',180:'Сзади',45:'Три четверти'})[a*180/Math.PI]||'Свободно'
 function sync(index,az,elv){
   $(index===1?'angle1':'angle2').textContent=title(az,elv)
   function axes(element){
     const el=$(element).querySelector('.axis')
     const s=Math.sin(az),c=Math.cos(az),up=Math.sin(elv)
     const tips=[[0,-Math.cos(elv)],[c,s*up],[-s,c*up]]
     tips.forEach(([x,y],i)=>{
       const cx=32+x*23-(i===2?7:0),cy=32+y*23+(i===2?7:0)
       el.querySelectorAll('path')[i].setAttribute('d','M32 32L'+cx+' '+cy)
       const dot=el.querySelectorAll('circle')[i+1],label=el.querySelectorAll('text')[i]
       dot.setAttribute('cx',cx);dot.setAttribute('cy',cy)
       label.setAttribute('x',cx);label.setAttribute('y',cy+3)
     })
     el.querySelector('circle').setAttribute('cx',32);el.querySelector('circle').setAttribute('cy',32)
   }
   axes(index===1?'stage':'target')
   if(pressed('link')){
     axes(index===2?'stage':'target')
     $(index===2?'angle1':'angle2').textContent=title(az,elv)
     ;(index===1?target:main).rotate(az,elv)
   }
 }
 const main=viewer($('stage'),(...args)=>sync(1,...args))
 const target=viewer($('target'),(...args)=>sync(2,...args))
 let model=false,mode='dummy',last
 const projection=value=>{
   main.projection(value)
   if(pressed('link')){target.projection(value);$('projectionTarget').value=value}
 }
 $('projectionTarget').onchange=e=>{
   target.projection(e.target.value)
   if(pressed('link')){main.projection(e.target.value);$('projection').value=e.target.value}
 }
 $('dummyMode').onchange=e=>main.setMode(e.target.value)
 $('link').onclick=()=>{
   $('link').setAttribute('aria-pressed',String(!pressed('link')))
   document.querySelector('#target .Link2').style.display=pressed('link')?'':'none'
   if(pressed('link')){projection($('projection').value);sync(1,...main.angles());target.fit()}
 }
 $('fitTarget').onclick=()=>target.fit(true)
 $('homeTarget').onclick=target.reset
 for(const b of all('[data-target]'))b.onclick=()=>target.view(b.dataset.target)
 const grid=v=>{main.grid(v);$('grid').checked=v;$('gridMain').setAttribute('aria-pressed',String(v))}
 $('gridMain').onclick=()=>grid(!pressed('gridMain'))
 $('gridTarget').onclick=()=>{
   const v=!pressed('gridTarget')
   $('gridTarget').setAttribute('aria-pressed',String(v));target.grid(v)
 }
 return {
   pose(f){last=f;main.pose(f);if(model)target.pose(f)},
   attach(m,driver){
     model=!!m;target.attach(m,driver)
     $('emptyModel').hidden=model
     if(last)target.pose(last)
   },
   setMode(value){
     mode=value
     if(model)target.setMode(value)
     else main.setMode(value==='bones'?'bones':$('dummyMode').value)
   },
   tracks:main.setTracks,grid,projection,
   bounds(frames){
     let box=null
     if(frames){
       const absolute=new Box3(),relative=new Box3()
       for(const f of frames){
         const {h,t}=fk(f)
         for(const joint of [...h.slice(1),...t.slice(1)]){
           absolute.expandByPoint(joint)
           joint.x-=f.root[0];joint.z-=f.root[2]
           relative.expandByPoint(joint)
         }
       }
       box={absolute:absolute.expandByScalar(.1),relative:relative.expandByScalar(.1)}
     }
     main.bounds(box);target.bounds(box)
   },
   follow(value){main.follow(value);target.follow(value)},
   view(a){main.view(a);if(pressed('link'))target.fit()},
   reset(){main.reset();if(pressed('link'))target.fit()},
   fit(currentOnly=false){main.fit(currentOnly);target.fit(currentOnly)},
   sheet(frames){return (model&&mode!=='dummy'?target:main).sheet(frames)}
 }
}
