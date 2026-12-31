export function runtimePanel({section,el,tr,request,active}){
 const pane=section(tr('سياسة التشغيل لكل باقة','Runtime policy by plan'));
 const msg=el('p'),body=el('div');msg.setAttribute('role','status');
 pane.append(el('p',tr('التغيير للطلبات التالية. تخفيض حدود الفريق يشمل الأدوار التي لم تحجز رصيدها بعد. تظل حدود الخادم والصلاحيات والرصيد سارية.','Changes apply to new work. Lower team caps also apply to turns awaiting a reservation. Server limits, permissions and balances still apply.')),body,msg);
 const labels={parallel:['المهام المتزامنة','Concurrent jobs'],contextBytes:['حجم سياق المشروع بالبايت','Project context bytes'],
 reply:['توكنات الرد','Reply tokens'],attachmentReply:['الرد مع مرفق','Reply with file'],maxTeam:['أعضاء الفريق بمن فيهم القائد','Team including lead'],
 autoLeadOutput:['رد قائد الفريق التلقائي بالتوكنات','Automatic team lead reply tokens'],
 autoSpecialistOutput:['رد كل متخصص تلقائي بالتوكنات','Automatic specialist reply tokens'],
 lead:['رصيد القائد','Lead budget'],specialist:['رصيد المتخصص','Specialist budget'],reserve:['احتياطي المراجعة','Review reserve'],
 history:['المهام المفتوحة في السياق','Pending tasks in context'],watchLimit:['عدد المصادر المتابَعة', 'Watched sources'],
 chatTurns:['عدد الردود المنقولة للمحادثة','Imported chat turns'],chatContextBytes:['سياق المحادثة المنقول بالبايت','Imported chat context in bytes'],
 reviewTokens:['حد توكنات كل مراجعة','Tokens per review'],reviewSeconds:['مهلة المراجعة بالثواني','Review timeout in seconds'],
 corrections:['جولات تصحيح النتيجة بعد التدقيق','Post-audit correction rounds'],laneReserve:['الحد الأدنى لحجز توكنات المهمة المتزامنة','Concurrent task token reserve'],
 resumes:['محاولات الاستئناف','Resume attempts'],partCeiling:['سقف كل عضو بالتوكنات','Tokens per team member'],
 workspaces:['مساحات الشركات','Business workspaces'],teamSeats:['المقاعد شاملة المالك والدعوات','Seats including owner and invitations'],
 teamStorageKB:['تخزين المساحة بالكيلوبايت','Workspace storage in KB'],schedules:['المهام المجدولة','Scheduled jobs']};
 async function send(data,selected){
  msg.textContent=tr('جارٍ المزامنة…','Syncing…');
  try{
   const {plans,fields}=await request('/api/admin/runtime',data);
   if(!active())return;
   const plan=el('select'),form=el('div',null,'suite-row'),save=el('button',tr('حفظ سياسة الباقة','Save plan policy'));
   plan.setAttribute('aria-label',tr('الباقة','Plan'));save.type='button';
   for(const p of plans)plan.add(new Option(p.plan,p.plan));
   if(selected)plan.value=selected;
   let generation=0;
   function render(){
    const rev=++generation;
    const p=plans.find(x=>x.plan===plan.value);form.replaceChildren();if(!p)return;
    const inputs={};
    for(const [k,[min,max,,options]] of Object.entries(fields)){
     const label=el('label',tr(...labels[k])),field=el(options?'select':'input');
     if(options)for(const n of options)field.add(new Option(n,n));
     else{field.type='number';field.min=min;field.max=max;field.required=true}
     field.value=p[k];inputs[k]=field;label.append(field);form.append(label);
    }
    const log=el('div'),diff=el('ul'),history=el('button',tr('النسخ السابقة','Prior versions'));
    const revision=el('p',tr('النسخة الحالية ','Current revision ')+p.revision);
    history.type='button';history.disabled=!p.revision;
    diff.setAttribute('aria-live','polite');
    function compare(){
     diff.replaceChildren();
     for(const [k,f] of Object.entries(inputs)){
      if(f.value!==String(p[k]))diff.append(el('li',tr(...labels[k])+tr(' من ',' from ')+p[k]+tr(' إلى ',' to ')+f.value));
     }
    }
    form.oninput=compare;
    let before;
    history.onclick=async()=>{
     history.disabled=true;
     try{
      const data=await request('/api/admin/runtime',{action:'history',plan:p.plan,before});
      if(!active()||rev!==generation||!form.isConnected)return;
      if(data.plan!==p.plan||data.revision!==p.revision)throw Error();
      if(!before)log.append(el('p',tr('المعاينة تملأ الحقول فقط. الحفظ ينشئ نسخة جديدة.','Preview fills the fields. Save to create a new revision.')));
      for(const v of data.versions){
       const preview=el('button',tr('معاينة النسخة ','Preview revision ')+v.revision);
       preview.type='button';
       preview.onclick=()=>{
        for(const [k,f] of Object.entries(inputs))f.value=v.settings[k];
        msg.textContent=tr('معاينة فقط، راجع الفروق قبل الحفظ.','Preview only. Check changes before saving.');
        compare();
       };
       const row=el('div',null,'suite-row');
       row.append(preview,el('span',v.revision?new Date(v.stamp).toLocaleString():tr('الإعداد الأصلي','Original settings')));
       log.append(row);before=v.revision;
      }
      history.hidden=!data.more;history.textContent=tr('نسخ أقدم','Older revisions');
     }catch{if(rev===generation&&form.isConnected)msg.textContent=tr('أعد فتح القسم لمراجعة آخر نسخة.','Reopen to review the latest revision.')}
     finally{history.disabled=false}
    };
    form.append(revision,diff,history,log);
    save.onclick=async()=>{
     const settings={};
     for(const [k,f] of Object.entries(inputs)){if(!f.reportValidity())return;settings[k]=Number(f.value)}
     plan.disabled=save.disabled=true;
     try{await send({action:'update',plan:p.plan,revision:p.revision,settings},p.plan)}
     finally{plan.disabled=save.disabled=false}
    };
   }
   plan.onchange=render;body.replaceChildren(plan,form,save);render();
   msg.textContent=selected?tr('حُفظت التغييرات','Changes saved'):'';
  }catch{msg.textContent=tr('تعذّر التحديث. أقفل القسم وافتحه لمراجعة آخر نسخة.','Update failed. Reopen to review the latest version.')}
 }
 pane.ontoggle=()=>{if(pane.open)send({action:'list'})};
}
