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
  async function api(path,data){
    const options={credentials:'same-origin',cache:'no-store'};
    if(data){options.method='POST';options.headers={'Content-Type':'application/json'};options.body=JSON.stringify(data);}
    const response=await fetch('/api/videos/'+path,options);
    const result=await response.json();
    if(!response.ok)throw Error(result.error||'video_unavailable');
    return result;
  }
  async function stage(draft,notify){
    const ar=lang()==='ar',selected=draft.file;
    function progress(message){
      if(notify)return notify(message);
      if(pending!==draft)throw Error('video_expired');
      indicator.textContent=message;
    }
    progress(ar?'جارٍ تجهيز الرفع…':'Preparing upload…');
    let job=await api('prepare',{request:draft.request,bytes:selected.size,type:'video/mp4'});
    if(job.transport!=='r2')throw Error('video_unavailable');
    if(job.state==='awaiting'){
      progress(ar?'جارٍ رفع الفيديو…':'Uploading video…');
      const upload=await fetch(job.url,{method:'PUT',headers:job.headers,body:selected,credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'});
      if(!upload.ok&&upload.status!==412)throw Error('video_unavailable');
      job=await api('complete',{id:job.id});
    }
    const deadline=Date.now()+180000;
    while(job.state==='queued'||job.state==='processing'){
      progress(job.state==='queued'?(ar?'الفيديو في انتظار المعالجة…':'Video queued…'):(ar?'جارٍ فحص الفيديو وتجهيزه…':'Checking and preparing video…'));
      if(Date.now()>=deadline)throw Error('video_pending');
      await new Promise(done=>setTimeout(done,2000));
      job=await api('status?id='+encodeURIComponent(job.id));
    }
    if(job.state!=='ready')throw Error(job.error||'video_invalid');
    return job.id;
  }
  async function attach(payload){
    const selected=file.files[0];
    if(!selected)return;
    if(!description.value.trim()||!selected.size||selected.size>16*1024*1024)throw Error('video_invalid');
    if(!pending||pending.file!==selected||Date.now()-pending.created>55*60*1000)
      pending={file:selected,request:crypto.randomUUID(),created:Date.now()};
    const draft=pending;
    if(!draft.id){
      draft.uploading??=stage(draft);
      try{draft.id=await draft.uploading;}
      catch(e){if(pending===draft&&['video_expired','video_invalid'].includes(e.message))pending=null;throw e;}
      finally{draft.uploading=null;if(pending===draft||!pending)indicator.textContent='';}
    }
    if(pending!==draft||file.files[0]!==selected)throw Error('video_expired');
    payload.video={id:draft.id,description:description.value.trim()};
  }
  function reset(){pending=null;file.value='';description.value='';indicator.textContent='';refresh();}
  refresh();
  // One second of solid color. No camera, user draft, or post is involved.
  async function testUpload(notify){
    const {sample}=await import('./video-check.js');
    await stage({file:sample(),request:crypto.randomUUID()},notify);
  }
  return {refresh,attach,reset,testUpload};
}
