const copy={
  ar:{list:'مهامي',detail:'تفاصيل المهمة',back:'كل المهام',close:'إغلاق',refresh:'تحديث',more:'عرض مهام أقدم',
    empty:'هتلاقي هنا مهامك بعد حفظ أول مسودة.',loading:'جارٍ التحميل…',failed:'تعذّر تحديث المهمة. تقدر تعيد المحاولة.',
    source:'المحادثة الأصلية',archived:'مؤرشفة',timeline:'سجل المهمة',result:'النتيجة',start:'تشغيل المهمة',
    cancel:'إلغاء قبل التنفيذ',offline:'تقدر ترجع وتشغّل المسودة عند تفعيل محرك Agent.',
    queued:'في الانتظار',running:'قيد التنفيذ',cancelled:'أُلغيت قبل التنفيذ',draft:'مسودة',complete:'اكتملت',
    uncertain:'تحتاج مراجعة',review:'تعذّر تأكيد نتيجة التنفيذ. احتفظنا بمعرّف المهمة للمراجعة.',reference:'معرّف المهمة',
    download:'نزّل الملف',referenceMessage:'الرسالة المحددة مرفقة كمرجع',attachment:'الملف المرجعي',restored:'أُعيدت حصة هذه المهمة إلى رصيد شهر الحجز.'},
  en:{list:'My tasks',detail:'Task details',back:'All tasks',close:'Close',refresh:'Refresh',more:'Show older tasks',
    empty:'Your tasks appear here after you save a draft.',loading:'Loading…',failed:'Could not refresh this view. You can try again.',
    source:'Source conversation',archived:'Archived',timeline:'Task timeline',result:'Result',start:'Run task',
    cancel:'Cancel before execution',offline:'Return to run this draft when the Agent runtime is enabled.',
    queued:'Queued',running:'Running',cancelled:'Cancelled before execution',draft:'Draft',complete:'Completed',
    uncertain:'Needs review',review:'The execution result is unconfirmed. The task ID is available for review.',reference:'Task ID',
    download:'Download file',referenceMessage:'Selected message included as reference',attachment:'Reference attachment',restored:'The reserved task was returned to its original monthly quota.'}
};

function element(tag,text,cls){
  const node=document.createElement(tag);
  if(text!==undefined)node.textContent=text;
  if(cls)node.className=cls;
  return node;
}

