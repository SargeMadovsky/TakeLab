// Pyramid and block matching adapted from OpenSprite src/flow.ts.
// Copyright (c) 2026 Selim.py, MIT (licenses/opensprite.txt).
import {fk} from './rig.mjs'

// Reuse the existing luminance buffer. Track in pixels, not normalized XY.
export function pyramid(values,w,h) {
  const levels = [{ w,h,values }]
  while (levels.length < 4) {
    const prev = levels.at(-1),
      w = prev.w >> 1,
      h = prev.h >> 1
    if (w < 23 || h < 23) break
    const v = new Uint8Array(w * h),
      p = prev.values
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const k = 2 * x + 2 * y * prev.w
        v[y * w + x] = (p[k] + p[k + 1] + p[k + prev.w] + p[k + prev.w + 1]) / 4
      }
    levels.push({ w, h, values: v })
  }
  return levels
}
function match(a,b,x0,y0) {
  let dx=0,dy=0,score=0
  for(let l=a.length-1;l>=0;l--){
    const stride=1<<l,{w,h,values:u}=a[l],v=b[l].values
    const radius=l===0?5:4
    const x=Math.round(x0/stride),y=Math.round(y0/stride)
    if(x<radius||y<radius||x+radius>=w||y+radius>=h)continue
    const ox = Math.round(dx / stride),
      oy = Math.round(dy / stride)
    const span = l === a.length - 1 ? 5 : 2
    let best = Infinity,
      bx = ox,
      by = oy,
      low = 255,
      high = 0
    for (let j = -radius; j <= radius; j++)
      for (let i = -radius; i <= radius; i++) {
        const val = u[(y + j) * w + x + i]
        low = Math.min(low, val)
        high = Math.max(high, val)
      }
    if (high-low<15) continue
    for (let ry = oy - span; ry <= oy + span; ry++)
      for (let rx = ox - span; rx <= ox + span; rx++) {
        if (x + rx < radius || x + rx >= w - radius || y + ry < radius || y + ry >= h - radius) continue
        const delta = ry * w + rx
        let cost = 2 * ((rx - ox) ** 2 + (ry - oy) ** 2)
        for (let j = -radius; j <= radius && cost < best; j++) {
          const row = (y + j) * w + x
          for (let k = row - radius; k <= row + radius; k++) cost += Math.abs(u[k] - v[k + delta])
        }
        if (cost < best) {
          best = cost
          bx = rx
          by = ry
        }
      }
    if (!Number.isFinite(best)) continue
    dx = bx * stride
    dy = by * stride
    if(l===0)score=1-best/((2*radius+1)**2*48)
  }
  return {dx,dy,score}
}

// Suppress ambiguous matches at occlusions and edges. Start the reverse
// search independently so the first match cannot bias the consistency test.
export function track(a,b,x,y) {
  const m=match(a,b,x,y)
  if(m.score<.58)return null
  const next={x:x+m.dx,y:y+m.dy}
  const back=match(b,a,next.x,next.y)
  if(back.score<.58||Math.hypot(m.dx+back.dx,m.dy+back.dy)>1.5)return null
  return {...next,score:Math.min(m.score,back.score)}
}

const distance=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y)
const angle=(a,b)=>2*Math.acos(Math.min(1,Math.abs(a.reduce((s,x,i)=>s+x*b[i],0))))

