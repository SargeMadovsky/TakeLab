import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {AnimationMixer,LoopOnce,Vector3,Quaternion,Bone} from '../web/vendor/three.module.js'
import {GLTFLoader} from '../web/vendor/GLTFLoader.js'
import {bones,demo,edit,fk} from '../web/rig.mjs'
import {loadCharacter} from '../web/character.mjs'
import {autoMap,inspectMap,profile,restoreProfile} from '../web/mapping.mjs'
import {createRetarget} from '../web/retarget.mjs'
import {exportGLB} from '../web/export.mjs'
import {fixture} from './fixtures.mjs'

const clip=JSON.parse(readFileSync(new URL('../examples/Jab_01.take.json',import.meta.url)))
const frames=edit(clip,clip.state)
const load=async kind=>loadCharacter(await fixture(kind,false).arrayBuffer(),kind)
const pos=j=>j.node.getWorldPosition(new Vector3())
const close=(x,y,tol=1e-5)=>assert.ok(Math.abs(x-y)<tol, x+' vs '+y)
const near=(a,b,tol)=>close(a.distanceTo(b),0,tol)
const pose=model=>model.joints.map(j=>[...j.node.position,...j.node.quaternion,...j.node.scale])
const skin=scene=>scene.getObjectByName('Suit')
const vertex=(scene,k)=>skin(scene).getVertexPosition(k,new Vector3())
const zero={rot:bones.map(()=>[0,0,0,1]),root:[0,0,0],hip:[0,0,0],score:1}
test('Jab_01 v1 source equals generated demo, edit is reproducible',()=>{
  const values=c=>c.frames.flatMap(f=>[...f.root,...f.hip,...f.rot.flat(),f.score])
  const expected=values(demo())
  values(clip).forEach((x,i)=>close(x,expected[i],1e-14))
  assert.equal(frames.length,91)
  assert.deepEqual(frames,edit(clip,clip.state))
})
for (const kind of ['standard','long','axes']) test(kind+' motion, profile, round trip',async()=>{
  const model=await load(kind), rest=pose(model)
  const map=autoMap(model.joints)
  const stored=JSON.parse(JSON.stringify(profile(model,map)))
  assert.deepEqual(restoreProfile(model,stored),map)
  assert.throws(()=>restoreProfile(model,{...stored,signature:'other'}))
  const {mapped,states,ready}=inspectMap(model.joints,map)
  assert.ok(ready)
  assert.equal(states.filter(x=>x==='ok').length,kind==='long'?21:22)
  assert.equal(new Set(map.ids).size,22)
  const solver=createRetarget(mapped)
  const scale=kind==='long'?1.2:1
  close(solver.scale,scale)
  assert.ok(solver.tPose)
  const basis=new Quaternion().setFromAxisAngle(new Vector3(0,1,0),kind==='axes'?1.23:0)
  const lengths=mapped.map((j,i)=>i>1?pos(j).distanceTo(pos(mapped[bones[i].parent])):0)
  const restHip=pos(mapped[1])
  const mesh=skin(model.scene)
  const weights=mesh.geometry.getAttribute('skinIndex')
  const handVertex=Array.from({length:weights.count},(_,k)=>k).find(k=>mesh.skeleton.bones[weights.getX(k)]===mapped[9].node)
  const before=vertex(model.scene,handVertex)
  const reference=mesh.skeleton.boneInverses.map(m=>m.clone())
  const apply=f=>{solver.apply(f);model.scene.updateMatrixWorld(true)}
  apply(zero)
  pose(model).forEach((row,i)=>row.forEach((v,k)=>{
    if(k<3||k>6)close(v,rest[i][k])
    else close(Math.abs(v),Math.abs(rest[i][k]))
  }))
  const checkpoints=[]
  for (const [k,f] of frames.entries()) {
    apply(f)
    const source=fk(f)
    for (const j of model.joints) {
      assert.ok(j.node.matrixWorld.elements.every(Number.isFinite))
      close(j.node.quaternion.length(),1)
      if (j.name==='arm_twist.L') assert.deepEqual(j.node.quaternion.toArray(),j.rotation.toArray())
    }
    near(pos(mapped[1]),restHip.clone().add(new Vector3(...f.root).add(new Vector3(...f.hip)).multiplyScalar(scale).applyQuaternion(basis)))
    for(let i=2;i<bones.length;i++) {
      const p=bones[i].parent
      const actual=pos(mapped[i]).sub(pos(mapped[p]))
      close(actual.length(),lengths[i])
      const expected=source.h[i].clone().sub(source.h[p]).normalize().applyQuaternion(basis)
      near(actual.normalize(),expected)
    }
    if(k===0)assert.ok(before.distanceTo(vertex(model.scene,handVertex))>.15)
    if(k===42)assert.ok(checkpoints[0].vertex.distanceTo(vertex(model.scene,handVertex))>.35)
    checkpoints.push({hand:pos(mapped[9]),vertex:vertex(model.scene,handVertex)})
  }
  const end=pose(model)
  for(let i=0;i<10;i++)frames.forEach(apply)
  assert.deepEqual(pose(model),end)
  assert.deepEqual(mesh.skeleton.boneInverses,reference)
  apply(edit(clip,{...clip.state,stationary:true})[42])
  near(pos(mapped[1]),restHip.clone().add(new Vector3(0,frames[42].hip[1]*scale,0)))
  model.reset()
  assert.deepEqual(pose(model),rest)
  const bytes=await (await exportGLB(model,solver,frames,clip.fps,'Jab_01')).arrayBuffer()
  assert.deepEqual(pose(model),rest)
  const gltf=await new GLTFLoader().parseAsync(bytes,'')
  const animation=gltf.animations[0]
  close(animation.duration,3)
  assert.equal(animation.tracks.length,kind==='long'?22:24)
  for(const track of animation.tracks){
    assert.equal(track.times.length,frames.length)
    assert.ok(track.values.every(Number.isFinite))
    track.times.forEach((t,i)=>close(t,i/clip.fps))
  }
  const suit=skin(gltf.scene)
  assert.ok(suit.isSkinnedMesh)
  assert.equal(suit.skeleton.bones.length,model.joints.length)
  for(const j of model.joints)
    assert.equal(gltf.scene.getObjectByName(j.node.name).parent.name,j.node.parent.name)
  const mixer=new AnimationMixer(gltf.scene)
  const action=mixer.clipAction(animation)
  action.setLoop(LoopOnce,1);action.clampWhenFinished=true;action.play()
  for(const [i,c] of checkpoints.entries()){
    mixer.setTime(i/clip.fps)
    gltf.scene.updateMatrixWorld(true)
    near(gltf.scene.getObjectByName(mapped[9].node.name).getWorldPosition(new Vector3()),c.hand)
    near(vertex(gltf.scene,handVertex),c.vertex)
  }
  const only=await exportGLB(model,solver,frames.slice(8,21),24,'test',false)
  const rig=await new GLTFLoader().parseAsync(await only.arrayBuffer(),'')
  assert.equal(skin(rig.scene),undefined)
  close(rig.animations[0].duration,.5)
  assert.ok(rig.scene.getObjectByName(mapped[9].node.name))
  model.dispose()
})
test('arms of an A-pose rig follow the T-pose rig after calibration, also after GLB import',async()=>{
  const map=model=>inspectMap(model.joints,autoMap(model.joints)).mapped
  const model=await load('apose'),straight=await load('standard')
  const mapped=map(model),expected=map(straight)
  const reference=createRetarget(expected),raw=createRetarget(mapped)
  const solver=createRetarget(mapped,{calibrateArms:true})
  assert.ok(!raw.tPose && !raw.calibrated && !solver.tPose && solver.calibrated)
  const compare=(node,mesh,pose)=>{
    let worst=0
    frames.forEach((f,k)=>{
      reference.apply(f)
      straight.scene.updateMatrixWorld(true)
      pose(f,k)
      for(const i of [8,9,16,17])worst=Math.max(worst,node(i).getWorldPosition(new Vector3()).distanceTo(pos(expected[i])))
      for(let v=0;v<skin(mesh).geometry.attributes.position.count;v+=97)
        worst=Math.max(worst,vertex(mesh,v).distanceTo(vertex(straight.scene,v)))
    })
    return worst
  }
  const own=s=>compare(i=>mapped[i].node,model.scene,f=>{s.apply(f);model.scene.updateMatrixWorld(true)})
  assert.ok(own(raw)>.3)
  assert.ok(own(solver)<1e-5)
  // A T-pose needs no calibration, crossed arms have no reliable one.
  const plain=createRetarget(expected,{calibrateArms:true})
  assert.ok(!plain.calibrated)
  const turns=s=>s.sample(frames[42]).map(x=>x.rotation.toArray())
  assert.deepEqual(turns(plain),turns(reference))
  const crossed=mapped.map((j,i)=>i===17?{...j,world:j.world.clone().setPosition(pos(mapped[8]))}:j)
  assert.ok(!createRetarget(crossed,{calibrateArms:true}).calibrated)
  model.reset()
  const bytes=await (await exportGLB(model,solver,frames,clip.fps,'apose')).arrayBuffer()
  const gltf=await new GLTFLoader().parseAsync(bytes,'')
  const mixer=new AnimationMixer(gltf.scene)
  const action=mixer.clipAction(gltf.animations[0])
  action.setLoop(LoopOnce,1);action.clampWhenFinished=true;action.play()
  assert.ok(compare(i=>gltf.scene.getObjectByName(mapped[i].node.name),gltf.scene,(f,k)=>{
    mixer.setTime(k/clip.fps)
    gltf.scene.updateMatrixWorld(true)
  })<1e-5)
  model.dispose();straight.dispose()
})
test('ambiguous names, hierarchy and collisions',async()=>{
  const {joints}=await load('standard')
  const extra={name:'namespace|DEF-upper_arm.L',id:100,node:new Bone()}
  joints[14].node.add(extra.node)
  const choices=[...joints,extra]
  assert.equal(autoMap(choices).ids[7],joints[7].id)
  joints[6].node.add(extra.node)
  const auto=autoMap(choices)
  assert.equal(auto.ids[7],joints[7].id)
  extra.name='LeftHand'
  joints[8].node.add(extra.node)
  const bad=autoMap(choices)
  assert.ok(bad.ambiguous.has(9))
  assert.equal(inspectMap(choices,bad).ready,false)
  auto.ids[1]=auto.ids[0]
  const conflict=inspectMap(joints,auto)
  assert.equal(conflict.states[0],'conflict')
  assert.equal(conflict.ready,false)
})
test('static and invalid input',async()=>{
  const m=await load('static')
  assert.equal(m.skinned,0)
  assert.equal(m.joints.length,0)
  await assert.rejects(loadCharacter(new ArrayBuffer(32),'bad'),/GLB/)
})

