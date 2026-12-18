import test from 'node:test'
import assert from 'node:assert/strict'
import {Vector3,Quaternion} from '../web/vendor/three.module.js'
import {solve,demo,edit,fk} from '../web/rig.mjs'
import {retryFacing,unmirror} from '../web/capture.mjs'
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
test('projected forearm follows a visible wrist and retains depth, including on wide video',()=>{
  const samples=[sample(0),sample(0)]
  for(const s of samples){
    for(const p of s.image)p[0]/=2
    s.image[15][1]+=.04
  }
  const arm=version=>{
    const {h}=fk(solve(samples,2,30,'gesture',version).frames[0])
    return h[9].clone().sub(h[8])
  }
  const [a,b]=[arm(3),arm(4)]
  const image=samples[0].image
  const measured=Math.atan2(image[13][1]-image[15][1],2*(image[15][0]-image[13][0]))
  const error=v=>Math.abs(Math.atan2(v.y,v.x)-measured)
  assert.ok(error(a)>.25&&error(b)<error(a)*.4)
  assert.ok(Math.abs(a.z-b.z)<1e-8&&Math.abs(a.length()-b.length())<1e-8)
  for(const s of samples)s.image[15][3]=.2
  assert.deepEqual(arm(4),a)
})
test('short hidden wrist outlier is repaired without erasing a visible kick or a fast clear gesture',()=>{
  const samples=Array.from({length:11},()=>sample(0))
  samples[5].world[15][0]=-.4
  samples[5].world[25][2]=-.52
  const clear=solve(samples,1,30,'clear')
  assert.deepEqual(clear.frames,solve(samples,1,30,'old',3).frames)
  const angle=(a,b,i)=>new Quaternion().fromArray(a.rot[i]).angleTo(new Quaternion().fromArray(b.rot[i]))
  assert.ok(angle(clear.frames[4],clear.frames[5],8)>1)
  assert.ok(angle(clear.frames[4],clear.frames[5],10)>.5)
  samples[5].image[15][3]=.1
  const original=JSON.stringify(samples)
  const c=solve(samples,1,30,'hidden')
  assert.ok(angle(c.frames[4],c.frames[5],8)<1e-6)
  assert.deepEqual(c.frames[5].rot[10],clear.frames[5].rot[10])
  assert.equal(JSON.stringify(samples),original)
  for(const s of samples.slice(2,9))s.image[15][3]=.1
  assert.deepEqual(solve(samples,1,30,'long gap').frames,clear.frames)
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

test('ambiguity requires a sustained loss of one arm and a single facing direction',()=>{
  const samples=Array.from({length:12},()=>sample(0))
  assert.equal(retryFacing(samples,1),0)
  for(const s of samples.slice(0,3))s.image[13][3]=s.image[15][3]=.05
  assert.equal(retryFacing(samples,1),0)
  for(const s of samples)s.image[13][3]=s.image[15][3]=.05
  assert.equal(retryFacing(samples,1),1)
  samples[9]=sample(Math.PI)
  assert.equal(retryFacing(samples.map(s=>({image:s.image.map(p=>[.5,...p.slice(1)])})),1),0)
  const p=samples[0].image
  for(const i of [11,23])[p[i],p[i+1]]=[p[i+1],p[i]]
  assert.equal(retryFacing(samples,1),0)
})
test('secondary detections map all landmarks back to the source camera and body sides',()=>{
  const s=sample(.2)
  const original=JSON.stringify(s)
  for(const aspect of [.56,1,1.78])for(const angle of [0,-.2,.4]){
    const mirrored=unmirror(s,aspect,angle)
    const recovered=unmirror(mirrored,aspect,angle)
    if(!angle){
      assert.equal(mirrored.image[15][0],1-s.image[16][0])
      assert.equal(mirrored.world[13][0],-s.world[14][0])
    }
    for(const key of ['image','world'])for(let i=0;i<33;i++)
      assert.ok(s[key][i].every((n,j)=>Math.abs(n-recovered[key][i][j])<1e-12))
  }
  assert.equal(JSON.stringify(s),original)
})
