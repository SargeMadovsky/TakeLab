"""Install optional TakeLab runtimes in this workspace. Run explicitly from CPython."""
import argparse, hashlib, sys, subprocess, shutil, zipfile, urllib.request
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
R=ROOT/'runtime'
BASE='https://huggingface.co/ggml-org/Qwen3-VL-2B-Instruct-GGUF/resolve/ea6a11058182570be6436b9a2e4ee7f7b49f908d/'
def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream,'sha256').hexdigest()

def asset(name,url,sha,archive=None):
    target=R/name
    if target.exists():
        if digest(target)!=sha: raise ValueError('Не совпадает SHA-256 '+name)
        return target
    cached=ROOT/'results'/'compare-motion'/'models'/name
    part=target.with_suffix('.download')
    if cached.is_file() and digest(cached)==sha:
        shutil.copyfile(cached,part)
    elif archive:
        with zipfile.ZipFile(archive) as z:
            member,=[n for n in z.namelist() if n.endswith('.onnx')]
            with z.open(member) as src,part.open('wb') as out:shutil.copyfileobj(src,out)
    else:
        print('Загрузка',name,flush=True)
        with urllib.request.urlopen(url,timeout=180) as src,part.open('wb') as out:shutil.copyfileobj(src,out,1048576)
    if digest(part)!=sha:raise ValueError('Не совпадает SHA-256 '+name)
    part.rename(target)
    return target

def setup_pose():
    exe=R/'pose-env'/'Scripts'/'python.exe'
    if not exe.exists():subprocess.check_call([sys.executable,'-m','venv',str(R/'pose-env')])
    subprocess.check_call([str(exe),'-m','pip','--disable-pip-version-check','install','--only-binary=:all:',
                           'numpy==2.3.3','opencv-python-headless==4.13.0.92','onnxruntime-directml==1.24.4'])
    asset('rtm.onnx','https://huggingface.co/Soykaf/RTMW3D-x/resolve/main/onnx/rtmw3d-x_8xb64_cocktail14-384x288-b0a0eab7_20240626.onnx',
          '4a289c0e99d47eb595e99679d9d4a2d1def1b4241f9adcbafba44b9ff585ebcd')
    yolo=None if (R/'det.onnx').exists() else asset('yolo.zip','https://download.openmmlab.com/mmpose/v1/projects/rtmposev1/onnx_sdk/yolox_m_8xb8-300e_humanart-c2c7a14a.zip',
               'a000224fd8ba283202bc62d4a5fcdfe353adb9f468777dbac1ea2ada2093adde')
    asset('det.onnx',None,'3dea6513388889f0fff4b77bf7a26013600321b9eb9ceb0e9a400a82572f5f23',yolo)

def setup_ai():
    archive=asset('llama-b13507-bin-win-cpu-x64.zip','https://github.com/ggml-org/llama.cpp/releases/download/b13507/llama-b13507-bin-win-cpu-x64.zip',
                  '6bfcfade5cbfec679932aaf2d81bcaf043359e5c93d7cbc9f163eb774b39030a')
    with zipfile.ZipFile(archive) as z:z.extractall(R/'llama')
    for prefix,sha in [('', 'b7802e29f71a9e5b5e3f83f613df898a2204342dcea71a231ea501d481813c39'),
                       ('mmproj-','69066c8f279ec85ff48ab4059f6ebba0d2932ca57667f2bbdac7d9805bca9e7b')]:
        name=prefix+'Qwen3-VL-2B-Instruct-Q8_0.gguf'
        asset(name,BASE+name,sha)

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--ai',action='store_true',help='Установить также локальный Qwen3-VL')
    args=parser.parse_args()
    R.mkdir(exist_ok=True)
    setup_pose()
    if args.ai:setup_ai()
    print('Готово. Перезапустите TakeLab.')
