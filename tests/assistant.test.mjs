import {test} from 'node:test'
import assert from 'node:assert/strict'
import {demo,edit} from '../web/rig.mjs'
import {candidates,assistedFrames,buildLayer,checkAssistant} from '../web/assistant.mjs'
import {validateChanges} from '../web/assistant-check.mjs'
import {convertRTM} from '../web/rtm.mjs'

test('Trusted local operations only, reversible after JSON and never modifying a sample',()=>{
 const c=demo(),s={a:0,b:90,lift:0,fixes:[],smooth:0}
 c.frames[9].rot[7]=[0,1,0,0]
 const original=JSON.stringify(c.frames),raw=edit(c,s)
 const list=candidates(c,4,14)
 assert.ok(list.some(p=>p.area==='leftArm'))
 assert.ok(!candidates(c,15,38).length)
 const response={model:'unit',mode:'qwen',vision:true,assessment:'reviewed',choices:list.map(()=>({action:'bridge'}))}
 const proposed=buildLayer(c,list,response)
 const checked=validateChanges(c,s,proposed)
 assert.ok(checked.choices.every(x=>x.action==='keep'&&x.proposed==='bridge'))
 assert.deepEqual(edit({...c,assistant:checked},{...s,assisted:true}),raw)
 // Verify replay independently of the live review guard.
 c.assistant=proposed
 const edited=edit(c,{...s,assisted:true})
 assert.notDeepEqual(edited[9].rot[7],raw[9].rot[7])
 assert.deepEqual(edit(c,s),raw)
 // JSON does not encode a signed zero. Compare every serialized value.
 assert.equal(JSON.stringify(edit(JSON.parse(JSON.stringify(c)),{...s,assisted:true})),JSON.stringify(edited))
 assert.equal(JSON.stringify(c.frames),original)
 for(let i=0;i<91;i++){
  assert.deepEqual(edited[i].root,raw[i].root)
  assert.equal(edited[i].score,raw[i].score)
  for(const q of edited[i].rot)assert.ok(Math.abs(Math.hypot(...q)-1)<1e-6)
 }
 for(const patch of [{a:-1},{b:91},{action:'exec'},{bones:[0]},{area:'__proto__'}]){
  const bad=structuredClone(c.assistant)
  Object.assign(bad.choices[0],patch)
  assert.throws(()=>assistedFrames(c,bad))
 }
 assert.throws(()=>checkAssistant(null,91,30))
})
test('A clean jab has no proposals, a veto leaves the original',()=>{
 const c=demo()
 assert.deepEqual(candidates(c),[])
 assert.deepEqual(assistedFrames(c,{version:1,model:'mock',mode:'local',vision:false,assessment:'stable',choices:[]}),c.frames)
})
test('A local, small, reversible head correction survives the guard',()=>{
 const c=demo(),s={a:0,b:90,smooth:0,fixes:[],lift:0}
 c.frames[12].rot[5]=[Math.sin(.5),0,0,Math.cos(.5)]
 c.frames[12].score=.42
 const list=candidates(c,8,15)
 const proposals=buildLayer(c,list,{mode:'qwen',model:'mock',vision:false,assessment:'reviewed',
   choices:list.map(()=>({action:'bridge'}))})
 const accepted=validateChanges(c,s,proposals)
 assert.ok(accepted.choices.some(row=>row.action==='bridge'&&row.area==='neck'))
 const r=edit({...c,assistant:accepted},{...s,assisted:true})
 assert.notDeepEqual(r[12].rot[5],c.frames[12].rot[5])
 assert.deepEqual(r[9].rot[5],c.frames[9].rot[5])
})
test('COCO mapping and metric scale, no invented detections on an empty video',()=>{
 const points=Array.from({length:31},(_,i)=>[.25+i*.01,i<11?.2:.5,.01*i,.65])
 assert.throws(()=>convertRTM([{det:0,points}],1,30))
 const [s]=convertRTM([{det:.93,points}],1,30)
 assert.equal(s.image.length,33)
 for(const [to,from] of [[11,5],[12,6],[15,9],[23,11],[26,14],[27,15],[31,17],[32,20]]){
   assert.deepEqual(s.image[to].slice(0,3),points[from].slice(0,3))
 }
 assert.ok(s.world[11][1]<-.4&&s.world[11][1]>-.5)
 assert.ok(s.world.flat().every(Number.isFinite))
})
