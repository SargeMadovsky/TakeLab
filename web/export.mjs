// Keep original buffers, skins, inverse binds and encoded textures byte for byte.
// Only driven joints are baked. Extra support keys keep interpolated poses grounded.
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
  function append(array,type,range={},count=frames.length) {
    const bufferView=json.bufferViews.push({buffer:0,byteOffset:size,byteLength:array.byteLength})-1
    size+=array.byteLength
    parts.push(array)
    return json.accessors.push({bufferView,componentType:5126,type,count,...range})-1
  }
  const times=Float32Array.from(frames,(_,i)=>i/fps)
  const input=append(times,'SCALAR',{min:[0],max:[times.at(-1)]})
  const tracks=[]
  const support=solver.refineContact?{times:[],values:[]}:null
  let previous
  for (const slot of solver.slots) {
    const j=slot.joint,node=remap?remap.get(j.id):j.id
    const def=json.nodes[node]
    if (def.matrix) {
      delete def.matrix
      Object.assign(def,{rotation:j.rotation.toArray(),translation:j.position.toArray(),scale:j.scale.toArray()})
    }
    for (const path of slot.position?['rotation','translation']:['rotation']) {
      if(support&&slot===solver.slots[0]&&path==='translation'){
        support.node=node
        continue
      }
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
    if(support){
      const current=solver.slots.map(s=>({rotation:s.rotation.clone(),position:s.position?.clone()}))
      const add=(t,v)=>{
        support.times.push(t/fps)
        support.values.push(v.x,v.y,v.z)
      }
      if(previous)solver.refineContact(previous,current,(time,pos)=>add(k-1+time,pos),frames[k-1],frames[k])
      add(k,current[0].position)
      previous=current
    }
    if ((k+1)%(support?4:24)===0) await new Promise(resolve=>setTimeout(resolve,0))
  }
  if(support){
    const t=Float32Array.from(support.times),v=Float32Array.from(support.values)
    if(!v.every(Number.isFinite))throw Error('Некорректная высота опоры')
    const time=t.length===frames.length?input:append(t,'SCALAR',{min:[0],max:[t.at(-1)]},t.length)
    const output=append(v,'VEC3',{},t.length)
    const sampler=animation.samplers.push({input:time,output,interpolation:'LINEAR'})-1
    animation.channels.push({sampler,target:{node:support.node,path:'translation'}})
  }
  json.buffers[0]={byteLength:size}
  return pack(json,parts,size)
}
