import test from 'node:test'
import assert from 'node:assert/strict'
import {demo,edit,fk} from '../web/rig.mjs'
import {Quaternion,Vector3,AnimationMixer,LoopOnce} from '../web/vendor/three.module.js'
import {GLTFLoader} from '../web/vendor/GLTFLoader.js'
import {loadCharacter} from '../web/character.mjs'
import {autoMap,inspectMap} from '../web/mapping.mjs'
import {createRetarget} from '../web/retarget.mjs'
import {exportGLB} from '../web/export.mjs'
import {supports,fullSupport} from '../web/plants.mjs'
import {review} from '../web/qa.mjs'
import {importTwoT3} from '../web/two-t3.mjs'
import {fixture} from './fixtures.mjs'
import {readFileSync} from 'node:fs'

test('2T3 humanoid with fingers, optional report, track offset and unit conversion',()=>{
 const read=name=>readFileSync(new URL('./2t3/'+name,import.meta.url))
 const data=Uint8Array.from(read('test.glb')).buffer
 const report=JSON.parse(read('test_report.json'))
 const c=importTwoT3(data,'test.glb',report)
 assert.equal(c.frames.length,31)
 assert.equal(c.fps,30)
 assert.equal(c.frames[0].score,.9)
 assert.equal(c.twoT3.contacts[1][0],0)
 const f=c.frames.at(-1)
 assert.equal(f.rot.length,22)
 assert.ok(Math.abs(f.root[0]-.3)<1e-6&&Math.abs(f.root[2]-1)<1e-6&&Math.abs(f.hip[1])<1e-6)
 assert.ok(Math.abs(f.rot[3][2]-1)<1e-6&&Math.abs(f.rot[7][2]-Math.SQRT1_2)<1e-6)
 assert.deepEqual(importTwoT3(data,'other.glb').frames.at(-1).rot,f.rot)
 assert.throws(()=>importTwoT3(data,'other.glb',report),/отчёт/)
 assert.throws(()=>importTwoT3(data.slice(0,-4),'test.glb'),/GLB/)
})

const state={a:0,b:90,smooth:0,autoPlant:true,fixes:[],lift:0}
function drifting(){
 const c=demo()
 c.frames.forEach((f,k)=>{f.root[0]+=.014*Math.sin(k/8);f.root[2]+=.01*Math.sin(k/7)})
 return c
}
test('both planted feet stay put under drift, rotations remain normalized, QA clips intervals',()=>{
 const c=drifting(),before=JSON.stringify(c)
 const out=edit(c,state)
 assert.ok(fk(c.frames[0]).h[12].distanceTo(fk(c.frames[12]).h[12])>.01)
 const qa=review(out.slice(8,61),{...state,a:8,b:60},30)
 assert.deepEqual(qa.autoPlantDriftCm.map(x=>[x.a,x.b,x.max]),[[8,60,0],[8,60,0]])
 assert.ok(out.every(f=>f.rot.every(q=>Math.abs(Math.hypot(...q)-1)<1e-6)))
 assert.equal(JSON.stringify(c),before)
 assert.deepEqual(edit(c,{...state,autoPlant:false}),edit(c,{...state,autoPlant:undefined}))
})
test('no false plant at kick apex, on missing detections or in flight',()=>{
 const c=demo()
 c.samples=c.frames.map(()=>({image:Array.from({length:33},()=>[.5,.5,0,1])}))
 c.aspect=1
 for(const f of c.frames.slice(20,40))f.rot[10]=new Quaternion().setFromAxisAngle(new Vector3(1,0,0),1.8).toArray()
 c.frames[52].score=0
 for(const f of c.frames.slice(60,75))f.hip[1]+=.35
 const out=edit(c,state)
 assert.deepEqual(supports(out[30]),[20])
 assert.deepEqual(out[30].rot[10],c.frames[30].rot[10])
 assert.deepEqual(supports(out[52]),[])
 assert.deepEqual(supports(out[65]),[])
 assert.deepEqual(supports(out[85]),[12,20])
})
test('a moving foot releases and plants again, the supporting leg stays locked',()=>{
 const c=demo()
 c.aspect=1
 c.samples=c.frames.map((_,k)=>{
   const image=Array.from({length:33},()=>[.5,.5,0,1])
   image[11][1]=.3
   image[27][0]=image[31][0]=.2+Math.max(0,Math.min(.4,(k-20)*.02))
   return {image}
 })
 const out=edit(c,state)
 assert.deepEqual(supports(out[10]),[12,20])
 assert.deepEqual(supports(out[30]),[20])
 assert.deepEqual(supports(out[55]),[12,20])
})
test('a hand support interval preserves ordinary foot plants before and after it',()=>{
 const c=drifting()
 c.solver=4
 c.analysis={a:28,b:60,on:37,mid:43,off:48}
 assert.equal(fullSupport(c),false)
 const frames=edit(c,state)
 assert.deepEqual(supports(frames[10]),[12,20])
 assert.deepEqual(supports(frames[74]),[12,20])
 assert.deepEqual(frames.slice(28,61),edit(c,{...state,autoPlant:false}).slice(28,61))
 for(const [k,f] of c.frames.entries())if(k<28||k>60)f.score=0
 assert.equal(fullSupport(c),true)
})
test('manual corrections, in-place and roll take priority',()=>{
 const c=drifting()
 for(const options of [{stationary:true},{fixes:[{type:'plant',bone:12,a:0,b:90}]}]){
   const s={...state,...options}
   assert.deepEqual(edit(c,s),edit(c,{...s,autoPlant:false}))
 }
 c.analysis={a:5,b:80,on:20,off:40}
 assert.deepEqual(edit(c,state),edit(c,{...state,autoPlant:false}))
})
test('adaptive smoothing preserves a brief punch without suppressing quiet-channel filtering',()=>{
 const c=demo()
 for(const f of c.frames)f.rot[7]=[0,0,0,1]
 c.frames[30].rot[7]=[0,0,Math.sin(.6),Math.cos(.6)]
 c.frames[30].rot[6]=[0,0,Math.sin(.005),Math.cos(.005)]
 const s={...state,autoPlant:false,smooth:4}
 const f=edit(c,{...s,adaptive:true})[30]
 assert.ok(f.rot[7][2]>.55&&edit(c,s)[30].rot[7][2]<.3)
 assert.ok(f.rot[6][2]<.003)
 c.samples=c.frames.map(()=>({image:Array.from({length:33},()=>[0,0,0,.1])}))
 assert.ok(edit(c,{...s,adaptive:true})[30].rot[7][2]<.3)
})
test('a regular character GLB cannot replace motion through 2T3 import',async()=>{
 const glb=await fixture('standard').arrayBuffer()
 assert.throws(()=>importTwoT3(glb,'test.glb'),/2T3/)
})
test('ankles, pelvis and wrist survive GLB round trip after IK and after 2T3 import',async()=>{
 const data=readFileSync(new URL('./2t3/test.glb',import.meta.url))
 const source=importTwoT3(Uint8Array.from(data).buffer,'test.glb')
 const model=await loadCharacter(await fixture('standard',false).arrayBuffer(),'standard')
 const {mapped}=inspectMap(model.joints,autoMap(model.joints))
 const solver=createRetarget(mapped)
 for(const frames of [edit(drifting(),state),source.frames]){
   const bytes=await (await exportGLB(model,solver,frames,30,'test')).arrayBuffer()
   const g=await new GLTFLoader().parseAsync(bytes,'')
   const mixer=new AnimationMixer(g.scene)
   const action=mixer.clipAction(g.animations[0])
   action.setLoop(LoopOnce,1);action.clampWhenFinished=true;action.play()
   for(const [k,f] of frames.entries()){
     mixer.setTime(k/30)
     g.scene.updateMatrixWorld(true)
     solver.apply(f)
     model.scene.updateMatrixWorld(true)
     for(const i of [1,9,12,20]){
       const node=mapped[i].node
       const pos=g.scene.getObjectByName(node.name).getWorldPosition(new Vector3())
       assert.ok(pos.distanceTo(node.getWorldPosition(new Vector3()))<1e-5)
     }
   }
   model.reset()
 }
 model.dispose()
})

