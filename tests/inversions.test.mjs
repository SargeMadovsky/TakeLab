import test from 'node:test'
import assert from 'node:assert/strict'
import {Vector3,Quaternion} from '../web/vendor/three.module.js'
import {solve,demo,edit,fk} from '../web/rig.mjs'
import {fixture} from './fixtures.mjs'
import {loadCharacter} from '../web/character.mjs'
import {inspectMap,autoMap} from '../web/mapping.mjs'
import {createRetarget} from '../web/retarget.mjs'
import {exportGLB} from '../web/export.mjs'
import {GLTFLoader} from '../web/vendor/GLTFLoader.js'
import {AnimationMixer,LoopOnce} from '../web/vendor/three.module.js'

function sample(angle,x=.5){
  const a=Array.from({length:33},()=>[0,0,0,1])
  for(const i of [0,1]){
    const s=i?-1:1
    for(const [n,width,y,z] of [[7,.08,.6,0],[11,.2,.46,0],[13,.36,.3,0],[15,.44,.2,.15],
      [23,.1,0,0],[25,.1,-.44,.1],[27,.1,-.87,0],[29,.1,-.89,0],[31,.1,-.91,.18]]){
      const p=new Vector3(s*width,y,z).applyAxisAngle(new Vector3(0,0,1),angle)
      a[n+i]=[p.x,-p.y,-p.z,1]
    }
  }
  return {world:a,image:a.map(([u,v,z])=>[x+.4*u,.5+.4*v,z,1]),score:.6}
}
test('continuous forward inversion rotates pelvis, keeps upright poses and raw landmarks intact',()=>{
  const samples=Array.from({length:61},(_,i)=>sample(i*Math.PI/30))
  const input=JSON.stringify(samples)
  const clip=solve(samples,1,30,'flip')
  const old=solve(samples,1,30,'flip',1)
  assert.deepEqual(clip.frames[0],old.frames[0])
  const vertical=f=>new Vector3(0,1,0).applyQuaternion(fk(f).r[1]).y
  assert.ok(vertical(clip.frames[30])<-.999)
  assert.ok(vertical(old.frames[30])>.999)
  assert.deepEqual(clip.rejected,[])
  assert.equal(JSON.stringify(samples),input)
  for(let k=1;k<61;k++){
    const a=fk(clip.frames[k-1]),b=fk(clip.frames[k])
    assert.ok(a.r[1].angleTo(b.r[1])<.35)
    assert.ok(b.r.every(q=>Math.abs(q.length()-1)<1e-6))
  }
})
test('isolated flip and opposite edge return are rejected, gaps retain zero score',()=>{
  const samples=[sample(0,.1),sample(Math.PI,.1),sample(0,.1),null,sample(0,.95)]
  const c=solve(samples,1,30,'occlusion')
  assert.deepEqual(c.rejected,[1,4])
  for(const k of [1,3,4]){
    assert.equal(c.frames[k].score,0)
    assert.ok(fk(c.frames[k]).r[1].angleTo(new Quaternion())<1e-5)
  }
})
test('suspect wrist jumps require corroboration from the pelvis and low confidence',()=>{
  const samples=[sample(Math.PI),sample(Math.PI),sample(Math.PI),sample(0)]
  for(const s of samples)s.world[23][2]=.18
  for(const n of [15,16])samples[1].image[n][0]+=.45
  assert.deepEqual(solve(samples,1,30,'reach').rejected,[])
  samples[1].world[23][2]=-.15
  assert.deepEqual(solve(samples,1,30,'swap').rejected,[1,2])
  samples[1].score=.85
  assert.deepEqual(solve(samples,1,30,'confident').rejected,[])
})
test('operator pose layer is reversible, interpolates and respects its interval',()=>{
  const c=demo()
  const s={a:5,b:10,smooth:2,stationary:false,lift:0,fixes:[]}
  const raw=edit(c,s)
  const poseKeys=[5,10].map(k=>({...c.frames[0],k,root:[k,0,0]}))
  const f=edit(c,{...s,poseKeys})
  assert.deepEqual(edit(c,{...s,poseKeys,guided:false}),raw)
  const w1=Math.exp(-2/2.2**2),w2=Math.exp(-8/2.2**2)
  const shift=(w1+2*w2)/(1+w1+w2)
  assert.ok(Math.abs(f[10].root[0]-(5-2*shift))<1e-8)
  assert.ok(Math.abs(f[7].root[0]-(2-shift))<1e-8)
  assert.deepEqual(f[1].rot,raw[1].rot)
  assert.equal(f[5].score,c.frames[5].score)
  assert.throws(()=>edit(c,{...s,poseKeys:poseKeys.slice().reverse()}))
  assert.throws(()=>edit(c,{...s,poseKeys:[poseKeys[0],{...poseKeys[1],rot:[]}]}))
})
test('skin floor is independent of viewport, preserved through animation reimport',async()=>{
  for(const kind of ['axes','long']){
    const model=await loadCharacter(await fixture(kind,false).arrayBuffer(),kind)
    const {mapped}=inspectMap(model.joints,autoMap(model.joints))
    const solver=createRetarget(mapped,{contactModel:model})
    const frames=demo().frames.slice(38,41)
    frames[1].rot[1]=new Quaternion().setFromAxisAngle(new Vector3(1,0,0),.72).toArray()
    const unmodified=model.joints.map(j=>j.node.position.clone())
    const bytes=await (await exportGLB(model,solver,frames,30,'contact')).arrayBuffer()
    assert.deepEqual(model.joints.map(j=>j.node.position),unmodified)
    const {scene,animations}=await new GLTFLoader().parseAsync(bytes,'')
    const mixer=new AnimationMixer(scene),action=mixer.clipAction(animations[0])
    action.setLoop(LoopOnce,1);action.clampWhenFinished=true;action.play()
    const mesh=scene.getObjectByName('Suit'),v=new Vector3()
    assert.equal(animations[0].tracks.filter(t=>t.times.length>frames.length).length,1)
    for(let k=0;k<=4;k++){
      mixer.setTime(k/60)
      scene.updateMatrixWorld(true)
      let min=Infinity
      for(let j=0;j<mesh.geometry.attributes.position.count;j++)
        min=Math.min(min,mesh.getVertexPosition(j,v).applyMatrix4(mesh.matrixWorld).y)
      assert.ok(Math.abs(min)<(k%2?.0007:.00001),String(min))
    }
    model.dispose()
  }
})

test('small rest knee bend is corrected in world space and correction is optional', async()=>{
  const model=await loadCharacter(await fixture('standard',false).arrayBuffer(),'bent')
  const {mapped}=inspectMap(model.joints,autoMap(model.joints))
  mapped[11].node.position.z+=.04
  mapped[12].node.position.z-=.04
  model.scene.updateMatrixWorld(true)
  for(const j of model.joints){
    j.position.copy(j.node.position)
    j.world.copy(j.node.matrixWorld)
    j.parentWorld.copy(j.node.parent.matrixWorld)
  }
  const frame=demo().frames[22]
  const {h}=fk(frame)
  const p=i=>mapped[i].node.getWorldPosition(new Vector3())
  for(const align of [false,true]){
    createRetarget(mapped,{align}).apply(frame)
    for(const i of [10,11]){
      const angle=p(i+1).sub(p(i)).angleTo(h[i+1].clone().sub(h[i]))
      assert.ok(align?angle<1e-6:angle>.08)
    }
  }
  model.dispose()
})
