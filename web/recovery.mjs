// Recover only holes bracketed by observations: up to 0.5 s of ordinary motion,
// where a curve is still closer to the truth than a straight blend, and up to
// 0.2 s of a roll. Keep detector scores,
// rejected indices and image samples unchanged, including nulls.
import {Quaternion,Vector3} from './vendor/three.module.js'
import {fk} from './rig.mjs'
import {pyramid,track} from './flow.mjs'
import {height} from './roll.mjs'

const clamp=(x,a,b)=>Math.max(a,Math.min(x,b))
const median=a=>a.sort((x,y)=>x-y)[a.length>>1]
const quat=r=>new Quaternion().fromArray(r)
const vec=p=>new Vector3().fromArray(p)
const mix=(x,y,t)=>x+(y-x)*t
const dist=(p,q)=>Math.hypot(q.x-p.x,q.y-p.y)
const valid=(c,k)=>c.frames[k]?.score>0&&!!c.samples?.[k]
const limit=(c,seconds)=>Math.max(1,Math.floor(c.fps*seconds))

// Endpoint derivatives in each channel. Bound excursions, especially when
// an observation outside the gap is itself a fast or noisy movement.
function bridge(frames,a,b,t,fps){
  const x=frames[a],y=frames[b],n=b-a
  const stride=Math.min(n-1,Math.max(1,Math.round(fps*.045)))
  const l=a>=stride&&frames.slice(a-stride,a).every(f=>f.score)?frames[a-stride]:null
  const r=b+stride<frames.length&&frames.slice(b+1,b+stride+1).every(f=>f.score)?frames[b+stride]:null
  const ratio=n/stride
  const u=t*(1-t)*(1-t),v=t*t*(1-t)
  const position=key=>{
    const p=vec(x[key]),q=vec(y[key]),chord=q.clone().sub(p)
    const delta=new Vector3()
    if(l)delta.addScaledVector(p.clone().sub(vec(l[key])).multiplyScalar(ratio).sub(chord),u)
    if(r)delta.addScaledVector(vec(r[key]).sub(q).multiplyScalar(ratio).sub(chord),-v)
    return p.lerp(q,t).add(delta.clampLength(0,.12)).toArray()
  }
  const rot=x.rot.map((value,j)=>{
    const p=quat(value),q=quat(y.rot[j]),linear=p.clone().slerp(q,t)
    if(p.angleTo(q)>Math.PI*.65)return linear.toArray()
    const start=l?quat(l.rot[j]):null,end=r?quat(r.rot[j]):null
    const c1=start&&p.angleTo(start)<.65?p.clone().slerp(start,-ratio/3):p.clone().slerp(q,1/3)
    const c2=end&&q.angleTo(end)<.65?q.clone().slerp(end,-ratio/3):p.clone().slerp(q,2/3)
    const left=p.clone().slerp(c1,t),center=c1.slerp(c2,t),right=c2.slerp(q,t)
    const curve=left.slerp(center,t).slerp(center.slerp(right,t),t)
    const gain=Math.min(.75,(n-1)/fps*4)
    return linear.slerp(curve,Math.min(gain,.18/Math.max(1e-8,linear.angleTo(curve)))).normalize().toArray()
  })
  return {root:position('root'),hip:position('hip'),rot,score:0}
}

function direction(f,j,i){
  const h=fk(f).h
  return Math.atan2(h[j].x-h[i].x,h[j].y-h[i].y)
}
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a))

// In a roll, ordinary interpolation can pass through the floor. Instead
// register the existing constrained sequence to the visible motion. Sample
// the entire pose at the corrected phase and restore the support height.
function phasePose(frames,k,offset){
  const t=Math.abs(offset),x=frames[k],y=frames[k+Math.sign(offset)]
  const root=vec(x.root).lerp(vec(y.root),t).toArray()
  const hip=vec(x.hip).lerp(vec(y.hip),t).toArray()
  const rot=x.rot.map((r,j)=>quat(r).slerp(quat(y.rot[j]),t).normalize().toArray())
  const f={root,hip,rot,score:0}
  f.hip[1]+=height(fk(f))-height(fk(x))
  return f
}

