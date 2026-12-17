// Never copy instructions, links or descriptions from a skills provider into
// a prompt. A draft goes through the usual task form, quota and approvals.
function templates(t){
  return {
    'creative-project':[t('الهوية البصرية','Visual identity'),t('اقترح اتجاهين للهوية البصرية واشرح الألوان والخطوط المناسبة.','Suggest two visual identity directions and explain the color and type choices.')],
    'diagram-maker':[t('المخططات','Diagrams'),t('ارسم خطوات العمل في مخطط نصي بصيغة Mermaid ووضّح نقاط القرار.','Map the workflow in Mermaid and explain its decision points.')],
    visualize:[t('عرض البيانات','Data visualization'),t('اختر أنسب طريقة لعرض الأرقام، ولخّص الاتجاهات في جدول.','Choose a chart for these values and summarize the trends in a table.')],
    'meme-maker':[t('أفكار الميمز','Meme ideas'),t('اقترح ثلاث أفكار أصلية لميم مع نص قصير لكل فكرة.','Propose three original meme concepts with short captions.')],
    summarize:[t('التلخيص','Summaries'),t('لخّص النص التالي وحدّد أهم القرارات والأسئلة المفتوحة.','Summarize the following text, key decisions and open questions.')],
    weather:[t('الطقس','Weather'),t('راجع توقعات الطقس للمدينة والتاريخ المطلوبين واذكر المصدر ووقت التحديث.','Check the forecast for the requested city and date and cite the source and update time.')],
    github:[t('مراجعة تذاكر GitHub','GitHub issue review'),t('راجع التذكرة المرفقة واقترح إصلاحًا واختبارًا دون تعديل المستودع.','Review the supplied issue and propose a fix and test without modifying the repository.')],
    blogwatcher:[t('متابعة المدوّنات','Blog updates'),t('لخّص آخر تحديثات المدوّنة مع تاريخ كل خبر ورابطه.','Summarize the latest posts with dates and links.')],
    gifgrep:[t('البحث عن GIF','GIF search'),t('اقترح عبارات بحث للعثور على صور GIF تناسب الفكرة.','Suggest search terms for GIFs that fit the concept.')],
    goplaces:[t('البحث عن الأماكن','Place search'),t('قارن الأماكن المقترحة وفق الموقع ومواعيد العمل واذكر المصادر.','Compare the suggested places by location and opening hours and cite the sources.')],
    'nano-pdf':[t('مراجعة PDF','PDF review'),t('راجع النص المستخرج من المستند واقترح تعديلات مرتبة حسب الصفحة.','Review the extracted document text and suggest changes by page.')],
    songsee:[t('التحليل الصوتي','Audio analysis'),t('اشرح الرسم الطيفي المرفق ووضّح حدود الاستنتاجات.','Explain the supplied spectrogram and the limits of the analysis.')]
  };
}

