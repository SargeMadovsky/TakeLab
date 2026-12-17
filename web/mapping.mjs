import {bones} from './rig.mjs'

const required = new Set(['Hips','Spine','Head', ...['Left','Right'].flatMap(side =>
  ['UpperArm','LowerArm','Hand','UpperLeg','LowerLeg','Foot'].map(part => side+part))])

const aliases = {
  Root: ['root','rootmotion','master'],
  Hips: ['hips','pelvis','hip'],
  Spine: ['spine','spine01','spine1','abdomen','lowerback'],
  Chest: ['chest','upperchest','spine03','spine3','spine2','spine02','spine1','spine001','thorax'],
  Neck: ['neck','neck01','neck1'],
  Head: ['head','head01'],
  Shoulder: ['shoulder','clavicle','collar'],
  UpperArm: ['upperarm','arm','uparm','humerus'],
  LowerArm: ['lowerarm','forearm','elbow'],
  Hand: ['hand','wrist'],
  UpperLeg: ['upperleg','upleg','thigh','femur'],
  LowerLeg: ['lowerleg','leg','calf','shin','knee'],
  Foot: ['foot','ankle'],
  Toes: ['toes','toebase','toe','ball','toe01']
}

function normalize(name) {
  return name.split(/[|:/\\]/).pop().toLowerCase().replace(/[^a-z0-9]/g,'')
    .replace(/^(?:(?:mixamorig|bip|biped|armature|skeleton|rig(?!ht)|def|jnt|bone|ccbase)\d*)+/, '')
}
function candidates(name) {
  const side = name.match(/^(Left|Right)/)?.[0]
  if (!side) return aliases[name]
  const s = side.toLowerCase()
  return aliases[name.slice(side.length)].flatMap(n => [s+n,n+s,s[0]+n,n+s[0]])
}
const patterns = bones.map(b => candidates(b.name))

function ancestor(a,b) {
  for (let p=b.parent; p; p=p.parent) if (p===a) return true
  return false
}
function above(i,j) {
  for (let p=bones[j].parent; p>=0; p=bones[p].parent) if (p===i) return true
  return false
}
// Compare both ancestry and independence of sibling branches, skipping helper nodes.
function compatible(i,a,j,b) {
  return a!==b && above(i,j)===ancestor(a,b) && above(j,i)===ancestor(b,a)
}
export function autoMap(joints) {
  const keys = joints.map(j => normalize(j.name))
  const ids = bones.map(()=>null), ambiguous = new Set()
  const selected = new Map()
  for (const [i,pattern] of patterns.entries()) {
    const matches = []
    joints.forEach((j,k) => {
      const score = pattern.indexOf(keys[k])
      if (score>=0) matches.push({j,score})
    })
    const valid = matches.filter(({j}) => [...selected].every(([k,n])=>compatible(i,j.node,k,n)))
    valid.sort((a,b)=>a.score-b.score)
    if (valid.length && valid[0].score!==valid[1]?.score) {
      const j=valid[0].j
      ids[i]=j.id
      selected.set(i,j.node)
    } else if (matches.length) ambiguous.add(i)
  }
  // Use descendants to resolve duplicate names, e.g. an extra arm in a prop rig.
  for (const i of ambiguous) {
    const choices = joints.filter((j,k)=>patterns[i].includes(keys[k]) &&
      [...selected].every(([n,node])=>compatible(i,j.node,n,node)))
    if (choices.length===1) {
      ids[i]=choices[0].id
      selected.set(i,choices[0].node)
      ambiguous.delete(i)
    }
  }
  return {ids,ambiguous}
}

export function inspectMap(joints,{ids,ambiguous=new Set()}) {
  const lookup = new Map(joints.map(j=>[j.id,j]))
  if (!Array.isArray(ids) || ids.length!==bones.length || ids.some(id=>id!==null&&!lookup.has(id)))
    throw Error('Некорректные индексы костей в профиле')
  const mapped = ids.map(id=>lookup.get(id))
  const states = mapped.map((j,i)=> j ? 'ok' : ambiguous.has(i) ? 'ambiguous' :
    required.has(bones[i].name) ? 'missing' : 'optional')
  mapped.forEach((j,i)=>{
    if (!j) return
    for (let k=0;k<i;k++) if (mapped[k]&&!compatible(i,j.node,k,mapped[k].node))
      states[i]=states[k]='conflict'
  })
  const ready=states.every((s,i)=>s==='ok' || (s!=='conflict' && !required.has(bones[i].name)))
  return {mapped,states,ready}
}

export function profile(model,map) {
  return {version:1,signature:model.signature,bones:Object.fromEntries(bones.map((b,i)=>[b.name,map.ids[i]])),
    ambiguous:[...map.ambiguous]}
}
export function restoreProfile(model,data) {
  if (data?.version!==1 || data.signature!==model.signature)
    throw Error('Профиль другого скелета. Сопоставление не изменено.')
  const ids=bones.map(b=>data.bones?.[b.name])
  const pending=data.ambiguous??[]
  if (!Array.isArray(pending) || pending.some(i=>!Number.isInteger(i)||ids[i]!==null))
    throw Error('Некорректные неопределённые кости в профиле')
  const map={ids,ambiguous:new Set(pending)}
  inspectMap(model.joints,map)
  return map
}
