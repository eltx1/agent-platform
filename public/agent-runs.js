const labels={
  list:['مهامي','My tasks'],detail:['تفاصيل المهمة','Task details'],back:['كل المهام','All tasks'],
  close:['إغلاق','Close'],refresh:['تحديث','Refresh'],more:['عرض مهام أقدم','Show older tasks'],
  empty:['هتلاقي مهامك هنا أول ما تبدأ أو تحفظ مسودة.','Start a task or save a draft to see it here.'],
  showPrompt:['عرض الطلب بالكامل','Show full request'],hidePrompt:['اختصر الطلب','Collapse request'],
  loading:['جارٍ التحميل…','Loading…'],failed:['تعذّر التحديث. جرّب مرة تانية.','Could not refresh. Please try again.'],
  source:['المحادثة الأصلية','Source conversation'],archived:['مؤرشفة','Archived'],previous:['المهمة السابقة','Previous task'],
  timeline:['سجل المهمة','Task timeline'],result:['النتيجة','Result'],start:['تشغيل المهمة','Run task'],
  cancel:['إلغاء قبل التنفيذ','Cancel before execution'],offline:['تقدر تشغّل المسودة لما يتفعّل الوكيل.','You can run this draft when the agent is available.'],
  queued:['في الانتظار','Queued'],running:['قيد التنفيذ','Running'],cancelled:['أُلغيت قبل التنفيذ','Cancelled before execution'],
  draft:['مسودة','Draft'],complete:['اكتملت','Completed'],uncertain:['تحتاج مراجعة','Needs review'],
  'privacy-wait':['الإيجنت متوقف لحماية خصوصيتك. اقفل البيانات الحساسة واستأنف الإيجنت من المتصفح الخاص عشان تكمل المهمة.','Your agent is paused for privacy. Close sensitive pages, then resume the agent from your private browser to continue.'],
  capacity:['المهمة محفوظة ومستنية موارد متاحة. هتبدأ تلقائيًا من غير خصم إضافي.','Waiting for capacity. Your task will start automatically without another quota charge.'],
  maintenance:['المهمة محفوظة. هتكمل تلقائيًا لما التشغيل يرجع.','Your task is saved and will continue when service resumes.'],
  turn:['المهمة في الطابور. كل حساب بينفذ مهمة واحدة في نفس الوقت.','Queued for a fair turn. Each account runs one task at a time.'],
  pending:['تقدر تقفل النافذة وتتابع التنفيذ من «مهامي».','Close this window any time. You can check progress in My tasks.'],
  review:['تعذّر تأكيد النتيجة. احتفظنا بمعرّف المهمة للمراجعة ولم نكرر التنفيذ تلقائيًا.','We couldn’t confirm the result. The task ID is saved for review. We have not retried it automatically.'],
  reference:['معرّف المهمة','Task ID'],referenceMessage:['الرسالة المحددة مرفقة كمرجع','Selected message included as reference'],
  files:['ملفّا المقارنة','Source files'],attachment:['الملف المرجعي','Reference attachment'],restored:['أُعيدت حصة هذه المهمة إلى رصيد فترة الحجز.','The reserved task was returned to its original quota period.'],
  daily_task_cap:['استهلكت حصة المهام اليوم. راجع موعد التجديد في الباقات.','Daily task limit reached. Check Plans for the reset time.'],
  monthly_cap:['استهلكت حصة المهام لهذا الشهر.','Monthly task limit reached.'],
  cannot_cancel:['بدأ التنفيذ بالفعل.','This task has already started.'],actionError:['تعذّر تأكيد الإجراء. حدّث حالة المهمة.','Could not confirm this action. Refresh the task status.'],
  print:['طباعة أو حفظ PDF','Print / Save PDF'],
  download:['نزّل الملف','Download file'],copy:['نسخ','Copy'],copied:['تم النسخ','Copied'],
  copyError:['تعذّر النسخ. حدّد النص وانسخه يدويًا.','Could not copy. Select the text and copy it manually.'],
  followUp:['كمّل على النتيجة','Continue from result'],website:['افتح معاينة الصفحة','Open website preview'],
  inputRows:['صفوف الملف الأصلي','Source rows'],outputRows:['صفوف النتيجة','Result rows'],columns:['الأعمدة','Columns'],
  preview:['معاينة الجدول','Table preview'],partial:['المعاينة مختصرة. نزّل الملف لعرض الجدول كاملًا.','Showing a sample. Download the file for the full table.'],
  comparison:['نتيجة المطابقة','Reconciliation'],key:['المعرّف','Key'],amount:['المبلغ','Amount'],
  left_total:['إجمالي الملف الأول','First total'],right_total:['إجمالي الملف الثاني','Second total'],delta:['الفرق','Difference'],
  deltaNote:['الفرق يساوي إجمالي الملف الثاني ناقص إجمالي الأول.','Difference is the second total minus the first.'],
  left_rows:['صفوف الأول','First rows'],right_rows:['صفوف الثاني','Second rows'],reason:['السبب','Reason'],
  matched:['متطابق','Matched'],amount_changed:['فرق في المبلغ','Amount changed'],
  left_only:['في الملف الأول فقط','First file only'],right_only:['في الملف الثاني فقط','Second file only'],
  duplicates:['معرّفات متكررة جمعنا قيمها','Repeated keys summed before comparison']
};

