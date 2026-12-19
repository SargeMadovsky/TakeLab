import {test} from 'node:test'
import assert from 'node:assert/strict'
import {pyramid,track,estimateFlow} from '../web/flow.mjs'
import {demo,applyFlow,fk} from '../web/rig.mjs'

const w=112,h=144
function texture(dx=0,dy=0){
 const p=new Uint8Array(w*h)
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const a=x-dx,b=y-dy
   p[y*w+x]=125+49*Math.sin(a*.3+b*.1)+54*Math.cos(b*.4-a*.07)+20*Math.sin(a*b*.03)
 }
 return p
}
function clip(){
 const frames=demo().frames.slice(0,5)
 for(const f of frames)f.rot=frames[0].rot.map(q=>q.slice())
 const samples=frames.map(()=>{
   const image=Array.from({length:33},()=>[.5,.5,0,1])
   image[11]=[.4,.3,0,1];image[23]=[.4,.65,0,1]
   image[13]=[.4,.5,0,1];image[15]=[.6,.5,0,1]
   return {image}
 })
 return {frames,samples,fps:30,solver:4}
}
const planes=Array.from({length:5},()=>texture())
test('Оптический поток на прямоугольном изображении и отказ на краях и без текстуры',()=>{
 const a=pyramid(texture(),w,h),b=pyramid(texture(8,-4),w,h)
 const p=track(a,b,52,70)
 assert.deepEqual([p.x,p.y],[60,66])
 assert.equal(track(a,b,0,9),null)
 assert.equal(track(a,pyramid(new Uint8Array(w*h),w,h),52,70),null)
})
test('Две соседние оценки исправляют смещение слабой кисти, исходные точки сохраняются',async()=>{
 const c=clip()
 c.samples[2].image[15]=[.6,.53,0,.55]
 const saved=structuredClone(c)
 const flow=await estimateFlow(c,planes,w,h)
 assert.equal(flow.turns.length,1)
 const t=flow.turns[0]
 assert.ok(t.bone===8&&t.k===2&&t.delta>0&&t.delta<.2)
 const result=applyFlow(c,flow)
 assert.deepEqual(c,saved)
 assert.notDeepEqual(result.frames[2].rot[8],c.frames[2].rot[8])
 assert.deepEqual(result.samples,c.samples)
 assert.throws(()=>applyFlow(result,flow))
 c.samples[2].image[15][3]=1
 assert.equal((await estimateFlow(c,planes,w,h)).turns.length,0)
})
test('Одиночный быстрый взмах сохраняется, короткий возврат требует расхождения с изображением',async()=>{
 const c=clip()
 for(let k=1;k<5;k++){
   c.frames[k].rot[7]=[0,0,1,0]
   c.samples[k].image[15][1]=.73
 }
 const run=()=>estimateFlow(c,planes,w,h)
 assert.deepEqual((await run()).spans,[])
 c.frames[4].rot[7]=c.frames[0].rot[7]
 c.samples[4].image[15]=c.samples[0].image[15]
 const flow=await run()
 assert.deepEqual(flow.spans,[{a:0,b:4,bone:7}])
 assert.deepEqual((await estimateFlow(c,planes.map(p=>new Uint8Array(p.length)),w,h)).spans,[])
 const fixed=applyFlow(c,flow)
 assert.ok(fk(fixed.frames[2]).r[7].angleTo(fk(c.frames[0]).r[7])<1e-6)
 assert.deepEqual(fixed.frames[4],c.frames[4])
 c.analysis={a:1,b:3}
 assert.deepEqual((await run()).spans,[])
 assert.throws(()=>applyFlow(c,flow))
 delete c.analysis
 c.samples[2]=null
 assert.deepEqual((await run()).spans,[])
})
test('Повтор поправки сохраняет ориентацию стопы, не принимает некорректные данные',()=>{
 const c=clip(),flow={version:1,turns:[{k:2,bone:11,delta:.1}],spans:[]}
 const f=applyFlow(c,flow).frames[2]
 assert.ok(fk(f).r[12].angleTo(fk(c.frames[2]).r[12])<1e-6)
 assert.deepEqual(f.rot.slice(0,11),c.frames[2].rot.slice(0,11))
 for(const t of [{k:1,bone:1,delta:0},{k:2,bone:8,delta:NaN},{k:8,bone:8,delta:0}])
   assert.throws(()=>applyFlow(c,{...flow,turns:[t]}))
})

test('Поправка слабой лодыжки пропускается рядом с полом',async()=>{
 const c=clip()
 for(const s of c.samples){
   s.image[25]=[.4,.65,0,1]
   s.image[27]=[.6,.65,0,1]
 }
 c.samples[2].image[27]=[.6,.68,0,.6]
 assert.ok(fk(c.frames[2]).h[12].y<.26)
 assert.deepEqual((await estimateFlow(c,planes,w,h)).turns,[])
 c.frames[2].hip[1]+=.5
 const {turns}=await estimateFlow(c,planes,w,h)
 assert.equal(turns.length,1)
 assert.equal(turns[0].bone,11)
})
