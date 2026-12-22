"""Run against the random loopback URL printed by Start-Windows.cmd."""
from pathlib import Path
import argparse
import json
import math
import zipfile
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
EX = ROOT / 'examples'
parser = argparse.ArgumentParser()
parser.add_argument('url')
parser.add_argument('out', type=Path)
parser.add_argument('--browser', choices=['chromium', 'firefox'], default='chromium')
parser.add_argument('--two-t3', type=Path, default=ROOT/'tests'/'2t3', help='Каталог тестовой пары test.glb и test_report.json')
parser.add_argument('--video', type=Path, help='Optional local video instead of the recorded demo')
args = parser.parse_args()
out = args.out.resolve()
out.mkdir(parents=True, exist_ok=False)
errors = []

def reveal(selector):
    """Open the visible control's panel using the same buttons as the editor."""
    if page.is_visible(selector):
        return
    panel=page.locator(selector).evaluate("e=>e.closest('.pop, [data-pane]>article')?.id")
    opener={'camera1':'[data-open=camera1]', 'exportMenu':'#exports', 'trim':'#selection'}.get(panel,'[data-open="'+str(panel)+'"]')
    page.click(opener)
    page.wait_for_selector(selector)

def download(button, name):
    reveal('#'+button)
    with page.expect_download(timeout=90000) as dl:
        page.click('#'+button)
    path=out/name
    dl.value.save_as(path)
    return path

def model(kind):
    page.set_input_files('#modelFile', EX/'characters'/(kind+'.glb'))
    page.wait_for_function("!document.querySelector('#chooseModel').disabled")
    assert page.inner_text('#modelName')==kind+'.glb', page.inner_text('#status')

def scrub(i):
    page.eval_on_selector('#scrub',"(s,i)=>{s.value=i;s.dispatchEvent(new Event('input'))}",i)

def shot(name):
    page.screenshot(path=out/(name+'.png'))

def open_take(path):
    page.set_input_files('#proj',path)
    page.wait_for_function("document.querySelector('#source').textContent.startsWith('Проект открыт')")

