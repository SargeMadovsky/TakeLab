"""Private loopback bridge for TakeLab. No model downloads during capture."""
import atexit, contextlib, http.client, json, os, re, secrets, socket, struct
import subprocess, threading, time
from pathlib import Path

BASE=Path(__file__).resolve().parents[1]
R=BASE/'runtime'
PY=R/'pose-env'/'Scripts'/'python.exe'
LLAMA=R/'llama'/'llama-server.exe'
MODEL='Qwen3-VL-2B-Instruct-Q8_0.gguf'
HIDDEN=getattr(subprocess,'CREATE_NO_WINDOW',0)
pose_lock=threading.Lock()
ai_lock=threading.Lock()
worker=None

class RequestError(Exception):pass

def capabilities():
    return dict(rtm=all(p.exists() for p in [PY,R/'det.onnx',R/'rtm.onnx']),
                qwen=all(p.exists() for p in [LLAMA,R/MODEL,R/('mmproj-'+MODEL)]),
                gpt=os.getenv('TAKELAB_ALLOW_OPENAI')=='1' and bool(os.getenv('OPENAI_API_KEY')))

def stop(proc):
    if proc and proc.poll() is None:
        proc.terminate()
        try:proc.wait(4)
        except subprocess.TimeoutExpired:proc.kill();proc.wait()

def close():
    global worker
    stop(worker)
    worker=None
atexit.register(close)

def child_env():
    return {k:v for k,v in os.environ.items() if not k.upper().startswith(('OPENAI_','LLAMA_','HF_','PYTHON','BLENDER_'))}

def predict(data):
    global worker
    if not capabilities()['rtm']:raise RequestError('Установите RTMW3D-X через scripts/setup_models.py или выберите MediaPipe.')
    if not pose_lock.acquire(timeout=10):raise RequestError('Распознавание уже выполняется.')
    try:
        if worker is None or worker.poll() is not None:
            worker=subprocess.Popen([str(PY),'-I','-u',str(BASE/'scripts'/'rtm_worker.py')],
                 cwd=BASE,stdin=subprocess.PIPE,stdout=subprocess.PIPE,env=child_env(),creationflags=HIDDEN)
        timer=threading.Timer(90,stop,args=(worker,))
        timer.daemon=True
        timer.start()
        try:
            worker.stdin.write(struct.pack('<I',len(data))+data)
            worker.stdin.flush()
            line=worker.stdout.readline(30000)
            result=json.loads(line)
            if 'points' not in result:raise ValueError()
            return result
        except (OSError,ValueError):
            close()
            raise RequestError('RTMW3D-X не обработал кадр. Проверьте установку или выберите MediaPipe.')
        finally:timer.cancel()
    finally:pose_lock.release()

@contextlib.contextmanager
def local_qwen():
    if not capabilities()['qwen']:raise RequestError('Для Qwen3-VL выполните python scripts/setup_models.py --ai.')
    with socket.socket() as s:
        s.bind(('127.0.0.1',0))
        port=s.getsockname()[1]
    key=secrets.token_hex(24)
    args=[str(LLAMA),'-m',str(R/MODEL),'--mmproj',str(R/('mmproj-'+MODEL)),'--alias','qwen3-vl',
          '--host','127.0.0.1','--port',str(port),'--api-key',key,'--offline','--no-webui',
          '--no-warmup','--parallel','1','-c','8192','-t','8','--image-max-tokens','1024']
    proc=subprocess.Popen(args,cwd=R,stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,
                          stderr=subprocess.DEVNULL,env=child_env(),creationflags=HIDDEN)
    try:
        deadline=time.monotonic()+90
        while time.monotonic()<deadline:
            if proc.poll() is not None:raise RequestError('Qwen3-VL не запустилась. Проверьте файлы runtime.')
            conn=http.client.HTTPConnection('127.0.0.1',port,timeout=2)
            try:
                conn.request('GET','/health',headers={'Authorization':'Bearer '+key})
                if conn.getresponse().status==200:break
            except (OSError,http.client.HTTPException):pass
            finally:conn.close()
            time.sleep(.25)
        else:raise RequestError('Превышено время запуска Qwen3-VL.')
        yield port,key,'qwen3-vl'
    finally:stop(proc)

ACTIONS=['keep','soften','bridge']
REASONS=['tracking_error','real_motion','uncertain','stable']
def obj(fields):
    return {'type':'object','properties':fields,'required':list(fields),'additionalProperties':False}