test('external buffers and textures rejected before GLTFLoader',async()=>{
  for (const kind of ['buffers','images']) {
    const text=JSON.stringify({asset:{version:'2.0'},[kind]:[{uri:'https://example.invalid/resource'}]})
    const bytes=new TextEncoder().encode(text.padEnd(Math.ceil(text.length/4)*4))
    const header=new Uint32Array([0x46546c67,2,bytes.length+20,bytes.length,0x4e4f534a])
    const data=await new Blob([header,bytes]).arrayBuffer()
    await assert.rejects(loadCharacter(data,'foreign'),/Внешние ресурсы/)
  }
})
test('world root rotation and translation, optional bones and cleanup',async()=>{
  const model=await load('axes'),map=autoMap(model.joints)
  map.ids[6]=null
  const {mapped,ready}=inspectMap(model.joints,map)
  assert.ok(ready)
  const solver=createRetarget(mapped)
  const f=structuredClone(frames[12])
  f.root=[1.5,.45,-.36]
  f.hip=[.05,.16,.085]
  f.rot[0]=new Quaternion().setFromAxisAngle(new Vector3(0,0,1),.42).toArray()
  solver.apply(f)
  model.scene.updateMatrixWorld(true)
  const source=fk(f)
  for(const i of [0,1,9,17,12,20]) near(pos(mapped[i]),source.h[i].applyQuaternion(solver.basis))
  const mesh=skin(model.scene)
  let released=0
  for(const item of [mesh.geometry,mesh.material]) item.addEventListener('dispose',()=>released++)
  mesh.skeleton.computeBoneTexture()
  model.dispose()
  assert.equal(released,2)
  assert.equal(mesh.skeleton.boneTexture,null)
})
test('character proportions, incompatible profiles and unsupported scale',async()=>{
  const a=await load('standard'),b=await load('long')
  assert.throws(()=>restoreProfile(b,profile(a,autoMap(a.joints))),/другого скелета/)
  const {mapped}=inspectMap(a.joints,autoMap(a.joints))
  mapped[7].world.elements[0]=2
  assert.throws(()=>createRetarget(mapped),/масштаб/)
  a.dispose();b.dispose()
})
