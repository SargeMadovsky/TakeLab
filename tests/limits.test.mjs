import test from 'node:test'
import assert from 'node:assert/strict'
import {Quaternion,Vector3} from '../web/vendor/three.module.js'
import {bones,edit,fk} from '../web/rig.mjs'
import {beyondLimits,kneeAngle} from '../web/limits.mjs'
import {solveLeg} from '../web/plants.mjs'
import {review} from '../web/qa.mjs'

const turn=(axis,deg)=>new Quaternion().setFromAxisAngle({x:0,y:0,z:0,...axis},deg*Math.PI/180)
const state={a:0,b:40,smooth:0,lift:0,fixes:[],limitKnees:true}
// Standing pose at 30 fps. The knees bend by the given signed angles,
// positive is natural, the plane is turned about the thigh by yaw.
function take(left,right=()=>10,yaw=0){
 const frames=Array.from({length:41},(_,k)=>{
   const rot=bones.map(()=>[0,0,0,1])
   for(const [i,fn] of [[10,left],[18,right]]){
     const deg=fn(k),axis=turn({y:1},yaw)
     rot[i]=turn({x:1},-deg/2).toArray()
     rot[i+1]=axis.clone().multiply(turn({x:1},deg)).multiply(axis.invert()).toArray()
     rot[i+2]=turn({y:1},20).toArray()
   }
   return {root:[0,0,0],hip:[0,0,0],rot,score:1}
 })
 return {version:1,source:'video',fps:30,frames}
}
const back=(f,i)=>{const {angle,bend}=kneeAngle(fk(f),i);return Math.max(0,-Math.cos(angle)*Math.sin(bend))}
const worst=(frames,i=10)=>Math.max(...frames.map(f=>back(f,i)))

