async () => {
 const c=document.createElement('canvas');c.width=c.height=520
 const ctx=c.getContext('2d'), stage=document.querySelector('#stage canvas'), scrub=document.querySelector('#scrub')
 const stream=c.captureStream(12), recorder=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8'}), parts=[]
 const finished=new Promise(r=>recorder.onstop=r)
 recorder.ondataavailable=e=>parts.push(e.data)
 recorder.start()
 for(let i=0;i<16;i++){
   scrub.value=5+i*3;scrub.dispatchEvent(new Event('input'))
   ctx.fillStyle='#898c91';ctx.fillRect(0,0,520,520)
   const w=stage.height
   ctx.drawImage(stage,(stage.width-w)/2,0,w,w,0,0,520,520)
   await new Promise(r=>setTimeout(r,100))
 }
 recorder.stop()
 await finished
 const file=new File(parts,'Training.webm',{type:'video/webm'})
 const data=new DataTransfer();data.items.add(file)
 const input=document.getElementById('videoFile')
 input.files=data.files;input.dispatchEvent(new Event('change'))
}
