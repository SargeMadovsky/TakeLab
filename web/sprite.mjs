import {fk} from './rig.mjs'
import {supports} from './plants.mjs'

export const joints={
 1:'Таз',4:'Шея',5:'Голова',7:'Левое плечо',8:'Левый локоть',9:'Левая кисть',10:'Левое бедро',11:'Левое колено',12:'Левая стопа',13:'Левый носок',
 15:'Правое плечо',16:'Правый локоть',17:'Правая кисть',18:'Правое бедро',19:'Правое колено',20:'Правая стопа',21:'Правый носок'
}
export const edges=[[1,4],[4,5],[4,7],[7,8],[8,9],[1,10],[10,11],[11,12],[12,13],[4,15],[15,16],[16,17],[1,18],[18,19],[19,20],[20,21]]
export function project(frames,{angle,lock,center}){
 const c=Math.cos(angle*Math.PI/180),s=Math.sin(angle*Math.PI/180)
 const anchors=new Map()
 let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity
 const poses=frames.map(f=>{
   const {h,t}=fk(f)
   h[5].lerp(t[5],.66)
   h[13]=t[13];h[21]=t[21]
   const pts=h.map(v=>[c*v.x-s*v.z,-v.y,s*v.x+c*v.z])
   if(lock)for(const j of [12,20]){
     if(!supports(f).includes(j)){anchors.delete(j);continue}
     if(!anchors.has(j))anchors.set(j,pts[j].slice())
     const a=anchors.get(j)
     for(let d=0;d<2;d++){pts[j+1][d]+=a[d]-pts[j][d];pts[j][d]=a[d]}
   }
   // Apply camera tracking after ground contact, preserving height and limb lengths.
   if(center){
     const offset=pts[0][0]
     for(const p of pts)p[0]-=offset
   }
   for(const j of Object.keys(joints)){
     const [x,y]=pts[j]
     x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y)
   }
   return pts
 })
 const scale=222/Math.max(.1,x1-x0+.3,y1-y0+.36)
 for(const pts of poses)for(const p of pts){
   p[0]=128+(p[0]-(x0+x1)/2)*scale
   p[1]=130+(p[1]-(y0+y1)/2)*scale
 }
 return {poses,unit:scale/120}
}

// Deltas are in the 256-pixel projection, never in world space.
export function corrected(poses,k,keys){
 const out=poses[k].map(p=>p.slice())
 const perJoint=new Map()
 for(const key of keys){
   const {joint,frame}=key
   const pair=perJoint.get(joint)||[{frame:0,x:0,y:0},{frame:poses.length-1,x:0,y:0}]
   if(frame<=k&&frame>=pair[0].frame)pair[0]=key
   if(frame>=k&&frame<=pair[1].frame)pair[1]=key
   perJoint.set(joint,pair)
 }
 for(const [j,[a,b]] of perJoint){
   const t=(k-a.frame)/(b.frame-a.frame||1)
   out[j][0]+=a.x+(b.x-a.x)*t;out[j][1]+=a.y+(b.y-a.y)*t
 }
 return out
}

const mint='#69dfba',blue='#75b7ff',lime='#cbf86e',ink='#111422',orange='#ff7623',lit='#ffb356'
function circle(ctx,x,y,r,color,stroke,w=1){
 ctx.beginPath();ctx.arc(x,y,r,0,2*Math.PI);ctx.fillStyle=color;ctx.fill()
 if(stroke){ctx.lineWidth=w;ctx.strokeStyle=stroke;ctx.stroke()}
}
function segment(ctx,a,b,width,color){
 ctx.beginPath();ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke()
}
export function rig(ctx,p,selected,ghost){
 for(const [a,b] of edges){
   const color=ghost||(b<6?'#edf1f5':b<14?mint:blue),u=p[a],v=p[b]
   const x=v[0]-u[0],y=v[1]-u[1],r=3.3/Math.max(Math.hypot(x,y),1)
   ctx.beginPath();ctx.moveTo(u[0],u[1]);ctx.lineTo(u[0]+.27*x-y*r,u[1]+.27*y+x*r)
   ctx.lineTo(v[0],v[1]);ctx.lineTo(u[0]+.27*x+y*r,u[1]+.27*y-x*r);ctx.closePath()
   ctx.strokeStyle=color;ctx.fillStyle=color;ctx.lineWidth=1;ctx.fill();ctx.stroke()
 }
 circle(ctx,...p[5].slice(0,2),13,'#ffffff12',ghost||'#dfe6ed')
 for(const j of Object.keys(joints)){
   const on=+j===selected,color=ghost||(on?lime:j<6?'#edf1f5':j<14?mint:blue)
   if(on&&!ghost)circle(ctx,p[j][0],p[j][1],7,'#cbf86e30',lime,.65)
   circle(ctx,p[j][0],p[j][1],on?3.6:2.9,on&&!ghost?lime:'#1e242b',color,1.4)
 }
}