with sync_playwright() as p:
    flags=['--enable-unsafe-swiftshader','--log-file='+str(out/'chromium.log')]
    browser=getattr(p,args.browser).launch(args=flags if args.browser=='chromium' else [])
    page=browser.new_page(viewport=dict(width=1920,height=1080))
    page.set_default_timeout(10000)
    page.on('pageerror',lambda e:errors.append(str(e)))
    def check_url(route):
        url=route.request.url
        if url.startswith((args.url.rstrip('/')+'/', 'blob:', 'data:')):
            route.continue_()
        else:
            errors.append(url)
            route.abort()
    page.route('**/*',check_url)
    page.goto(args.url)
    page.wait_for_selector('#stage canvas')
    assert '30 fps' in page.inner_text('#range')
    open_take(EX/'Jab_01.take.json')
    assert not page.is_checked('#autoPlant') and not page.is_checked('#adaptive')
    reveal('#autoPlant')
    page.check('#autoPlant')
    page.check('#adaptive')
    auto=json.loads(download('qa','auto.json').read_text())['autoPlantDriftCm']
    assert len(auto)==2 and all(p['max']<.1 for p in auto),auto
    reveal('#stationary')
    page.check('#stationary')
    assert page.is_disabled('#autoPlant')
    reveal('#stationary')
    page.uncheck('#stationary')
    reveal('#autoPlant')
    page.uncheck('#autoPlant')
    page.uncheck('#adaptive')
    flat=json.loads(download('motion','flat.json').read_text())
    reveal('#tilt')
    assert page.is_disabled('#tiltBody')
    page.fill('#tilt','4.5')
    assert page.inner_text('#tiltVal')=='4.5°'
    page.check('#tiltBody')
    tilted=json.loads(download('save','tilt.take.json').read_text())
    assert tilted['state']['tilt']==4.5 and tilted['state']['tiltBody'] is True
    assert tilted['frames']==json.loads((EX/'Jab_01.take.json').read_text(encoding='utf8'))['frames']
    leaned=json.loads(download('motion','tilt.json').read_text())
    assert leaned['frames']!=flat['frames']
    open_take(out/'tilt.take.json')
    assert page.input_value('#tilt')=='4.5' and page.is_checked('#tiltBody')
    assert json.loads(download('motion','tilt-again.json').read_text())==leaned
    open_take(EX/'Jab_01.take.json')
    assert page.input_value('#tilt')=='0' and not page.is_checked('#tiltBody')
    assert json.loads(download('motion','flat-again.json').read_text())==flat
    print('Floor tilt, saved project and reset OK',flush=True)
    bent=json.loads((EX/'Jab_01.take.json').read_text(encoding='utf8'))
    for f in bent['frames'][30:60]:
        f['rot'][10]=[math.sin(math.radians(6)),0,0,math.cos(math.radians(6))]
        f['rot'][11]=[-math.sin(math.radians(12)),0,0,math.cos(math.radians(12))]
    (out/'bent.take.json').write_text(json.dumps(bent))
    open_take(out/'bent.take.json')
    assert not page.is_checked('#limitKnees')
    wrong=json.loads(download('motion','knees-off.json').read_text())
    reveal('#limitKnees')
    page.check('#limitKnees')
    knees=json.loads(download('motion','knees-on.json').read_text())
    assert knees['frames'][45]!=wrong['frames'][45] and knees['frames'][10]==wrong['frames'][10]
    saved=json.loads(download('save','knees.take.json').read_text())
    assert saved['state']['limitKnees'] is True and saved['frames']==bent['frames']
    open_take(out/'knees.take.json')
    assert page.is_checked('#limitKnees')
    assert json.loads(download('motion','knees-again.json').read_text())==knees
    open_take(EX/'Jab_01.take.json')
    assert not page.is_checked('#limitKnees')
    print('Knee limit, saved project and reset OK',flush=True)
    twisted=json.loads((EX/'Jab_01.take.json').read_text(encoding='utf8'))
    for f in twisted['frames'][30:60]:
        f['rot'][12]=[0,1,0,0]
    (out/'twisted.take.json').write_text(json.dumps(twisted))
    open_take(out/'twisted.take.json')
    assert not page.is_checked('#limitJoints')
    wrong=json.loads(download('motion','joints-off.json').read_text())
    assert 'beyondJointLimits' not in json.loads(download('qa','joints-off-qa.json').read_text())
    reveal('#limitJoints')
    page.check('#limitJoints')
    assert page.is_disabled('#limitKnees')
    held=json.loads(download('motion','joints-on.json').read_text())
    assert held['frames'][45]!=wrong['frames'][45] and held['frames'][10]==wrong['frames'][10]
    assert json.loads(download('qa','joints-on-qa.json').read_text())['beyondJointLimits']==[]
    saved=json.loads(download('save','joints.take.json').read_text())
    assert saved['state']['limitJoints'] is True and saved['frames']==twisted['frames']
    open_take(out/'joints.take.json')
    assert page.is_checked('#limitJoints')
    assert json.loads(download('motion','joints-again.json').read_text())==held
    open_take(EX/'Jab_01.take.json')
    assert not page.is_checked('#limitJoints') and page.is_enabled('#limitKnees')
    print('Joint limits, report, saved project and reset OK',flush=True)
    page.click('#next')
    assert '0001' in page.inner_text('#time')
    page.click('[data-open=settings1]')
    scrub(42)
    model('long')
    assert page.is_enabled('#exportModel')
    page.set_input_files('#modelFile',dict(name='ошибка.glb',mimeType='model/gltf-binary',buffer=b'invalid'))
    page.wait_for_function("document.querySelector('#status').textContent.includes('Ошибка GLB')")
    assert page.inner_text('#modelName')=='long.glb' and page.is_enabled('#exportModel')
    reveal('#mode')
    page.select_option('#mode','compare')
    shot('comparison')
    page.click('#mapping')
    assert page.locator('#mapRows select').count()==22
    assert page.locator('[data-state=optional]').count()==1
    shot('profile')
    profile=download('saveMap','long.mapping.json')
    page.select_option('[aria-label=LeftHand]',page.input_value('[aria-label=RightHand]'))
    assert page.is_disabled('#exportModel')
    assert page.locator('[data-state=conflict]').count()>=2
    page.click('#clearMap')
    assert page.locator('[data-state=missing]').count()==15
    page.set_input_files('#profileFile',profile)
    page.wait_for_function("!document.querySelector('#exportModel').disabled")
    page.select_option('[aria-label=LeftToes]','')
    page.click('#closeMap')
    reveal('#lockFeet')
    assert page.is_checked('#lockFeet')
    project=download('save','long.take.json')
    saved=json.loads(project.read_text())
    assert saved['character']['profile']['bones']['LeftToes'] is None and saved['character']['lockFeet'] is True
    del saved['character']['lockFeet']
    (out/'old.take.json').write_text(json.dumps(saved))
    reveal('#unload')
    page.click('#unload')
    assert page.input_value('#mode')=='dummy'
    page.set_input_files('#proj',project)
    page.wait_for_function("document.querySelector('#modelName').textContent==='long.glb'")
    model('long')
    assert not page.input_value('[aria-label=LeftToes]')
    assert page.is_checked('#lockFeet')
    open_take(out/'old.take.json')
    page.wait_for_function("!document.querySelector('#lockFeet').checked")
    assert not page.input_value('[aria-label=LeftToes]') and page.is_enabled('#exportModel')
    assert page.is_hidden('#calibrateArms')
    model('apose')
    reveal('#calibrateArms')
    assert page.is_checked('#calibrateArms') and 'приведены к T-позе' in page.inner_text('#diagnosis')
    shot('apose')
    apose=json.loads(download('save','apose.take.json').read_text())
    assert apose['character']['calibrateArms'] is True
    del apose['character']['calibrateArms']
    (out/'old-apose.take.json').write_text(json.dumps(apose))
    open_take(out/'old-apose.take.json')
    page.wait_for_function("!document.querySelector('#calibrateArms').checked")
    assert 'Включите' in page.inner_text('#diagnosis') and page.is_enabled('#exportModel')
    model('static')
    assert page.is_disabled('#mapping') and page.is_disabled('#exportModel')
    assert 'риг' in page.inner_text('#diagnosis')
    model('axes')
    page.click('#mapping')
    page.set_input_files('#profileFile',profile)
    page.wait_for_function("document.querySelector('#mapStatus').textContent.includes('другого скелета')")
    page.click('#autoMap')
    page.click('#closeMap')
    assert '22 из 22' in page.inner_text('#diagnosis')
    page.set_viewport_size(dict(width=2560,height=1440))
    scrub(42)
    reveal('#mode')
    page.select_option('#mode','overlay')
    reveal('[data-view="0"]')
    page.click('[data-view="0"]')
    shot('front')
    assert page.evaluate('document.body.scrollWidth<=innerWidth && document.body.scrollHeight<=innerHeight')
    page.set_viewport_size(dict(width=1440,height=900))
    page.wait_for_function("document.body.scrollHeight<=innerHeight && document.querySelector('#scrub').getBoundingClientRect().bottom<=innerHeight")
    page.wait_for_function("document.querySelector('#stage canvas').clientHeight===document.querySelector('#stage').clientHeight")
    for mode,view in [('rest','0'),('bones','180'),('character','-90'),('character','90'),('overlay','top'),('compare','45')]:
        reveal('#mode')
        page.select_option('#mode',mode)
        reveal('[data-view="'+view+'"]')
        page.click('[data-view="'+view+'"]')
        page.click('#fit')
        shot(mode+view)
    reveal('#projection')
    page.select_option('#projection','perspective')
    reveal('#home')
    page.click('#home')
    reveal('#follow')
    page.check('#follow')
    reveal('#follow')
    page.uncheck('#follow')
    reveal('#grid')
    page.uncheck('#grid')
    page.locator('#background').fill('#342734')
    shot('perspective')
    reveal('#mode')
    page.select_option('#mode','character')
    glb=download('exportModel','Jab.glb')
    download('exportFbx','Jab.fbx')
    download('exportFbxRig','Jab_rig.fbx')
    assert '91 кадров' in page.inner_text('#status')
    page.set_input_files('#modelFile',glb)
    page.wait_for_function("document.querySelector('#modelName').textContent==='Jab.glb'")
    assert page.is_enabled('#exportModel')
    print('Models, mapping, profile, cameras, project and GLB OK',flush=True)
    archive=download('bake','Take.zip')
    with zipfile.ZipFile(archive) as z:
        assert set(z.namelist())=={'Motion.json','QA.json','Take.fbx','Take.blend'}
        assert json.loads(z.read('QA.json'))['total']==91
        assert json.loads(z.read('Motion.json'))['fps']==30
        z.extractall(out)
    scrub(10)
    reveal('#in')
    page.click('#in')
    scrub(22)
    reveal('#out')
    page.click('#out')
    reveal('#stationary')
    page.check('#stationary')
    page.fill('#rx','15')
    page.click('#apply')
    page.click('[data-foot="12"]')
    motion=json.loads(download('motion','short.json').read_text())
    assert len(motion['frames'])==13 and all(f['root']==[0,0,0] for f in motion['frames'])
    qa=json.loads(download('qa','short-qa.json').read_text())
    assert qa['total']==13 and qa['firstSourceFrame']==10 and qa['plantDriftCm']
    page.click('#undo')
    download('exportRig','rig.glb')
    download('exportModel','short.glb')
    sheet=download('sheet','sheet.png').read_bytes()
    assert int.from_bytes(sheet[16:20],'big')==5*256
    assert int.from_bytes(sheet[20:24],'big')==256
    print('ZIP, trim, edits, JSON, PNG and GLB OK',flush=True)
    page.reload()
    page.set_viewport_size(dict(width=1280,height=800))
    page.wait_for_selector('#stage canvas')
    assert page.locator('#rolls,#rollInfo').count()==0
    assert 'кувыр' not in page.inner_text('body').lower()
    if args.video:
        page.set_input_files('#videoFile',args.video)
    else:
        reveal('#grid')
        page.click('#grid')
        reveal('[data-view="45"]')
        page.click('[data-view="45"]')
        page.evaluate((ROOT/'tests/record.js').read_text())
    page.wait_for_function("!document.querySelector('#track').disabled")
    model('standard')
    reveal('#mode')
    page.select_option('#mode','rest')
    reveal('#projection')
    page.select_option('#projection','perspective')
    reveal('#fps')
    page.select_option('#fps','24')
    page.select_option('#engine','mp')
    assert page.is_checked('#useFlow')
    assert page.is_checked('#useRecovery')
    page.uncheck('#useFlow')
    assert not page.is_checked('#useFlow')
    page.check('#useFlow')
    page.click('#track')
    page.wait_for_function("document.querySelector('#progress').hidden",timeout=240000)
    assert '24 fps' in page.inner_text('#range'),page.inner_text('#status')
    assert page.input_value('#projection')=='orthographic'
    print('Capture',page.inner_text('#range'),page.inner_text('#quality'),flush=True)
    assert page.input_value('#mode')=='character'
    reveal('#projection')
    page.select_option('#projection','perspective')
    reveal('[data-view="90"]')
    page.click('[data-view="90"]')
    page.click('#split')
    assert page.input_value('#projection')=='orthographic'
    scrub(3)
    reveal('#in')
    page.click('#in')
    scrub(15)
    reveal('#out')
    page.click('#out')
    page.select_option('#speed','.5')
    page.click('#play')
    page.wait_for_function("Number(document.querySelector('#scrub').value)<15")
    page.click('#play')
    assert 3<=int(page.input_value('#scrub'))<=15
    scrub(5)
    scrub(13)
    page.wait_for_function("!document.querySelector('#video').seeking && Math.abs(document.querySelector('#video').currentTime-13/24)<0.001")
    shot('capture')
    take=json.loads(download('save','capture.take.json').read_text())
    assert take['solver']==4 and not take['state'].get('poseKeys') and not take['state']['fixes']
    assert take['flow']['version']==1 and set(take['flow'])=={'version','turns','spans'}
    assert take['recovery']['version']==1 and isinstance(take['recovery']['gaps'],list)
    assert page.is_enabled('#useRecovery')
    assert page.is_enabled('#useFlow')
    if not args.video:
        assert not take.get('analysis') and not page.is_checked('#surface')
        # The recorded jab faces the camera. Verify the side of the punch.
        seen=[s['image'] for s in take['samples'] if s]
        assert sum(img[11][0]>img[12][0] for img in seen)>.9*len(seen)
        assert max(img[15][0] for img in seen)>max(img[16][0] for img in seen)
        assert min(img[27][0]-img[28][0] for img in seen)>.15
    if not take.get('analysis'):
        assert take['state']['autoPlant'] and take['state']['adaptive'] and take['state']['limitKnees'] and take['state']['limitJoints']
        print('Contacts',page.inner_text('#plantInfo'),flush=True)
    download('motion','capture-motion.json')
    download('qa','capture-qa.json')
    assert take['source']=='video' and len(take['frames'])==len(take['samples']) and any(take['samples'])
    download('exportModel','capture.glb')
    assert not errors,errors
    print('Local video, MediaPipe, sync and export OK',flush=True)
    open_take(out/'Motion.json')
    assert page.input_value('#smooth')=='0'
    assert page.is_hidden('#video') and page.input_value('#scrub')=='0'
    reveal('#unload')
    page.click('#unload')
    reveal('#mode')
    page.select_option('#mode','bones')
    assert page.is_disabled('#exportModel') and page.is_disabled('#exportFbx') and page.is_disabled('#exportFbxRig')
    if args.two_t3:
        page.set_input_files('#t3Files', [args.two_t3/'test.glb',args.two_t3/'test_report.json'])
        page.wait_for_function("document.querySelector('#source').textContent.includes('с отчётом')")
        imported=json.loads(download('save','import.take.json').read_text())
        assert imported['twoT3']['start']==3 and len(imported['frames'])==31
        last=imported['frames'][-1]
        assert last['score']==.9 and abs(last['root'][2]-1)<1e-6
        assert abs(last['rot'][3][2]-1)<1e-6 and abs(last['rot'][7][2]-.5**.5)<1e-6
        page.set_input_files('#t3Files',EX/'characters'/'long.glb')
        page.wait_for_function("document.querySelector('#status').textContent.includes('Нужен исходный GLB')")
        assert page.inner_text('#title')=='test'
        open_take(out/'import.take.json')
        assert page.input_value('#smooth')=='0'
        print('2T3 import, report, invalid file and reopen OK',flush=True)
    assert not errors,errors
    browser.close()
