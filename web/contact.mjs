import {Matrix4,Vector3} from './vendor/three.module.js'

// Project the original GLB skin to the floor normal. GLTFLoader binds its
// SkinnedMeshes with identity bindMatrix. No mutation of the live viewport.
export function floorSampler(model,slots,up,horizontal) {
  const byNode=new Map(slots.map(s=>[s.joint.node,s]))
  const rest=new Map(model.joints.map(j=>[j.node,j]))
  const hierarchy=[],world=new Map(),meshes=[]
  model.scene.traverse(node=>{
    const slot=byNode.get(node)
    const matrix=new Matrix4()
    world.set(node,matrix)
    const parent=world.get(node.parent)
    const j=rest.get(node)
    const local=j?new Matrix4().compose(j.position,j.rotation,j.scale):node.matrix.clone()
    hierarchy.push({slot,matrix,parent,local})
    if(node.isSkinnedMesh)meshes.push(node)
  })
  const skins=meshes.map(mesh=>{
    const {bones,boneInverses}=mesh.skeleton
    if(!mesh.bindMatrix.equals(new Matrix4()) || bones.some(b=>!world.has(b)))
      throw Error('Привязка меша не поддерживает расчёт пола')
    const {position,skinIndex,skinWeight}=mesh.geometry.attributes
    const vertices=new Float32Array(position.count*3)
    const ids=new Uint32Array(position.count*4), weights=new Float32Array(ids.length)
    const p=new Vector3()
    for(let i=0;i<position.count;i++){
      p.fromBufferAttribute(position,i)
      const morph=mesh.geometry.morphAttributes.position
      if(morph)for(let j=0;j<morph.length;j++){
        const weight=mesh.morphTargetInfluences[j]
        if(!weight)continue
        const d=new Vector3().fromBufferAttribute(morph[j],i)
        if(!mesh.geometry.morphTargetsRelative)d.sub(new Vector3().fromBufferAttribute(position,i))
        p.addScaledVector(d,weight)
      }
      p.toArray(vertices,3*i)
      for(let j=0;j<4;j++){
        ids[i*4+j]=skinIndex.getComponent(i,j)*4
        weights[i*4+j]=skinWeight.getComponent(i,j)
      }
    }
    return {matrices:bones.map(b=>world.get(b)),boneInverses,vertices,ids,weights,rows:new Float64Array(bones.length*4)}
  })
  const tmp=new Matrix4(),cache=new WeakMap()
  const wrists=slots.filter(s=>s.i===9||s.i===17).map(s=>world.get(s.joint.node))
  return frame=>{
    if(cache.has(frame))return cache.get(frame)
    for(const {matrix,parent,local,slot} of hierarchy){
      if(slot)local.compose(slot.position||slot.joint.position,slot.rotation,slot.joint.scale)
      if(parent)matrix.multiplyMatrices(parent,local)
      else matrix.copy(local)
    }
    let min=Infinity
    for(const {matrices,boneInverses,vertices,ids,weights,rows} of skins){
      for(let i=0;i<matrices.length;i++){
        const e=tmp.multiplyMatrices(matrices[i],boneInverses[i]).elements
        for(let j=0;j<4;j++)rows[i*4+j]=up.x*e[4*j]+up.y*e[4*j+1]+up.z*e[4*j+2]
      }
      for(let v=0,k=0;v<vertices.length;v+=3,k+=4){
        let y=0
        for(let j=k;j<k+4;j++){
          if(!weights[j])continue
          const t=ids[j]
          y+=weights[j]*(rows[t]*vertices[v]+rows[t+1]*vertices[v+1]+rows[t+2]*vertices[v+2]+rows[t+3])
        }
        min=Math.min(min,y)
      }
    }
    if(!Number.isFinite(min))throw Error('Не удалось вычислить высоту меша')
    const result={min,hands:0}
    if(frame){
      for(const matrix of wrists)result.hands+=new Vector3().setFromMatrixPosition(matrix).dot(horizontal)/wrists.length
      cache.set(frame,result)
    }
    return result
  }
}
