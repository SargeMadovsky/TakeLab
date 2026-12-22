import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fk,solve,edit} from '../web/rig.mjs'
import {applyRecovery,recover,recoveredIndices} from '../web/recovery.mjs'
import {review} from '../web/qa.mjs'

const state={a:1,b:9,lift:0,stationary:false,smooth:0,fixes:[]}
function trajectory(missing=[]){
 const samples=Array.from({length:12},(_,k)=>{
   if(missing.includes(k))return null
   const world=Array.from({length:33},()=>[0,0,0,1])
   for(const i of [0,1]){
     const sign=i?-1:1
     for(const [j,x,y] of [[7,.08,-.62],[11,.18,-.46],[13,.4,-.3],[15,.6,-.28],[23,.1,0],[25,.1,.44],[27,.1,.875],[29,.1,.9],[31,.1,.95]])
       world[j+i]=[sign*x,y,j===31?-.15:0,1]
   }
   const image=world.map(([x,y,z])=>[.5+x*.3,.5+y*.3+(k-5)**2*.002,z,1])
   return {world,image,score:1}
 })
 return solve(samples,1,30,'flight',4)
}
test('Пропуск в вершине прыжка — восстановление по скорости, повтор без видео',async()=>{
 // Give both solves the same first quarter-second for ground calibration.
 const pad=Array(9).fill(trajectory().samples[0])
 const jump=missing=>solve([...pad,...trajectory(missing).samples],1,30,'flight',4)
 const c=jump([4,5,6]),saved=structuredClone(c)
 const d=await recover(c)
 const truth=jump([]).frames[14].hip[1]
 assert.ok(Math.abs(d.frames[14].hip[1]-truth)<Math.abs(c.frames[14].hip[1]-truth))
 assert.deepEqual(c,saved)
 assert.deepEqual(recoveredIndices(d.recovery),[13,14,15])
 assert.equal(d.frames[14].score,0)
 assert.deepEqual(d.frames[12],c.frames[12])
 assert.deepEqual(d.frames[16],c.frames[16])
 assert.deepEqual(applyRecovery(c,JSON.parse(JSON.stringify(d.recovery))),d)
 assert.throws(()=>applyRecovery(d,d.recovery))
 for(const f of d.frames)assert.ok(fk(f).r.every(q=>Math.abs(q.length()-1)<1e-6))
})
test('Концы, длинные пропуски, резкая смена места и опора рук защищены',async()=>{
 for(const [missing,fps] of [[[0,1,10,11],30],[[2,3,4,5,6,7,8],13],[[],30]]){
   const c={...trajectory(missing),fps},d=await recover(c)
   assert.deepEqual(d.recovery.gaps,[])
   assert.deepEqual(d.frames,c.frames)
 }
 const c=trajectory([5])
 c.frames[6].root[0]+=2
 assert.deepEqual((await recover(c)).recovery.gaps,[])
 const roll=trajectory([5])
 roll.analysis={a:0,b:10,on:2,off:7,d:1,length:.14}
 assert.deepEqual((await recover(roll)).recovery.gaps,[])
})
test('Пропуск до полусекунды — форма движения ближе к исходной, чем прямая',async()=>{
 const pad=Array(9).fill(trajectory().samples[0])
 const jump=missing=>solve([...pad,...trajectory(missing).samples],1,30,'flight',4)
 const c=jump([2,3,4,5,6,7,8]),d=await recover(c),truth=jump([])
 assert.deepEqual(recoveredIndices(d.recovery),[11,12,13,14,15,16,17])
 const error=x=>x.frames.slice(11,18).reduce((s,f,i)=>s+Math.abs(f.hip[1]-truth.frames[i+11].hip[1]),0)
 assert.ok(error(d)<error(c)*.8,error(d)+' '+error(c))
 assert.ok(d.frames.slice(11,18).every(f=>f.score===0))
 const slow={...c,fps:13}
 assert.throws(()=>applyRecovery(slow,d.recovery))
})
test('Одинаковые кадры при высокой частоте, отчёт о части клипа, пропуски и отбраковка',async()=>{
 const c=trajectory([4,5,6])
 c.rejected=[5];c.samples[5]=c.samples[3]
 const planes=c.frames.map((_,k)=>new Uint8Array(64).fill(k>=6?48:0))
 const d=await recover(c,planes,8,8)
 const times=d.recovery.gaps[0].offsets.map((x,i)=>i+x)
 assert.ok(times[0]<0&&times[2]>2&&times[0]<times[1]&&times[1]<times[2])
 const qa=review(edit(d,state).slice(5,8),{...state,a:5,b:7},30,d.rejected,d.recovery)
 assert.deepEqual(qa.recovered,[5,6])
 assert.deepEqual(qa.noDetection,[6])
 assert.deepEqual(qa.rejected,[5])
 assert.deepEqual(qa.unrecovered,[])
 assert.equal(review(c.frames,state,30).recovered,undefined)
})
test('Неверные поправки не применяются к измеренным кадрам или в обратном порядке',()=>{
 const c=trajectory([4,5])
 const gap={a:3,b:6,type:'curve',offsets:[0,0]}
 for(const bad of [{a:2},{a:-1},{b:7},{type:'phase'},{offsets:[.75,-.6]},{offsets:[0,NaN]},{offsets:[0]}]){
   assert.throws(()=>applyRecovery(c,{version:1,gaps:[{...gap,...bad}]}))
 }
 assert.throws(()=>applyRecovery(c,{version:1,gaps:[gap,gap]}))
})
test('Поправка фазы после опоры относится ко всему скелету и только к пропуску',()=>{
 const c=trajectory([8])
 c.analysis={a:0,b:10,on:1,off:4,d:1,length:.14}
 c.frames[9].root[0]=.12
 const d=applyRecovery(c,{version:1,gaps:[{a:7,b:9,type:'phase',offsets:[.5]}]})
 assert.equal(d.frames[8].root[0],.06)
 assert.equal(d.frames[8].score,0)
 assert.equal(d.frames[8].rot.length,22)
 assert.deepEqual(d.frames.slice(0,8),c.frames.slice(0,8))
 assert.deepEqual(d.frames.slice(9),c.frames.slice(9))
})
