import * as T from '../web/vendor/three.module.js'
import {bones} from '../web/rig.mjs'
import {writeFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {deflateSync,crc32} from 'node:zlib'

function texturePNG() {
  const int=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b}
  function chunk(type,content) {
    const data=Buffer.concat([Buffer.from(type),content])
    return Buffer.concat([int(content.length),data,int(crc32(data))])
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),
    chunk('IHDR',Buffer.from('00000002000000020800000000','hex')),
    chunk('IDAT',deflateSync(Buffer.from([0,255,230,0,230,255]))),chunk('IEND',Buffer.alloc(0))])
}
import {pathToFileURL} from 'node:url'

const V=T.Vector3,Q=T.Quaternion,M=T.Matrix4
export function fixture(kind='standard',texture=true) {
  const long=kind==='long', axes=kind==='axes', plain=kind==='static'
  // The standard rig with arms 45 degrees down and elbows bent forward by 20.
  const bend=i=>{
    const k=i>=14?i-8:i, s=i>=14?1:-1, q=new Q()
    if(kind!=='apose'||k<7||k>9)return q
    q.setFromAxisAngle(new V(0,0,1),s*Math.PI/4)
    return k===7?q:q.multiply(new Q().setFromAxisAngle(new V(0,1,0),s*Math.PI/9))
  }
  const yaw=new Q().setFromAxisAngle(new V(0,1,0),axes?1.23:0)
  const units=axes?100:1
  const nodes=[{name:'Armature',rotation:yaw.toArray(),scale:Array(3).fill(1/units),children:[]}]
  const ids=[],heads=[],axesQ=[],joints=[],bind=[],positions=[],normals=[],weights=[],indices=[],colors=[],uv=[]
  const names=['root','pelvis','spine_01','spine_03','neck_01','head','clavicle','upper_arm','lowerarm','hand','thigh','calf','foot','ball']
  function makeNode(name,parent,offset,rotation,world) {
    const id=nodes.length
    nodes.push({name,translation:offset.toArray(),rotation:rotation.toArray()})
    ;(nodes[parent].children??=[]).push(id)
    joints.push(id)
    bind.push(...world.clone().invert().toArray())
    return id
  }
  function add(geometry,j,color,center,scale,rotation=new Q()) {
    geometry.scale(...scale).applyQuaternion(rotation).translate(...center).applyQuaternion(yaw)
    const g=geometry.index?geometry.toNonIndexed():geometry
    const c=new T.Color(color)
    for (let i=0;i<g.attributes.position.count;i++) {
      positions.push(...new V().fromBufferAttribute(g.attributes.position,i))
      normals.push(...new V().fromBufferAttribute(g.attributes.normal,i))
      uv.push(...new T.Vector2().fromBufferAttribute(g.attributes.uv,i))
      colors.push(...c)
      indices.push(joints.indexOf(ids[j]),0,0,0)
      weights.push(1,0,0,0)
    }
  }
  for (const [i,b] of bones.entries()) {
    const k=i>=14?i-8:i
    const head=new V(...b.head)
    if(long) {
      head.y+=.175
      if(k>=10)head.y=k<=12?.085+(b.head[1]-.085)*1.2:b.head[1]
      if(k>=7&&k<=9)head.x=Math.sign(head.x)*(.19+(Math.abs(head.x)-.19)*1.35)
    }
    if(kind==='apose'&&i)head.sub(new V(...bones[b.parent].head)).applyQuaternion(bend(b.parent)).add(heads[b.parent])
    heads.push(head)
    const axis=axes?new Q().setFromEuler(new T.Euler(i*.5,.72,i*.27)):bend(i)
    axesQ.push(axis)
    if (long&&i===0) continue
    const p=b.parent
    const offset=head.clone().sub(heads[p]||new V()).multiplyScalar(units)
    let parent=ids[p]??0
    let inverse=(axesQ[p]||new Q()).clone().invert()
    const world=new M().compose(head.clone().applyQuaternion(yaw),yaw.clone().multiply(axis),new V().setScalar(1/units))
    if (axes&&i===8) {
      const twist=new Q().setFromAxisAngle(new V(1,0,0),1)
      const w=new M().compose(heads[p].clone().applyQuaternion(yaw),yaw.clone().multiply(twist),new V().setScalar(1/units))
      parent=makeNode('arm_twist.L',parent,new V(),inverse.multiply(twist),w)
      inverse=twist.clone().invert()
    }
    let name=b.name
    if (axes) name=names[k]+(i>=14?'_r':i>=6?'.L':'')
    if (long) name='mixamorig:'+name.replace('UpperArm','Arm').replace('LowerArm','ForeArm')
      .replace('UpperLeg','UpLeg').replace('LowerLeg','Leg').replace('Chest','Spine2').replace('Toes','ToeBase')
    ids[i]=makeNode(name,parent,offset.applyQuaternion(inverse),inverse.multiply(axis),world)
  }
  for (let i=1;i<bones.length;i++) {
    const k=i>=14?i-8:i, h=heads[i]
    const dir=new V(...bones[i].tail).sub(new V(...bones[i].head))
    if(long&&[7,8].includes(k))dir.multiplyScalar(1.35)
    if(long&&[10,11].includes(k))dir.multiplyScalar(1.2)
    const q=bend(i).multiply(new Q().setFromUnitVectors(new V(0,1,0),dir.clone().normalize()))
    const center=h.clone().addScaledVector(dir.applyQuaternion(bend(i)),.5)
    const r=[0,.125,.115,.16,.054,.106,.065,.061,.052,.068,.083,.064,.06,.05][k]
    const color=[1,4,6,9,12,13].includes(k)?0x304560:i<6?0xe1e6f0:i<14?0xff8651:0x50c4e9
    add(new T.SphereGeometry(1,12,8),i,color,center,[r,dir.length()*.5+r*.38,r*(k<4?.72:1)],q)
    add(new T.SphereGeometry(1,8,6),i,0x273847,h,[r*.6,r*.6,r*.6],bend(i))
    if(i===5) {
      add(new T.SphereGeometry(1,16,8),i,0x182944,center.clone().add(new V(0,.01,.07)),[.1,.05,.061])
      add(new T.BoxGeometry(),i,0x52e9ed,center.clone().add(new V(0,.01,.13)),[.066,.013,.01])
    }
  }
  const json={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0,nodes.length]}],nodes,buffers:[{}],bufferViews:[],accessors:[]}
  const parts=[]
  let size=0
  function chunk(bytes) {
    const id=json.bufferViews.push({buffer:0,byteOffset:size,byteLength:bytes.byteLength})-1
    parts.push(bytes)
    size+=bytes.byteLength
    if(size%4){parts.push(new Uint8Array(4-size%4));size+=4-size%4}
    return id
  }
  function acc(data,type,width,short=false,extra={}) {
    const bufferView=chunk(short?new Uint16Array(data):new Float32Array(data))
    return json.accessors.push({bufferView,type,count:data.length/width,componentType:short?5123:5126,...extra})-1
  }
  const box=new T.Box3().setFromArray(new Float32Array(positions))
  const attributes={POSITION:acc(positions,'VEC3',3,false,{min:box.min.toArray(),max:box.max.toArray()}),
    NORMAL:acc(normals,'VEC3',3),COLOR_0:acc(colors,'VEC3',3),TEXCOORD_0:acc(uv,'VEC2',2)}
  nodes.push({name:'Suit',mesh:0})
  if(!plain) {
    attributes.JOINTS_0=acc(indices,'VEC4',4,true)
    attributes.WEIGHTS_0=acc(weights,'VEC4',4)
    nodes.at(-1).skin=0
    json.skins=[{joints,inverseBindMatrices:acc(bind,'MAT4',16)}]
  }
  json.meshes=[{primitives:[{attributes,material:0}]}]
  const material={metallicFactor:.18,roughnessFactor:.52}
  json.materials=[{name:'Practice',pbrMetallicRoughness:material}]
  if(texture) {
    const image=texturePNG()
    json.images=[{mimeType:'image/png',bufferView:chunk(image)}]
    json.textures=[{source:0}]
    material.baseColorTexture={index:0}
  }
  json.buffers[0].byteLength=size
  const s=JSON.stringify(json)
  const text=Buffer.from(s.padEnd(Math.ceil(s.length/4)*4))
  const header=new Uint32Array([0x46546c67,2,28+text.length+size,text.length,0x4e4f534a])
  return new Blob([header,text,new Uint32Array([size,0x004e4942]),...parts])
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const dir=process.argv[2]||'examples/characters'
  mkdirSync(dir,{recursive:true})
  for(const name of ['standard','long','axes','apose','static'])
    writeFileSync(join(dir,name+'.glb'),new Uint8Array(await fixture(name).arrayBuffer()))
}
