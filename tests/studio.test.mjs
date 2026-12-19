import assert from 'node:assert/strict'
import test from 'node:test'
import {demo} from '../web/rig.mjs'
import {project,corrected,joints} from '../web/sprite.mjs'
import {checkFlat} from '../web/flat.mjs'

const p={version:1,rate:12,angle:0,lock:true,center:false,keys:[],avatar:'ren'}
test('Projection does not mutate v1 motion and keeps joints inside the sprite',()=>{
 const {frames}=demo(),copy=structuredClone(frames)
 for(const angle of [0,45,90,-90,180])for(const center of [false,true]){
   const {poses}=project(frames,{...p,angle,center})
   assert.equal(poses.length,frames.length)
   for(const points of poses)for(const i of Object.keys(joints)){
     assert.ok(points[i].slice(0,2).every(v=>v>0&&v<256))
   }
 }
 assert.deepEqual(frames,copy)
})
test('Independent keyed 2D offsets interpolate between neighboring anchors',()=>{
 const {poses}=project(demo().frames,p),copy=structuredClone(poses)
 const keys=[{frame:20,joint:9,x:20,y:0},{frame:40,joint:9,x:0,y:16}]
 assert.equal(corrected(poses,10,keys)[9][0]-poses[10][9][0],10)
 assert.equal(corrected(poses,30,keys)[9][1]-poses[30][9][1],8)
 assert.deepEqual(corrected(poses,30,keys)[17],poses[30][17])
 assert.deepEqual(poses,copy)
})
test('Old projects accepted, invalid projections rejected before switching',()=>{
 checkFlat(undefined,91);checkFlat(p,91)
 const key={frame:14,joint:9,x:2,y:1}
 for(const bad of [{angle:50},{rate:0},{avatar:'custom'},{keys:[key,key]},{keys:[{...key,frame:91}]},{keys:[{...key,x:Infinity}]}]){
   assert.throws(()=>checkFlat({...p,...bad},91))
 }
})
