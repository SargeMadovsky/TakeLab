import test from 'node:test'
import assert from 'node:assert/strict'
import {bones,edit} from '../web/rig.mjs'
import {findFlights,flightPhase,clearance} from '../web/flight.mjs'
import {supports} from '../web/plants.mjs'
import {review} from '../web/qa.mjs'
import {fixture} from './fixtures.mjs'
import {loadCharacter} from '../web/character.mjs'
import {autoMap,inspectMap} from '../web/mapping.mjs'
import {createRetarget} from '../web/retarget.mjs'
import {exportGLB} from '../web/export.mjs'
import {AnimationMixer,LoopOnce,Vector3} from '../web/vendor/three.module.js'
import {GLTFLoader} from '../web/vendor/GLTFLoader.js'

function jump(fps=30){
 const frames=[],samples=[]
 for(let k=0;k<=2*fps;k++){
   const t=(k/fps-1)*4
   const y=.33*Math.max(0,1-t*t)
   const image=Array.from({length:33},()=>[.5,.4,0,1])
   for(const side of [0,1]){
     const x=.5+(side?-.06:.06)
     for(const [j,h] of [[11,.29],[23,.47],[27,.8],[29,.83],[31,.84]])image[j+side]=[x,h-y*.39,0,1]
   }
   samples.push({image})
   frames.push({root:[0,0,0],hip:[0,y||-.04,0],rot:bones.map(()=>[0,0,0,1]),score:1})
 }
 return {engine:{id:'mediapipe',flight:1},samples,frames,solver:4,fps,aspect:1,source:'video'}
}
const state=c=>({a:0,b:c.frames.length-1,smooth:0,lift:0,fixes:[],autoPlant:true})
test('Flight is bracketed by measured support at several sampling rates',()=>{
 for(const fps of [24,30,60]){
   const c=jump(fps),raw=structuredClone(c),s=state(c)
   const list=findFlights(c)
   assert.equal(list.length,1)
   const [{takeoff,landing}]=list
   assert.ok(Math.abs(takeoff/fps-.75)<.05&&Math.abs(landing/fps-1.25)<.05)
   const f=edit(c,s),q=review(f,s,fps)
   assert.deepEqual(c,raw)
   assert.deepEqual(q.flights,list)
   assert.equal(flightPhase(f[takeoff]).phase,'takeoff')
   assert.equal(flightPhase(f[landing]).phase,'landing')
   for(let k=takeoff+1;k<landing;k++){
     assert.deepEqual(f[k],c.frames[k])
     assert.deepEqual(supports(f[k]),[])
     assert.equal(flightPhase(f[k]).phase,'air')
   }
   assert.ok(Math.abs(clearance(f[fps])-.33)<1e-6)
   assert.ok(Math.abs(q.feetMinHeightCm[landing])<.01)
   assert.equal(review(f.slice(0,3),{...s,b:2},fps).flights,undefined)
   assert.equal(clearance(edit(c,{...s,autoPlant:false})[fps]),0)
   assert.equal(clearance(edit(c,{...s,stationary:true})[fps]),0)
   assert.equal(clearance(edit({...c,engine:{id:'mediapipe'}},s)[fps]),0)
   const raised=edit(c,{...s,lift:5})
   assert.ok(Math.abs(review(raised,s,fps).feetMinHeightCm[landing]-5)<.01)
   assert.ok(Math.abs(clearance(raised[fps])-.33)<1e-6)
 }
})
test('A kick, crouch, inversion, hand support or loss of track is not a jump',()=>{
 for(const change of ['kick','crouch','inverted','support','lost','rejected','unseen']){
   const c=jump()
   if(change==='support')c.analysis={a:15,b:45}
   if(change==='lost')c.samples[30]=null
   if(change==='rejected')c.frames[30].score=0
   for(const {image} of c.samples.filter(Boolean)){
     if(change==='kick')for(const i of [27,29,31])image[i][1]=.83
     if(change==='crouch')for(const i of [27,28,29,30,31,32])image[i][1]=.83
     if(change==='inverted')image[11][1]=image[12][1]=.8
     if(change==='unseen')image[27][3]=.05
   }
   assert.deepEqual(findFlights(c),[],change)
 }
 const c=jump()
 c.frames.push(...structuredClone(c.frames))
 c.samples.push(...structuredClone(c.samples))
 assert.equal(findFlights(c).length,2)
})
test('Contact on a skinned character preserves flight between exported GLB keys',async()=>{
 const c=jump(),frames=edit(c,state(c))
 const model=await loadCharacter(await fixture('standard',false).arrayBuffer(),'standard')
 const {mapped}=inspectMap(model.joints,autoMap(model.joints))
 const solver=createRetarget(mapped,{contactModel:model})
 const blob=await exportGLB(model,solver,frames,30,'flight')
 const gltf=await new GLTFLoader().parseAsync(await blob.arrayBuffer(),'')
 const mesh=gltf.scene.getObjectByName('Suit')
 const mixer=new AnimationMixer(gltf.scene)
 const action=mixer.clipAction(gltf.animations[0])
 action.setLoop(LoopOnce,1);action.clampWhenFinished=true;action.play()
 const v=new Vector3()
 for(let i=0;i<frames.length-1;i++)for(const t of [0,.25,.5,.75]){
   mixer.setTime((i+t)/30)
   gltf.scene.updateMatrixWorld(true)
   let min=Infinity
   for(let j=0;j<mesh.geometry.attributes.position.count;j++)
     min=Math.min(min,mesh.getVertexPosition(j,v).applyMatrix4(mesh.matrixWorld).y)
   const expected=(1-t)*clearance(frames[i])+t*clearance(frames[i+1])
   assert.ok(Math.abs(min/solver.scale-expected)<.001,'frame '+(i+t)+' height '+min+' expected '+expected)
 }
})
