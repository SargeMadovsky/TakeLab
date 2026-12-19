// Geometry in the image plane. Both axes use image height as their unit.
// Direction is positive in the direction of the roll, y increases down.
import {Quaternion,Vector3} from './vendor/three.module.js'
const rad=Math.PI/180
const clamp=(x,l,h)=>Math.max(l,Math.min(x,h))
const lerp=(x,y,t)=>x+(y-x)*t
const ramp=(x,l,h)=>{const u=clamp((x-l)/(h-l),0,1);return u*u*(3-2*u)}
const median=v=>v.slice().sort((a,b)=>a-b)[v.length>>1]
const norm=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)
const unwrap=(a,b)=>a+360*Math.round((b-a)/360)
const pitch=(a,b)=>Math.atan2(b.x-a.x,a.y-b.y)/rad
const center=(a,b)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2})
function points(image,aspect,d){
  const xy=image.map(([x,y,,v])=>({x:d*x*aspect,y,v}))
  const hip=center(xy[23],xy[24]),chest=center(xy[11],xy[12]),head=center(xy[7],xy[8])
  return {xy,hip,chest,head,span:norm(hip,chest),angle:unwrap(pitch(hip,chest),180)}
}

// Require a side view, a sustained inversion, travel past a stationary
// hand and a subsequent rise. A single upside-down detection isn't enough.
export function findRoll(samples,aspect,fps,rejected=[],continuous=true){
  const skip=new Set(rejected)
  const tracks=samples.flatMap((s,k)=>s&&!skip.has(k)?[{k,s,...points(s.image,aspect,1)}]:[])
  const window=Math.ceil(fps*.8)
  const inverted=tracks.filter(p=>Math.abs(p.angle-180)<25&&p.span>.045&&p.span<.45)
  for(const seed of inverted.sort((a,b)=>b.span-a.span)){
    const near=inverted.filter(p=>Math.abs(p.k-seed.k)<fps*.24)
    if(near.length<Math.max(3,fps*.09))continue
    const side=median(near.map(p=>p.s.world[23][2]-p.s.world[24][2]))
    if(Math.abs(side)<.11)continue
    const d=Math.sign(side),length=median(near.map(p=>p.span))
    const rows=tracks.filter(p=>Math.abs(p.k-seed.k)<window)
      .map(({s,k})=>({k,...points(s.image,aspect,d)}))
    const turn=rows.filter(p=>Math.abs(p.angle-180)<24&&p.span>length*.8)
    if(!turn.length)continue
    const mid=turn.reduce((a,b)=>Math.abs(a.angle-180)<Math.abs(b.angle-180)?a:b)
    const after=rows.filter(p=>p.k>mid.k&&p.angle>245&&p.hip.x>mid.hip.x+length*.65)
    if(after.length<Math.max(2,fps*.07))continue
    const hand=d>0?16:15
    const support=rows.filter(p=>p.k<=mid.k+fps*.19&&p.k>=mid.k-fps*.55&&p.angle>85&&p.angle<235&&
      p.xy[hand].y>p.hip.y+length*.55&&p.xy[hand].v>.3)
    if(support.length<Math.max(4,fps*.16))continue
    const anchor={x:median(support.map(p=>p.xy[hand].x)),y:median(support.map(p=>p.xy[hand].y))}
    const planted=support.filter(p=>norm(p.xy[hand],anchor)<.16*length)
    if(planted.length<Math.max(4,fps*.16))continue
    const start=planted[0],end=planted.at(-1)
    // Two disconnected glimpses of the wrist are not evidence that
    // it supported the body through the inversion.
    if(continuous&&(start.k>mid.k||end.k<mid.k||
       planted.some((p,i)=>i&&p.k-planted[i-1].k>Math.ceil(.14*fps))))continue
    if(start.hip.x>anchor.x-.2*length||end.hip.x<anchor.x+.45*length||
       end.hip.x-start.hip.x<length||end.k-start.k<.18*fps)continue
    const a=Math.max(0,start.k-Math.ceil(.24*fps))
    const limit=Math.min(samples.length-1,mid.k+Math.round(.85*fps))
    let b=Math.min(limit,after.at(-1).k+Math.round(.32*fps))
    if(continuous){
      // After crossing upright, measured pitch wraps around to zero.
      // Include a corroborated recovery even if the rise was occluded.
      const recovery=tracks.filter(p=>p.k>=b&&p.k<=Math.min(limit,b+fps*.16))
        .map(({s,k})=>({k,...points(s.image,aspect,d)}))
        .filter(p=>p.angle<45&&p.hip.x>mid.hip.x+length*.65&&p.span>.75*length&&p.span<1.3*length)
      if(recovery.length>=2)b=recovery.at(-1).k
    }
    return {d,a,b,mid:mid.k,on:start.k,off:end.k,anchor,length}
  }
  return null
}

