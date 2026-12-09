export function videoComposer(container,lang){
  const file=document.createElement('input');
  file.type='file';file.accept='video/mp4,.mp4';
  const description=document.createElement('input');description.maxLength=250;
  const makeLabel=input=>{const label=document.createElement('label'),title=document.createElement('span');label.append(title,input);container.append(label);return title;};
  const fileTitle=makeLabel(file),descriptionTitle=makeLabel(description);
  const indicator=document.createElement('span');indicator.setAttribute('role','status');container.append(indicator);
  let pending=null;
  function refresh(){
    fileTitle.textContent=lang()==='ar'?'فيديو MP4 · H.264 · حتى دقيقتين و16 ميبيبايت':'MP4 video · H.264 · up to 2 minutes and 16 MiB';
    descriptionTitle.textContent=lang()==='ar'?'وصف الفيديو':'Video description';
    description.parentElement.hidden=!file.files.length;
  }
  file.addEventListener('change',()=>{pending=null;indicator.textContent='';refresh();});
  async function attach(payload){
    const selected=file.files[0];
    if(!selected)return;
    const ar=lang()==='ar';
    if(!description.value.trim()||!selected.size||selected.size>16*1024*1024)throw Error('video_invalid');
    if(!pending||pending.file!==selected||Date.now()-pending.created>55*60*1000){
      indicator.textContent=ar?'جارٍ رفع الفيديو والتحقق منه…':'Uploading and checking video…';
      try{
        const response=await fetch('/api/videos',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'video/mp4'},body:selected});
        const result=await response.json();
        if(!response.ok)throw Error(result.error||'video_invalid');
        pending={file:selected,id:result.id,created:Date.now()};
      }finally{indicator.textContent='';}
    }
    payload.video={id:pending.id,description:description.value.trim()};
  }
  function reset(){pending=null;file.value='';description.value='';indicator.textContent='';refresh();}
  refresh();
  return {refresh,attach,reset};
}
