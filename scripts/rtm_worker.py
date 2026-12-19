"""Isolated RTMW3D-X worker. stdin = length-prefixed PNGs, stdout = JSON lines."""
import os
os.environ['OPENCV_IO_MAX_IMAGE_PIXELS']='2097152'
from pathlib import Path
import json, struct, sys
import cv2, numpy as np
import onnxruntime as ort

ROOT=Path(__file__).resolve().parents[1]/'runtime'
ort.disable_telemetry_events()
cv2.setNumThreads(1)
# COCO WholeBody body, feet, mouth corners and three finger tips per wrist.
IDS=list(range(23))+[23+48,23+54,91+20,112+20,91+8,112+8,91+4,112+4]

def session(name,dml):
    opts=ort.SessionOptions()
    opts.intra_op_num_threads=8
    opts.inter_op_num_threads=1
    opts.execution_mode=ort.ExecutionMode.ORT_SEQUENTIAL
    opts.enable_mem_pattern=not dml
    providers=(['DmlExecutionProvider'] if dml else [])+['CPUExecutionProvider']
    s=ort.InferenceSession(str(ROOT/(name+'.onnx')),opts,providers=providers)
    if s.get_providers()[0]!=providers[0]:raise RuntimeError('Provider unavailable')
    s.disable_fallback()
    return s

class Engine:
    def __init__(self,dml):
        self.det=session('det',dml)
        self.pose=session('rtm',dml)
        self.backend='DirectML' if dml else 'CPU'

    def predict(self,img):
        h,w=img.shape[:2]
        ratio=min(640/w,640/h)
        size=(max(1,int(w*ratio)),max(1,int(h*ratio)))
        inp=np.full((640,640,3),114,np.float32)
        inp[:size[1],:size[0]]=cv2.resize(img,size)
        boxes,labels=self.det.run(None,{'input':np.ascontiguousarray(inp.transpose(2,0,1)[None])})
        candidates=[b for b,l in zip(boxes[0],labels[0]) if l==0 and b[4]>=.3]
        if candidates:
            b=max(candidates,key=lambda p:p[4])
            left,top,right,bottom=(b[:4]/ratio).clip(0,[w,h,w,h]).tolist()
            conf=float(b[4])
        else:
            left,top,right,bottom,conf=0,0,w,h,0.
        cx,cy=(left+right)*.5,(top+bottom)*.5
        sc=max((right-left)/288,(bottom-top)/384)*1.25
        if sc<=0:raise ValueError()
        tr=np.array([[1/sc,0,144-cx/sc],[0,1/sc,192-cy/sc]])
        crop=cv2.warpAffine(cv2.cvtColor(img,cv2.COLOR_BGR2RGB),tr,(288,384))
        x=(crop.astype(np.float32)-np.array([123.675,116.28,103.53],np.float32))/np.array([58.395,57.12,57.375],np.float32)
        out=self.pose.run(None,{'input':np.ascontiguousarray(x.transpose(2,0,1)[None])})
        xy=np.stack([o[0].argmax(-1) for o in out[:2]],-1)*.5
        coords=((xy-[144,192])*sc+[cx,cy])/[w,h]
        z=(out[2][0].argmax(-1)*2/out[2].shape[-1]-1)*2.1744869
        score=np.minimum(out[0][0].max(-1),out[1][0].max(-1))
        return dict(backend=self.backend,det=round(conf,5),
                    points=np.column_stack((coords,z,score))[IDS].round(6).tolist())

def main():
    engine=None
    while header:=sys.stdin.buffer.read(4):
        size,=struct.unpack('<I',header)
        if not 0<size<=7000000:break
        buf=sys.stdin.buffer.read(size)
        try:
            if buf[:8]!=b'\x89PNG\r\n\x1a\n' or max(struct.unpack('>II',buf[16:24]))>1280:raise ValueError()
            img=cv2.imdecode(np.frombuffer(buf,np.uint8),cv2.IMREAD_COLOR)
            if img is None:raise ValueError()
            try:
                if engine is None:engine=Engine(os.getenv('TAKELAB_CPU')!='1')
                result=engine.predict(img)
            except Exception:
                if engine is not None and engine.backend=='CPU':raise
                engine=Engine(False)
                result=engine.predict(img)
            print(json.dumps(result,allow_nan=False),flush=True)
        except Exception as e:
            print(type(e).__name__,file=sys.stderr)
            print('{"error":"RTMW3D-X"}',flush=True)

if __name__=='__main__':main()