// Downscaled luminance is temporary. Save only sparse contour measurements
// for deterministic re-solving. No source image goes into the project.
export function silhouette(frames,w,h,fps,roll){
  const {a,b,d,anchor,length:L}=roll
  const first=Math.max(0,a-Math.round(.4*fps)),last=Math.min(frames.length-1,b+Math.round(.4*fps))
  const bg=new Uint8Array(w*h),values=new Uint8Array(17)
  const subset=Array.from(values,(_,i)=>frames[Math.round(lerp(first,last,i/16))])
  const top=Math.max(2,Math.floor(h*(anchor.y-3.5*L)))
  const bottom=Math.min(h-2,Math.ceil(h*(anchor.y-.17*L)))
  for(let i=top*w;i<bottom*w;i++){
    for(let j=0;j<values.length;j++)values[j]=subset[j][i]
    bg[i]=values.sort()[8]
  }
  const output=Array(frames.length).fill(null)
  for(let k=a;k<=b;k++){
    const mask=new Uint8Array(w*h),image=frames[k]
    for(let i=top*w;i<bottom*w;i++)mask[i]=Math.abs(image[i]-bg[i])>38?1:0
    const pixels=[]
    for(let y=top+1;y<bottom-1;y++)for(let x=1;x<w-1;x++){
      const i=y*w+x
      if(!mask[i])continue
      let sum=0
      for(let j=i-w;j<=i+w;j+=w)sum+=mask[j-1]+mask[j]+mask[j+1]
      if(sum>=6)pixels.push({x:d*(x+.5)/h,y:(y+.5)/h})
    }
    if(pixels.length<(h*L)**2*.25||pixels.length>w*(bottom-top)*.55)continue
    const y=pixels[Math.floor(pixels.length*.005)].y
    const cap=pixels.filter(p=>p.y<=y+L*.2)
    output[k]={x:median(cap.map(p=>p.x)),y}
  }
  return {width:w,height:h,contour:output}
}


// Robust local linear fit. A short gap uses the observations on both sides.
// At an occluded end fall back to the anatomical estimate, not extrapolation.
function fit(rows,k,width,fallback,noise){
  const data=rows.filter(([t])=>Math.abs(t-k)<width*2.5)
  if(!data.length)return fallback
  let value=fallback,slope=0
  for(let pass=0;pass<3;pass++){
    let w=0,x=0,y=0,xx=0,xy=0
    for(const [t,v,weight=1] of data){
      const dt=t-k,error=(v-value-dt*slope)/noise
      const a=weight*Math.exp(-.5*(dt/width)**2)/(1+error**2)
      w+=a;x+=a*dt;y+=a*v;xx+=a*dt*dt;xy+=a*dt*v
    }
    if(w<1e-5)break
    const prior=.18
    slope=(xy-x*(y+prior*fallback)/(w+prior))/(xx+width*width*.08-x*x/(w+prior))
    value=(y+prior*fallback-x*slope)/(w+prior)
  }
  return value
}
function rate(rows){
  const slopes=[]
  for(const [i,x] of rows)for(const [j,y] of rows)if(j>i)slopes.push((y-x)/(j-i))
  return median(slopes)
}
export function height({h,t}){
  return -Math.min(...[12,13,20,21].map(i=>Math.min(h[i].y,t[i].y)-.035),
   ...[9,17].map(i=>Math.min(h[i].y,t[i].y)-.04),t[5].y-.02,h[5].y-.08,
   h[3].y-.13,h[2].y-.11,h[1].y-.10)
}
const X=new Vector3(1,0,0),Y=new Vector3(0,1,0),Z=new Vector3(0,0,1)
const spin=(axis,angle)=>new Quaternion().setFromAxisAngle(axis,angle*rad)
const sin=a=>Math.sin(a*rad),cos=a=>Math.cos(a*rad)
const distance=(p,q)=>Math.abs(p-q)

