import * as T from './vendor/three.module.js'
import {bones,fk} from './rig.mjs'
// Draw through the mesh. Skip non-joint intermediary nodes without losing links.
function skeleton(model) {
 const g=new T.BufferGeometry(), group=new T.Group()
 const points=new T.BufferAttribute(new Float32Array(model.joints.length*3),3)
 const index=new Map(model.joints.map((j,i)=>[j.id,i]))
 g.setAttribute('position',points)
 const segments=model.joints.flatMap((j,i)=>j.parentId===null?[]:[index.get(j.parentId),i])
 g.setIndex(segments)
 const opts={depthTest:false,depthWrite:false,transparent:true,toneMapped:false}
 const lines=new T.LineSegments(g,new T.LineBasicMaterial({...opts,color:0x65ffef}))
 const dots=new T.Points(new T.BufferGeometry().setAttribute('position',points),
   new T.PointsMaterial({...opts,color:0xffaf59,size:5,sizeAttenuation:false}))
 lines.frustumCulled=dots.frustumCulled=false
 lines.renderOrder=100;dots.renderOrder=101
 group.add(lines,dots)
 return {group,update(){
   model.joints.forEach(({node},i)=>{
    const e=node.matrixWorld.elements
    points.setXYZ(i,e[12],e[13],e[14])
   })
   points.needsUpdate=true
 },dispose(){
   group.removeFromParent()
   for(const m of [lines,dots]){m.geometry.dispose();m.material.dispose()}
 }}
}
export function viewer(el){
 const scene=new T.Scene(),ortho=new T.OrthographicCamera(-1,1,1,-1,.001,1000)
 const perspective=new T.PerspectiveCamera(38,1,.001,1000)
 let cam=ortho,model,solver,overlay,mode='dummy',last,span=1,following=false
 const dummy=new T.Group(),target=new T.Group()
 scene.add(dummy,target)
 const gl=new T.WebGLRenderer({antialias:true,alpha:true,preserveDrawingBuffer:true})
 gl.setPixelRatio(Math.min(2,devicePixelRatio))
 el.prepend(gl.domElement)
 const grid=new T.GridHelper(20,80,0x657389,0x424e63)
 grid.material.opacity=.55;grid.material.transparent=true
 const floor=new T.Group();floor.add(grid)
 for(const size of [.75,1.35]){
 const m=new T.Mesh(new T.RingGeometry(size-.005,size,128),new T.MeshBasicMaterial({color:0x8391a2,side:T.DoubleSide,transparent:true,opacity:.35}));m.rotation.x=-Math.PI/2;m.position.y=.002;floor.add(m)
 }
 scene.add(floor)
 const light=new T.DirectionalLight(0xfff3e6,2.2);light.position.set(3,6,4)
 const rim=new T.DirectionalLight(0xbdeeff,1.9);rim.position.set(-4,3,-3)
 scene.add(light,rim,new T.HemisphereLight(0xf6faff,0x7c8490,1.65))
 const mesh=(geo,color,parent=scene)=>{let m=new T.Mesh(geo,new T.MeshStandardMaterial({color,roughness:.65}));parent.add(m);return m}
 const Y=new T.Vector3(0,1,0)
 const shell=bones.map((b,i)=>{
 let g=new T.Group();dummy.add(g)
 const l=new T.Vector3(...b.head).distanceTo(new T.Vector3(...b.tail))
 const c=i<6?0xe1e5e9:i<14?0xf6a758:0x81c8c3
 const rad=[.008,.115,.121,.16,.052,.103,.063,.056,.045,.047,.079,.059,.052,.036][i<6?i:(i-6)%8+6]
 const body=mesh(new T.CylinderGeometry(rad*.88,rad,l*.85,16),c,g)
 body.scale.z=i<4?.72:.9;body.position.y=l*.5
 if(i===5){
 body.visible=false
 const head=mesh(new T.SphereGeometry(1,24,16),c,g);head.scale.set(.096,.126,.103);head.position.y=.102
 const visor=mesh(new T.SphereGeometry(1,24,16),0x283849,g);visor.scale.set(.089,.038,.048);visor.position.set(0,.11,.075)
 }
 if(i===9||i===17){
 body.visible=false
 const fist=mesh(new T.SphereGeometry(.071,18,12),c,g);fist.position.y=.06
 }
 const joint=mesh(new T.SphereGeometry(rad*.68,16,12),0x344153,g)
 if(i===0)g.visible=false
 const line=mesh(new T.CylinderGeometry(.009,.009,l,8),c,g);line.position.y=l/2
 const node=mesh(new T.SphereGeometry(.023,12,8),c,g)
 return {g,body,joint,line,node}
 })
 const shadow=mesh(new T.CircleGeometry(.48,48),0x11141b,floor);shadow.rotation.x=-Math.PI/2;shadow.material.transparent=true;shadow.material.opacity=.44;shadow.position.y=.004
 let az=.35,elv=.12,zoom=2.48,focus=new T.Vector3(0,.89,0)
 function layout(){
   const d=mode==='compare'?span*.5:0
   dummy.position.set(-d*Math.cos(az),0,d*Math.sin(az))
   target.position.copy(dummy.position).negate()
   if(overlay?.group.visible){
     target.updateMatrixWorld(true)
     overlay.update()
   }
 }
 function render(){
 layout()
 const distance=cam===ortho?Math.max(7,zoom*2):zoom/(2*Math.tan(perspective.fov*Math.PI/360))
 cam.position.set(Math.sin(az)*Math.cos(elv),Math.sin(elv),Math.cos(az)*Math.cos(elv)).multiplyScalar(distance).add(focus)
 cam.lookAt(focus);gl.render(scene,cam)
 }
 function size(w=el.clientWidth,h=el.clientHeight){
 if(!w||!h)return
 gl.setSize(w,h)
 ortho.top=zoom/2;ortho.bottom=-ortho.top;ortho.right=ortho.top*w/h;ortho.left=-ortho.right
 perspective.aspect=w/h
 cam.updateProjectionMatrix();render()
 }
 function followScale(){
   return mode==='dummy'||!solver?1:mode==='compare'?(1+solver.scale)/2:solver.scale
 }
 function pose(f){
 if(following&&last&&mode!=='rest'&&(mode==='dummy'||solver||!model)){
   const factor=followScale()
   focus.x+=(f.root[0]-last.root[0])*factor
   focus.z+=(f.root[2]-last.root[2])*factor
 }
 last=f
 const skel=mode==='bones'&&!model
 dummy.visible=mode==='dummy'||skel||mode==='compare'
 target.visible=!!model&&!['dummy','bones'].includes(mode)
 if(overlay)overlay.group.visible=['bones','overlay'].includes(mode)
 if(model&&mode!=='dummy'&&mode!=='rest'&&solver)solver.apply(f)
 shadow.visible=dummy.visible&&mode!=='compare'
 if(!dummy.visible){render();return}
 const {h,t,r}=fk(f)
 shell.forEach(({g,line,node,joint,body},i)=>{
 g.position.copy(h[i])
 if(i===5)g.quaternion.copy(r[i]);else g.quaternion.setFromUnitVectors(Y,t[i].clone().sub(h[i]).normalize())
 for(const m of g.children)m.visible=skel?(m===node||m===line):(m!==node&&m!==line&&!(m===body&&[5,9,17].includes(i)))
 })
 shadow.position.x=h[1].x;shadow.position.z=h[1].z;render()
 }
 function fit(){
   layout()
   const box=new T.Box3()
   if(dummy.visible) {
     const {h,t}=fk(last)
     for(const p of [...h,...t])box.expandByPoint(p.add(dummy.position))
     box.expandByScalar(.1)
   }
   if(model&&mode!=='dummy') {
     target.updateMatrixWorld(true)
     const bounds=new T.Box3().setFromObject(target,true)
     box.union(bounds)
     if(overlay.group.visible)for(const j of model.joints)box.expandByPoint(j.node.getWorldPosition(new T.Vector3()))
   }
   const dims=box.getSize(new T.Vector3())
   box.getCenter(focus)
   const aspect=el.clientWidth/Math.max(1,el.clientHeight)
   const width=Math.abs(dims.x*Math.cos(az))+Math.abs(dims.z*Math.sin(az))
   const height=Math.abs(dims.y*Math.cos(elv))+Math.abs(Math.sin(elv))*(Math.abs(dims.x*Math.sin(az))+Math.abs(dims.z*Math.cos(az)))
   if(following&&mode!=='rest'){
     focus.y=Math.max(focus.y,.66*followScale())
     if(mode==='dummy'||solver||!model)focus.x=last.root[0]*followScale()
   }
   const margin=following&&mode!=='rest'?Math.max(1.98,2.6/aspect)*followScale():0
   zoom=T.MathUtils.clamp(Math.max(margin,Math.max(height,width/aspect,dims.y*.7)*1.25),.05,400)
   size()
 }
 function setMode(next){
   mode=next
   if(model)model.reset()
   pose(last)
   fit()
 }
 function attach(next,driver){
   if(model!==next){
     overlay?.dispose()
     target.clear()
     model=next
     overlay=model?skeleton(model):null
     if(model){target.add(model.scene);scene.add(overlay.group)}
   }
   solver=driver
   target.quaternion.identity()
   if(solver)target.quaternion.copy(solver.basis).invert()
   span=Math.max(1.45,1.45*(solver?.scale||1))
 }
 new ResizeObserver(()=>size()).observe(el)
 el.onpointerdown=e=>{if(e.target===gl.domElement)el.setPointerCapture(e.pointerId)}
 el.onpointermove=e=>{if(el.hasPointerCapture(e.pointerId)){
 if(e.shiftKey){
   const d=zoom/el.clientHeight
   focus.addScaledVector(new T.Vector3().setFromMatrixColumn(cam.matrixWorld,0),-d*e.movementX)
   focus.addScaledVector(new T.Vector3().setFromMatrixColumn(cam.matrixWorld,1),d*e.movementY)
 }
 else{az-=e.movementX*.012;elv=Math.max(-1.5,Math.min(1.5,elv+e.movementY*.009))}render()
 }}
 el.onwheel=e=>{e.preventDefault();zoom=T.MathUtils.clamp(zoom*Math.exp(e.deltaY*.001),.05,400);size()}
 return {pose,attach,setMode,fit,follow(value){following=value;fit()},
 projection(value){cam=value==='perspective'?perspective:ortho;size()},
 grid(visible){floor.visible=visible;render()},
 view(a){az=a==='top'?0:Number(a)*Math.PI/180;elv=a==='top'?Math.PI/2-.0001:0;render()},
 reset(){az=.35;elv=.12;fit()},
 sheet(frames){
 const saved=last,visible=floor.visible,savedFocus=focus.clone()
 const canvas=document.createElement('canvas'),n=frames.length,cols=Math.min(8,n)
 canvas.width=256*cols;canvas.height=256*Math.ceil(n/cols)
 const ctx=canvas.getContext('2d');floor.visible=false;gl.setPixelRatio(1);size(256,256)
 try{frames.forEach((f,i)=>{pose(f);ctx.drawImage(gl.domElement,256*(i%cols),256*Math.floor(i/cols))})}
 finally{floor.visible=visible;gl.setPixelRatio(Math.min(2,devicePixelRatio));size();pose(saved);focus.copy(savedFocus);render()}
 return canvas
 }}
}