// A tracker may lock onto a stationary patch of background. Only use it
// locally and restart at the detector on every frame. No inference of Z.
export async function estimateFlow(clip,planes,w,h,progress=()=>{}){
  const {samples,frames,fps,analysis}=clip
  const spans=[],turns=[]
  const valid=k=>frames[k]?.score>0&&samples[k]&&(!analysis||k<analysis.a||k>analysis.b)
  const point=(k,j)=>{
    const [x,y,,v]=samples[k].image[j]
    return {x:x*w,y:y*h,v}
  }
  const cache=new Map()
  function level(k){
    if(!cache.has(k))cache.set(k,pyramid(planes[k],w,h))
    return cache.get(k)
  }
  function predict(k,i,j){
    const p=point(k,j)
    return track(level(k),level(i),p.x,p.y)
  }
  const breaks=[[],[]]
  const limit=Math.ceil(.18*fps)
  for(let k=1;k<frames.length;k++){
    if(k%16===0){
      progress(k,frames.length,'flow')
      await new Promise(r=>setTimeout(r,0))
    }
    cache.delete(k-2)
    if(!valid(k)||!valid(k-1)){
      breaks[0]=[];breaks[1]=[]
      continue
    }
    for(let side=0;side<2;side++){
      const arm=7+side*8,elbow=13+side,wrist=15+side
      const size=distance(point(k,11+side),point(k,23+side))
      if(size<18)continue
      // Detect a brief arm reversal only if BOTH boundaries disagree with
      // the image motion. A single abrupt reach is not a tracking error.
      const step=(a,b)=>angle(frames[a].rot[arm],frames[b].rot[arm])
      const swing=step(k-1,k)
      // A transition can be spread across multiple samples at high rates.
      // Keep the large reversal test below independent of sampling rate.
      if(swing>Math.min(.65,19.5/fps)){
        let residual=0
        for(const j of [elbow,wrist]){
          for(const [a,b] of [[k-1,k],[k,k-1]]){
            const p=predict(a,b,j)
            if(p)residual=Math.max(residual,distance(p,point(b,j))/size)
          }
        }
        if(residual>.18){
          const list=breaks[side]
          let repaired=false
          for(const prev of list){
            const a=prev.k-1
            if(k-a>limit||Math.max(swing,prev.swing)<1.45||Math.max(residual,prev.residual)<.4)continue
            if(step(a,k)>1.55||angle(frames[a].rot[arm+1],frames[k].rot[arm+1])>1.55)continue
            if(Math.min(point(a,elbow).v,point(k,elbow).v)<.65)continue
            if(step(a,k-1)<1.5&&step(a+1,k)<1.5)continue
            spans.push({a,b:k,bone:arm})
            repaired=true
            list.length=0
            break
          }
          if(!repaired)list.push({k,swing,residual})
          while(list.length&&list[0].k<k-limit)list.shift()
        }
      }
      if(!valid(k+1))continue
      // For uncertain endpoints require agreement from opposite directions.
      // Store a small, bounded change of projected direction, never a new
      // visibility score. Ignore foreshortened segments and large conflicts.
      for(const [j,bone] of [[elbow,arm],[wrist,arm+1],[25+side,arm+3],[27+side,arm+4]]){
        const p=point(k,j),parent=point(k,j-2)
        if(p.v<.35||p.v>=.85||parent.v<.55||distance(parent,p)<.3*size||
           Math.min(point(k-1,j).v,point(k+1,j).v)<.5)continue
        const l=predict(k-1,k,j),r=l&&predict(k+1,k,j)
        if(!r||distance(l,r)>.12*size)continue
        const mid={x:(l.x+r.x)/2,y:(l.y+r.y)/2}
        const error=distance(p,mid)
        if(error<1||error>.25*size)continue
        const x=p.x-parent.x,y=p.y-parent.y,u=mid.x-parent.x,v=mid.y-parent.y
        const delta=Math.atan2(y*u-x*v,x*u+y*v)
        if(Math.abs(delta)>.4||Math.abs(delta)<.015)continue
        // Do not compete with the contact solver near the floor. Changing
        // even one planted ankle can move the pelvis and the opposite leg.
        if(j>=25&&fk(frames[k]).h[arm+5].y<=.26)continue
        turns.push({k,bone,delta:delta*.65*Math.min(l.score,r.score)})
      }
    }
  }
  return {version:1,spans,turns:turns.filter(t=>!spans.some(s=>t.k>=s.a&&t.k<=s.b&&
    (t.bone===s.bone||t.bone===s.bone+1)))}
}