function rangeType(c,a,b){
  if(!Number.isInteger(a)||!Number.isInteger(b)||a<0||b>=c.frames.length||
     b<=a+1||b-a-1>limit(c,.5)||!valid(c,a)||!valid(c,b))return
  for(let k=a+1;k<b;k++)if(c.frames[k].score)return
  const roll=c.analysis
  if(roll&&a<=roll.b&&b>=roll.a){
    if(b-a-1<=limit(c,.2)&&a>=roll.off+Math.round(.32*(roll.off-roll.on))&&b<=roll.b)return 'phase'
    return
  }
  if(!valid(c,a-1)&&!valid(c,b+1))return
  if(Math.min(c.frames[a].score,c.frames[b].score)<.5)return
  const x=c.frames[a],y=c.frames[b]
  if(vec(x.root).distanceTo(vec(y.root))>1||vec(x.hip).distanceTo(vec(y.hip))>.8||
     quat(x.rot[1]).angleTo(quat(y.rot[1]))>Math.PI/2)return
  return 'curve'
}

export function checkRecovery(c,data){
  const fail=()=>{throw Error('Неверные интервалы восстановления поз')}
  if(c.solver!==4||data?.version!==1||!Array.isArray(data.gaps)||data.gaps.length>c.frames.length)fail()
  let last=-1
  for(const gap of data.gaps){
    if(!gap||gap.a<last||!['curve','phase'].includes(gap.type)||gap.type!==rangeType(c,gap.a,gap.b))fail()
    if(!Array.isArray(gap.offsets)||gap.offsets.length!==gap.b-gap.a-1||
      !gap.offsets.every((t,i)=>Number.isFinite(t)&&Math.abs(t)<=.85&&(!i||gap.offsets[i-1]-t<1)))fail()
    last=gap.b
  }
}

export function applyRecovery(c,data){
  if(c.recovery)throw Error('Позы уже восстановлены')
  checkRecovery(c,data)
  const frames=c.frames.slice()
  for(const {a,b,type,offsets} of data.gaps){
    for(let k=a+1;k<b;k++){
      if(type==='curve')frames[k]=bridge(c.frames,a,b,(k-a+offsets[k-a-1])/(b-a),c.fps)
      else if(offsets[k-a-1])frames[k]=phasePose(c.frames,k,offsets[k-a-1])
    }
  }
  return {...c,frames,recovery:data}
}

export function recoveredIndices(data){
  const indices=[]
  for(const {a,b,type,offsets} of data?.gaps??[])
    for(let k=a+1;k<b;k++)if(type==='curve'||offsets[k-a-1])indices.push(k)
  return indices
}

// Track a small cross around each landmark. Individual weak or occluded
// patches may drop out. Blend the two paths only where they agree.
function trace(levels,p,d){
  const row=[]
  const i=d>0?0:levels.length-1
  let points=[[0,0],[3,0],[-3,0],[0,3],[0,-3]].map(([dx,dy])=>({...p,dx,dy}))
  for(let k=i+d;k>=0&&k<levels.length;k+=d){
    points=points.flatMap(({x,y,dx,dy})=>{
      const q=track(levels[k-d],levels[k],x+dx,y+dy)
      return q?[{x:q.x-dx,y:q.y-dy,dx,dy}]:[]
    })
    if(!points.length)break
    row[k]={x:median(points.map(p=>p.x)),y:median(points.map(p=>p.y))}
  }
  return row
}