// Only event codes are sent to the member. Never display raw gateway data,
// browser arguments, page contents or reasoning as progress messages.
const milestones={
  'task-review':['طلب موافقة على المهمة','Task approval requested'],
  'page-review':['طلب موافقة لفتح الصفحة','Permission requested to open the page'],
  'page-released':['أُرسل طلب فتح الصفحة','Page open request sent'],
  'page-read':['وصل نص الصفحة','Page text received'],
  'page-analysis':['بدأ تحليل الصفحة','Page analysis started'],
  'agent-request':['بدأ الإيجنت معالجة الطلب','Agent started processing a request'],
  'agent-response':['وصل رد للإيجنت','Agent received a response'],
  'browser-read':['طلب الإيجنت قراءة من المتصفح','Agent requested a browser read'],
  'browser-review':['طلب موافقة على خطوة بالمتصفح','Browser step submitted for approval'],
  'browser-released':['أُرسلت الخطوة المعتمدة للإيجنت','Approved step sent back to the agent'],
  'browser-blocked':['توقفت الخطوة بسبب صلاحيات المتصفح','Browser permissions blocked the step'],
  approved:['وافقت على الطلب','You approved the request'],
  declined:['رفضت الطلب','You declined the request'],
  expired:['انتهت مهلة الموافقة','Approval window closed']
};

function element(tag,text,cls){
  const node=document.createElement(tag);
  if(text!==undefined)node.textContent=text;
  if(cls)node.className=cls;
  return node;
}

function icon(name){
  const paths={
    back:'M20 12H4m7-7-7 7 7 7',close:'M6 6l12 12M18 6 6 18',
    refresh:'M20 5v5h-5M4 19v-5h5M20 10a8 8 0 0 0-15-2M4 14a8 8 0 0 0 15 2',
    download:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',copy:'M9 9h11v12H9zM5 16H3V3h12v2',
    followUp:'M20 19v-3a7 7 0 0 0-7-7H4m6-6L4 9l6 6',website:'M14 4h6v6m0-6L10 14M9 5H4v15h15v-5'
  };
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  const path=document.createElementNS(svg.namespaceURI,'path');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
  svg.classList.add('run-icon','icon-'+name);
  path.setAttribute('d',paths[name]);svg.append(path);
  return svg;
}

