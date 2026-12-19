import * as T from './vendor/three.module.js'
import {bones,fk} from './rig.mjs'
import {supports} from './plants.mjs'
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
export function viewer(el, onRotate=()=>{}){
 const scene=new T.Scene(),ortho=new T.OrthographicCamera(-1,1,1,-1,.001,1000)
 const perspective=new T.PerspectiveCamera(38,1,.001,1000)
 let cam=ortho,model,solver,overlay,mode='dummy',last,span=1,following=false
 const dummy=new T.Group(),target=new T.Group()
 scene.add(dummy,target)
 const gl=new T.WebGLRenderer({antialias:true,alpha:true,preserveDrawingBuffer:true})
 gl.setPixelRatio(Math.min(2,devicePixelRatio))
 el.prepend(gl.domElement)
 const grid=new T.GridHelper(12,40,0x888d96,0x62666b)
 grid.material.opacity=.32;grid.material.transparent=true
 const floor=new T.Group();floor.add(grid)
 for(const size of [.75,1.35]){
 const m=new T.Mesh(new T.RingGeometry(size-.005,size,128),new T.MeshBasicMaterial({color:0x8391a2,side:T.DoubleSide,transparent:true,opacity:.35}));m.rotation.x=-Math.PI/2;m.position.y=.002;floor.add(m)
 }
 scene.add(floor)
 const light=new T.DirectionalLight(0xfff2e5,2.0);light.position.set(3,6,4)
 const rim=new T.DirectionalLight(0xccddff,2.6);rim.position.set(-4,3,-3)
 scene.add(light,rim,new T.HemisphereLight(0xf6faff,0x7c8490,1.65))
 const mesh=(geo,color,parent=scene)=>{let m=new T.Mesh(geo,new T.MeshStandardMaterial({color,roughness:.65}));parent.add(m);return m}
 const Y=new T.Vector3(0,1,0)
 // Profiles run from joint to joint along the local Y axis.
 const profiles=[
   null, [.87,1,1,.83],[.97,1,1.13,1.17],[.8,1.12,1.27,1.28,.95,.64],
   [.95,1,.85],[.58,.81,.96,1,.96,.78,.39],
   [.7,1,1,.9],[.8,1.12,1,.88,.67],[.8,1.04,.9,.68,.61],[.58,.97,1,.7],
   [.87,1.05,1,.82,.68],[.93,1.06,1,.74,.59,.59],[.8,1,.9,.8],[1,1,.8]
 ]
 const shell=bones.map((b,i)=>{
   const g=new T.Group(),k=i>=14?i-8:i
   dummy.add(g)
   const l=new T.Vector3(...b.head).distanceTo(new T.Vector3(...b.tail))
   const rad=[.01,.143,.118,.155,.054,.099,.071,.066,.053,.053,.092,.068,.056,.052][k]
   const curve=profiles[k]||[1,1],len=l*(k===5?1.06:.95)
   const shape=curve.map((r,j)=>new T.Vector2(rad*r,len*j/(curve.length-1)))
   shape.unshift(new T.Vector2(0,-.018));shape.push(new T.Vector2(0,len+.014))
   const body=mesh(new T.LatheGeometry(shape,24),0xe0e3e9,g)
   body.position.y=.5*(l-len)
   body.scale.z=[1,.72,.76,.65,1,1.08,.88,.94,1,.77][k]||1
   const joint=mesh(new T.SphereGeometry(rad*.79,16,12),0x30363e,g)
   if(k===5){
     const jaw=mesh(new T.SphereGeometry(1,20,14),0xe2e5eb,g)
     jaw.scale.set(.073,.082,.07);jaw.position.set(0,.068,.038)
     const visor=mesh(new T.SphereGeometry(1,24,14),0x233045,g)
     visor.scale.set(.089,.037,.047);visor.position.set(0,.115,.081)
     const lens=mesh(new T.SphereGeometry(1,20,10),0x71deed,g)
     lens.scale.set(.055,.006,.011);lens.position.set(0,.115,.12)
   }
   if([7,8,11,12].includes(k)){
     const cap=mesh(new T.SphereGeometry(rad*.66,18,12),0x252932,g)
     cap.scale.x=1.32
     const accent=mesh(new T.TorusGeometry(rad*.45,.003,8,28),0x64dfed,g)
     accent.position.x=(i>=14?-1:1)*rad*.85;accent.rotation.y=Math.PI/2
   }
   if(k===9)for(let j=-1;j<=2;j++){
     const finger=mesh(new T.SphereGeometry(.015,12,8),0xc2c9d0,g)
     finger.scale.y=1.8;finger.position.set(j*.021-.01,.101,.022)
   }
   if(k===12||k===13){body.scale.z=.79;body.scale.x=1.13}
   if(i===0)g.visible=false
   const color=i<6?0xe1e5e9:i<14?0x69dfba:0x75b7ff
   const line=mesh(new T.CylinderGeometry(.008,.013,l,8),color,g);line.position.y=l/2
   const node=mesh(new T.SphereGeometry(.024,12,8),color,g)
   return {g,line,node}
 })
 const tracks=[12,20].map((index,i)=>{
   const color=i?0x75b7ff:0x69dfba
   const ring=new T.Mesh(new T.RingGeometry(.087,.096,40),new T.MeshBasicMaterial({color,side:T.DoubleSide,depthTest:false,transparent:true}))
   ring.rotation.x=-1.52;ring.scale.y=1.6;ring.renderOrder=10
   const path=new T.Line(new T.BufferGeometry(),new T.LineBasicMaterial({color,transparent:true,opacity:.58}))
   scene.add(ring,path)
   return {index,ring,path}
 })
 let trail=false,markers=false
 function setTracks(frames,showMarkers,showTrail){
   markers=showMarkers;trail=showTrail
   if(trail){
     const points=[[],[]]
     for(const f of frames){
       const {h}=fk(f)
       tracks.forEach(({index},j)=>points[j].push(h[index]))
     }
     tracks.forEach(({path},j)=>{path.geometry.dispose();path.geometry=new T.BufferGeometry().setFromPoints(points[j])})
   }
   if(last)pose(last)
 }
 const shadow=mesh(new T.CircleGeometry(.48,48),0x11141b,floor);shadow.rotation.x=-Math.PI/2;shadow.material.transparent=true;shadow.material.opacity=.44;shadow.position.y=.004
 let az=0,elv=0,zoom=2.18,focus=new T.Vector3(0,.89,0)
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
 const flat=cam===ortho&&Math.abs(elv)<.05
 grid.rotation.x=flat?.115:0
 grid.position.y=flat?-.24:0
 grid.scale.z=flat?.74:1
 shadow.rotation.x=flat?-1.45:-Math.PI/2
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
 if(!dummy.visible)for(const {path,ring} of tracks)path.visible=ring.visible=false
 shadow.visible=dummy.visible&&mode!=='compare'
 if(!dummy.visible){render();return}
 const {h,t,r}=fk(f)
 tracks.forEach(({index,ring,path})=>{
   ring.position.copy(h[index]);ring.position.y=.005;ring.position.z+=.055
   ring.visible=markers&&supports(f).includes(index);path.visible=trail
 })
 shell.forEach(({g,line,node},i)=>{
 g.position.copy(h[i])
 if(i===5)g.quaternion.copy(r[i]);else g.quaternion.setFromUnitVectors(Y,t[i].clone().sub(h[i]).normalize())
 for(const m of g.children)m.visible=skel?(m===node||m===line):(m!==node&&m!==line)
 })
 shadow.position.x=h[1].x;shadow.position.z=h[1].z;render()
 }
 let motionBox=null
 function bounds(box){motionBox=box}
 function fit(currentOnly=false){
   if(!el.clientHeight||!el.clientWidth||!last)return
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
   const auto=motionBox&&currentOnly!==true&&mode!=='rest'&&mode!=='compare'&&(dummy.visible||solver)
   if(auto){
     const factor=followScale()
     const envelope=motionBox[following?'relative':'absolute'].clone()
     if(following)envelope.translate(new T.Vector3(last.root[0],0,last.root[2]))
     envelope.min.multiplyScalar(factor);envelope.max.multiplyScalar(factor)
     box.union(envelope)
   }
   const dims=box.getSize(new T.Vector3())
   box.getCenter(focus)
   const aspect=el.clientWidth/Math.max(1,el.clientHeight)
   const width=Math.abs(dims.x*Math.cos(az))+Math.abs(dims.z*Math.sin(az))
   const height=Math.abs(dims.y*Math.cos(elv))+Math.abs(Math.sin(elv))*(Math.abs(dims.x*Math.sin(az))+Math.abs(dims.z*Math.cos(az)))
   if(following&&!auto&&mode!=='rest'){
     focus.y=Math.max(focus.y,.66*followScale())
     if(mode==='dummy'||solver||!model)focus.x=last.root[0]*followScale()
   }
   const margin=following&&mode!=='rest'&&!auto?Math.max(1.98,2.6/aspect)*followScale():0
   zoom=T.MathUtils.clamp(Math.max(margin,Math.max(height,width/aspect,dims.y*.7)*1.13),.05,400)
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
 let oldAspect=0
 new ResizeObserver(()=>{
   if(!el.clientHeight)return
   const aspect=el.clientWidth/el.clientHeight
   if(last&&Math.abs(oldAspect-aspect)>.015){oldAspect=aspect;fit()}else size()
 }).observe(el)
 el.onpointerdown=e=>{if(e.target===gl.domElement)el.setPointerCapture(e.pointerId)}
 el.onpointermove=e=>{if(el.hasPointerCapture(e.pointerId)){
 if(e.shiftKey){
   const d=zoom/el.clientHeight
   focus.addScaledVector(new T.Vector3().setFromMatrixColumn(cam.matrixWorld,0),-d*e.movementX)
   focus.addScaledVector(new T.Vector3().setFromMatrixColumn(cam.matrixWorld,1),d*e.movementY)
 }
 else{az-=e.movementX*.012;elv=Math.max(-1.5,Math.min(1.5,elv+e.movementY*.009));onRotate(az,elv)}render()
 }}
 el.onwheel=e=>{e.preventDefault();zoom=T.MathUtils.clamp(zoom*Math.exp(e.deltaY*.001),.05,400);size()}
 return {pose,attach,setMode,fit,setTracks,bounds,
 rotate(a,b){az=a;elv=b;render()},angles(){return [az,elv]},
 follow(value){following=value;fit()},
 projection(value){cam=value==='perspective'?perspective:ortho;size()},
 grid(visible){floor.visible=visible;render()},
 view(a){az=a==='top'?0:Number(a)*Math.PI/180;elv=a==='top'?Math.PI/2-.0001:0;onRotate(az,elv);fit()},
 reset(){az=0;elv=0;onRotate(az,elv);fit()},
 sheet(frames){
 const saved=last,visible=floor.visible,savedFocus=focus.clone()
 const original=gl.getSize(new T.Vector2())
 const markersVisible=markers,trailVisible=trail
 markers=false;trail=false
 const canvas=document.createElement('canvas'),n=frames.length,cols=Math.min(8,n)
 canvas.width=256*cols;canvas.height=256*Math.ceil(n/cols)
 const ctx=canvas.getContext('2d');floor.visible=false;gl.setPixelRatio(1);size(256,256)
 try{frames.forEach((f,i)=>{pose(f);ctx.drawImage(gl.domElement,256*(i%cols),256*Math.floor(i/cols))})}
 finally{
   floor.visible=visible;markers=markersVisible;trail=trailVisible
   gl.setPixelRatio(Math.min(2,devicePixelRatio))
   size(original.x,original.y);pose(saved);focus.copy(savedFocus);render()
 }
 return canvas
 }}
}
