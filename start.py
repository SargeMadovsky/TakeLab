"""Local app. Run via Blender --background --factory-startup --python start.py, or CPython."""
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
import io,os,sys,tempfile,zipfile,shutil,subprocess,threading,webbrowser,json,functools
HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE/'scripts'))
import studio_api
try:
    import bpy
    BLENDER=bpy.app.binary_path
except ImportError:
    BLENDER=os.environ.get("TAKELAB_BLENDER") or shutil.which("blender")
lock=threading.Lock()
class Handler(SimpleHTTPRequestHandler):
    extensions_map={**SimpleHTTPRequestHandler.extensions_map,'.mjs':'text/javascript','.js':'text/javascript','.wasm':'application/wasm'}
    def valid(self):
        host='127.0.0.1:'+str(self.server.server_port)
        return self.headers.get('Host')==host and self.headers.get('Origin','http://'+host)=='http://'+host
    def handle(self):
        try:super().handle()
        except ConnectionError:print('Client disconnected',flush=True)
    def do_GET(self):
        if not self.valid():return self.send_error(403)
        super().do_GET()
    def do_HEAD(self):
        if not self.valid():return self.send_error(403)
        super().do_HEAD()
    def end_headers(self):
        self.send_header('X-Frame-Options','DENY')
        self.send_header('Cross-Origin-Resource-Policy','same-origin')
        self.send_header('Cache-Control','no-cache')
        super().end_headers()
    def blender(self,script,*args):
        proc=subprocess.run([BLENDER,'-b','--factory-startup','--disable-autoexec','--python-exit-code','1','-P',str(HERE/'scripts'/script),'--',*map(str,args)],stdout=subprocess.PIPE,stderr=subprocess.STDOUT,timeout=240)
        if proc.returncode:
            print(proc.stdout[-2000:].decode(errors='replace'),flush=True)
            self.send_error(500,'Blender bake failed')
        return not proc.returncode
    def reply(self,kind,body):
        self.send_response(200)
        self.send_header('Content-Type',kind)
        self.send_header('Content-Length',str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    def do_POST(self):
        if not self.valid() or self.headers.get('X-TakeLab')!='1':return self.send_error(403)
        if self.path.startswith('/studio/'):return studio_api.handle(self)
        if self.path not in ('/bake','/fbx','/fbx-rig'):return self.send_error(403)
        if not BLENDER:return self.send_error(503,'Blender unavailable')
        if not lock.acquire(False):return self.send_error(409)
        try:
            size=int(self.headers['Content-Length'])
            if not 0<size<(16000000 if self.path=='/bake' else 256000000):return self.send_error(413)
            raw=self.rfile.read(size)
            with tempfile.TemporaryDirectory(prefix='takelab-') as d:
                folder=Path(d)
                if self.path!='/bake':
                    (folder/'in.glb').write_bytes(raw)
                    if not self.blender('character.py',folder/'in.glb',folder/'out.fbx',*(['--rig'] if self.path=='/fbx-rig' else [])):return
                    return self.reply('application/octet-stream',(folder/'out.fbx').read_bytes())
                src=folder/'Motion.json'
                payload=json.loads(raw)
                src.write_text(json.dumps(payload['motion'],ensure_ascii=False,separators=(',',':')),encoding='utf8')
                (folder/'QA.json').write_text(json.dumps(payload['qa'],indent=2), encoding='utf8')
                if not self.blender('bake.py',src,d):return
                buf=io.BytesIO()
                with zipfile.ZipFile(buf,'w',zipfile.ZIP_DEFLATED) as z:
                    for p in ['Take.fbx','Take.blend','Motion.json','QA.json']:z.write(folder/p,p)
                self.reply('application/zip',buf.getvalue())
        except ConnectionError:raise
        except Exception as exc:
            print(exc,flush=True)
            self.send_error(500)
        finally:lock.release()
if __name__=='__main__':
    server=ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=str(HERE/'web')))
    url='http://127.0.0.1:'+str(server.server_port)
    print('TakeLab  '+url+'   |   Blender: '+str(BLENDER),flush=True)
    if os.getenv('TAKELAB_NO_BROWSER')!='1':
        try:
            if sys.platform=='win32':os.startfile(url)
            else:webbrowser.open(url)
        except Exception:pass
    try:server.serve_forever()
    except KeyboardInterrupt:pass