export function agentRuns({request,lang,owner,enabled,reload,report,openSource}){
  const dialog=element('dialog',undefined,'agent-runs');
  const heading=element('h2');
  heading.id='agentRunHeading';
  dialog.setAttribute('aria-labelledby',heading.id);
  const header=element('div',undefined,'dialog-head');
  const close=element('button','×');
  close.type='button';close.onclick=()=>dialog.close();
  header.append(heading,close);
  const content=element('div');
  const status=element('p',undefined,'muted');
  status.setAttribute('role','status');
  dialog.append(header,content,status);
  document.body.append(dialog);

  let selected=null,session=null,language='',version=0,next=null,rows=[],detail=null,timer=null;
  const t=key=>copy[lang()==='ar'?'ar':'en'][key]||key;
  const active=state=>state==='queued'||state==='running';
  const date=stamp=>new Intl.DateTimeFormat(lang(),{dateStyle:'short',timeStyle:'short'}).format(stamp);
  const current=ticket=>dialog.open&&owner()===session&&ticket===version;
  function button(label,fn,cls){
    const node=element('button',label,cls);
    node.type='button';
    node.onclick=async()=>{
      node.disabled=true;
      try{await fn();}catch(e){report(e);}finally{node.disabled=false;}
    };
    return node;
  }
  function stop(){clearTimeout(timer);timer=null;}
  function schedule(){
    stop();
    const pending=selected?active(detail?.state):rows.some(row=>active(row.state));
    if(!dialog.open||document.hidden||!pending||(!selected&&rows.length>20))return;
    timer=setTimeout(()=>refresh(),4000);
  }
  function labelHeader(){
    heading.textContent=t(selected?'detail':'list');
    close.setAttribute('aria-label',t('close'));
  }
  function time(stamp){
    const el=element('time',date(stamp),'meta');el.dateTime=new Date(stamp).toISOString();return el;
  }
  function drawList(){
    const list=element('ul',undefined,'run-list');
    for(const row of rows){
      const li=element('li'),link=button(row.title,()=>open(row.id),'run-title');
      li.append(link,element('span',t(row.state),'meta'),time(row.created));list.append(li);
    }
    content.replaceChildren(button(t('refresh'),()=>refresh()));
    if(rows.length)content.append(list);
    else content.append(element('p',t('empty'),'empty'));
    if(next)content.append(button(t('more'),()=>refresh(true)));
  }
  async function action(path,id){
    const user=session;
    stop();
    try{await request(path,{id});}catch(e){report(e);}
    if(dialog.open&&session===user&&owner()===user&&selected===id){
      await refresh();
      if(session===user&&owner()===user)await reload();
    }
  }
  function drawDetail(){
    const job=detail;
    const controls=element('div',undefined,'actions');
    controls.append(button(t('back'),()=>open()),button(t('refresh'),()=>refresh()));
    content.replaceChildren(controls,element('h3',job.title,'run-prompt'));
    if(job.source){
      const label=t('source')+' · '+job.source.title+(job.source.archived?' · '+t('archived'):'');
      if(!job.source.archived && openSource){
        content.append(button(label,()=>{dialog.close();openSource(job.source.thread,job.source.entry);}));
      }else content.append(element('p',label,'meta'));
    }
    if(job.context?.message)content.append(element('p',t('referenceMessage'),'meta'));
    if(job.context?.attachment)content.append(element('p',t('attachment')+' · '+job.context.attachment,'meta'));
    const timeline=element('ol',undefined,'run-timeline');
    for(const event of job.events){
      const line=element('li');line.append(element('span',t(event.state)),document.createTextNode(' · '),time(event.created));timeline.append(line);
    }
    content.append(element('h3',t('timeline')),timeline);
    if(job.state==='draft'){
      if(enabled())content.append(button(t('start'),()=>action('/api/agent/submit',job.id),'primary'));
      else content.append(element('p',t('offline'),'muted'));
    }
    if(job.state==='queued')content.append(button(t('cancel'),()=>action('/api/agent/cancel',job.id)));
    if(job.state==='cancelled')content.append(element('p',t('restored'),'muted'));
    if(job.state==='uncertain')content.append(element('p',t('review')),element('p',t('reference')+' · '+job.id,'meta'));
    if(job.state==='complete'){
      const isSite=job.format==='site';
      const extension=isSite?'zip':job.format;
      const download=element('a',t('download')+' (.'+extension+')');
      download.href='/api/agent/artifact?'+new URLSearchParams({id:job.id});
      download.download=isSite?'lord-ai-site.zip':'lord-ai-result.'+extension;
      content.append(element('h3',t('result')));
      if(job.csv){
        const {before,after,columns}=job.csv;
        const fmt=new Intl.NumberFormat(lang());
        const result=lang()==='ar'?'صفوف النتيجة: '+fmt.format(after)+' · الأعمدة: '+fmt.format(columns):'Result rows: '+fmt.format(after)+' · Columns: '+fmt.format(columns);
        const source=before===null?'':(lang()==='ar'?'صفوف الملف الأصلي: ':'Source rows: ')+fmt.format(before)+' · ';
        content.append(element('p',source+result,'meta'));
      }
      if(isSite){
        const preview=element('a',lang()==='ar'?'افتح معاينة الصفحة':'Open website preview');
        preview.href='/api/agent/site-preview?'+new URLSearchParams({id:job.id});
        preview.target='_blank';preview.rel='noopener noreferrer';
        const links=element('div',undefined,'actions');links.append(preview,download);content.append(links);
      }else content.append(element('p',job.result,'result'),download);
    }
  }
  async function refresh(append=false){
    const ticket=++version;
    stop();
    try{
      if(selected){
        const data=await request('/api/agent/run?id='+encodeURIComponent(selected));
        if(!current(ticket))return;
        const changed=detail?.state!==data.state||detail?.events.length!==data.events.length||
          detail?.source?.title!==data.source?.title||detail?.source?.archived!==data.source?.archived;
        detail=data;if(changed)drawDetail();
      }else{
        const cursor=append?next:null;
        const data=await request('/api/agent/runs'+(cursor?'?before='+encodeURIComponent(cursor):''));
        if(!current(ticket))return;
        const changed=append||Boolean(status.textContent)||next!==data.next||rows.length!==data.items.length||
          rows.some((row,i)=>row.id!==data.items[i]?.id||row.state!==data.items[i]?.state);
        rows=append?[...rows,...data.items]:data.items;
        next=data.next;if(changed)drawList();
      }
      status.textContent='';
    }catch(error){
      if(!current(ticket))return;
      if(error.message==='login'){dialog.close();return;}
      if(error.message==='not_found'){detail=null;rows=[];}
      status.textContent=t('failed');
      if(!detail&&!rows.length)content.replaceChildren(button(t('back'),()=>open()),button(t('refresh'),()=>refresh()));
    }finally{if(current(ticket))schedule();}
  }
  async function open(id=null){
    if(!owner())return;
    stop();
    selected=id;session=owner();language=lang();detail=null;rows=[];next=null;
    labelHeader();content.replaceChildren();status.textContent=t('loading');
    if(!dialog.open)dialog.showModal();
    await refresh();
  }
  function sync(){
    if(!dialog.open)return;
    if(!owner()||session!==owner()){dialog.close();return;}
    if(language!==lang()){
      language=lang();labelHeader();
      if(detail)drawDetail();else if(!selected)drawList();
    }
  }
  dialog.addEventListener('close',()=>{
    stop();version++;session=null;selected=null;detail=null;rows=[];next=null;
    content.replaceChildren();status.textContent='';
  });
  document.addEventListener('visibilitychange',()=>{
    if(!dialog.open||document.hidden){stop();return;}
    if(selected||rows.length<=20)refresh();
  });
  return {open,sync};
}
