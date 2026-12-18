import {GLTFLoader} from './vendor/GLTFLoader.js'
import {LoadingManager, Box3} from './vendor/three.module.js'

const embedded = uri => /^data:/i.test(uri)

export function readGLB(buffer) {
  const view = new DataView(buffer)
  if (buffer.byteLength<20 || view.getUint32(0,true)!==0x46546c67 ||
      view.getUint32(4,true)!==2 || view.getUint32(8,true)!==buffer.byteLength ||
      view.getUint32(16,true)!==0x4e4f534a) throw Error('Нужен файл GLB 2.0')
  const n=view.getUint32(12,true)
  const json=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,20,n)))
  for (const resource of [...(json.buffers||[]),...(json.images||[])]) {
    if (resource.uri!==undefined && !embedded(resource.uri))
      throw Error('Внешние ресурсы запрещены. Встройте буферы и текстуры в GLB.')
  }
  for (const ext of json.extensionsRequired||[]) {
    if (['KHR_draco_mesh_compression','EXT_meshopt_compression','KHR_texture_basisu'].includes(ext))
      throw Error('Нужен GLB без сжатия '+ext+'. Используйте встроенные PNG или JPEG.')
  }
  let bin=new Uint8Array()
  const pos=20+n
  if (pos<buffer.byteLength && view.getUint32(pos+4,true)===0x004e4942)
    bin=new Uint8Array(buffer,pos+8,view.getUint32(pos,true))
  return {json,bin}
}

function release(scenes) {
  const resources=new Set()
  for (const scene of scenes) scene.traverse(node=>{
    if (node.geometry) resources.add(node.geometry)
    if (node.skeleton) resources.add(node.skeleton)
    for (const m of [node.material].flat()) if (m) {
      resources.add(m)
      for (const t of Object.values(m)) if (t?.isTexture) resources.add(t)
    }
  })
  for (const r of resources) {
    r.dispose()
    if (r.isTexture) r.image?.close?.()
  }
}

async function fingerprint(joints) {
  const description=joints.map(j=>{
    const path=[]
    for (let p=j.node.parent;p;p=p.parent) path.push(p.name)
    return [j.id,j.name,path,j.parentId,j.node.matrixWorld.elements.map(x=>+x.toFixed(5))]
  })
  const bytes=new TextEncoder().encode(JSON.stringify(description))
  const hash=await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('')
}

export async function loadCharacter(buffer,name) {
  const {json,bin}=readGLB(buffer)
  const manager=new LoadingManager()
  manager.setURLModifier(url=>{
    if (!embedded(url) && !url.startsWith('blob:')) throw Error('Только встроенные ресурсы GLB')
    return url
  })
  let failed=false
  manager.onError=()=>{failed=true}
  const gltf=await new GLTFLoader(manager).parseAsync(buffer,'')
  const dispose=()=>release(gltf.scenes)
  try {
    if (failed) throw Error('Не удалось прочитать текстуру GLB')
    const scene=gltf.scene, joints=[], byNode=new Map()
    let meshes=0, skinned=0
    scene.updateMatrixWorld(true)
    scene.traverse(node=>{
      if (node.isLight) node.visible=false
      if (node.isMesh) meshes++
      if (node.isSkinnedMesh) {
        skinned++
        node.frustumCulled=false
      }
      if (!node.isBone) return
      const id=gltf.parser.associations.get(node)?.nodes
      if (!Number.isInteger(id)) throw Error('Нет индекса узла скелета')
      let p=node.parent
      while (p && !byNode.has(p)) p=p.parent
      const joint={id,node,name:json.nodes[id].name||('Кость '+id),parentId:byNode.get(p)?.id??null,
        position:node.position.clone(),rotation:node.quaternion.clone(),scale:node.scale.clone(),
        world:node.matrixWorld.clone(),parentWorld:node.parent.matrixWorld.clone()}
      joints.push(joint)
      byNode.set(node,joint)
    })
    if (!meshes) throw Error('В основной сцене GLB нет мешей')
    const bounds=new Box3().setFromObject(scene)
    if (bounds.isEmpty() || !Number.isFinite(bounds.max.distanceTo(bounds.min)))
      throw Error('Ошибка границ модели')
    const signature=await fingerprint(joints)
    function reset() {
      for (const j of joints) {
        j.node.position.copy(j.position)
        j.node.quaternion.copy(j.rotation)
        j.node.scale.copy(j.scale)
      }
      scene.updateMatrixWorld(true)
    }
    return {scene,name,joints,signature,meshes,skinned,bounds,reset,dispose,json,bin}
  } catch (error) {
    dispose()
    throw error
  }
}