test('a clear reach survives while a marginal wrist measurement gets smoothed',()=>{
 const c=demo()
 c.solver=4
 c.samples=c.frames.map(()=>({image:Array.from({length:33},()=>[0,0,0,1])}))
 for(const f of c.frames)f.rot[16]=[0,0,0,1]
 c.frames[30].rot[16]=[0,0,Math.sin(.58),Math.cos(.58)]
 const s={...state,smooth:2,adaptive:true,autoPlant:false}
 const peak=()=>edit(c,s)[30].rot[16][2]
 assert.ok(peak()>.54)
 for(const i of [28,29,31,32])c.samples[i].image[16][3]=.66
 assert.ok(peak()<.28)
 assert.ok(edit({...c,solver:3},s)[30].rot[16][2]>.54)
})

test('planted feet of a rig with other proportions stay put, also after GLB import',async()=>{
 const frames=edit(drifting(),state)
 const model=await loadCharacter(await fixture('long',false).arrayBuffer(),'long')
 const {mapped}=inspectMap(model.joints,autoMap(model.joints))
 const free=createRetarget(mapped),locked=createRetarget(mapped,{lockFeet:true})
 function slide(node,pose){
  const points=[12,20].map(()=>[])
  frames.forEach((f,k)=>{
   pose(f,k)
   ;[12,20].forEach((i,n)=>points[n].push(node(i).getWorldPosition(new Vector3())))
  })
  return Math.max(...points.flatMap(list=>list.map(p=>p.distanceTo(list[0]))))/free.scale
 }
 const own=i=>mapped[i].node
 assert.ok(slide(own,f=>free.apply(f))>.002)
 assert.ok(slide(own,f=>locked.apply(f))<.0003)
 // Frames without supports keep the previous result.
 const pose=solver=>solver.sample(drifting().frames[20]).map(s=>s.rotation.toArray())
 assert.deepEqual(pose(locked),pose(free))
 const bytes=await (await exportGLB(model,locked,frames,30,'lock')).arrayBuffer()
 const g=await new GLTFLoader().parseAsync(bytes,'')
 const mixer=new AnimationMixer(g.scene)
 const action=mixer.clipAction(g.animations[0])
 action.setLoop(LoopOnce,1);action.clampWhenFinished=true;action.play()
 assert.ok(slide(i=>g.scene.getObjectByName(own(i).name),(f,k)=>mixer.setTime(k/30))<.0003)
 model.dispose()
})
