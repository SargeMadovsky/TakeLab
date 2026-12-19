import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Quaternion} from '../web/vendor/three.module.js'
import {limbObservations,stabilizeRotations} from '../web/rtm-limbs.mjs'
import {solve,edit,bones,fk} from '../web/rig.mjs'

const engine={id:'rtmw3d-x',adapter:1,limbStabilization:1}
function pose(depth){
 const world=Array.from({length:33},()=>[0,-.55,0,1])
 for(const [i,sign] of [[0,1],[1,-1]]){
   const z=i?depth:0
   for(const [id,x,y,d] of [[7,.06,-.62,0],[11,.18,-.46,0],[13,.21,-.23,z],[15,.22,0,z],
      [23,.09,0,0],[25,.1,.42,0],[27,.1,.85,0],[29,.1,.9,.04],[31,.1,.9,-.16]])
     world[id+i]=[sign*x,y,d,1]
 }
 return {world,image:world.map(([x,y,z])=>[.5+x*.5,.4+y*.5,z,1]),score:1,det:.95}
}
const run=(samples,fps,source,version=4)=>solve(samples,1,fps,'test',version,undefined,undefined,source)
const turn=(a,b)=>new Quaternion().fromArray(a).angleTo(new Quaternion().fromArray(b))
const peak=(frames,j)=>Math.max(...frames.slice(1).map((f,k)=>turn(f.rot[j],frames[k].rot[j])))
test('RTM opt-in reduces depth and rotation outliers without rewriting samples or legacy solves',()=>{
 for(const fps of [24,30,60]){
   const samples=Array.from({length:17},(_,i)=>pose(i===8?-.28:.13))
   const raw=structuredClone(samples)
   const legacy=run(samples,fps)
   const stable=run(samples,fps,engine)
   assert.deepEqual(samples,raw)
   assert.equal(stable.samples,samples)
   assert.equal(stable.engine,engine)
   assert.deepEqual(run(samples,fps,{id:engine.id,adapter:1}).frames,legacy.frames)
   assert.deepEqual(run(samples,fps,{id:'mediapipe',limbStabilization:1}).frames,legacy.frames)
   assert.deepEqual(run(samples,fps,engine,3).frames,run(samples,fps,undefined,3).frames)
   assert.ok(peak(stable.frames,15)<peak(legacy.frames,15)*.45)
   const dz=f=>{const {h}=fk(f);return h[16].z-h[15].z}
   const step=c=>Math.abs(dz(c.frames[8])-dz(c.frames[7]))
   assert.ok(step(stable)<step(legacy)*.5)
   const c=JSON.parse(JSON.stringify(stable))
   const state={a:0,b:samples.length-1,smooth:2,lift:0,stationary:false,fixes:[]}
   assert.equal(JSON.stringify(edit(run(c.samples,c.fps,c.engine),state)),JSON.stringify(edit(stable,state)))
   for(const [i,f] of stable.frames.entries()){
     assert.equal(f.score,1)
     assert.deepEqual(f.root,legacy.frames[i].root)
     for(const j of [0,1,2,3,4,5])assert.deepEqual(f.rot[j],legacy.frames[i].rot[j])
     for(const q of f.rot)assert.ok(Math.abs(Math.hypot(...q)-1)<1e-9)
   }
 }
 assert.throws(()=>run([pose(0)],30,{...engine,limbStabilization:2}),/версия/)
})
test('Missing observations separate depth and rotation windows, preserving measured XY and the forearm offset',()=>{
 const left=[pose(.1),pose(.11),pose(.12)]
 const right=[pose(-.2),pose(-.16)]
 const joined=[...left,null,...right]
 const corrected=limbObservations(joined,30)
 assert.deepEqual(corrected,[...limbObservations(left,30),null,...limbObservations(right,30)])
 for(const [k,s] of corrected.entries())if(s){
   assert.equal(s.image,joined[k].image)
   assert.equal(s.world[14][2],s.world[16][2])
   s.world.forEach((p,j)=>assert.deepEqual(p.slice(0,2),joined[k].world[j].slice(0,2)))
 }
 const clip=run(joined,30,engine)
 assert.equal(clip.frames[3].score,0)
 for(const [k,f] of run(left,30,engine).frames.entries())assert.deepEqual(f.rot,clip.frames[k].rot)
})
test('Constant angular velocity through 180 degrees retains phase, even across quaternion sign changes',()=>{
 const frames=Array.from({length:31},(_,i)=>{
   const t=(i-15)*.32+Math.PI,sign=i%2?1:-1
   const rot=bones.map(()=>[0,0,0,1])
   rot[7]=[0,0,sign*Math.sin(t/2),sign*Math.cos(t/2)]
   return {rot}
 })
 const original=structuredClone(frames)
 stabilizeRotations(frames,30)
 for(let i=8;i<=22;i++)assert.ok(turn(frames[i].rot[7],original[i].rot[7])<1e-6)
})
