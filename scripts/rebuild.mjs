import {review} from '../web/qa.mjs'
// Project -> baked motion and diagnostics. Node 22.12+; no npm install.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {bones,edit,solve} from '../web/rig.mjs'
import {applyRecovery,checkRecovery} from '../web/recovery.mjs'
import {checkAssistant} from '../web/assistant.mjs'
const [src,dir,flag]=process.argv.slice(2)
if(!dir||flag&&flag!=='--resolve')throw Error('node scripts/rebuild.mjs clip.take.json NEW_DIRECTORY [--resolve]')
let c=JSON.parse(readFileSync(src,'utf8'))
const s=c.state
if(c.version!==1||!s||!Number.isInteger(s.a)||!Number.isInteger(s.b)||s.a<0||s.b<=s.a||s.b>=c.frames.length||c.frames.length>3601||!Number.isInteger(s.smooth)||s.smooth<0||s.smooth>6||s.fixes.length>200)throw Error('Invalid .take.json')
checkAssistant(c.assistant,c.frames.length,c.fps)
if(s.assisted&&!c.assistant)throw Error('Missing assistant layer')
if(flag==='--resolve'){
 if(!c.samples||c.samples.length!==c.frames.length)throw Error('No original video landmarks')
 const {recovery,assistant}=c
 c=solve(c.samples,c.aspect,c.fps,c.name,c.solver??1,c.evidence,c.flow,c.engine)
 if(recovery!==undefined)c=applyRecovery(c,recovery)
 if(assistant)c.assistant=assistant
}else if(c.recovery!==undefined)checkRecovery(c,c.recovery)
const frames=edit(c,s).slice(s.a,s.b+1)
const motion={version:1,name:c.name,source:c.source,fps:c.fps,bones,frames}
const report=review(frames,s,c.fps,c.rejected,c.recovery)
mkdirSync(dir)
writeFileSync(join(dir,'Motion.json'),JSON.stringify(motion))
writeFileSync(join(dir,'QA.json'),JSON.stringify(report,null,2))
console.log('Frames:',frames.length,'Missed:',report.noDetection.length,'Rotation spikes:',report.rotationStepsOver45deg.length)