def plan(data):
    mode=data.get('mode')
    candidates=data.get('candidates')
    if mode not in ('qwen','local','gpt') or not isinstance(candidates,list) or len(candidates)>8:
        raise RequestError('Ошибка запроса ИИ.')
    # Only typed diagnostics and an optional contact sheet. No paths, project or original clip.
    clean=[]
    for c in candidates:
        if not isinstance(c,dict) or c.get('area') not in ('body','leftArm','rightArm','leftLeg','rightLeg','neck','spine'):
            raise RequestError('Неизвестный участок тела.')
        fields={k:c.get(k) for k in ('start','end','jumpDeg','returnDeg','confidence','lost')}
        if not all(type(n) is int and 0<=n<=3601 for n in fields.values()):raise RequestError('Неверные данные диагностики.')
        clean.append(dict(fields,area=c['area']))
    fps=data.get('fps')
    if type(fps) is not int or not 1<=fps<=120:raise RequestError('Проверьте частоту кадров.')
    goal=data.get('goal','')
    if not isinstance(goal,str) or len(goal)>360:raise RequestError('Сократите пожелание до 360 символов.')
    keys=['p'+str(i+1) for i in range(len(clean))]
    choice={'type':'string','enum':ACTIONS}
    schema=obj(dict.fromkeys(keys,choice) if keys else {'assessment':{'type':'string','enum':REASONS}})
    desc=('Review human motion tracking. Each row of the optional sheet shows before, middle and after in time order. '
          'Rows correspond to candidates in order. If there are none, review overall tracking only. '
          'jumpDeg is peak deviation from interpolation, returnDeg is endpoint distance, confidence is percent, '
          'lost counts unreliable frames. Choose bridge for a likely estimation glitch (sudden flip and return or detector lost between valid poses), '
          'soften for mild jitter, keep for plausible real motion, stable tracking or uncertainty. Protect genuine fast movement. '
          'Never invent poses. Respond only as the JSON schema requires. FPS '+str(fps)+'. Candidates '+
          json.dumps(dict(zip(keys,clean)))+'. User preference: '+goal)
    content=[{'type':'text','text':desc}]
    image=data.get('image')
    if image:
        if not isinstance(image,str) or len(image)>1600000 or not re.fullmatch(r'data:image/jpeg;base64,[a-zA-Z0-9+/=]+',image):
            raise RequestError('Неверный формат листа кадров.')
        content.append({'type':'image_url','image_url':{'url':image}})
    model=data.get('model','')
    if mode!='qwen' and (not isinstance(model,str) or not re.fullmatch(r'[a-zA-Z0-9_.:/-]{1,100}',model)):
        raise RequestError('Введите идентификатор модели.')
    if mode=='gpt':
        if not capabilities()['gpt'] or data.get('consent') is not True:
            raise RequestError('GPT отключён. Нужны разрешение, OPENAI_API_KEY и TAKELAB_ALLOW_OPENAI=1.')
        endpoint=contextlib.nullcontext((None,os.environ['OPENAI_API_KEY'],model))
    elif mode=='local':
        port=data.get('port')
        if type(port) is not int or not 1024<=port<=65535:raise RequestError('Проверьте локальный порт.')
        endpoint=contextlib.nullcontext((port,'',model))
    else:endpoint=local_qwen()
    if not ai_lock.acquire(False):raise RequestError('ИИ уже занят.')
    try:
        with endpoint as (port,token,name):
            body={'model':name,'messages':[{'role':'user','content':content if image else desc}],
                  'response_format':{'type':'json_schema','json_schema':{'name':'motion_review','strict':True,'schema':schema}}}
            if mode=='gpt':body.update(store=False,max_completion_tokens=2400)
            else:body.update(temperature=0,max_tokens=600,seed=42)
            headers={'Content-Type':'application/json'}
            if token:headers['Authorization']='Bearer '+token
            conn=(http.client.HTTPSConnection('api.openai.com',timeout=150) if mode=='gpt'
                  else http.client.HTTPConnection('127.0.0.1',port,timeout=180))
            try:
                conn.request('POST','/v1/chat/completions',json.dumps(body).encode(),headers)
                res=conn.getresponse()
                if res.status!=200:raise RequestError('Сервис модели вернул HTTP '+str(res.status)+'. Проверьте модель и настройки доступа.')
                response=json.loads(res.read(1000000))
                result=json.loads(response['choices'][0]['message']['content'])
                if not isinstance(result,dict) or set(result)!=set(schema['properties']):
                    raise ValueError()
                if any(result[k] not in ACTIONS for k in keys) or (not keys and result['assessment'] not in REASONS):
                    raise ValueError()
                return dict(model=name,mode=mode,vision=bool(image),assessment=result.get('assessment','reviewed'),
                            choices=[{'action':result[k]} for k in keys])
            except (ValueError,TypeError,IndexError,KeyError):raise RequestError('Модель вернула некорректный план. Движение не изменено.')
            finally:conn.close()
    except (OSError,http.client.HTTPException):
        raise RequestError('Нет связи с моделью. Проверьте доступность сервера, порт и поддержку изображений.')
    finally:ai_lock.release()

def handle(handler):
    path=handler.path
    status=200
    try:
        limit={'/studio/status':256,'/studio/pose':7000000,'/studio/review':1700000}.get(path)
        if limit is None:return handler.send_error(404)
        size=int(handler.headers.get('Content-Length','0'))
        if not 0<=size<=limit:return handler.send_error(413)
        data=handler.rfile.read(size)
        if path=='/studio/status':result=capabilities()
        elif path=='/studio/pose':result=predict(data)
        else:result=plan(json.loads(data))
    except RequestError as e:
        status=422
        result={'error':str(e)}
    except Exception as e:
        print('TakeLab API',type(e).__name__,flush=True)
        status=400
        result={'error':'Ошибка обработки запроса TakeLab.'}
    raw=json.dumps(result,allow_nan=False).encode()
    handler.send_response(status)
    handler.send_header('Content-Type','application/json')
    handler.send_header('Content-Length',str(len(raw)))
    handler.end_headers()
    handler.wfile.write(raw)