export function skills({root,request,tr:t,active,access,compose}){
  if(!active()||access?.skills!==true)return;
  const catalog=templates(t);
  const roles={platform:t('الإيجنت العام','General agent'),coding:t('البرمجة','Programming'),
    marketing:t('التسويق','Marketing'),research:t('البحث','Research'),data:t('تحليل البيانات','Data analysis')};
  const labels={eligible:t('مؤهلة','Eligible'),disabled:t('معطّلة','Disabled'),restricted:t('مقيّدة','Restricted'),
    missing:t('ينقصها تجهيز','Needs setup'),hidden:t('غير ظاهرة للإيجنت','Hidden from agent')};
  const reasons={software:t('برنامج مساعد','supporting software'),service:t('ربط خدمة','service connection'),
    settings:t('إعدادات الخدمة','service settings'),system:t('نظام تشغيل متوافق','compatible system'),
    files:t('ملفات المهارة','skill files')};
  function el(tag,txt='',cls=''){
    const n=document.createElement(tag);n.textContent=txt;n.className=cls;return n;
  }
  function field(parent,title,options){
    const label=el('label',title),input=el(options?'select':'input');
    if(options){
      for(const [id,text] of Object.entries(options)){
        const opt=el('option',text);opt.value=id;input.append(opt);
      }
      input.value=Object.keys(options)[0];
    }else{input.type='search';input.value=''}
    label.append(input);parent.append(label);return input;
  }
  const panel=el('section','','engine-panel'),picker=el('div','','suite-row'),results=el('div','','engine-result');
  const status=el('p','','muted');status.setAttribute('role','status');
  const visible=Object.fromEntries(Object.entries(roles).filter(([id])=>id==='platform'||access[id]===true));
  const agent=field(picker,t('مهارات الإيجنت','Skills for agent'),visible);
  const load=el('button',t('عرض المهارات','Check skills'));load.type='button';picker.append(load);
  const current=()=>active()&&panel.isConnected;
  function display({role,items}){
    if(role!==agent.value||!Array.isArray(items)||items.length>Object.keys(catalog).length||
      new Set(items.map(x=>x.id)).size!==items.length||items.some(x=>!Object.hasOwn(catalog,x.id)||
        !Object.hasOwn(labels,x.state)||!Array.isArray(x.missing)||x.missing.some(k=>!Object.hasOwn(reasons,k))||
        x.state==='eligible'&&x.missing.length))throw Error('unverified');
    if(!items.length){
      status.textContent=t('لم تُرجع المساحة مهارات من القائمة المعتمدة لهذا الإيجنت.','No approved skills reported for this agent.');
      return;
    }
    const ready=items.filter(x=>x.state==='eligible').length;
    status.textContent=t('المهارات المؤهلة من المجموعة المعتمدة','Eligible skills in the approved catalog')+' · '+ready+' / '+items.length;
    const controls=el('div','','suite-row'),list=el('div','','engine-result');
    const query=field(controls,t('ابحث عن مهارة','Search skills'));
    const filter=field(controls,t('الحالة','Status'),{all:t('الكل','All'),eligible:labels.eligible,
      other:t('غير مؤهلة','Unavailable')});
    results.append(controls,list);
    function render(){
      list.replaceChildren();
      const needle=query.value.toLowerCase().trim();
      const ordered=items.filter(x=>(filter.value==='all'||(filter.value==='eligible')===(x.state==='eligible'))&&
        (x.id+' '+catalog[x.id][0]).toLowerCase().includes(needle))
        .sort((a,b)=>Number(b.state==='eligible')-Number(a.state==='eligible'));
      if(!ordered.length)list.append(el('small',t('لا توجد نتائج مطابقة.','No matching skills.')));
      for(const {id,state,missing} of ordered){
        const [name,example]=catalog[id];
        const row=el('div','','suite-row');
        row.append(el('strong',name),el('small',id),el('span',labels[state]));
        if(missing.length)row.append(el('small',t('المطلوب','Requires')+' · '+missing.map(k=>reasons[k]).join(' · ')));
        if(state==='eligible'){
          const summary=el('summary',t('اقتراح لمهمة','Task idea')),details=el('details');
          const draft=t('استعن بمهارة '+id+' إذا سمحت الأدوات المتاحة. ','Use the '+id+' skill if the available tools allow it. ')+
            example+'\n'+t('التفاصيل','Details')+' — ';
          details.append(summary,el('p',draft));
          if(role!=='platform'&&compose){
            const use=el('button',t('افتح مسودة للمراجعة','Review task draft'));
            use.type='button';
            use.onclick=async()=>{
              if(use.disabled||!current()||!use.isConnected||role!==agent.value||load.disabled)return;
              use.disabled=true;
              try{await compose(role,draft)}
              catch{if(current())status.textContent=t('تعذّر فتح المسودة.','Could not open the draft.')}
              finally{use.disabled=false}
            };
            details.append(use);
          }else{
            const copy=el('button',t('انسخ المسودة','Copy draft'));
            copy.type='button';
            copy.onclick=async()=>{
              if(copy.disabled||!current()||!copy.isConnected||role!==agent.value||load.disabled)return;
              copy.disabled=true;
              try{
                await navigator.clipboard.writeText(draft);
                copy.textContent=t('تم نسخ المسودة','Draft copied');
              }catch{copy.textContent=t('حدّد نص المسودة وانسخه يدويًا','Select the draft and copy it manually')}
              finally{copy.disabled=false}
            };
            details.append(copy);
          }
          row.append(details);
        }
        list.append(row);
      }
    }
    query.oninput=filter.onchange=render;render();
  }
  agent.onchange=()=>{status.textContent='';results.replaceChildren()};
  load.onclick=async()=>{
    if(!current()||load.disabled||!Object.hasOwn(visible,agent.value))return;
    const role=agent.value;
    results.replaceChildren();agent.disabled=load.disabled=true;results.setAttribute('aria-busy','true');
    status.textContent=t('جاري فحص مهارات الإيجنت. قد يستغرق التشغيل دقيقة.','Checking this agent’s skills. Startup can take a minute.');
    try{
      const result=await request('/api/agent-skills',{action:'skills.status',role});
      if(current()&&agent.value===role)display(result);
    }catch(e){
      if(!current()||agent.value!==role)return;
      results.replaceChildren();
      status.textContent=e?.message==='workspace_busy'?t('انتظر انتهاء المهمة أو التحكم الخاص ثم أعد الفحص.','Check again when the task or private session ends.'):
        e?.message==='forbidden'||e?.message==='service_disabled'?t('دليل المهارات غير متاح لهذا الحساب.','Skill catalog unavailable for this account.'):
        t('تعذّر التحقق من المهارات. حاول مرة أخرى لاحقًا.','Unable to verify skills. Try again later.');
    }finally{agent.disabled=load.disabled=false;results.setAttribute('aria-busy','false')}
  };
  panel.append(el('strong',t('دليل المهارات','Skill catalog')),
    el('small',t('يفحص الدليل مهارات مختارة في مساحتك دون خصم مهمة. تظهر المهارة كمؤهلة عندما يبلغ المحرك أنها متاحة للإيجنت. يظل التنفيذ مرتبطًا بالأدوات المسموحة والموافقات. يمكنك مراجعة المسودة قبل تشغيلها من حصتك.',
      'Check selected skills in your workspace without using a task credit. Eligible means the engine lists the skill for this agent. Tool permissions and approvals still apply. Review each draft before spending a task credit.')),
    picker,status,results);
  root.append(panel);
}
