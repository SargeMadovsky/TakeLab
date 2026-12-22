import {bones} from './rig.mjs'
import {loadCharacter} from './character.mjs'
import {autoMap,inspectMap,profile,restoreProfile} from './mapping.mjs'
import {createRetarget} from './retarget.mjs'
import {exportGLB} from './export.mjs'

const $=id=>document.getElementById(id)
const messages={ok:'Найдена',ambiguous:'Неоднозначно',conflict:'Конфликт',missing:'Нужно назначить',optional:'Необязательная'}

export function characterUI(stage,{status,save,pause,motion}) {
  let model,map,solver,pending,exporting=false,loadId=0
  const mode=$('mode'),dialog=$('mapDialog')
  function show(value) {
    mode.value=value
    stage.setMode(value)
    $('note').textContent=!model||value==='character'&&solver?'':value==='character'?'Нет привязки':mode.selectedOptions[0].text
  }
  mode.onchange=()=>show(mode.value)
  $('projection').onchange=e=>stage.projection(e.target.value)
  $('grid').onchange=e=>stage.grid(e.target.checked)
  $('background').oninput=e=>$('stage').style.background=e.target.value
  $('fit').onclick=()=>stage.fit(true)
  for(const id of ['surface','alignLimbs','lockFeet','calibrateArms'])$(id).onchange=()=>{pause();refresh()}
  $('mapping').onclick=()=>{pause();dialog.showModal()}
  $('closeMap').onclick=()=>dialog.close()
  $('autoMap').onclick=()=>{map=autoMap(model.joints);refresh()}
  $('clearMap').onclick=()=>{map={ids:bones.map(()=>null),ambiguous:new Set()};refresh()}
  $('saveMap').onclick=()=>save(new Blob([JSON.stringify(profile(model,map),null,2)]),'.mapping.json')
  $('openMap').onclick=()=>$('profileFile').click()
  $('profileFile').onchange=async e=>{
    const file=e.target.files[0]
    if (!file) return
    e.target.value=''
    try {
      if (file.size>100000) throw Error('Слишком большой профиль')
      map=restoreProfile(model,JSON.parse(await file.text()))
      refresh()
    } catch(error) {
      $('mapStatus').className='error'
      $('mapStatus').textContent=error.message
    }
  }

  function buildRows() {
    const rows=$('mapRows')
    rows.replaceChildren()
    if (!model?.skinned) return
    const choices=document.createElement('select')
    choices.add(new Option('— Не назначена —',''))
    for (const j of model.joints) choices.add(new Option(j.name+'  ·  '+j.id,j.id))
    bones.forEach(({name},i)=>{
      const row=document.createElement('label'),select=choices.cloneNode(true)
      select.setAttribute('aria-label',name)
      select.onchange=()=>{
        map.ids[i]=select.value===''?null:Number(select.value)
        map.ambiguous.delete(i)
        refresh()
      }
      row.append(name,select,document.createElement('span'))
      rows.append(row)
    })
  }

  function refresh(preferred) {
    let message='Только просмотр. Для переноса движения нужен риг и меш с привязкой к костям.'
    solver=null
    if (model?.skinned) {
      const {states,ready,mapped}=inspectMap(model.joints,map)
      const count=states.filter(s=>s==='ok').length
      Array.from($('mapRows').children).forEach((row,i)=>{
        row.dataset.state=states[i]
        row.querySelector('select').value=map.ids[i]??''
        row.querySelector('span').textContent=messages[states[i]]
      })
      message=count+' из '+bones.length+' костей. '
      if (ready) {
        try {
          solver=createRetarget(mapped,{contactModel:$('surface').checked?model:null,align:$('alignLimbs').checked,lockFeet:$('lockFeet').checked,calibrateArms:$('calibrateArms').checked})
          message+='Масштаб движения ×'+Number(solver.scale.toPrecision(4))+'.'
          if (solver.calibrated) message+=' Руки приведены к T-позе.'
          else if (!solver.tPose) message+=' Руки вне T-позы, возможна ошибка углов. '+
            ($('calibrateArms').checked?'Калибровка не подходит, исправьте исходную позу в 3D-редакторе.':'Включите «Калибровать A-позу».')
          if (states.includes('ambiguous')) message+=' Проверьте неоднозначные кости.'
        } catch(error) {message+=error.message}
      } else message+=states.includes('conflict')?'Исправьте конфликты.':'Назначьте обязательные кости.'
      $('mapStatus').textContent=message
      $('mapStatus').className=solver?'':'error'
    }
    $('stats').textContent=model?'Костей '+model.joints.length+'  ·  Мешей '+model.meshes+'  ·  С привязкой '+model.skinned:
      pending?'Выберите GLB из проекта. Профиль проверится при загрузке.':'GLB со встроенными текстурами и скелетом в T-позе или A-позе.'
    $('modelName').textContent=model?.name??pending?.name??'Выбрать GLB'
    $('mapping').querySelector('span').textContent='Кости'+(model?.skinned?'  '+inspectMap(model.joints,map).states.filter(s=>s==='ok').length+'/22':'')
    $('diagnosis').textContent=message
    $('diagnosis').className='msg '+(!solver?'error':solver.tPose||solver.calibrated?'good':'warn')
    $('retarget').hidden=!model
    $('mapping').disabled=!model?.skinned
    $('alignLimbs').disabled=$('lockFeet').disabled=$('surface').disabled=!model?.skinned
    $('armsRow').hidden=!solver||solver.tPose
    $('contactHint').hidden=!$('surface').checked
    $('unload').disabled=!model&&!pending
    for (const option of mode.options) {
      const v=option.value
      option.disabled=({dummy:false,bones:!!model&&!model.skinned,character:!model,overlay:!model?.skinned,
        rest:!model,compare:!solver})[v]
    }
    lockExport()
    stage.attach(model,solver)
    const next=preferred||mode.value
    show(mode.querySelector('[value="'+next+'"]').disabled?(model?'character':'dummy'):next)
  }
  let autoContact=false
  function install(next,stored) {
    const old=model
    model=next
    pending=null
    map=model?autoMap(model.joints):null
    $('surface').checked=!!model?.skinned&&autoContact
    $('alignLimbs').checked=$('lockFeet').checked=$('calibrateArms').checked=true
    let message=model?'Модель загружена':'Стандартный манекен'
    if (model && stored?.profile) {
      try {
        map=restoreProfile(model,stored.profile)
        $('surface').checked=stored.surface===true
        $('alignLimbs').checked=stored.alignLimbs!==false
        $('lockFeet').checked=stored.lockFeet===true
        $('calibrateArms').checked=stored.calibrateArms===true
        message='Профиль проекта восстановлен'
      } catch {
        message='Профиль проекта несовместим. Выполнено новое автоматическое сопоставление.'
      }
    }
    buildRows()
    refresh(model?'character':'dummy')
    if (old && old!==model) old.dispose()
    if(!next?.builtin||stored)status(message)
  }
  $('unload').onclick=()=>{loadId++;install(null)}
  async function builtin(stored){
    const id=++loadId
    try{
      const response=await fetch('Ren.glb')
      if(!response.ok)throw Error('Демонстрационная модель не найдена')
      const next=await loadCharacter(await response.arrayBuffer(),'Ren.glb')
      if(id!==loadId)return next.dispose()
      next.builtin=true
      install(next,stored)
    }catch(error){if(id===loadId)status(error.message,true)}
  }
  $('builtin').onclick=()=>builtin()
  $('chooseModel').onclick=()=>$('modelFile').click()
  $('modelFile').onchange=async e=>{
    const file=e.target.files[0]
    if (!file) return
    e.target.value=''
    pause()
    const id=++loadId
    $('chooseModel').disabled=true
    status('Чтение GLB…')
    try {
      const next=await loadCharacter(await file.arrayBuffer(),file.name)
      if (id!==loadId) return next.dispose()
      install(next,pending)
    } catch(error) {
      status('Ошибка GLB. '+error.message,true)
    } finally {$('chooseModel').disabled=false}
  }

  function lockExport() {
    for (const id of ['exportRig','exportModel','exportFbx','exportFbxRig']) $(id).disabled=!solver||exporting
  }

  async function bake(withMesh,fbx=false) {
    if (!solver||exporting) return
    pause()
    const data=motion()
    exporting=true
    lockExport()
    status('Запись ключей GLB…')
    try {
      // Blender builds the bones from the skin, so it always gets the whole model.
      let blob=await exportGLB(model,solver,data.frames,data.fps,data.name,withMesh||fbx)
      if (fbx) {
        status('Blender записывает FBX персонажа…')
        const r=await fetch(withMesh?'/fbx':'/fbx-rig',{method:'POST',headers:{'X-TakeLab':'1'},body:blob})
        if (r.status===409) throw Error('Blender занят другим экспортом. Повторите после его завершения.')
        if (!r.ok) throw Error('Blender не завершил экспорт. Проверьте окно запуска. HTTP '+r.status)
        blob=await r.blob()
      }
      save(blob,(withMesh?'_character':'_rig')+(fbx?'.fbx':'.glb'),data.name)
      status((withMesh?'Персонаж':'Иерархия без меша')+' · '+data.frames.length+' кадров · '+data.fps+' fps')
    } catch(error) {status(error.message,true)}
    finally {
      exporting=false
      lockExport()
    }
  }
  $('exportRig').onclick=()=>bake(false)
  $('exportModel').onclick=()=>bake(true)
  $('exportFbxRig').onclick=()=>bake(false,true)
  $('exportFbx').onclick=()=>bake(true,true)
  return {
    builtin,
    project() {
      return model?{version:1,name:model.name,builtin:model.builtin,surface:$('surface').checked,alignLimbs:$('alignLimbs').checked,lockFeet:$('lockFeet').checked,calibrateArms:$('calibrateArms').checked,profile:model.skinned?profile(model,map):undefined}:pending
    },
    capture(contact) {
      if(contact||autoContact){
        $('surface').checked=contact
        if(model)refresh()
      }
      autoContact=contact
      if(mode.value==='rest'||(!solver&&model&&mode.value!=='dummy'))show(solver?'character':'dummy')
    },
    restore(stored,contact=false) {
      loadId++
      pending=stored?.version===1?stored:null
      if (!pending) {
        this.capture(contact)
        if(!model)refresh('dummy')
        return
      }
      autoContact=contact
      if(pending.builtin===true&&!model?.builtin)return builtin(pending)
      if (model && (model.signature===pending.profile?.signature || (!pending.profile&&model.name===pending.name))) {
        install(model,pending)
      } else {
        const old=model
        model=null
        buildRows()
        refresh('dummy')
        old?.dispose()
        status('Проект открыт. Загрузите исходную модель '+pending.name)
      }
    }
  }
}
