import test from 'node:test'
import assert from 'node:assert/strict'
import {solve,fk,edit} from '../web/rig.mjs'
import {fixture} from './fixtures.mjs'
import {loadCharacter} from '../web/character.mjs'
import {autoMap,inspectMap} from '../web/mapping.mjs'
import {createRetarget} from '../web/retarget.mjs'
import {Vector3} from '../web/vendor/three.module.js'
import {findRoll,silhouette,handSupport} from '../web/roll.mjs'

// Analytic, time-scaled projection. No test movie or authoring data required.
function motion(fps,d=1,pad=0){
  return Array.from({length:Math.round(1.45*fps)+pad},(_,k)=>{
    if(k<pad)return null
    const t=(k-pad)/fps-.65
    const angle=Math.PI+t*4
    const x=.5+d*t*.56,y=.48
    const image=Array.from({length:33},()=>[x,y,0,.58])
    const point=(j,u,v)=>{image[j]=[x+d*u,y+v,0,.58]}
    const sx=.155*Math.sin(angle),sy=-.155*Math.cos(angle)
    for(const i of [0,1]){
      point(11+i,sx,sy)
      point(7+i,sx*1.3,sy*1.3)
      point(13+i,sx*.5,.13)
      point(15+i,t<-.4||t>.17?sx:-.052-t*.56,.215)
      point(25+i,-.14,.013)
      point(27+i,-.18,-.12)
      point(29+i,-.18,-.12)
      point(31+i,-.22,-.11)
    }
    const world=image.map(([u,v,z,w])=>[(u-x)*3,(v-y)*3,z,w])
    world[23][2]=d*.12
    world[24][2]=-d*.12
    return {image,world,score:.58}
  })
}
test('side roll detection follows direction, timing, offset and a measured hand plant',()=>{
  for(const fps of [24,30,60]){
    for(const d of [1,-1]){
      const samples=motion(fps,d,7)
      const before=JSON.stringify(samples)
      const c=solve(samples,1,fps,'unnamed')
      assert.equal(c.analysis?.d,d)
      assert.ok(Math.abs(c.analysis.mid-(.65*fps+7))<2)
      assert.equal(JSON.stringify(samples),before)
      assert.ok(!c.state)
      const f=edit(c,{a:7,smooth:2,lift:0,fixes:[]})
      assert.ok(f[c.analysis.off].root[0]*d>f[c.analysis.on].root[0]*d)
      assert.ok(fk(f[c.analysis.mid]).h[3].y<fk(f[c.analysis.mid]).h[1].y)
      assert.ok(f.every(frame=>frame.rot.every(q=>Math.abs(Math.hypot(...q)-1)<1e-6)))
      const prior=solve(samples,1,fps,'prior',2)
      assert.ok(!prior.analysis)
    }
  }
})
test('no roll when stationary, front-facing, or without a stable wrist',()=>{
  for(const change of ['static','front','free']){
    const samples=motion(30)
    for(const s of samples){
      if(change==='static')s.image[23][0]=s.image[24][0]=.5
      if(change==='front')s.world[23][2]=s.world[24][2]=0
      if(change==='free')s.image[16][1]=.42
    }
    assert.equal(findRoll(samples,1,30),null)
    assert.deepEqual(solve(samples,1,30,'x').frames,solve(samples,1,30,'x',2).frames)
  }
})
test('disconnected wrist contacts do not override the pose track',()=>{
  const samples=motion(30)
  const {mid}=findRoll(samples,1,30)
  for(const s of samples.slice(mid-3,mid+3))s.image[16][3]=0
  assert.ok(solve(samples,1,30,'legacy',3).analysis)
  assert.equal(solve(samples,1,30,'mixed').analysis,undefined)
})
test('temporary silhouettes influence the estimate and replay from sparse evidence',()=>{
  const samples=motion(30)
  const marker=findRoll(samples,1,30)
  const frames=samples.map((_,k)=>{
    const f=new Uint8Array(120*120)
    for(let y=32;y<64;y++)for(let x=0;x<14;x++)f[y*120+x+2*k]=178
    return f
  })
  const evidence=silhouette(frames,120,120,30,marker)
  const c=solve(samples,1,30,'a',3,()=>evidence)
  assert.ok(c.evidence.contour[marker.mid])
  const restored=JSON.parse(JSON.stringify(c.evidence))
  assert.deepEqual(solve(samples,1,30,'renamed',3,restored).frames,c.frames)
  assert.notDeepEqual(solve(samples,1,30,'a').frames,c.frames)
  assert.ok(JSON.stringify(restored).length<5000)
})

test('automatic hand support is model-specific and independent of seek order',async()=>{
  const c=solve(motion(30),1,30,'anonymous')
  const state={a:0,smooth:2,lift:0,fixes:[]}
  const frames=edit(c,state)
  assert.ok(!edit(c,{...state,stationary:true}).some(f=>handSupport.has(f)))
  const supported=frames.filter(f=>handSupport.get(f)?.w===1)
  assert.ok(supported.length>3)
  for(const kind of ['standard','axes','long']){
    const model=await loadCharacter(await fixture(kind,false).arrayBuffer(),kind)
    const {mapped}=inspectMap(model.joints,autoMap(model.joints))
    const solver=createRetarget(mapped,{contactModel:model})
    const axis=new Vector3(1,0,0).applyQuaternion(solver.basis)
    const x=f=>{
      solver.apply(f)
      const hands=[9,17].map(j=>mapped[j].node.getWorldPosition(new Vector3()).dot(axis))
      return (hands[0]+hands[1])/2
    }
    const keys=supported.map(x)
    assert.deepEqual(supported.slice().reverse().map(x),keys.slice().reverse())
    assert.ok(Math.max(...keys)-Math.min(...keys)<.001,kind+' '+keys)
    model.dispose()
  }
})

test('a brief occlusion during the rise retains the measured return past upright',()=>{
  const samples=motion(24)
  for(let i=25;i<32;i++)samples[i]=null
  for(let k=32;k<samples.length;k++){
    const image=samples[k].image
    const theta=.1+(k-32)*.1
    for(const i of [11,12]){
      image[i][0]=image[23][0]+.155*Math.sin(theta)
      image[i][1]=image[23][1]-.155*Math.cos(theta)
    }
  }
  const legacy=solve(samples,1,24,'prior',3)
  const current=solve(samples,1,24,'new')
  assert.ok(legacy.analysis&&current.analysis)
  assert.ok(current.analysis.b>legacy.analysis.b)
  assert.equal(current.analysis.b,samples.length-1)
  assert.ok(current.frames.slice(25,32).every(f=>f.score===0))
  assert.deepEqual(current.frames,solve(samples,1,24,'repeat',4).frames)
})
