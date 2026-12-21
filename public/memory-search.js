// Ephemeral view: never store the query, returned matches or note text in
// browser storage or the URL. All content is rendered through textContent.
export function memorySearch({root,request,current,roles,d,tr:t,add,button,field,row,launch,chat,project}){
  const rights=d.engine.access,enabled=d.engine.enabled;
  if(!rights.memory||!current())return;
  const roleNames=new Map([['platform',t('الوكيل العام','General agent')],...roles]);
  const kinds={
    project:t('مشروع','Project'),agent:t('ذاكرة الإيجنت','Agent note'),
    session:t('جلسة مشروع','Project session'),task:t('مهمة','Task'),chat:t('محادثة','Chat')
  };
  const fields={
    name:t('الاسم','Name'),note:t('الملاحظة','Note'),question:t('الطلب','Request'),answer:t('الرد','Reply')
  };
  const matches={
    literal:t('كلمات مطابقة','Keywords'),concept:t('معنى قريب','Related meaning'),
    context:t('سياق مشابه','Similar context'),index:t('فهرس الإيجنت','Agent index')
  };
  root.append(add('h3',t('بحث الذاكرة','Search your memory')),
    add('small',t('ابحث في ملاحظات المشاريع والمحادثات غير المؤرشفة ونتائج المهام والجلسات المتصلة. لا يشمل البحث الملفات أو سجلات الأدوات.',
      'Find project notes, unarchived chats, completed tasks and linked session results. Excludes attachments and tool logs.')));
  const q=field(root,t('ماذا تريد أن تتذكر؟','What do you want to recall?'),'','search',200);
  q.dir='auto';q.autocomplete='off';q.spellcheck=false;
  const filters=row();root.append(filters);
  const options=[['all',t('كل المصادر','All sources')],['chats',t('المحادثات','Chats')],['tasks',t('المهام المكتملة','Completed tasks')],
    ...(rights.continuity?[['sessions',t('جلسات المشاريع','Project sessions')]]:[]),
    ['projects',t('ملاحظات المشاريع','Project notes')],...d.projects.map(p=>['p:'+p.id,kinds.project+' · '+p.name]),
    ...(enabled?[...roleNames].map(([id,title])=>['agent:'+id,kinds.agent+' · '+title]):[])];
  const scope=field(filters,t('مصدر الذاكرة','Memory source'),'all',options);
  const mode=field(filters,t('طريقة البحث','Search method'),'hybrid',[
    ['hybrid',t('الكلمات والمعنى','Keywords and meaning')],['keyword',t('الكلمات فقط','Keywords only')]]);
  const assist=add('small');
  const include=add('label','','work-choice'),live=add('input');live.type='checkbox';
  include.append(live,add('span',t('ضم ملاحظات الوكلاء المباشرة','Include live agent notes')));
  const actions=row(),notice=add('small','','muted'),list=add('div','','suite-panel'),pages=row();
  notice.setAttribute('role','status');
  root.append(include,assist,actions,notice,list,pages);
  let revision=0,windowId=0;
  const clear=()=>{
    revision++;windowId++;
    notice.textContent='';list.replaceChildren();pages.replaceChildren();
    include.hidden=!enabled||scope.value!=='all';
    const checking=scope.value.startsWith('agent:')||!include.hidden&&live.checked;
    assist.textContent=checking?
      t('يوقظ الفحص مساحة الإيجنت للبحث في الملاحظات المصرّح بها فقط. قد يستغرق دقيقة.',
        'This wakes your workspace to check approved agent notes. It may take a minute.'):
      t('يعمل البحث محليًا على الخادم. يعتمد فهم المعنى على مفاهيم عربية وإنجليزية وسياق النصوص المتاحة.',
        'Search runs locally on the server. Meaning is estimated from Arabic and English concepts and patterns in your available text.');
  };
  scope.onchange=mode.onchange=q.oninput=live.onchange=clear;clear();
  const send=payload=>request('/api/work-tools',payload);
  const entry=(item,active)=>{
    const card=add('article','','work-source');
    const source=[kinds[item.kind],item.projectName,roleNames.get(item.role),item.at?new Date(item.at).toLocaleString():null].filter(Boolean);
    const excerpt=add('p',item.excerpt);excerpt.dir='auto';
    card.append(add('small',source.join(' · ')));
    if(item.title){const title=add('strong',item.title);title.dir='auto';card.append(title)}
    card.append(excerpt,add('small',fields[item.field]+' · '+matches[item.match]));
    const tools=row(),status=add('small');status.setAttribute('role','status');
    card.append(tools,status);
    if(item.kind==='agent'){
      tools.append(button(t('عرض الملاحظة الحالية','View current note'),async()=>{
        if(!active())return;
        status.textContent=t('جارٍ التحقق…','Checking…');
        try{
          const data=await request('/api/agent-memory',{role:item.role,action:'memory.get'});
          if(!active())return;
          if(data.role!==item.role||typeof data.note!=='string')throw Error();
          status.replaceChildren(add('pre',data.note||t('حُذفت الملاحظة.','Note removed.')));
        }catch{if(active())status.textContent=t('تعذّر التحقق من الملاحظة.','Could not verify this note.')}
      }));
    }else{
      tools.append(button(t('فتح المصدر','Open source'),()=>{
        if(!active())return;
        if(item.kind==='chat')return chat(item.thread,item.id);
        if(item.kind==='project')return project(item.id);
        return launch(item.id);
      }));
    }
    if(item.kind==='session'&&enabled)tools.append(button(t('تحقق من اتصال الجلسة','Check linked session'),async()=>{
      if(!active())return;
      status.textContent=t('جارٍ التحقق من جلسة الإيجنت…','Checking the agent session…');
      try{
        const result=await send({action:'recall.verify',id:item.id});
        if(active())status.textContent=result.found?
          t('الجلسة موجودة. المقتطف من نتيجة المهمة المحفوظة.','Session found. The excerpt comes from your saved result.'):
          t('لم نجد الجلسة الحية. النتيجة المحفوظة متاحة.','The live session was not found. The saved result remains available.');
      }catch{if(active())status.textContent=t('تعذّر تأكيد ارتباط الجلسة. حدّث البحث.','Could not verify the link. Refresh the search.')}
    }));
    return card;
  };
  async function find(before=null){
    if(!q.value.trim())return q.focus();
    const rev=++revision;
    const active=()=>current()&&rev===revision;
    const native=!before&&(scope.value.startsWith('agent:')||!include.hidden&&live.checked);
    notice.textContent=native?t('جارٍ فحص ملاحظات الإيجنت…','Checking live notes…'):t('جارٍ البحث…','Searching…');
    list.replaceChildren();pages.replaceChildren();
    try{
      const data=await send({action:'recall',mode:mode.value,scope:scope.value,query:q.value.trim(),native,before});
      if(!active())return;
      const total=data.matches.length;
      const page=offset=>{
        if(!active())return;
        const view=++windowId;
        const visible=()=>active()&&view===windowId;
        const limit=8;
        notice.textContent=(total?t('النتائج ','Results ')+(offset+1)+'–'+Math.min(total,offset+limit)+' / '+total:
          t('لا توجد نتائج في هذه الدفعة.','No matches in this batch.'))+
          t(' · المصادر المفحوصة ',' · Sources checked ')+data.examined+
          (native?t(' · الوكلاء المفحوصون ',' · Agents checked ')+data.notesChecked:'')+
          (data.indexes?.hybrid?t(' · فهارس هجينة ',' · Hybrid indexes ')+data.indexes.hybrid:'')+
          (data.indexes?.keyword?t(' · فهارس كلمات فقط ',' · Keyword-only indexes ')+data.indexes.keyword:'')+
          (data.indexes?.unknown?t(' · لم يتأكّد نوع الفهرس ',' · Index mode unavailable ')+data.indexes.unknown:'')+
          (data.incomplete?t(' · تعذّر فحص كل الوكلاء.',' · Some agent notes were unavailable.'):'');
        list.replaceChildren(...data.matches.slice(offset,offset+limit).map(item=>entry(item,visible)));
        pages.replaceChildren();
        if(offset)pages.append(button(t('السابق','Previous results'),()=>page(offset-limit)));
        if(offset+limit<total)pages.append(button(t('التالي','Next results'),()=>page(offset+limit)));
        if(data.next)pages.append(button(t('ابحث في سجلات أقدم','Search older records'),()=>visible()&&find(data.next)));
        if(before)pages.append(button(t('العودة للأحدث','Back to latest'),()=>visible()&&find()));
        notice.scrollIntoView?.({block:'nearest'});
      };
      page(0);
    }catch(e){
      if(!active())return;
      notice.textContent=e.message==='workspace_busy'?t('مساحة الإيجنت مشغولة. جرّب السجلات المحفوظة.','Workspace busy. Try saved records only.'):
        t('تعذّر البحث. راجع الكلمات أو حدّث أدوات العمل.','Search unavailable. Check the terms or refresh Work tools.');
    }
  }
  const run=button(t('ابحث في الذاكرة','Search memory'),()=>find(),'primary');
  actions.append(run,button(t('مسح البحث','Clear search'),()=>{q.value='';clear();q.focus()}));
  q.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();run.click()}};
}
