"""Playwright. Run against a local TakeLab server with a new output directory."""
from pathlib import Path
import sys, json
from playwright.sync_api import sync_playwright

url = sys.argv[1].rstrip('/') + '/'
out = Path(sys.argv[2]).resolve()
out.mkdir(parents=True, exist_ok=False)
root = Path(__file__).resolve().parents[1]
errors = []

def download(button, name):
    if not page.is_visible('#'+button):
        page.click('#exports')
    with page.expect_download() as pending:
        page.click('#'+button)
    pending.value.save_as(out / name)
    if name.endswith('.json'):
        return json.loads((out / name).read_bytes())

def shot(name):
    page.wait_for_timeout(230)
    page.screenshot(path=out / (name+'.png'))

def pose(i):
    page.eval_on_selector('#scrub','(s,v)=>{s.value=v;s.dispatchEvent(new Event("input"))}',i)

def check_layout():
    assert page.evaluate("""() => {
        const nodes=[...document.querySelectorAll('header,.cap,.tools,.transport')]
        return document.body.scrollWidth<=innerWidth &&
          nodes.filter(e=>e.offsetWidth).every(e=>e.scrollWidth<=e.clientWidth+2) &&
          document.querySelector('#scrub').getBoundingClientRect().bottom<=innerHeight
    }""")

with sync_playwright() as pw:
    engine = sys.argv[3] if len(sys.argv)>3 else 'chromium'
    browser = getattr(pw,engine).launch(args=['--enable-unsafe-swiftshader','--log-file='+str(out/'chromium.log')] if engine=='chromium' else [])
    page=browser.new_page(viewport={'width':1680,'height':1050})
    page.set_default_timeout(10000)
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',lambda r:r.continue_() if r.request.url.startswith((url,'blob:','data:')) else (errors.append(r.request.url),r.abort()))
    page.goto(url)
    page.wait_for_function("document.querySelector('#modelName').textContent==='Ren.glb'")
    assert page.is_enabled('#exportModel')
    assert page.locator('[data-pane]:visible').count()==3
    assert page.locator('.scene canvas:visible').count()==2
    check_layout()
    shot('3D')
    before=download('motion','before.json')
    page.click('[data-open=camera1]')
    page.click('[data-view="90"]')
    assert page.inner_text('#angle1')==page.inner_text('#angle2')=='Слева'
    page.click('#link')
    page.click('[data-open=camera2Menu]')
    page.click('[data-target="0"]')
    assert page.inner_text('#angle1')=='Слева' and page.inner_text('#angle2')=='Спереди'
    page.click('#link')
    page.click('#split')
    page.click('[data-expand="1"]')
    assert page.locator('[data-pane]:visible').count()==1
    page.keyboard.press('Escape')
    assert page.locator('[data-pane]:visible').count()==3
    initial=page.locator('#sourcePane').bounding_box()['width']
    h=page.locator('[data-handle="0"]').bounding_box()
    page.mouse.move(h['x']+2,h['y']+80)
    page.mouse.down()
    page.mouse.move(h['x']+100,h['y']+80)
    page.mouse.up()
    assert page.locator('#sourcePane').bounding_box()['width']>initial+50
    page.click('#layouts')
    page.click('[data-layout=wide]')
    page.click('#layouts')
    page.click('#allOptions')
    assert page.locator('#sourcePane').bounding_box()['width']>800
    check_layout()
    shot('wide')
    page.keyboard.press('Escape')
    page.click('#layouts')
    page.click('[data-layout=auto]')
    page.click('#aiButton')
    assert page.is_visible('#aiMode')
    page.keyboard.press('Escape')
    page.click('#two')
    page.select_option('#fps2','10')
    shot('projection')
    page.click('#create2')
    assert page.locator('#rig2').is_visible() and page.locator('#sprite2').is_visible()
    assert page.input_value('#scrub')=='40'
    shot('2D')
    page.focus('#rig2')
    page.keyboard.press('ArrowRight')
    project=download('save','flat.take.json')
    key=project['projection2d']['keys'][0]
    assert key['frame']==40 and key['joint']==9 and abs(key['x']-1)<1e-8
    page.click('#undo')
    assert page.is_disabled('#dropKey')
    page.click('#redo')
    assert page.is_enabled('#dropKey')
    page.click('#dropKey')
    assert page.is_disabled('#dropKey')
    page.click('#undo')
    page.click('#three')
    assert download('motion','after.json')==before
    page.set_input_files('#proj',out/'flat.take.json')
    page.wait_for_selector('#rig2')
    pose(40)
    assert page.is_enabled('#dropKey')
    assert download('save','reopened.take.json')['projection2d']==project['projection2d']
    page.set_input_files('#parts',root/'web/template.png')
    page.wait_for_selector('#create2')
    page.click('#create2')
    assert page.inner_text('#name2')=='template.png'
    shot('custom')
    download('atlas','sheet.png')
    meta=download('atlasInfo','sheet.json')
    assert meta['rate']==10 and len(meta['frames'])==30
    assert [f['sourceFrame'] for f in meta['frames']]==list(range(0,90,3))
    assert all(f['x']==(i%8)*256 and f['y']==(i//8)*256 for i,f in enumerate(meta['frames']))
    page.set_input_files('#parts',out/'sheet.png')
    page.wait_for_function("document.querySelector('#status').textContent.includes('квадратный')")
    assert page.inner_text('#name2')=='template.png'
    # Re-import exported sprite pixels and check every cell as well as unused cells.
    from base64 import b64encode
    counts=page.evaluate("""async ([src,w,h])=>{
        const i=new Image();i.src='data:image/png;base64,'+src;await i.decode()
        if(i.width!==w||i.height!==h)throw Error('size')
        const ctx=document.createElement('canvas').getContext('2d',{willReadFrequently:true})
        ctx.canvas.width=w;ctx.canvas.height=h;ctx.drawImage(i,0,0)
        const counts=[]
        for(let y=0;y<h;y+=256)for(let x=0;x<w;x+=256){
          const a=ctx.getImageData(x,y,256,256).data
          let n=0;for(let j=3;j<a.length;j+=4)if(a[j])n++
          if(!x&&!y){
            // The supplied T-pose should form one body, allowing a few pixels at joints.
            const seen=new Uint8Array(65536)
            let max=0
            for(let i=0;i<65536;i++){
              if(seen[i]||!a[4*i+3])continue
              const group=[i];seen[i]=1
              for(let j=0;j<group.length;j++){
                const p=group[j]
                for(let dy=-4;dy<=4;dy++)for(let dx=-4;dx<=4;dx++){
                  const q=p+dy*256+dx
                  if(q>=0 && q<65536 && !seen[q] && a[4*q+3]){seen[q]=1;group.push(q)}
                }
              }
              max=Math.max(max,group.length)
            }
            if(max<.95*n)throw Error('Disconnected T-pose: '+max+'/'+n)
          }
          counts.push(n)
        }
        return counts
    }""",[b64encode((out/'sheet.png').read_bytes()).decode(),meta['width'],meta['height']])
    assert len(counts)==32 and all(200<n<65536 for n in counts[:30]) and counts[30:]==[0,0]
    page.click('#three')
    for width,height in [(1920,1080),(1440,900),(1280,800),(1024,720),(390,844)]:
        page.set_viewport_size({'width':width,'height':height})
        page.wait_for_timeout(150)
        check_layout()
    assert not errors,errors
    browser.close()
    print(engine, 'OK: cameras, layout, 2D keys, project, isolated edits, PNG re-import, atlas, local network only')
