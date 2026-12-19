import test from 'node:test'
import assert from 'node:assert/strict'
import {bones,edit,fk} from '../web/rig.mjs'
import {supports} from '../web/plants.mjs'

const pitch=a=>[Math.sin(a/2),0,0,Math.cos(a/2)]
const sole=(f,i=12)=>{const p=fk(f);return Math.min(p.t[i].y,p.t[i+1].y)-.035}
function step(n=21){
 const frames=[],samples=[]
 for(let k=0;k<n;k++){
   const image=Array.from({length:33},()=>[.5,.4,0,1])
   const x=.2+.025*k,y=.8-.06*Math.sin(Math.PI*k/(n-1))
   for(const i of [11,12])image[i][1]=.2
   for(const i of [27,29,31]){
     image[i]=[x,y,0,1]
     image[i+1]=[.55,.8,0,1]
   }
   samples.push({image})
   const rot=bones.map(()=>pitch(0))
   rot[12]=pitch(.19)
   frames.push({root:[0,0,0],hip:[0,0,0],rot,score:1})
 }
 return {frames,samples,aspect:1,fps:30,solver:4,engine:{stepFloor:1}}
}
const state=c=>({a:0,b:c.frames.length-1,smooth:0,autoPlant:true,lift:0,fixes:[]})
const old=c=>({...c,engine:{}})
test('step clears the moving toe, keeps the support and preserves ankle X/Z',()=>{
 const c=step(),raw=structuredClone(c)
 for(const lift of [0,8,-5]){
   const s={...state(c),lift},before=edit(old(c),s),after=edit(c,s)
   assert.ok(sole(before[10])-lift/100<-.03)
   assert.ok(sole(after[10])-lift/100>.02)
   for(const [k,f] of after.entries()){
     assert.deepEqual(supports(f),[20])
     assert.ok(sole(f)-lift/100>=-1e-8)
     assert.deepEqual(f.rot.slice(18),before[k].rot.slice(18))
     assert.deepEqual(f.hip,before[k].hip)
     assert.deepEqual(f.root,before[k].root)
     assert.ok(f.rot.every(q=>Math.abs(Math.hypot(...q)-1)<1e-8))
     for(const axis of ['x','z'])assert.ok(Math.abs(fk(f).h[12][axis]-fk(before[k]).h[12][axis])<1e-8)
   }
 }
 assert.deepEqual(c,raw)
})
test('only a short gap between contacts with a stationary ankle is lowered',()=>{
 const c=step(),s=state(c)
 for(const f of c.frames){
   f.hip[1]=-.025
   f.rot[18]=pitch(-.46)
   f.rot[19]=pitch(.92)
   f.rot[20]=pitch(-.46)
 }
 c.samples[10].image[32][3]=.3
 const before=edit(old(c),s),after=edit(c,s)
 assert.ok(sole(before[10],20)>.03)
 assert.ok(sole(after[10],20)<.001)
 assert.deepEqual(supports(after[10]),[])
 assert.ok(sole(after[10])>.02)
 for(const k of [8,12])assert.deepEqual(supports(after[k]),[20])
 c.samples[10].image[28][3]=.2
 assert.equal(sole(edit(c,s)[10],20),sole(edit(old(c),s)[10],20))
})
test('a straight support leg can lower its raised toe without knee extension or ankle slip',()=>{
 const c=step(),s=state(c)
 for(const f of c.frames.slice(9,12))f.rot[20]=pitch(-.15)
 c.samples[10].image[32][3]=.3
 const before=edit(old(c),s)[10],after=edit(c,s)[10]
 assert.ok(sole(before,20)>.01)
 assert.ok(sole(after,20)>=-1e-8&&sole(after,20)<.002)
 assert.ok(fk(before).h[20].distanceTo(fk(after).h[20])<1e-8)
 c.samples[10].image[28][0]+=.15
 assert.deepEqual(edit(c,s)[10].rot.slice(18),edit(old(c),s)[10].rot.slice(18))
})
test('step correction respects edits, missing observations, support and deep outliers',()=>{
 const c=step(),s=state(c)
 for(const override of [{autoPlant:false},{stationary:true},
   {fixes:[{type:'joint',a:0,b:20,bone:12,deg:[4,0,0]}]},
   {fixes:[{type:'plant',a:0,b:16,bone:12}]}]){
   const opts={...s,...override}
   assert.deepEqual(edit(c,opts),edit(old(c),opts))
 }
 c.samples[3]=null
 c.frames[7].score=.4
 c.analysis={a:9,b:11}
 c.frames[15].hip[1]=-.15
 const after=edit(c,s),before=edit(old(c),s)
 for(const k of [3,7,10,15])assert.deepEqual(after[k],before[k])
 assert.ok(sole(after[19])>sole(before[19]))
})
