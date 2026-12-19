import {test} from 'node:test'
import assert from 'node:assert/strict'
import {croppedTorso,solve,edit} from '../web/rig.mjs'
import {review} from '../web/qa.mjs'

const current={id:'rtmw3d-x',adapter:1,limbStabilization:1,edgeFilter:1}
const previous={id:'rtmw3d-x',adapter:1,limbStabilization:1}
const run=(samples,engine=current,solver=4)=>solve(samples,1,30,'edges',solver,undefined,undefined,engine)
function pose(){
 const world=Array.from({length:33},()=>[0,-.62,0,1])
 for(const [i,sign] of [[0,1],[1,-1]]){
   for(const [j,x,y,z] of [[7,.07,-.6,0],[11,.18,-.46,0],[13,.2,-.2,.06],[15,.21,.02,.1],
      [23,.095,0,0],[25,.09,.42,-.08],[27,.1,.85,0],[29,.1,.9,.04],[31,.1,.9,-.16]])
     world[j+i]=[sign*x,y,z,1]
 }
 return {world,image:world.map(([x,y,z])=>[.5+x*.5,.4+y*.5,z,1]),score:.94,det:.92}
}
const core=[11,12,23,24]
function sliver(axis=0,right=false){
 const s=pose()
 for(const i of core)s.image[i][axis]=right ? .99 : .01
 s.image[23][3]=.46
 return s
}

test('RTMW3D-X detects truncation on all four sides and respects image aspect',()=>{
 for(const aspect of [9/16,1,16/9])for(const axis of [0,1])for(const right of [false,true]){
   const s=sliver(axis,right)
   // Rotate the torso into the image plane for the top/bottom cases.
   if(axis)for(const i of [11,12])s.image[i][0]+=.25
   assert.ok(croppedTorso(s,aspect))
   s.image[23][3]=.95
   assert.equal(croppedTorso(s,aspect),false)
   for(const i of [11,12])s.image[i][axis]=right?1.02:-.02
   assert.ok(croppedTorso(s,aspect))
 }
})
test('Retain centred, tiny, and confident edge poses, even with a clipped limb',()=>{
 const s=pose()
 s.score=.38;s.det=0
 for(const i of [13,15,26,28,32])s.image[i][0]=1.2
 assert.equal(croppedTorso(s,1),false)
 const tiny=sliver()
 for(const i of [11,12])tiny.image[i][1]=.38
 assert.equal(croppedTorso(tiny,1),false)
 const near=pose()
 near.image[11][0]=near.image[12][0]=.98
 near.image[13][0]=1.06
 assert.equal(croppedTorso(near,1),false)
 near.score=.48
 assert.equal(croppedTorso(near,1),false)
 near.det=.32
 assert.equal(croppedTorso(near,1),true)
 near.image[12][0]=.78
 near.image[13][0]=.98
 assert.equal(croppedTorso(near,1),false)
})
test('Rejected observations cannot affect scale, origin, depth smoothing or initial support',()=>{
 const bad=sliver()
 for(const i of [25,26,27,28,29,30,31,32])bad.world[i][1]=-1
 const middle=Array.from({length:15},pose)
 const samples=[bad,bad,...middle,null,bad,pose(),sliver(0,true)]
 const original=structuredClone(samples)
 const result=run(samples),mask=[0,1,18,20]
 assert.deepEqual(samples,original)
 assert.deepEqual(result.rejected,mask)
 assert.deepEqual(result.frames,run(samples.map((s,k)=>mask.includes(k)?null:s)).frames)
 const state={a:0,b:20,fixes:[],smooth:2,lift:0,adaptive:true}
 const qa=review(edit(result,state),state,30,result.rejected)
 assert.deepEqual(qa.noDetection,[17])
 assert.deepEqual(qa.rejected,mask)
 const saved=JSON.parse(JSON.stringify(result))
 assert.equal(JSON.stringify(run(saved.samples,saved.engine).frames),JSON.stringify(result.frames))
})
test('No implicit filter for prior projects or MediaPipe, no fallback to invalid poses',()=>{
 const samples=[sliver(),pose(),pose()]
 const legacy=run(samples,previous)
 assert.deepEqual(legacy.rejected,[])
 assert.deepEqual(run(samples,{...current,id:'mediapipe'}).frames,run(samples,{}).frames)
 assert.deepEqual(run(samples,current,3).frames,run(samples,previous,3).frames)
 assert.throws(()=>run(samples,{...current,edgeFilter:2}),/версия/)
 assert.throws(()=>run([sliver(),null,sliver()]),/границы кадра/)
 assert.throws(()=>run([null,null]),/Человек не найден/)
})
