export function runtimePanel({section,el,tr,request,active}){
 const pane=section(tr('سياسة التشغيل لكل باقة','Runtime policy by plan'));
 const msg=el('p'),body=el('div');msg.setAttribute('role','status');
 pane.append(el('p',tr('التغيير للطلبات التالية. حدود الخادم والصلاحيات ورصيد الحساب تظل سارية.','Changes apply to new work. Server limits, permissions and account balances still apply.')),body,msg);
 const labels={parallel:['المهام المتزامنة','Concurrent jobs'],contextBytes:['حجم سياق المشروع بالبايت','Project context bytes'],
 reply:['توكنات الرد','Reply tokens'],attachmentReply:['الرد مع مرفق','Reply with file'],maxTeam:['أعضاء الفريق بمن فيهم القائد','Team including lead'],
 lead:['رصيد القائد','Lead budget'],specialist:['رصيد المتخصص','Specialist budget'],reserve:['احتياطي المراجعة','Review reserve'],
 history:['المهام المفتوحة في السياق','Pending tasks in context'],watchLimit:['عدد المصادر المتابَعة', 'Watched sources'],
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
   function render(){
    const p=plans.find(x=>x.plan===plan.value);form.replaceChildren();if(!p)return;
    const inputs={};
    for(const [k,[min,max,,options]] of Object.entries(fields)){
     const label=el('label',tr(...labels[k])),field=el(options?'select':'input');
     if(options)for(const n of options)field.add(new Option(n,n));
     else{field.type='number';field.min=min;field.max=max;field.required=true}
     field.value=p[k];inputs[k]=field;label.append(field);form.append(label);
    }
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
