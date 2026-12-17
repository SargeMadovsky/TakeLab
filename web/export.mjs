// Keep original buffers, skins, inverse binds and encoded textures byte for byte.
// Only channels for driven joints are baked. Shared timestamps include both endpoints.
function pack(json,parts,size) {
  const text=new TextEncoder().encode(JSON.stringify(json))
  const n=Math.ceil(text.length/4)*4
  const header=new Uint32Array([0x46546c67,2,28+n+size,n,0x4e4f534a])
  const padding=new Uint8Array(n-text.length).fill(32)
  return new Blob([header,text,padding,new Uint32Array([size,0x004e4942]),...parts],
    {type:'model/gltf-binary'})
}
function hierarchy(source,joints) {
  const keep=new Set(joints.map(j=>j.id))
  const parents=new Map()
  source.nodes.forEach((n,i)=>n.children?.forEach(child=>parents.set(child,i)))
  for (const i of keep) if (parents.has(i)) keep.add(parents.get(i))
  const ids=[...keep].sort((a,b)=>a-b)
  const remap=new Map(ids.map((id,k)=>[id,k]))
  const nodes=ids.map(id=>{
    const {name,matrix,translation,rotation,scale,children}=source.nodes[id]
    const next=children?.filter(i=>keep.has(i)).map(i=>remap.get(i))
    return {name,matrix,translation,rotation,scale,children:next?.length?next:undefined}
  })
  const roots=ids.filter(i=>!parents.has(i)).map(i=>remap.get(i))
  return {json:{asset:{version:'2.0'},nodes,scene:0,scenes:[{nodes:roots}]},remap}
}

export async function exportGLB(model,solver,frames,fps,name,withMesh=true) {
  if (!solver || !model.skinned) throw Error('Сначала завершите сопоставление скелета')
  const {json,remap}=withMesh ? {json:structuredClone(model.json)} : hierarchy(model.json,model.joints)
  const parts=[]
  let size=0
  if (withMesh && model.bin.length) {
    parts.push(model.bin)
    size=model.bin.length
  } else if (withMesh) {
    // Embedded data-URI buffers can follow the new binary buffer.
    for (const v of json.bufferViews||[]) v.buffer++
    json.buffers=[{},...(json.buffers||[])]
  }
  json.buffers??=[{}]
  json.bufferViews??=[]
  json.accessors??=[]
  const animation={name,samplers:[],channels:[],extras:{fps,frames:frames.length}}
  json.animations=[animation]
  function append(array,type,range={}) {
    const bufferView=json.bufferViews.push({buffer:0,byteOffset:size,byteLength:array.byteLength})-1
    size+=array.byteLength
    parts.push(array)
    return json.accessors.push({bufferView,componentType:5126,type,count:frames.length,...range})-1
  }
  const times=Float32Array.from(frames,(_,i)=>i/fps)
  const input=append(times,'SCALAR',{min:[0],max:[times.at(-1)]})
  const tracks=[]
  for (const slot of solver.slots) {
    const j=slot.joint,node=remap?remap.get(j.id):j.id
    const def=json.nodes[node]
    if (def.matrix) {
      delete def.matrix
      Object.assign(def,{rotation:j.rotation.toArray(),translation:j.position.toArray(),scale:j.scale.toArray()})
    }
    for (const path of slot.position?['rotation','translation']:['rotation']) {
      const rotation=path==='rotation'
      const width=rotation?4:3
      const array=new Float32Array(frames.length*width)
      const output=append(array,rotation?'VEC4':'VEC3')
      const sampler=animation.samplers.push({input,output,interpolation:'LINEAR'})-1
      animation.channels.push({sampler,target:{node,path}})
      tracks.push({value:rotation?slot.rotation:slot.position,width,array})
    }
  }
  for (let k=0;k<frames.length;k++) {
    solver.sample(frames[k])
    for (const {value,width,array} of tracks) {
      const p=k*width
      value.toArray(array,p)
      let dot=0
      for (let i=p;i<p+width;i++) {
        if (!Number.isFinite(array[i])) throw Error('Некорректное значение ключа')
        if (p) dot+=array[i]*array[i-width]
      }
      if (width===4 && dot<0) for (let i=p;i<p+4;i++) array[i]*=-1
    }
    if (k%240===239) await new Promise(resolve=>setTimeout(resolve,0))
  }
  json.buffers[0]={byteLength:size}
  return pack(json,parts,size)
}