function phaseOffsets(c,a,b,planes,w,h){
  const levels=planes.slice(a,b+1).map(p=>pyramid(p,w,h))
  const L=c.analysis.length*h,side=c.analysis.d>0?1:0,arm=7+8*side
  const n=b-a,paths=new Map()
  const point=(k,j)=>{
    // A compact tuck sometimes reverses the detected shoulder/hip axis.
    // Only exchange projection anchors, never the anatomical joint order.
    const img=c.samples[k].image,s=img[11+side],p=img[23+side]
    const theta=Math.atan2(w*(s[0]-p[0]),h*(p[1]-s[1]))
    if(Math.abs(wrap(theta-direction(c.frames[k],arm,arm+3)))>2.4){
      if(j===11+side)j+=12
      else if(j===23+side)j-=12
    }
    const [x,y,,v]=c.samples[k].image[j]
    return {x:x*w,y:y*h,v}
  }
  for(const j of [11+side,23+side,13+side,25+side]){
    const start=point(a,j),end=point(b,j)
    if(Math.min(start.v,end.v)<.45)continue
    const left=trace(levels,start,1),right=trace(levels,end,-1)
    const path=[]
    for(let i=1;i<n;i++){
      const t=i/n,p=left[i],q=right[i]
      if(!p&&!q||p&&q&&dist(p,q)>.32*L)continue
      const prior={x:mix(start.x,end.x,t),y:mix(start.y,end.y,t)}
      const obs=p&&q?{x:mix(p.x,q.x,t),y:mix(p.y,q.y,t)}:p||q
      if(dist(obs,prior)>.3*L)continue
      path[i]={x:mix(prior.x,obs.x,.7),y:mix(prior.y,obs.y,.7)}
    }
    paths.set(j,path)
  }
  const offsets=[]
  for(let i=1;i<n;i++){
    const k=a+i,steps=[]
    for(const [end,start,j,m] of [[11,23,arm,arm+3],[13,11,arm+1,arm],[25,23,arm+4,arm+3]]){
      const p=paths.get(start+side)?.[i],q=paths.get(end+side)?.[i]
      if(!p||!q||dist(p,q)<L*.34||dist(p,q)>L*1.4)continue
      const angle=Math.atan2(q.x-p.x,p.y-q.y)
      const at=t=>direction(c.frames[t],j,m)
      const speed=wrap(at(k+1)-at(k-1))*.5,delta=wrap(angle-at(k))
      if(Math.abs(speed)<.035||Math.abs(delta)>.75)continue
      steps.push(delta/speed)
    }
    const dt=steps.length?steps.reduce((s,x)=>s+clamp(x,-1,1),0)/steps.length:0
    offsets.push(Math.abs(dt)<.04?0:dt*.8)
  }
  // Monotonic sampling even when two neighboring estimates disagree.
  for(let i=1;i<offsets.length;i++)offsets[i]=Math.max(offsets[i],offsets[i-1]-.8)
  return offsets
}

// Repeated decoded pictures are common when sampling faster than the
// camera. Measure progress by image change, with a uniform-time prior.
function timing(planes,a,b){
  const sums=[]
  let total=0
  for(let k=a+1;k<=b;k++){
    let sum=0
    if(planes){
      const x=planes[k-1],y=planes[k]
      for(let i=0;i<x.length;i++)sum+=Math.abs(x[i]-y[i])
    }
    total+=sum
    if(k<b)sums.push(total)
  }
  return sums.map((s,i)=>total?clamp((s/total*(b-a)-i-1)*.65,-.8,.8):0)
}

export async function recover(c,planes,w,h,progress=()=>{}){
  const gaps=[]
  for(let k=1;k<c.frames.length;k++){
    if(c.frames[k].score)continue
    const a=k-1
    while(k<c.frames.length&&!c.frames[k].score)k++
    const b=k,type=rangeType(c,a,b)
    if(!type)continue
    if(type==='curve')gaps.push({a,b,type,offsets:timing(planes,a,b)})
    else if(planes){
      progress(k,c.frames.length,'recovery')
      await new Promise(r=>setTimeout(r,0))
      const offsets=phaseOffsets(c,a,b,planes,w,h)
      if(offsets.some(Boolean))gaps.push({a,b,type,offsets})
    }
  }
  return applyRecovery(c,{version:1,gaps})
}
