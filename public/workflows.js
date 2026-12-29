// The server owns both the cursor and the exact previous result. The client
// supplies a revision and optional guidance for the next text-only stage.
export function workflowPanel({prepareTask,root,field,button,add,row,request,launch,open,current,tr:t,status,enabled}){
  const recipes={
    editorial:[t('كتابة مستند','Write a document'),t('المخطط','Outline'),t('المسودة','Draft'),t('التحرير النهائي','Final edit')],
    launch:[t('حملة تسويق','Marketing campaign'),t('الجمهور والهدف','Audience & objective'),t('المواد والتجربة','Assets & test'),t('مراجعة الحملة','Campaign review')],
    release:[t('خطة إصدار برمجي','Software release plan'),t('النطاق','Scope'),t('خطة التنفيذ','Implementation plan'),t('التسليم والتراجع','Handover & rollback')],
    decision:[t('اتخاذ قرار','Make a decision'),t('المعايير','Criteria'),t('المقارنة','Comparison'),t('التوصية','Recommendation')]
  };
  const labels={
    draft:t('في انتظار موافقة المهمة','Task approval needed'),queued:t('في الانتظار','Queued'),
    running:t('قيد التنفيذ','Running'),complete:t('اكتمل','Complete'),review:t('جاهز للمراجعة','Ready for review'),
    cancelled:t('أُلغيت المهمة','Task cancelled'),closed:t('انتهى المسار','Ended'),
    paused:t('متوقف مؤقتًا','Paused'),uncertain:t('النتيجة غير مؤكدة','Unconfirmed')
  };
  const state=value=>labels[value]||t('راجع المهمة','Check task');
  const block=()=>add('div','','suite-panel');
  const heading=add('h3',t('مسارات العمل','Workflows'));
  heading.tabIndex=-1;
  let serial=0,stamp,pending,history=[],cursor;
  const api=async(body,receive)=>{
    if(!current())return;
    const call=++serial;
    try{
      const answer=await request('/api/workflows',body);
      if(current()&&serial===call){status.textContent='';receive(answer)}
    }catch(e){
      if(!current()||serial!==call)return;
      status.textContent=e.message==='conflict'?t('تغيرت المرحلة. حدّثها قبل الموافقة.','This step changed. Refresh before approving.'):
        ['monthly_cap','daily_task_cap','token_cap'].includes(e.message)?
          t('الرصيد لا يكفي لتشغيل مرحلة جديدة.','Your allowance cannot cover another step.'):
          t('تعذّر تأكيد العملية. راجع سجل المسارات قبل تكرارها.','Could not confirm this operation. Check your workflow history before trying again.');
    }
  };
  const refresh=id=>api({action:'get',id},show);
  const stop=f=>api({action:'cancel',id:f.id,revision:f.revision},show);
  function show(f){
    const names=recipes[f.recipe];
    heading.textContent=names[0];
    root.replaceChildren(row(heading,button(t('كل المسارات','All workflows'),home)),add('p',f.brief));
    const pills=add('div','','engine-chips');
    names.slice(1).forEach((name,i)=>{
      const chip=add('span',(i+1)+' · '+name+(f.steps[i]?.state==='complete'?' ✓':''));
      if(i===f.stage)chip.setAttribute('aria-current','step');
      pills.append(chip);
    });
    root.append(pills);
    for(const step of f.steps){
      const panel=add('details','','work-source');
      panel.open=step.stage===f.stage;
      const usage=step.tokenUsage;
      panel.append(add('summary',names[step.stage+1]+' · '+state(step.state)));
      if(step.text){
        const result=add('pre',step.text);result.dir='auto';result.tabIndex=0;
        panel.append(result);
      }
      if(usage)panel.append(add('small',(usage.estimated?'≈ ':'')+usage.tokens+' '+t('توكن','tokens')));
      if(step.approved)panel.append(add('small',t('تمت الموافقة','Approved')+' · '+new Date(step.approved).toLocaleString()));
      if(step.note)panel.append(add('p',t('توجيهك للمرحلة التالية','Your guidance for the next step')+' — '+step.note));
      panel.append(row(button(t('فتح المهمة','Open task'),()=>current()&&launch(step.job))));
      root.append(panel);
    }
    const bar=row(add('strong',state(f.state)),button(t('تحديث الحالة','Refresh status'),()=>refresh(f.id)));
    bar.setAttribute('aria-live','polite');root.append(bar);
    if(f.state==='draft')bar.append(button(t('مراجعة المهمة','Review task'),()=>open('reviews')));
    if(f.state==='review'&&enabled){
      root.append(add('small',t('راجع النتيجة كاملة. الموافقة تُرسلها للمرحلة التالية وتستهلك من رصيدك.','Review the full result. Approval shares it with the next step and uses your allowance.')));
      const note=field(root,t('توجيه اختياري للمرحلة التالية','Optional guidance for the next step'),'','area',340);
      note.rows=2;note.dir='auto';
      if(prepareTask)note.addEventListener('focus',prepareTask);
      const go=button(t('موافقة وبدء ','Approve and start ')+names[f.stage+2],
        async()=>{
          const value=note.value.trim();
          note.readOnly=true;
          try{await api({action:'approve',id:f.id,revision:f.revision,...(value?{note:value}:{})},show)}
          finally{note.readOnly=false}
        },'primary');
      root.append(go);
    }else if(!enabled&&f.state==='review'){
      root.append(add('small',t('الاستئناف غير متاح في الباقة أو مساحة العمل الحالية.','Resume is unavailable for the current plan or workspace.')));
    }
    if(f.stage<2&&f.state!=='closed'){
      root.append(button(t('إنهاء المسار هنا','End workflow here'),()=>{
        if(confirm(t('لن تبدأ مراحل أخرى. ستبقى المهمة الحالية ونتائجها دون تغيير.','End this workflow? The current task and its results will stay unchanged.')))return stop(f);
      }));
    }
    heading.focus();
    if(['running','queued'].includes(f.state))follow(f);
  }
  function follow(f){
    const frame=serial;
    setTimeout(()=>{
      if(!current()||frame!==serial)return;
      if(document.visibilityState!=='visible')return follow(f);
      api({action:'get',id:f.id},r=>r.revision!==f.revision?show(r):follow(f));
    },5500);
  }
  function home(){
    heading.textContent=t('مسارات العمل','Workflows');
    root.replaceChildren(heading,add('p',t('ثلاث مراحل تحفظ نتائجها. أنت تقرر متى تبدأ المرحلة التالية.','Three saved steps. You decide when to start the next one.')));
    if(enabled){
      const form=block();
      const recipe=field(form,t('اختر مسارًا','Choose a workflow'),'editorial',
        Object.entries(recipes).map(([key,[name]])=>[key,name]));
      const preview=add('div','','engine-chips');
      recipe.onchange=()=>preview.replaceChildren(...recipes[recipe.value].slice(1).map((n,i)=>add('span',(i+1)+' · '+n)));
      recipe.onchange();form.append(preview);
      const brief=field(form,t('الهدف والمعلومات المتاحة','Goal and available information'),'','area',1300);
      brief.dir='auto';
      if(prepareTask)brief.addEventListener('focus',prepareTask);
      form.append(add('small',t('مسار نصي فقط. كل مرحلة مهمة مستقلة تستهلك من رصيدك. يمكنك العودة من هذا التبويب.','Text only. Each step is a separate task that uses your allowance. Return here to continue.')));
      form.append(button(t('بدء المرحلة الأولى','Start first step'),async()=>{
        if(!brief.value.trim())return brief.focus();
        const key=JSON.stringify([recipe.value,brief.value]);
        if(key!==stamp){stamp=key;pending=crypto.randomUUID()}
        brief.disabled=recipe.disabled=true;
        try{await api({action:'start',recipe:recipe.value,brief:brief.value,request:pending},f=>{stamp=null;show(f)})}
        finally{brief.disabled=recipe.disabled=false}
      },'primary'));
      root.append(form);
    }else root.append(add('small',t('مسارات جديدة تتطلب تفعيل الإيجنت والاستئناف.','New workflows require agent and resume access.')));
    const list=block();
    root.append(row(add('strong',t('مساراتي المحفوظة','My saved workflows')),button(t('تحديث','Refresh'),()=>load())),list);
    function load(before){
      return api({action:'list',...(before?{before}:{})},page=>{
        history=before?[...history,...page.items]:page.items;
        cursor=page.next;
        list.replaceChildren();
        if(!history.length)list.append(add('small',t('لا توجد مسارات بعد.','No saved workflows yet.')));
        for(const item of history){
          const names=recipes[item.recipe];
          list.append(button(names[0]+' · '+names[item.stage+1]+' · '+state(item.state)+' — '+item.brief,()=>refresh(item.id)));
        }
        if(cursor)list.append(button(t('عرض المزيد','Show more'),()=>load(cursor)));
      });
    }
    void load();
  }
  home();
}