// T-pose in a square PNG. The cuts in template.png match these rectangles.
export const parts=[
 [1,4,104,55,48,82,128,127,128,64],
 [4,5,104,6,48,49,128,55,128,31],
 [7,8,152,48,42,34,152,65,194,65],[8,9,194,48,62,34,194,65,237,65],
 [15,16,62,48,42,34,104,65,62,65],[16,17,0,48,62,34,62,65,19,65],
 [10,11,128,137,36,49,144,137,144,186],[11,12,128,186,36,43,144,186,144,229],
 [18,19,92,137,36,49,112,137,112,186],[19,20,92,186,36,43,112,186,112,229],
 [12,13,128,229,56,27,144,229,175,239],[20,21,72,229,56,27,112,229,81,239]
]
export function puppet(ctx,p,unit,image){
 ctx.lineCap='round';ctx.lineJoin='round'
 const arms=[7,15].sort((a,b)=>p[a][2]-p[b][2])
 const legs=[10,18].sort((a,b)=>p[a][2]-p[b][2])
 if(image){
   const order=[arms[0],...legs,1,4,arms[1]]
   for(const i of order)for(const [a,b,x,y,w,h,ax,ay,bx,by] of parts){
     if(i!==a&&!(i>=7&&a>i&&a<=i+(i===7||i===15?1:2)))continue
     const [u,v]=p[a],dx=p[b][0]-u,dy=p[b][1]-v
     const m=image.width/256,scale=Math.max(.2*unit,Math.hypot(dx,dy)/Math.hypot(bx-ax,by-ay))
     ctx.save();ctx.translate(u,v);ctx.rotate(Math.atan2(dy,dx))
     ctx.scale(scale*1.08,unit*.97);ctx.rotate(-Math.atan2(by-ay,bx-ax))
     ctx.drawImage(image,x*m,y*m,w*m,h*m,x-ax,y-ay,w,h);ctx.restore()
   }
   return
 }
 // Original cutout fighter. Segments are depth sorted using the projected Z.
 const limb=(a,b,w,c,c2)=>{
   segment(ctx,p[a],p[b],(w+2.2)*unit,ink)
   segment(ctx,p[a],p[b],w*unit,c)
   if(c2)segment(ctx,[p[a][0]-w*unit*.17,p[a][1]-w*unit*.15],[p[b][0]-w*unit*.17,p[b][1]-w*unit*.15],w*.34*unit,c2)
 }
 const joint=(j,r,c)=>circle(ctx,p[j][0],p[j][1],r*unit,c,ink,1.6*unit)
 const arm=j=>{
   limb(4,j,18,orange,lit);limb(j,j+1,21,orange,lit);joint(j+1,9,ink)
   limb(j+1,j+2,15,'#292d42','#505776');joint(j+2,9,'#303449')
   circle(ctx,p[j+2][0],p[j+2][1]-2*unit,5*unit,'#565b73')
 }
 arm(arms[0])
 for(const j of legs){
   limb(1,j,23,'#292e43');limb(j,j+1,25,'#303449','#434962')
   limb(j+1,j+2,18,'#212537','#3c435c');joint(j+1,10,'#414962')
   limb(j+2,j+3,15,ink,orange)
   joint(j+2,8,orange)
   segment(ctx,[p[j+2][0],p[j+2][1]+6*unit],[p[j+3][0],p[j+3][1]+6*unit],4*unit,'#ffe4c6')
 }
 limb(1,4,35,ink,'#34374a')
 const a=p[1],b=p[4],d=Math.hypot(a[0]-b[0],a[1]-b[1])
 ctx.save();ctx.translate(...b.slice(0,2));ctx.rotate(Math.atan2(a[1]-b[1],a[0]-b[0])-Math.PI/2)
 ctx.scale(unit,unit)
 for(const s of [-1,1]){
   segment(ctx,[s*14,5],[s*11,d/unit*.67],16,ink)
   segment(ctx,[s*14,5],[s*11,d/unit*.67],13,orange)
   ctx.fillStyle='#ffe0ad';ctx.fillRect(s*13-3,7,6,4)
 }
 ctx.fillStyle='#53596c';ctx.fillRect(-7,d/unit*.83,14,5);ctx.restore()
 joint(4,12,orange)
 ctx.save();ctx.translate(p[5][0],p[5][1]);ctx.scale(unit,unit)
 ctx.rotate(Math.atan2(p[5][1]-b[1],p[5][0]-b[0])+Math.PI/2)
 for(let j=-2;j<=2;j++){
   ctx.beginPath();ctx.moveTo(j*4-6,-8);ctx.lineTo(j*7,-22+Math.abs(j)*2);ctx.lineTo(j*4+6,-9)
   ctx.fillStyle=ink;ctx.fill()
 }
 circle(ctx,0,0,15,'#242839',ink,2)
 segment(ctx,[-10,-2],[12,-2],8,ink);segment(ctx,[-8,-2],[12,-2],3,orange);segment(ctx,[2,-2],[11,-2],1.5,'#ffe9ac')
 ctx.restore();arm(arms[1])
}
