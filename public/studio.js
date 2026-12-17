const add=(tag,value='',cls='')=>{const n=document.createElement(tag);n.className=cls;n.textContent=value;return n};
const dt=t=>new Date(t).toLocaleString();
const timeUTC=t=>new Date(t).toISOString().replace(/[-:]/g,'').split('.')[0]+'Z';
function calendar(r){
  const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Lord AI//Tasks//EN','BEGIN:VEVENT','UID:'+r.id+'@lordai.net',
    'DTSTAMP:'+timeUTC(Date.now()),'DTSTART:'+timeUTC(r.due),'SUMMARY:'+r.title.slice(0,100).replace(/[\\,;]/g,c=>'\\'+c).replace(/\r?\n/g,'\\n')];
  if(r.period)lines.push('RRULE:FREQ='+({3600000:'HOURLY',86400000:'DAILY',604800000:'WEEKLY'})[r.period]);
  const a=add('a');a.download='lord-task.ics';a.href=URL.createObjectURL(new Blob([[...lines,'END:VEVENT','END:VCALENDAR',''].join('\r\n')],{type:'text/calendar'}));
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000);
}
function runCell(code,target){
  return new Promise(resolve=>{
    const frame=add('iframe');frame.hidden=true;frame.sandbox='allow-scripts';
    const channel=new MessageChannel();
    const timer=setTimeout(()=>finish('Timeout'),6000);
    function finish(text){clearTimeout(timer);frame.remove();channel.port1.close();target.textContent=text||'✓';resolve()}
    channel.port1.onmessage=e=>finish(String(e.data).slice(0,16000));
    frame.onload=()=>frame.contentWindow.postMessage(code,'*',[channel.port2]);
    frame.src='/api/code-cell';target.append(frame);
  });
}
export function taskStudio({request,video,lang,user,refresh,show,report}){
 const tr=(ar,en)=>lang()==='ar'?ar:en;
 const trigger=document.getElementById('openStudio');
 const modal=add('dialog','','suite-dialog'),status=add('p','','muted'),content=add('section','','suite-panel');
 modal.setAttribute('aria-labelledby','tools-heading');document.body.append(modal);
 let owner='',serial=0,tab='start',selected='',draft='',role='coding',timer;
 function button(label,fn,cls=''){
   const b=add('button',label,cls);b.type='button';
   b.onclick=async()=>{if(b.disabled||owner!==user()?.handle)return;b.disabled=true;
     try{await fn()}catch(e){status.textContent=tr('تعذر إتمام الطلب. راجع البيانات والحصة أو حدّث القائمة.','Unable to complete this request. Check the values, quota or refresh.');report(e)}
     finally{b.disabled=false}};
   return b;
 }
 function field(parent,label,value='',type='text',max=1500){
   const wrap=add('label',label),input=add(type==='area'?'textarea':Array.isArray(type)?'select':'input');
   if(Array.isArray(type)){for(const [v,n] of type)input.add(new Option(n,v))}
   else if(type==='area')input.rows=5;
   else input.type=type;
   input.value=value;input.maxLength=max;wrap.append(input);parent.append(wrap);return input;
 }
 const row=(...nodes)=>{const group=add('div','','suite-row');group.append(...nodes);return group};
 const send=(action,data={})=>request('/api/studio',{action,...data});
 function sync(){
   const handle=user()?.handle||'';
   if(owner!==handle){
     modal.close();serial++;owner=handle;draft='';selected='';role='coding';content.replaceChildren();
   }
   trigger.hidden=!handle;trigger.textContent=tr('أدوات العمل','Work tools');
   if(handle&&location.hash==='#tools'){history.replaceState(null,'','#agent');open('links').catch(report)}
 }
 async function open(section='start'){
   if(!user()||owner!==user().handle)return;
   const token=++serial;tab=section;
   const d=await request('/api/studio');
   if(serial!==token||owner!==user()?.handle)return;
   if(!d.projects.some(p=>p.id===selected))selected='';
   const head=add('h2',tr('أدوات العمل','Work tools'));head.id='tools-heading';
   const close=button(tr('إغلاق','Close'),()=>modal.close());
   const tabs=row(),pending=d.reviews.filter(x=>x.state==='pending').length;
   for(const [key,label] of [['start',tr('المتخصصون','Specialists')],['workspace',tr('مساحة الإيجنت','Workspace')],['projects',tr('المشاريع','Projects')],['routines',tr('الجدول','Schedule')],['reviews',tr('الموافقات','Approvals')+(pending?' ('+pending+')':'')],['links',tr('الربط','Connections')],['code',tr('تشغيل كود','Run code')]]){
     const b=button(label,()=>open(key));b.setAttribute('aria-pressed',key===tab);tabs.append(b);
   }
   status.textContent='';status.setAttribute('role','status');
   modal.replaceChildren(row(head,close),tabs,content,status);content.replaceChildren();
   const launch=async id=>{modal.close();await refresh();if(owner===user()?.handle)await show(id)};
   const agents=[['coding',tr('البرمجة','Programming')],['marketing',tr('التسويق','Marketing')],['research',tr('البحث','Research')],['data',tr('تحليل البيانات','Data analysis')]];
   const access=d.engine?.access??{};
   const allowedAgents=agents.filter(([key])=>access[key]!==false);
   const current=()=>serial===token&&owner===user()?.handle;
   if(tab==='workspace'){
     const {workspacePanel}=await import('./engine-panel.js');
     if(!current())return;
     workspacePanel({root:content,request,tr,active:current,open,engine:d.engine||{access,enabled:false},show:id=>{role=id;return open('start')}});
     if(d.engine?.enabled&&access.preferences){
       const {preferences}=await import('./agent-preferences.js');
       if(!current())return;
       const root=add('div','','engine-panel');content.append(root);
       preferences({root,request,tr,active:current,access});
     }
   }
   if(tab==='start'&&!allowedAgents.length)content.append(add('p',tr('الباقة الحالية لا تشمل متخصصين.','This plan has no active specialists.')));
   if(tab==='start'&&allowedAgents.length){
     if(!allowedAgents.some(([k])=>k===role))role=allowedAgents[0][0];
     const group=row();content.append(group);
     const agent=field(group,tr('التخصص','Specialist'),role,allowedAgents);
     agent.onchange=()=>role=agent.value;
     const project=field(group,tr('المشروع','Project'),selected,[['',tr('بدون ذاكرة','No memory')],...d.projects.map(p=>[p.id,p.name])]);
     const track=add('div','','engine-thread'),follow=add('input'),line=add('label','','engine-choice');
     follow.type='checkbox';line.append(follow,add('span',tr('تابع جلسة هذا المتخصص في المشروع','Continue this specialist’s project session')));
     const reset=button(tr('ابدأ سياقًا جديدًا','Start a new thread'),async()=>{
       const projectId=project.value,roleId=agent.value;
       if(!projectId||!confirm(tr('فصل المحادثة السابقة لهذا المتخصص عن مهام المشروع المقبلة؟ لن تُحذف المهام السابقة.','Disconnect earlier conversation context for this specialist and project? Previous tasks will stay in history.')))return;
       await send('resetSession',{project:projectId,role:roleId});
       if(current()&&project.value===projectId&&agent.value===roleId){follow.checked=true;status.textContent=tr('ستبدأ الجلسة من جديد.','The next run starts a new thread.')}
     });
     track.append(line,add('small',tr('الاختيار يشمل المهام اليدوية اللي اتشغل فيها الخيار ده فقط. تعديل المشروع يبدأ سياقًا جديدًا. المواعيد تعمل في جلسات منفصلة.','Only opted-in manual runs share this thread. Editing the project starts a fresh thread. Scheduled runs always use separate sessions.')),row(reset));
     const adjust=()=>{follow.checked=false;track.hidden=!selected||!d.engine?.enabled||!access.continuity};
     agent.onchange=()=>{role=agent.value;adjust()};
     project.onchange=()=>{selected=project.value;adjust()};adjust();content.append(track);
     const title=field(content,tr('وصف المهمة','Task instructions'),draft,'area');
     title.oninput=()=>draft=title.value;
     content.append(add('small',tr('تُرفق ذاكرة المشروع المختار بكل تشغيل. تخصم المهام من حصتك المعتادة.','The selected project shares its notes with each run. Normal task quotas apply.')));
     const payload=()=>({title:title.value.trim(),role:agent.value,project:project.value||null});
     let key='',requestId='';
     content.append(button(tr('ابدأ الآن','Run now'),async()=>{
       if(!title.value.trim())return title.focus();
       const values={...payload(),...(!track.hidden&&follow.checked?{continuity:true}:{})},stamp=JSON.stringify(values);
       if(key!==stamp){key=stamp;requestId=crypto.randomUUID()}
       const result=await send('start',{...values,request:requestId});
       draft='';if(result.review)await open('reviews');else await launch(result.id);
     },'primary'));
     const schedule=row();content.append(schedule);
     const at=field(schedule,tr('موعد محلي','Local start time'),'','datetime-local');
     const repeat=field(schedule,tr('التكرار','Repeat'),'0',[['0',tr('مرة واحدة','Once')],['3600000',tr('كل ساعة','Hourly')],['86400000',tr('كل ٢٤ ساعة','Every 24 hours')],['604800000',tr('كل ٧ أيام','Every 7 days')]]);
     schedule.append(button(tr('جدولة','Schedule task'),async()=>{
       const due=+new Date(at.value);
       if(!title.value.trim())return title.focus();
       if(!(due>Date.now()))return at.focus();
       await send('routine',{...payload(),period:Number(repeat.value),due});draft='';await open('routines');
     }));
   }
   if(tab==='projects'){
     const pick=field(content,tr('اختار مشروع','Select project'),selected,[['',tr('مشروع جديد','New project')],...d.projects.map(p=>[p.id,p.name])]);
     pick.onchange=()=>{selected=pick.value;open(tab).catch(report)};
     const p=d.projects.find(p=>p.id===selected);
     const name=field(content,tr('الاسم','Project name'),p?.name,'text',70);
     const memory=field(content,tr('ملاحظات دائمة ترسل للإيجنت مع مهام المشروع فقط','Saved notes shared only with this project’s tasks'),p?.memory,'area',5500);
     const actions=row(button(tr('حفظ المشروع','Save project'),async()=>{
       if(!name.value.trim())return name.focus();
       selected=(await send('project',{id:p?.id,updated:p?.updated,name:name.value,memory:memory.value})).id;
       await open('projects');
     },'primary'));content.append(actions);
     if(p){
       actions.append(button(tr('مهمة جديدة','New task'),()=>open('start')),button(tr('حذف','Delete'),async()=>{
         if(!confirm(tr('حذف المشروع وجدوله؟ هتفضل المهام السابقة ونسخ الملاحظات المرفقة بيها.','Delete this project and its schedules? Task history and attached snapshots will remain.')))return;
         await send('forget',{id:p.id,updated:p.updated});selected='';await open(tab);
       }));
       for(const t of d.recent.filter(x=>x.project===p.id))content.append(button(t.title.slice(0,100)+' · '+t.state+(t.continuity?tr(' · جلسة متصلة',' · Shared context'):''),()=>launch(t.id)));
     }
   }
   if(tab==='routines'){
     content.append(button(tr('جدولة مهمة جديدة','Schedule a task'),()=>open('start')));
     for(const r of d.routines){
       const action=async a=>{await send(a,{id:r.id});await open(tab)};
       const group=row(add('strong',r.title),add('span',r.role+' · '+dt(r.due)+' · '+(r.period?r.period/3600000+'h':tr('مرة','Once'))+' · '+(r.reason||(r.active?tr('نشطة','Active'):tr('متوقفة','Paused')))));
       if(r.last)group.append(button(tr('آخر مهمة','Last task'),()=>launch(r.last)));
       if(r.reason!=='done')group.append(button(r.active?tr('إيقاف','Pause'):tr('استئناف','Resume'),()=>action(r.active?'pause':'resume')),button(tr('للتقويم','Calendar'),()=>calendar(r)));
       group.append(button(tr('إزالة','Remove'),()=>confirm(tr('حذف الجدول؟','Remove schedule?'))&&action('remove')));content.append(group);
     }
   }
   if(tab==='reviews'){
     content.append(button(tr('تحديث','Refresh'),()=>open(tab)));
     if(!d.reviews.length)content.append(add('p',tr('لا توجد طلبات موافقة.','No approvals requested.')));
     for(const r of d.reviews){
       const group=row(add('strong',r.kind==='tool'?tr('خطوة في المتصفح','Browser action'):tr('تشغيل المهمة','Run task')),add('span',r.state+' · '+dt(r.created)),add('pre',r.detail));
       if(r.state==='pending'){
         const decide=async action=>{
           await send(action,{id:r.id});
           if(action==='approve'&&r.kind==='task')await launch(r.job);else await open(tab);
         };
         group.append(add('small',tr('تنتهي في ','Expires ')+dt(r.expires)),button(tr('موافقة لمرة واحدة','Approve once'),()=>decide('approve'),'primary'),button(tr('رفض','Decline'),()=>decide('decline')));
       }
       content.append(group);
     }
   }
   if(tab==='links'){
     if(d.reader){
       content.append(add('strong',tr('قراءة صفحة بالمتصفح','Read a webpage')),
         add('small',tr('استخدم رابط HTTPS عام من غير بيانات دخول أو معاملات. القراءة بتستخدم مهمة واحدة. وافق على الرابط خلال ٤٥ ثانية من ظهور الطلب.','Use a public HTTPS link without credentials or query parameters. This uses one task. Confirm the address within 45 seconds of the prompt.')),
         add('small',tr('بنقرأ النص في نافذة مؤقتة بدون تسجيل دخول أو سكربتات أو تحويل لرابط تاني. بعض الصفحات محتواها مش هيظهر بالكامل.','The temporary browser reads text without sign-in, page scripts or redirects. Some sites may show only part of their content.')));
       const address=field(content,tr('رابط الصفحة','Page URL'),'','url',700);address.dir='ltr';address.placeholder='https://example.com/';
       const question=field(content,tr('مطلوب من الصفحة','Question about the page'),tr('لخص الصفحة واذكر العنوان.','Give the title and summarize the page.'),'area',1200);
       let stamp='',requestId='';
       content.append(button(tr('ابدأ القراءة','Start reading'),async()=>{
         const url=address.value.trim(),q=question.value.trim();
         if(!q)return question.focus();
         if(!/^https:\/\/[^\s\\?#@]+$/i.test(url)||!address.validity.valid){
           status.textContent=tr('استخدم رابط HTTPS عام بدون معاملات.','Enter a public HTTPS address without a query string.');address.focus();return;
         }
         const key=JSON.stringify([url,q]);
         if(stamp!==key){stamp=key;requestId=crypto.randomUUID()}
         try{
           const result=await send('page',{url,question:q,language:lang(),request:requestId});
           await launch(result.id);
         }catch(error){
           if(error.message!=='page_address')throw error;
           status.textContent=tr('راجع الرابط. روابط الدخول والعناوين الداخلية غير متاحة.','Check the address. Sign-in links and internal addresses are unavailable.');
         }
       },'primary'));
     }
     const check=add('p','','muted');check.setAttribute('role','status');
     content.append(add('strong',tr('فحص رفع الفيديو','Video upload check')),
       add('small',tr('يستخدم مقطع ألوان مدته ثانية ويحذفه النظام تلقائيًا ضمن الملفات المؤقتة. مفيش نشر.','Uses a one-second color sample. It expires with temporary files and is never published.')),
       button(tr('اختبار رفع خاص','Test private upload'),async()=>{
         try{await video.testUpload(msg=>check.textContent=msg);
           check.textContent=tr('نجح الرفع والفحص. لم يُنشر شيء.','Upload and processing passed. Nothing was published.');
         }catch(e){check.textContent=tr('تعذّر إكمال الفحص. ','Check failed. ')+check.textContent;throw e}
       }),check);
     const gh=action=>request('/api/links',{action});
     content.append(add('strong','GitHub'));
     if(d.github.login){
       content.append(row(add('span','@'+d.github.login),button(tr('فصل الحساب محليًا','Disconnect locally'),async()=>{await gh('disconnect');await open(tab)})));
     }else if(d.github.configured)content.append(button(tr('ربط حساب للقراءة','Connect for reading'),async()=>location.assign((await gh('connect')).url)));
     else content.append(add('p',tr('ربط الحساب محتاج إعداد تطبيق GitHub. تقدر تقرأ التذاكر العامة دلوقتي.','Account linking requires GitHub app setup. Public issue search is available.')));
     const name=field(content,tr('مستودع عام','Public repository'),'','text',142);name.placeholder='owner/repository';
     const results=add('div','','suite-panel');
     if(d.github.login)content.append(button(tr('مستودعاتي العامة','My public repositories'),async()=>{
       const {items}=await gh('repos');results.replaceChildren(...items.map(x=>button(x.name,()=>name.value=x.name)));
     }));
     content.append(button(tr('جلب التذاكر المفتوحة','Load open issues'),async()=>{
       const {items}=await request('/api/links',{action:'issues',repo:name.value.trim()});
       results.replaceChildren(add('strong',String(items.length)));
       for(const x of items)results.append(button(x.name,()=>{role='coding';draft=tr('حلل التذكرة واقترح حلًا واختبارًا. ','Analyze this issue and propose a fix and test. ')+x.name+'\n'+x.url;return open('start')}));
     }),results);
   }
   if(tab==='code'){
     content.append(add('p',tr('JavaScript في متصفحك بمهلة ثانيتين. مفيش اتصال بالشبكة أو ملفات المشروع.','JavaScript runs in your browser for up to two seconds with no network or project file access.')));
     const code=field(content,'JavaScript','const values = [2, 3, 5]\nreturn values.reduce((a, b) => a + b, 0)','area',12000);code.dir='ltr';code.spellcheck=false;
     const out=add('pre');out.dir='auto';out.setAttribute('role','status');
     content.append(button(tr('تشغيل معزول','Run isolated'),async()=>{out.textContent='…';await runCell(code.value,out)},'primary'),out);
   }
   if(!modal.open)modal.showModal();modal.scrollTop=0;
   clearTimeout(timer);
   if(tab==='reviews'&&d.reviews.some(r=>r.kind==='tool'&&r.state==='pending'))timer=setTimeout(()=>{if(modal.open)open('reviews').catch(report)},12000);
 }
 trigger.onclick=()=>open().catch(report);
 modal.onclose=()=>{serial++;clearTimeout(timer);content.replaceChildren()};
 return {open,sync};
}