// All model output is text. Only a small set of presentation markers can create elements.
function documentView(text){
  const article=element('article',undefined,'run-document');
  article.dir='auto';
  const lines=text.split(/\r\n?|\n/);
  // Bound DOM size for long, densely formatted output without discarding any text.
  if(lines.length>1200){article.textContent=text;return article;}
  function inline(parent,value){
    let offset=0;
    for(const m of value.matchAll(/\*\*([^*\n]+)\*\*|`([^`\n]+)`/g)){
      parent.append(value.slice(offset,m.index),element(m[1]?'strong':'code',m[1]||m[2]));
      offset=m.index+m[0].length;
    }
    parent.append(value.slice(offset));
  }
  let list=null,paragraph=null;
  for(let i=0;i<lines.length;i++){
    const line=lines[i];
    const item=/^\s*(?:[-*+•]|([0-9٠-٩]{1,5})[.)])\s+(.+)$/.exec(line);
    if(item){
      const kind=item[1]?'ol':'ul';
      if(list?.localName!==kind){
        list=element(kind);article.append(list);
      }
      const li=element('li');
      if(item[1])li.value=Number(item[1].replace(/[٠-٩]/g,d=>String(d.charCodeAt(0)-0x660)));
      inline(li,item[2]);list.append(li);paragraph=null;continue;
    }
    list=null;
    if(!line.trim()){paragraph=null;continue;}
    if(/^\s*```/.test(line)){
      const start=++i;
      while(i<lines.length&&!/^\s*```\s*$/.test(lines[i]))i++;
      const pre=element('pre',lines.slice(start,i).join('\n'));
      pre.dir='ltr';article.append(pre);paragraph=null;continue;
    }
    const title=/^#{1,6}\s+(.+)$/.exec(line);
    if(title){
      const h=element('h4');h.dir='auto';inline(h,title[1]);article.append(h);paragraph=null;continue;
    }
    if(paragraph)paragraph.append('\n');
    else{paragraph=element('p');paragraph.dir='auto';article.append(paragraph);}
    inline(paragraph,line);
  }
  return article;
}

export function agentRuns({review,request,lang,owner,enabled,reload,report,openSource,followUp,canFollowUp=()=>true}){
  const dialog=element('dialog',undefined,'agent-runs');
  const heading=element('h2');
  heading.id='agentRunHeading';heading.tabIndex=-1;
  dialog.setAttribute('aria-labelledby',heading.id);
  const header=element('div',undefined,'dialog-head');
  const content=element('div',undefined,'run-content');
  const status=element('p',undefined,'run-status muted');
  status.setAttribute('role','status');
  const back=button('',()=>open(),'run-icon-button');
  const reloadButton=button('',()=>refresh(),'run-icon-button');
  const close=button('',()=>dialog.close(),'run-icon-button');
  back.append(icon('back'));reloadButton.append(icon('refresh'));close.append(icon('close'));
  header.append(back,heading,reloadButton,close);
  const announcement=element('span',undefined,'sr');
  announcement.setAttribute('role','status');
  dialog.append(header,status,content,announcement);
  document.body.append(dialog);

  let selected=null,session=null,language='',version=0,next=null,rows=[],detail=null,timer=null;
  const t=key=>labels[key]?.[lang()==='ar'?0:1]??key;
  const active=state=>state==='queued'||state==='running';
  const current=ticket=>dialog.open&&owner()===session&&ticket===version;
  const number=n=>new Intl.NumberFormat(lang()).format(n);

  function button(label,fn,cls){
    const node=element('button',label,cls);
    node.type='button';
    node.onclick=async()=>{
      if(!session||owner()!==session)return;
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
    timer=setTimeout(()=>refresh(),selected?2000:4000);
  }
  function labelHeader(){
    heading.textContent=t(selected?'detail':'list');
    back.hidden=!selected;
    for(const [control,label] of [[back,'back'],[reloadButton,'refresh'],[close,'close']]){
      control.title=t(label);control.setAttribute('aria-label',t(label));
    }
  }
  function time(stamp,precise=false){
    const date=new Date(stamp);
    const options={year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'};
    if(precise)options.second='2-digit';
    const el=element('time',date.toLocaleString(lang(),options),'meta');
    el.dateTime=date.toISOString();return el;
  }
  function badge(state){
    return element('span',t(state),'run-badge is-'+state);
  }
  function drawList(){
    const list=element('ul',undefined,'run-list');
    const focusId=document.activeElement?.dataset.runId;
    let focused;
    for(const [index,row] of rows.entries()){
      const li=element('li'),link=button('',()=>open(row.id),'run-title');
      const title=element('strong',row.title),state=badge(row.state),stamp=time(row.created);
      title.dir='auto';title.id='run-title-'+index;
      state.id='run-state-'+index;stamp.id='run-time-'+index;
      link.setAttribute('aria-labelledby',title.id);
      link.setAttribute('aria-describedby',state.id+' '+stamp.id);
      link.dataset.runId=row.id;
      if(row.id===focusId)focused=link;
      link.append(title,state,stamp);li.append(link);list.append(li);
    }
    content.replaceChildren(rows.length?list:element('p',t('empty'),'empty'));
    if(next)content.append(button(t('more'),()=>refresh(true),'run-more'));
    focused?.focus({preventScroll:true});
  }
  async function action(path,id){
    const user=session;
    stop();
    let failure;
    try{const response=await request(path,{id});if(response?.review&&owner()===user){dialog.close();await review();return}}catch(e){failure=e;}
    if(!dialog.open||session!==user||owner()!==user||selected!==id)return;
    await refresh();
    if(session!==user||owner()!==user)return;
    if(failure&&selected===id){
      status.textContent=t(['monthly_cap','daily_task_cap','offline','cannot_cancel'].includes(failure.message)?failure.message:'actionError');
    }
    await reload();
  }
  function summaryView(summary){
    const section=element('section',undefined,'run-comparison');
    const totals=element('dl');
    for(const [label,value] of [['left_total',summary.leftTotal],['right_total',summary.rightTotal],['delta',summary.delta]]){
      const part=element('div'),amount=element('dd',value);
      amount.dir='ltr';part.append(element('dt',t(label)),amount);totals.append(part);
    }
    const counts=element('ul');
    for(const [label,count] of [['matched',summary.matched],['amount_changed',summary.changed],['left_only',summary.leftOnly],['right_only',summary.rightOnly]]){
      const li=element('li');li.append(element('b',number(count)),t(label));counts.append(li);
    }
    const mapping=element('p',undefined,'muted');
    mapping.append(t('key')+' · ',element('bdi',summary.key),'  /  '+t('amount')+' · ',element('bdi',summary.amount));
    section.append(mapping,totals,element('p',t('deltaNote'),'muted'),counts);
    if(summary.duplicates)section.append(element('p',t('duplicates')+' · '+number(summary.duplicates),'muted'));
    return section;
  }
  function tableView(job){
    const wrap=element('div',undefined,'run-grid');
    wrap.tabIndex=0;wrap.setAttribute('role','region');wrap.setAttribute('aria-label',t('preview'));
    const table=element('table');
    if(job.summary)table.className='run-differences';
    const head=table.createTHead(),body=table.createTBody();
    for(const [i,row] of job.preview.entries()){
      const line=(i===0?head:body).insertRow();
      // Put the key, difference and explanation first on small screens.
      const columns=job.summary?[0,5,6,3,4,1,2]:row.keys();
      for(const j of columns){
        const value=row[j];
        const translate=job.summary&&(i===0||j===6)&&Object.hasOwn(labels,value);
        const cell=element(i===0?'th':'td');
        const text=element('bdi',translate?t(value):value);
        if(!i)cell.scope='col';
        if(/^[+-]?[0-9٠-٩]/.test(value))text.dir='ltr';
        cell.append(text);line.append(cell);
      }
    }
    wrap.append(table);return wrap;
  }
  function resultView(job){
    const block=element('section',undefined,'run-output');
    const top=element('div',undefined,'run-actions');
    const assets=element('div',undefined,'run-assets');
    const site=job.format==='site',csv=job.format==='csv';
    const query=new URLSearchParams({id:job.id});
    top.append(element('h3',t(job.summary?'comparison':'result')));
    function download(ext,office=false){
      const label=office?(csv?'Excel':'Word'):t('download');
      const link=element('a',undefined,office||(!job.office&&!site)?'primary':'');
      const name=element('span',label+' ');name.dir='auto';
      const suffix=element('bdi','(.'+ext+')');suffix.dir='ltr';
      name.append(suffix);link.append(name);
      link.href='/api/agent/artifact?'+query+(office?'&as='+ext:'');
      link.download=site?'lord-ai-site.zip':'lord-ai-result.'+ext;
      link.prepend(icon('download'));return link;
    }
    if(site){
      const preview=element('a',t('website'),'primary');
      preview.href='/api/agent/site-preview?'+query;
      preview.target='_blank';preview.rel='noopener noreferrer';
      preview.prepend(icon('website'));assets.append(preview);
    }else{
      if(job.office)assets.append(download(csv?'xlsx':'docx',true));
      const copy=button(t('copy'),async()=>{
        try{
          await navigator.clipboard.writeText(job.result);
          copy.textContent=t('copied');
          setTimeout(()=>copy.replaceChildren(icon('copy'),t('copy')),2200);
        }catch{status.textContent=t('copyError');}
      });
      copy.setAttribute('aria-live','polite');copy.prepend(icon('copy'));top.append(copy);
    }
    assets.append(download(site?'zip':job.format));
    block.append(top,assets);
    if(job.summary)block.append(summaryView(job.summary));
    if(job.csv){
      const {before,after,columns}=job.csv;
      const facts=[[t('outputRows'),after],[t('columns'),columns]];
      if(before!=null)facts.unshift([t('inputRows'),before]);
      block.append(element('p',facts.map(([text,value])=>text+' '+number(value)).join(' · '),'muted'));
    }
    if(site){
      // Render the validated description as plain text. Open the page only via the private preview endpoint.
      const raw=job.result.trim();
      const spec=JSON.parse(raw.match(/^```(?:json)?([\s\S]*)```$/i)?.[1]??raw);
      const card=element('div',undefined,'run-site');
      card.dir=spec.language==='ar'?'rtl':'ltr';card.lang=spec.language;
      card.append(element('strong',spec.brand),element('h4',spec.title),element('p',spec.summary));
      block.append(card);
    }else if(csv&&job.preview?.length){
      block.append(tableView(job));
      if(job.preview.length-1<job.csv?.after||job.preview[0].length<job.csv?.columns){
        block.append(element('p',t('partial'),'muted'));
      }
    }else{
      const article=csv?element('pre',job.result,'run-document'):documentView(job.result);
      block.append(article);
      if(!csv&&typeof window.print==='function'){
        assets.append(button(t('print'),()=>window.print()));
      }
    }
    if(followUp&&enabled()&&canFollowUp()&&!job.summary){
      const follow=button(t('followUp'),()=>{dialog.close();return followUp(job);},'run-follow-up');
      follow.prepend(icon('followUp'));block.append(follow);
    }
    return block;
  }
  function paintActivity(job){
    const updates=(job.activity??[]).filter(e=>Object.hasOwn(milestones,e.kind));
    const message=e=>milestones[e.kind][lang()==='ar'?0:1];
    const latest=content.querySelector('.run-live-step');
    latest.hidden=job.state!=='running'||!updates.length;
    latest.textContent=latest.hidden?'':message(updates.at(-1));
    const timeline=content.querySelector('.run-timeline');
    // Preflight decisions can share a millisecond with queue admission.
    // Keep execution events between running and completion on timestamp ties.
    const entries=[...job.events,...updates.map((e,i)=>({...e,
      preflight:e.kind==='task-review'||updates[i-1]?.kind==='task-review'&&['approved','declined','expired'].includes(e.kind)
    }))];
    const rank=e=>e.state==='draft'?0:e.preflight?1:e.state==='queued'?2:e.state==='running'?3:e.kind?4:5;
    entries.sort((a,b)=>a.created-b.created||rank(a)-rank(b));
    timeline.replaceChildren(...entries.map(e=>{
      const line=element('li',undefined,e.kind?'run-milestone':'');
      line.append(element('span',e.kind?message(e):t(e.state)),time(e.created,true));
      return line;
    }));
    announcement.textContent=latest.hidden?t(job.state):latest.textContent;
  }
  function drawDetail(){
    const job=detail;
    const info=element('div',undefined,'run-info');
    info.append(badge(job.state),time(job.created));
    const prompt=element('h3',job.title,'run-prompt');prompt.dir='auto';
    const context=element('div',undefined,'run-context');
    const lines=job.title.split(/\r\n?|\n/);
    if(job.title.length>220||lines.length>4){
      const excerpt=Array.from(lines.slice(0,4).join('\n')).slice(0,205).join('')+'…';
      let expanded=Boolean(content.querySelector('.run-expand[aria-expanded=true]'));
      const toggle=button('',()=>{expanded=!expanded;paint();},'run-expand');
      function paint(){
        prompt.textContent=expanded?job.title:excerpt;
        toggle.textContent=t(expanded?'hidePrompt':'showPrompt');toggle.setAttribute('aria-expanded',String(expanded));
      }
      paint();context.append(toggle);
    }
    if(job.source){
      const label=t('source')+' · '+job.source.title+(job.source.archived?' · '+t('archived'):'');
      if(!job.source.archived&&openSource){
        context.append(button(label,()=>{dialog.close();return openSource(job.source.thread,job.source.entry);}));
      }else context.append(element('p',label));
    }
    if(job.context?.previous)context.append(button(t('previous'),()=>open(job.context.previous)));
    if(job.context?.message&&!job.context.previous)context.append(element('p',t('referenceMessage')));
    if(job.context?.attachment){
      const ref=element('p',t(job.summary?'files':'attachment')+' · ');
      ref.append(element('bdi',job.context.attachment));context.append(ref);
    }
    const log=element('details',undefined,'run-log');
    log.open=content.querySelector('.run-log')?.open??active(job.state);
    const timeline=element('ol',undefined,'run-timeline');
    log.append(element('summary',t('timeline')),timeline);
    const previousScroll=content.scrollTop;
    const focusLog=document.activeElement?.matches('.run-log summary');
    content.replaceChildren(info,element('p',undefined,'run-live-step'),prompt,context);
    if(job.state==='draft'){
      if(enabled())content.append(button(t('start'),()=>action('/api/agent/submit',job.id),'primary'));
      else content.append(element('p',t('offline'),'muted'));
    }
    if(job.review){
      const item=job.review;
      const decide=async choice=>{
        if(!dialog.open||selected!==job.id||owner()!==session)return;
        try{await request('/api/studio',{action:choice,id:item.id})}catch(e){report(e)}
        if(dialog.open&&selected===job.id)await refresh();
      };
      content.append(element('strong',lang()==='ar'?'مطلوب موافقتك للخطوة دي':'This step needs your approval'),
        element('pre',item.detail,'file-text'),element('small',new Date(item.expires).toLocaleTimeString()),
        button(lang()==='ar'?'موافقة مرة واحدة':'Approve once',()=>decide('approve'),'primary'),
        button(lang()==='ar'?'رفض':'Decline',()=>decide('decline')));
    }
    if(job.state==='running'&&!document.getElementById('openBrowser').hidden){
      content.append(button(lang()==='ar'?'شاهد المتصفح':'View browser',()=>{
        if(!dialog.open||selected!==job.id||owner()!==session)return;
        document.getElementById('openBrowser').dispatchEvent(new CustomEvent('preview-task',{detail:job.id}));
      }));
    }
    if(job.waitingFor)content.append(element('p',t(job.waitingFor),'muted'));
    if(active(job.state))content.append(element('p',t('pending'),'muted'));
    if(job.state==='queued')content.append(button(t('cancel'),()=>action('/api/agent/cancel',job.id),'run-cancel'));
    if(job.state==='cancelled')content.append(element('p',t('restored'),'muted'));
    if(job.state==='uncertain')content.append(element('p',t('review')),element('p',t('reference')+' · '+job.id,'muted'));
    if(job.state==='complete')content.append(resultView(job));
    content.append(log);
    paintActivity(job);
    content.scrollTop=previousScroll;
    if(focusLog)log.firstElementChild.focus({preventScroll:true});
  }
  async function refresh(append=false){
    const ticket=++version;
    stop();
    try{
      if(selected){
        const data=await request('/api/agent/run?id='+encodeURIComponent(selected));
        if(!current(ticket))return;
        const changed=detail?.review?.id!==data.review?.id||detail?.waitingFor!==data.waitingFor||detail?.state!==data.state||detail?.events.length!==data.events.length||
          detail?.source?.title!==data.source?.title||detail?.source?.archived!==data.source?.archived;
        const progress=JSON.stringify(detail?.activity)!==JSON.stringify(data.activity);
        detail=data;
        if(changed)drawDetail();
        else if(progress)paintActivity(data);
      }else{
        const cursor=append?next:null;
        const data=await request('/api/agent/runs'+(cursor?'?before='+encodeURIComponent(cursor):''));
        if(!current(ticket))return;
        const changed=append||Boolean(status.textContent)||next!==data.next||rows.length!==data.items.length||
          rows.some((row,i)=>row.id!==data.items[i]?.id||row.state!==data.items[i]?.state);
        const firstNew=rows.length;
        rows=append?[...rows,...data.items]:data.items;
        next=data.next;if(changed)drawList();
        if(append)content.querySelectorAll('.run-title')[firstNew]?.focus();
      }
      status.textContent='';
    }catch(error){
      if(!current(ticket))return;
      if(error.message==='login'){dialog.close();return;}
      if(error.message==='not_found'){detail=null;rows=[];content.replaceChildren();}
      status.textContent=t('failed');
    }finally{if(current(ticket))schedule();}
  }
  async function open(id=null){
    if(!owner())return;
    stop();
    selected=id;session=owner();language=lang();detail=null;rows=[];next=null;
    labelHeader();content.replaceChildren();status.textContent=t('loading');announcement.textContent='';
    if(!dialog.open)dialog.showModal();
    heading.focus();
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
  // A fixed dialog clips long reports to its first page in print. Print only the
  // rendered document in normal page flow, even for asynchronous print dialogs.
  let paper=null;
  function clearPaper(){
    if(!paper)return;
    paper.remove();paper=null;document.body.classList.remove('printing-result');
  }
  window.addEventListener('beforeprint',()=>{
    const article=content.querySelector('article.run-document');
    if(!dialog.open||!article||owner()!==session||paper)return;
    paper=article.cloneNode(true);paper.classList.add('run-paper');
    document.body.append(paper);document.body.classList.add('printing-result');
  });
  window.addEventListener('afterprint',clearPaper);
  dialog.addEventListener('close',()=>{
    if(dialog.open)return;
    clearPaper();
    stop();version++;session=null;selected=null;detail=null;rows=[];next=null;
    content.replaceChildren();status.textContent='';announcement.textContent='';
  });
  document.addEventListener('visibilitychange',()=>{
    if(!dialog.open||document.hidden){stop();return;}
    if(selected||rows.length<=20)refresh();
  });
  return {open,sync};
}
