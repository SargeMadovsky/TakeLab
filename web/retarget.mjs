import {Vector3,Quaternion,Matrix4,Matrix3} from './vendor/three.module.js'
import {bones} from './rig.mjs'

const rotation = matrix=>new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(matrix)).normalize()
function checkScale(matrix) {
  const s=new Vector3().setFromMatrixScale(matrix)
  if (matrix.determinant()<=0 || !(s.x>0) || Math.max(s.x,s.y,s.z)-Math.min(s.x,s.y,s.z)>s.x*1e-4)
    throw Error('Примените зеркальный или неравномерный масштаб иерархии в редакторе модели.')
}

// All cached matrices are in the original glTF scene, independent of camera and display offsets.
export function createRetarget(mapped) {
  const point=i=>new Vector3().setFromMatrixPosition(mapped[i].world)
  const line=(a,b)=>point(b).sub(point(a))
  const up=line(1,5).normalize(), left=line(15,7).normalize()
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
  function sample(frame) {
    for (let i=0;i<bones.length;i++) {
      const q=source[i].fromArray(frame.rot[i]).normalize()
      if (i) q.premultiply(source[bones[i].parent])
      delta[i].copy(basis).multiply(q).multiply(inverse)
    }
    root.fromArray(frame.root).multiplyScalar(scale).applyQuaternion(basis)
    hip.fromArray(frame.hip).multiplyScalar(scale).applyQuaternion(basis)
    if (!mapped[0]) hip.add(pivot).applyQuaternion(delta[0]).sub(pivot).add(root)
    for (const s of slots) {
      // The actual parent inherits the nearest driven ancestor's world delta.
      const q=s.rotation.copy(s.parentInv)
      if (s.parent>=0) q.multiply(scratch.copy(delta[s.parent]).invert())
      q.multiply(delta[s.i]).multiply(s.rest).normalize()
      if (s.position) s.position.copy(s.i===0?root:hip).applyMatrix3(s.vectorInv).add(s.joint.position)
    }
    return slots
  }
  function apply(frame) {
    for (const s of sample(frame)) {
      s.joint.node.quaternion.copy(s.rotation)
      if (s.position) s.joint.node.position.copy(s.position)
    }
  }
  return {scale,tPose,basis,slots,apply,sample}
}