test('a knee bent backwards moves to the front, the foot stays',()=>{
 for(const yaw of [0,20,-20]){
   const c=take(()=>-25,()=>10,yaw),raw=structuredClone(c),fixed=edit(c,state)
   assert.ok(worst(edit(c,{...state,limitKnees:false}))>.35)
   assert.ok(worst(fixed)<.01,yaw+' '+worst(fixed))
   fixed.forEach((f,k)=>{
     const p=fk(f),q=fk(c.frames[k])
     for(const i of [12,13,18,19,20,21])assert.ok(p.h[i].distanceTo(q.h[i])<1e-6&&p.t[i].distanceTo(q.t[i])<1e-6)
     assert.ok(p.h[11].distanceTo(q.h[11])>.03)
     assert.ok(f.rot.every(r=>Math.abs(Math.hypot(...r)-1)<1e-8))
   })
   assert.deepEqual(c,raw)
 }
})
test('a short depth error is corrected without a jump of the knee',()=>{
 const c=take(k=>15-40*Math.exp(-(((k-20)/5)**2))),before=edit(c,{...state,limitKnees:false}),after=edit(c,state)
 assert.ok(worst(after)<worst(before)*.35,worst(before)+' '+worst(after))
 const step=F=>Math.max(...F.slice(1).map((f,k)=>fk(f).h[11].distanceTo(fk(F[k]).h[11])))
 assert.ok(step(after)<.05,step(after))
 assert.deepEqual(after[0].rot,before[0].rot)
 assert.deepEqual(after[40].rot,before[40].rot)
})
test('a corrected frame does not push a deep natural bend backwards',()=>{
 for(const yaw of [80,-80]){
   const c=take(k=>k<20?-30:75,()=>10,yaw),before=edit(c,{...state,limitKnees:false}),after=edit(c,state)
   before.forEach((f,k)=>assert.ok(back(after[k],10)<=back(f,10)+1e-6,yaw+' '+k))
   assert.deepEqual(after.slice(20),before.slice(20))
 }
})
test('natural bends, a reversed pelvis and rolls stay unchanged',()=>{
 const same=(c,s=state)=>assert.deepEqual(edit(c,s),edit(c,{...s,limitKnees:undefined}))
 same(take(k=>k*3,k=>120-k*3))
 same(take(()=>40,()=>40,70))
 same(take(()=>-25,()=>-25))
 same(take(()=>-90))
 const roll=take(()=>-25);roll.analysis={a:0,b:40,mid:20,on:10,off:30}
 same(roll)
 const lost=take(()=>-25);lost.frames.forEach(f=>{f.score=0})
 same(lost)
})
test('manual poses and joint edits take priority over the limit',()=>{
 const c=take(()=>-25),pose=k=>({k,root:[0,0,0],hip:[0,0,0],rot:c.frames[k].rot})
 const guided=edit(c,{...state,poseKeys:[pose(5),pose(20)]})
 for(let k=5;k<=20;k++)assert.ok(back(guided[k],10)>.35)
 assert.ok(back(guided[30],10)<.01)
 const fix={type:'joint',bone:11,a:0,b:40,deg:[-30,0,0]}
 const plain=edit(c,state),fixed=edit(c,{...state,fixes:[fix]})
 const delta=new Quaternion().fromArray(plain[20].rot[11]).invert().multiply(new Quaternion().fromArray(fixed[20].rot[11]))
 assert.ok(Math.abs(2*Math.acos(Math.abs(delta.w))*180/Math.PI-30)<.01)
})
// Poses given as local turns of single bones: {bone:[[axis,degrees],…]}.
const joints={...state,limitKnees:false,limitJoints:true}
function pose(turns){
 const c=take(()=>0,()=>0)
 for(const f of c.frames){
   f.rot=bones.map((_,i)=>(turns[i]||[]).reduce((r,[axis,deg])=>r.multiply(turn({[axis]:1},deg)),new Quaternion()).toArray())
 }
 return c
}
test('impossible joints return to their ranges',()=>{
 const cases={
   'foot against the knee':[{10:[['x',-30]],11:[['x',60]],12:[['y',120]]},12],
   'foot backwards on a straight leg':[{20:[['y',-170]]},20],
   'raised foot':[{12:[['x',-70]]},12],
   'thigh backwards':[{10:[['x',55]]},10],
   'thigh across':[{18:[['z',-60]]},18],
   'knee inwards':[{10:[['y',-90],['x',-20]],11:[['x',40]]},10],
   'closed knee':[{10:[['x',-90]],11:[['x',175]]},11],
   'closed elbow':[{8:[['y',-175]]},8],
   'head backwards':[{5:[['y',150]]},5]
 }
 for(const [name,[turns,bone]] of Object.entries(cases)){
   const c=pose(turns),raw=structuredClone(c),fixed=edit(c,joints)
   assert.ok(beyondLimits(fk(c.frames[20])).some(x=>x.bone===bone),name)
   for(const f of fixed){
     assert.deepEqual(beyondLimits(fk(f)),[],name)
     assert.ok(f.rot.every(r=>Math.abs(Math.hypot(...r)-1)<1e-8),name)
   }
   assert.deepEqual(c,raw)
 }
})
test('a hip limit turns the pelvis, not the thighs or the trunk',()=>{
 const c=pose({10:[['x',50]]}),p=fk(c.frames[20]),q=fk(edit(c,joints)[20])
 for(const i of [3,10,11,18,19])assert.ok(p.r[i].angleTo(q.r[i])<1e-6,i)
 assert.ok(p.r[1].angleTo(q.r[1])>.2)
})
test('strong but possible poses stay unchanged',()=>{
 const poses=[
   {10:[['x',-120]],11:[['x',140]],18:[['x',-120]],19:[['x',140]],12:[['x',-20]],20:[['x',-20]]},
   {10:[['z',50]],8:[['y',-150]],5:[['y',80]]},
   {10:[['x',-140]],18:[['x',20]]},
   {12:[['y',70]],20:[['y',-70]]},
   {10:[['x',-90]],11:[['x',90]],12:[['x',60]]}
 ]
 for(const turns of poses){
   const c=pose(turns)
   assert.deepEqual(beyondLimits(fk(c.frames[0])),[])
   assert.deepEqual(edit(c,joints),edit(c,{...joints,limitJoints:undefined}))
 }
})
test('the report lists only frames outside the ranges',()=>{
 const c=pose({12:[['x',-70]]}),s={...joints,a:3}
 assert.deepEqual(review(edit(c,s).slice(3),s,30).beyondJointLimits,[])
 const fix={type:'joint',bone:12,a:20,b:20,deg:[-40,0,0]},fixed={...s,fixes:[fix]}
 const list=review(edit(c,fixed).slice(3),fixed,30).beyondJointLimits
 assert.deepEqual(list.map(x=>[x.frame,x.bone]),[[20,bones[12].name]])
 assert.equal(review(c.frames,state,30).beyondJointLimits,undefined)
})
test('the knee of a planted foot stays within its rotation from the toe',()=>{
 const v=(...x)=>new Vector3(...x)
 for(const deg of [-150,-80,-30,30,80,150]){
   const toe=v(0,0,1).applyAxisAngle(v(0,1,0),deg*Math.PI/180)
   const {pole}=solveLeg(v(0,.9,0),v(0,.46,.1),v(0,.04,0),v(0,.08,0),v(0,0,1),.012,toe.clone())
   assert.ok(Math.abs(pole.angleTo(toe)*180/Math.PI-Math.min(59,Math.abs(deg)))<1e-3,deg)
 }
})
