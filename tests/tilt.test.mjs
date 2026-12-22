import test from 'node:test'
import assert from 'node:assert/strict'
import {bones,demo,edit,fk,solve} from '../web/rig.mjs'
import {findFlights} from '../web/flight.mjs'
import {supports} from '../web/plants.mjs'

const sole=f=>{const {t}=fk(f);return Math.min(...[12,13,20,21].map(i=>t[i].y))-.035}
const state=c=>({a:0,b:c.frames.length-1,smooth:0,lift:0,fixes:[]})
const world=(p,deg)=>{
 const a=deg*Math.PI/180
 return [p[0]*Math.cos(a)-p[1]*Math.sin(a),p[0]*Math.sin(a)+p[1]*Math.cos(a),p[2]]
}
// Orthographic landmarks of the demo pose, carried 1.5 m to the right.
function walk(place){
 return demo().frames.map((f,k)=>{
   const {h,t,r}=fk(f),at=(i,p)=>p.clone().applyQuaternion(r[i]).add(h[i])
   const list=Array.from({length:33},()=>h[5].clone())
   const put=(i,l,rt)=>{list[i]=l.clone();list[i+1]=rt.clone()}
   put(7,at(5,h[0].clone().set(.08,.1,0)),at(5,h[0].clone().set(-.08,.1,0)))
   put(11,h[7],h[15]);put(13,h[8],h[16]);put(15,h[9],h[17])
   put(23,h[10],h[18]);put(25,h[11],h[19]);put(27,h[12],h[20])
   put(29,at(12,h[0].clone().set(0,-.05,-.04)),at(20,h[0].clone().set(0,-.05,-.04)))
   put(31,t[13],t[21])
   const points=list.map(p=>place([p.x+1.5*k/90,p.y,p.z]))
   const mid=[0,1,2].map(d=>(points[23][d]+points[24][d])/2)
   return {score:1,
     image:points.map(p=>[.2+p[0]*.25,.75-p[1]*.25,-p[2]*.25,1]),
     world:points.map(p=>[p[0]-mid[0],mid[1]-p[1],mid[2]-p[2],1])}
 })
}
const run=place=>solve(walk(place),1,30,'tilt',4,undefined,undefined,{id:'mediapipe',flight:1,stepFloor:1})
const error=(a,b)=>Math.max(...a.map((f,k)=>{
 const p=fk(f).h,q=fk(b[k]).h
 return p.reduce((s,x,i)=>s+x.distanceTo(q[i]),0)/p.length
}))
const spread=frames=>Math.max(...frames.map(sole))-Math.min(...frames.map(sole))

test('a rolled camera is levelled together with the body',()=>{
 const flat=run(p=>p),reference=edit(flat,state(flat))
 for(const deg of [-8,-3,3,8]){
   const c=run(p=>world(p,deg)),raw=structuredClone(c),s=state(c)
   const fixed=edit(c,{...s,tilt:deg,tiltBody:true})
   assert.ok(spread(edit(c,s))>.02*Math.abs(deg))
   assert.ok(spread(fixed)<spread(reference)+.01,deg+' '+spread(fixed))
   assert.ok(error(fixed,reference)<.003*Math.abs(deg),deg+' '+error(fixed,reference))
   for(const f of fixed)assert.ok(f.rot.every(q=>Math.abs(Math.hypot(...q)-1)<1e-8))
   assert.deepEqual(c,raw)
 }
})
test('an inclined floor changes only the height of an upright body',()=>{
 const flat=run(p=>p),reference=edit(flat,state(flat))
 for(const deg of [-6,6]){
   const c=run(p=>[p[0],p[1]+p[0]*Math.tan(deg*Math.PI/180),p[2]]),s=state(c)
   const before=edit(c,s),after=edit(c,{...s,tilt:deg})
   assert.ok(spread(before)>.13)
   assert.ok(spread(after)<spread(reference)+.03,deg+' '+spread(after))
   assert.deepEqual(after.map(f=>[f.rot,f.root]),before.map(f=>[f.rot,f.root]))
   const count=o=>edit(c,{...s,...o,autoPlant:true}).filter(f=>supports(f).length).length
   assert.ok(count({tilt:deg})>=count({}),deg+' '+count({tilt:deg})+' '+count({}))
 }
})
test('a jump along an inclined floor keeps its flight',()=>{
 const make=deg=>{
   const frames=[],samples=[],slope=Math.tan(deg*Math.PI/180)
   for(let k=0;k<=60;k++){
     const t=(k/30-1)*4,y=.33*Math.max(0,1-t*t),x=.1+.8*k/60
     const image=Array.from({length:33},()=>[x,.4,0,1])
     for(const side of [0,1])for(const [j,h] of [[11,.29],[23,.47],[27,.8],[29,.83],[31,.84]])
       image[j+side]=[x+(side?-.04:.04),h-y*.39,0,1]
     for(const p of image)p[1]-=(p[0]-.5)*slope
     samples.push({image})
     frames.push({root:[0,0,0],hip:[0,y||-.04,0],rot:bones.map(()=>[0,0,0,1]),score:1})
   }
   return {engine:{flight:1},samples,frames,solver:4,fps:30,aspect:1}
 }
 const expected=findFlights(make(0))
 assert.equal(expected.length,1)
 for(const deg of [-10,10]){
   assert.notDeepEqual(findFlights(make(deg)),expected)
   assert.deepEqual(findFlights(make(deg),Math.tan(deg*Math.PI/180)),expected)
 }
})
test('a detected roll stays on its own floor and joins the corrected part smoothly',()=>{
 const c=demo(),s=state(c)
 c.frames.forEach((f,k)=>{f.root=[k/60,0,0];f.hip=[0,0,0]})
 c.analysis={a:20,b:60,on:30,off:50,mid:40}
 for(const tiltBody of [false,true]){
   const out=edit(c,{...s,tilt:5,tiltBody}),plain=edit(c,s)
   const shift=out.map((f,k)=>f.hip[1]-plain[k].hip[1]),side=out.map((f,k)=>f.root[0]-plain[k].root[0])
   assert.ok(shift.slice(25,56).every(d=>Math.abs(d)<1e-12))
   assert.ok(Math.abs(shift[80]-shift[10]+7/6*Math.tan(5*Math.PI/180))<.005)
   assert.ok(side.every(d=>Math.abs(d)<.01))
   assert.ok(shift.slice(1).every((d,k)=>Math.abs(d-shift[k])<.03))
 }
})
test('without a tilt the result is unchanged and invalid values are rejected',()=>{
 const c=run(p=>p),s=state(c),before=edit(c,s)
 for(const o of [{tilt:0},{tilt:0,tiltBody:true},{tiltBody:true}])assert.deepEqual(edit(c,{...s,...o}),before)
 for(const o of [{tilt:15.5},{tilt:NaN},{tilt:'3'},{tilt:null,tiltBody:1}])
   assert.throws(()=>edit(c,{...s,...o}),/наклона пола/)
})