// Per-edit, transient contact weights. The actual anchor is measured afresh
// on each target model. Never insert a key into the source motion.
export const handSupport=new WeakMap()
export function tagSupport(frames,{on,off}){
  if(!Number.isInteger(on)||!Number.isInteger(off)||on<0||off>=frames.length||on>=off)return
  const span=off-on,reference=frames[Math.round((on+off)/2)]
  // Ease the root offset out as the arms leave the ground.
  for(let i=on;i<=off+.32*span&&i<frames.length;i++){
    const w=ramp(i,on,on+.23*span)*(1-ramp(i,off-.08*span,off+.32*span))
    if(w>0)handSupport.set(frames[i],{reference,w})
  }
}
export function solveRoll(clip,bones,fk,roll,contour){
  const {d,a,b,mid,on,off,anchor,length:L}=roll
  const {fps,samples,aspect,rejected}=clip
  const unit=L/.48
  const yaw=spin(Y,d*90)
  const turn=theta=>yaw.clone().multiply(spin(X,theta))
  const observations=[]
  for(let k=a;k<=b;k++){
    const s=samples[k]
    if(!s||rejected.includes(k))continue
    const p=points(s.image,aspect,d)
    if(p.span<.56*L||p.span>1.45*L)continue
    if(k>off&&p.angle<90)p.angle+=360
    if(k>off&&p.angle<210||k<mid&&p.angle>200)continue
    observations.push({...p,k})
  }
  const pivot=observations.filter(p=>Math.abs(p.angle-180)<32&&p.span>.87*L&&Math.abs(p.k-mid)<fps*.24)
  if(pivot.length<3)return
  const middle=pivot.find(p=>p.k===mid)
  if(!middle)return
  const speed=rate(pivot.map(p=>[p.k,p.hip.x]))
  const omega=rate(pivot.map(p=>[p.k,p.angle]))
  if(!(speed>0&&omega*fps>80&&omega*fps<600))return
  const radius=clamp(speed/(omega*rad*unit),.4,.86)
  const scale=clamp(210/omega,fps*.55,fps*1.6)
  const compressed=observations.filter(p=>p.k>=on&&p.k<mid).map(p=>p.span/L)
  const depthBias=Math.atan(clamp(1-(median(compressed)??1),0,.35))/rad
  const smooth=.072*scale
  const pelvis=[],incline=[],elevation=[],neck=[],reach=[]
  const near=d>0?1:0
  const x0=middle.hip.x
  const xAt=k=>{
    const dt=(k-mid)*omega*rad
    // Perspective and edge truncation shorten the projected trunk during entry.
    return x0+unit*radius*dt/(1+Math.abs(dt)*.18)
  }
  const tilt=k=>180+(k-mid)*omega
  for(const p of observations){
    const {k,hip,chest,angle,span,head,xy}=p
    const quality=ramp(span/L,.88,.99)
    const weight=k<mid?quality:1
    if(weight>0){
      pelvis.push([k,hip.x,weight])
      incline.push([k,angle,weight])
      elevation.push([k,hip.y,weight])
    }
    const headAngle=unwrap(pitch(chest,head),angle+40)
    if(norm(head,chest)>.18*L)neck.push([k,headAngle-angle,weight])
    if(k>off&&angle>240){
      const wrist=xy[15+near]
      const aim=unwrap(pitch(chest,wrist),angle+75)
      if(norm(chest,wrist)>.4*L)reach.push([k,aim,Math.max(.1,wrist.v)])
    }
  }
  if(!incline.some(([k,t])=>k>off&&t>245))return
  if(clip.solver===4){
    // Bridge a missing part of the rise only between measured endpoints.
    // Otherwise the local fit can run out of observations and extrapolate
    // from the speed at inversion, then snap back to the next measurement.
    for(let i=incline.length-1;i>0;i--){
      const [l,start]=incline[i-1],[r,end]=incline[i]
      const dt=(r-l)/fps
      if(l<off||dt<=.18||dt>.4||end<start||end-start>600*dt)continue
      for(const track of [incline,pelvis,elevation]){
        const left=track[i-1][1],right=track[i][1]
        for(let k=l+1;k<r;k++)track.push([k,lerp(left,right,(k-l)/(r-l)),.6])
      }
    }
  }
  const body=[]
  for(let k=a;k<mid;k++)incline.push([k,clamp(tilt(k),20,390),1-ramp(k,on,mid)])
  for(let k=a;k<=b;k++){
    const expected=clamp(tilt(k),20,390)
    const x=fit(pelvis,k,smooth,xAt(k),L*.35)
    const y=fit(elevation,k,smooth,middle.hip.y,L*.8)
    const observed=fit(incline,k,smooth*1.25,expected,26)
    // In a compact tuck the detector often pulls a hidden pelvis towards
    // the shoulders. Compensate only on the compressed side of the turn.
    const angle=observed-depthBias*(1-ramp(observed,130,220))
    const tuck=clamp(fit(neck,k,smooth*1.3,45,24)+.45*(observed-angle),28,60)
    const curl=clamp(tuck*.65,28,36)
    body[k]={x,y,angle,tuck,curl}
  }
  const legs=[[],[]],shins=[[],[]],toes=[[],[]]
  for(const {k,xy} of observations){
    const p=body[k]
    for(let i=0;i<2;i++){
      const knee=xy[25+i],ankle=xy[27+i],heel=xy[29+i],toe=xy[31+i]
      const thigh=unwrap(pitch(p,knee)-180,p.angle-125)
      if(norm(p,knee)>.47*L&&norm(p,knee)<1.35*L&&distance(thigh,p.angle-125)<47)
        legs[i].push([k,thigh,knee.v])
      const shin=unwrap(pitch(knee,ankle)-180,thigh+105)
      if(norm(knee,ankle)>.48*L&&distance(shin,thigh+100)<65)
        shins[i].push([k,shin,ankle.v])
      const foot=unwrap(pitch(heel,toe)-90,shin)
      if(norm(heel,toe)>.16*L&&distance(foot,shin)<45)
        toes[i].push([k,foot,toe.v])
    }
  }
  // Track the leading foot above the pelvis during inversion. Compensate
  // for the distance from the sock outline to the ankle joint.
  const flight=[]
  for(let k=mid-Math.ceil(.2*scale);k<=off+Math.round(.28*scale);k++){
    const p=body[k],edge=contour?.[k]
    if(!p||!edge||p.y-edge.y<.53*L||p.angle>275)continue
    const thigh=fit(legs[near],k,smooth,p.angle-112,25)
    const knee={x:p.x-.44*unit*sin(thigh),y:p.y+.44*unit*cos(thigh)}
    const ankle={x:edge.x+.085*unit,y:edge.y+.10*unit}
    const shin=unwrap(pitch(knee,ankle)-180,thigh+100)
    if(norm(knee,ankle)>.4*L&&distance(shin,thigh+100)<50)flight.push([k,shin,2])
  }
  shins[near].push(...flight)
  const built=[]
  const upperLength=bones[8].head[0]-bones[7].head[0]
  const lowerLength=bones[9].head[0]-bones[8].head[0]
  for(let k=a;k<=b;k++){
    const p=body[k],{angle,tuck,curl}=p
    const world=bones.map(()=>new Quaternion())
    world[1]=turn(angle-curl)
    world[2]=turn(angle-curl*.12)
    world[3]=turn(angle+curl*.8)
    world[4]=turn(angle+(curl*.8+tuck)*.5)
    world[5]=turn(angle+tuck)
    const root=[d*(p.x-x0)/unit,0,0],hip=[0,-bones[1].head[1],0]
    const pose=()=>({root,hip,score:clip.frames[k].score,
      rot:world.map((q,i)=>(i?world[bones[i].parent].clone().invert().multiply(q):q).normalize().toArray())})
    const split=ramp(angle,115,180)*(1-ramp(angle,215,265))
    const entry=1-ramp(angle,95,140)
    const exit=ramp(angle,265,350)
    for(let i=0;i<2;i++){
      const j=7+i*8
      world[j-1]=world[3].clone()
      const lead=i===near
      const flex=clamp(102-.25*(tuck-40)-split*(lead?24:3)+entry*12+exit*8,70,126)
      const estimate=angle-curl-flex
      const knee=lerp(clamp(fit(legs[i],k,smooth*1.3,estimate,24),estimate-16,estimate+16),estimate,.7*Math.max(entry,exit))
      const rest=knee+clamp(100+split*(lead?0:-25),65,130)
      const measured=fit(shins[i],k,smooth*1.28,rest,24)
      // In a deep crouch the ankles support the hips. A truncated image
      // often puts them near the wrists, straightening the knee backwards.
      const recovery=ramp(angle,300,360)
      let shin=lerp(measured,360,recovery)
      const push=ramp(angle,85,157)
      const foot=lerp(lerp(16,clamp(fit(toes[i],k,smooth,shin,23),shin-18,shin+18),push),350,recovery)
      if(angle<160){
        const target=(anchor.y-p.y)/unit-.045
        const tip=.035+.05*cos(foot)+.225*sin(foot)
        const support=Math.acos(clamp((target-.44*cos(knee)-tip)/.435,-1,1))/rad
        shin=Math.max(shin,support)
      }
      shin=clamp(shin,knee+55,knee+143)
      world[j+3]=turn(knee)
      world[j+4]=turn(shin)
      world[j+5]=world[j+6]=turn(foot)
    }
    const spine=fk(pose())
    const shoulder=spine.h[7].clone().sub(spine.h[1])
    const floor=height(spine)
    const observed=(anchor.y-p.y)/unit+.04
    // As weight passes over the shoulders, the support height comes
    // from the crown and upper back. Avoid pushing the body up on fingertips.
    const back=Math.max(.13-spine.h[3].y,.09-spine.h[5].y,.047-spine.t[5].y)
    const transfer=ramp(angle,115,150)
    const h=clamp(lerp(Math.max(floor,observed),back,transfer),.1,1.1)
    const dx=(anchor.x-p.x)/unit-d*shoulder.x
    const dy=Math.max(.03,h+shoulder.y-.04)
    const aim=unwrap(Math.atan2(dx,-dy)/rad,angle+70)
    const elbow=Math.acos(clamp((dx*dx+dy*dy-upperLength**2-lowerLength**2)/(2*upperLength*lowerLength),-.85,.96))/rad
    const release=ramp(k,off-.095*scale,off+.225*scale)
    const free=lerp(angle+curl*.8+65,fit(reach,k,smooth,angle+75,25),ramp(angle,280,345))
    const bend=lerp(elbow,clamp(22+(.5-ramp(angle,300,360))*14,8,40),release)
    const dir=lerp(aim,free,release)
    const upper=dir+Math.atan2(lowerLength*sin(bend),upperLength+lowerLength*cos(bend))/rad
    const lower=upper-bend
    const wrist=lerp(90,lower,ramp(k,off+.01*scale,off+.21*scale))
    for(const [j,s] of [[7,1],[15,-1]]){
      const arm=(theta,twist)=>turn(theta-180).multiply(spin(Z,-s*90)).multiply(spin(X,-s*twist))
      const twist=lerp(58,18,release)
      world[j]=arm(upper,0)
      world[j+1]=arm(lower,twist*.72)
      world[j+2]=arm(wrist,twist)
    }
    const f=pose(),points=fk(f)
    f.hip[1]+=height(points)
    built[k]=f
  }
  return built
}
