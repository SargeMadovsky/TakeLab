import {Vector3,Quaternion,Matrix4,Matrix3} from './vendor/three.module.js'
import {bones,fk} from './rig.mjs'
import {plants,solveLeg} from './plants.mjs'
import {handSupport} from './roll.mjs'
import {clearance} from './flight.mjs'
import {floorSampler} from './contact.mjs'

const rotation = matrix=>new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(matrix)).normalize()
function checkScale(matrix) {
  const s=new Vector3().setFromMatrixScale(matrix)
  if (matrix.determinant()<=0 || !(s.x>0) || Math.max(s.x,s.y,s.z)-Math.min(s.x,s.y,s.z)>s.x*1e-4)
    throw Error('Примените зеркальный или неравномерный масштаб иерархии в редакторе модели.')
}

// All cached matrices are in the original glTF scene, independent of camera and display offsets.
export function createRetarget(mapped,{contactModel=null,align=true,lockFeet=false,calibrateArms=false}={}) {
  const point=i=>new Vector3().setFromMatrixPosition(mapped[i].world)
  const line=(a,b)=>point(b).sub(point(a))
  const up=line(1,5).normalize(), left=line(15,7).normalize()
  // Anatomical offsets of the head must not tilt the floor of an upright rig.
  if(align && up.y>.985)up.set(0,1,0)
  const forward=left.clone().cross(up)
  if (forward.lengthSq()<.1) throw Error('Проверьте положение плеч, головы и таза')
  forward.normalize()
  left.crossVectors(up,forward)
  const basis=new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(left,up,forward))
  const inverse=basis.clone().invert()
  const length=i=>line(i,i+1).length()+line(i+1,i+2).length()
  const scale=(length(10)+length(18))/(2*(bones[10].head[1]-bones[12].head[1]))
  if (!Number.isFinite(scale)||scale<1e-6) throw Error('Проверьте соответствие костей ног')
  const tPose=[7,8,15,16].every(i=>line(i,i+1).normalize().dot(left)*(i<14?1:-1)>.94)
  // A rotation delta alone preserves small bind-pose bends (notably knees).
  // Align the actual joint-to-joint direction, preserving twist and bone length.
  const correction=bones.map(()=>new Quaternion())
  if(align)for(const i of [7,8,10,11,15,16,18,19]){
    const rest=line(i,i+1).normalize()
    const canonical=new Vector3(...bones[i+1].head).sub(new Vector3(...bones[i].head)).normalize().applyQuaternion(basis)
    if(rest.dot(canonical)>.94)correction[i].setFromUnitVectors(rest,canonical)
  }
  // Bring the arms of an A-pose to the T-pose the way an animator would, first
  // the whole arm at the shoulder, then the elbow. This keeps the arm twist.
  const arms=calibrateArms&&!tPose?[7,15].map(i=>{
    const side=left.clone().multiplyScalar(i<14?1:-1)
    const upper=line(i,i+1).normalize(),raise=new Quaternion().setFromUnitVectors(upper,side)
    const lower=line(i+1,i+2).normalize().applyQuaternion(raise)
    return {i,raise,straighten:new Quaternion().setFromUnitVectors(lower,side).multiply(raise),
      reach:Math.min(upper.dot(side),lower.dot(side))}
  }):[]
  // Arms crossed, folded or behind the back have no reliable shortest turn.
  const calibrated=arms.length>0&&arms.every(a=>a.reach>-.3)
  if(calibrated)for(const {i,raise,straighten} of arms){
    correction[i].copy(raise)
    correction[i+1].copy(straighten)
  }
  for(const i of [9,17])correction[i].copy(correction[i-1])
  const source=bones.map(()=>new Quaternion()), delta=bones.map(()=>new Quaternion())
  const slots=[]
  mapped.forEach((joint,i)=>{
    if (!joint) return
    checkScale(joint.parentWorld)
    checkScale(joint.world)
    let parent=bones[i].parent
    while (parent>=0 && !mapped[parent]) parent=bones[parent].parent
    slots.push({i,joint,parent,rest:rotation(joint.world),
      parentInv:rotation(joint.parentWorld).invert(),
      vectorInv:new Matrix3().setFromMatrix4(joint.parentWorld.clone().invert()),
      rotation:new Quaternion(),position:i<2?new Vector3():null})
  })
  const root=new Vector3(),hip=new Vector3(),pivot=up.clone().multiplyScalar(scale*bones[1].head[1])
  const scratch=new Quaternion()
  const height=contactModel?floorSampler(contactModel,slots,up,left):null
  const vertical=up.clone().applyMatrix3(slots[0].vectorInv)
  const lateral=left.clone().applyMatrix3(slots[0].vectorInv)
  const anchors=new WeakMap()
  // Feet of a rig with other proportions slide during a support. Follow the
  // source ankle instead, keeping the stance of the rig in the neutral pose.
  const segment=(a,b)=>line(a,b).applyQuaternion(correction[a])
  const neutral=point(1).sub(new Vector3(...bones[1].head).multiplyScalar(scale).applyQuaternion(basis))
  const stance=new Map([12,20].map(i=>{
    const source=new Vector3(...bones[i].head).sub(new Vector3(...bones[1].head)).multiplyScalar(scale).applyQuaternion(basis)
    return [i,line(1,i-2).add(segment(i-2,i-1)).add(segment(i-1,i)).sub(source)]
  }))
  function lock(frame){
    const planted=plants(frame)
    if(!planted.length)return
    const {h}=fk(frame)
    const pelvis=mapped[0]?line(0,1).add(hip).applyQuaternion(delta[0]).add(root).add(point(0)):point(1).add(hip)
    for(const {foot:i,weight} of planted){
      const top=line(1,i-2).applyQuaternion(delta[1]).add(pelvis)
      const knee=line(i-2,i-1).applyQuaternion(delta[i-2]).add(top)
      const ankle=line(i-1,i).applyQuaternion(delta[i-1]).add(knee)
      // A locked foot has a constant heading, so the stance offset is constant.
      const side=left.clone().applyQuaternion(delta[i])
      side.addScaledVector(up,-side.dot(up)).normalize()
      const offset=stance.get(i)
      const target=h[i].clone().multiplyScalar(scale).applyQuaternion(basis).add(neutral)
        .addScaledVector(up,offset.dot(up)).addScaledVector(side,offset.dot(left))
        .addScaledVector(side.clone().cross(up),offset.dot(forward))
      // Tolerances are in metres of the TakeLab skeleton. Its knees already have
      // a stable direction, use the fallback for a fully straight leg only.
      const {thigh,shin}=solveLeg(...[top,knee,ankle,ankle.clone().lerp(target,weight)].map(v=>v.divideScalar(scale)),
        forward.clone().applyQuaternion(delta[1]),.0001)
      delta[i-2].premultiply(thigh)
      delta[i-1].premultiply(shin)
    }
  }
  function sample(frame) {
    const contact=height&&handSupport.get(frame)
    if(contact&&!anchors.has(contact.reference))anchors.set(contact.reference,place(contact.reference).hands)
    const surface=place(frame)
    if(contact){
      const slide=anchors.get(contact.reference)-surface.hands
      slots[0].position.addScaledVector(lateral,contact.w*Math.max(-.12*scale,Math.min(.12*scale,slide)))
    }
    return slots
  }
  function place(frame){
    for (let i=0;i<bones.length;i++) {
      const q=source[i].fromArray(frame.rot[i]).normalize()
      if (i) q.premultiply(source[bones[i].parent])
      delta[i].copy(basis).multiply(q).multiply(inverse).multiply(correction[i])
    }
    root.fromArray(frame.root).multiplyScalar(scale).applyQuaternion(basis)
    hip.fromArray(frame.hip).multiplyScalar(scale).applyQuaternion(basis)
    if (!mapped[0]) hip.add(pivot).applyQuaternion(delta[0]).sub(pivot).add(root)
    if (lockFeet) lock(frame)
    for (const s of slots) {
      // The actual parent inherits the nearest driven ancestor's world delta.
      const q=s.rotation.copy(s.parentInv)
      if (s.parent>=0) q.multiply(scratch.copy(delta[s.parent]).invert())
      q.multiply(delta[s.i]).multiply(s.rest).normalize()
      if (s.position) s.position.copy(s.i===0?root:hip).applyMatrix3(s.vectorInv).add(s.joint.position)
    }
    if(height){
      const surface=height(frame)
      slots[0].position.addScaledVector(vertical,clearance(frame)*scale-surface.min)
      return surface
    }
  }
  function apply(frame) {
    for (const s of sample(frame)) {
      s.joint.node.quaternion.copy(s.rotation)
      if (s.position) s.joint.node.position.copy(s.position)
    }
  }
  // GLB players interpolate local joints, so the lowest vertex can change
  // between two supported poses. Only the translation track needs extra keys.
  function refineContact(a,b,emit,from,to) {
    const h0=clearance(from)*scale,h1=clearance(to)*scale
    function subdivide(left,right,start,end,depth){
      const time=(start+end)/2
      for(let i=0;i<slots.length;i++){
        const s=slots[i]
        s.rotation.slerpQuaternions(a[i].rotation,b[i].rotation,time)
        if(s.position)s.position.lerpVectors(a[i].position,b[i].position,time)
      }
      const pos=slots[0].position.lerpVectors(left,right,.5)
      const dy=height(null).min-(h0+(h1-h0)*time)
      if(depth>1&&Math.abs(dy)<.00035*scale)return
      const mid=pos.clone().addScaledVector(vertical,-dy)
      if(depth<6)subdivide(left,mid,start,time,depth+1)
      emit(time,mid)
      if(depth<6)subdivide(mid,right,time,end,depth+1)
    }
    subdivide(a[0].position,b[0].position,0,1,1)
  }
  return {scale,tPose,calibrated,basis,slots,apply,sample,refineContact:height?refineContact:null}
}
