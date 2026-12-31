export function repeatPanel({d,root,field,button,add,row,send,open,current,tr:t,roles,launch}){
 if(!d.repeatable?.length||!roles.length||d.runtime?.schedules===0)return;
 const card=add('details'),title=add('summary',t('كرّر مهمة ناجحة','Repeat Anything'));card.append(title);
 const source=field(card,t('آخر المهام المكتملة','Recent completed tasks'),d.repeatable[0].id,
   d.repeatable.map(v=>[v.id,new Date(v.created).toLocaleDateString()+' · '+v.title.slice(0,90)]));
 const brief=field(card,t('راجع تعليمات العملية','Review the instructions'),'','area');
 const role=field(card,t('المتخصص','Specialist'),'',roles);
 const project=field(card,t('سياق المشروع','Project context'),'', [['',t('بدون مشروع','No project')],...d.projects.map(p=>[p.id,p.name])]);
 card.append(add('small',t('التكرار يبدأ بتعليماتك فقط وسياق المشروع لو اخترته. راجع أي اعتمادات على ملفات. لن تنتقل مرفقات أو موافقات قديمة.','Runs use the reviewed brief and optional project context. Check file dependencies. Attachments and prior approvals are excluded.')));
 const date=field(card,t('موعد البدء بالتوقيت المحلي','First run, local time'),'','datetime-local'),
   period=field(card,t('التكرار','Frequency'),'86400000',[[0,t('مرة','Once')],[3600000,t('كل ساعة','Hourly')],[86400000,t('يوميًا','Daily')],[604800000,t('أسبوعيًا','Weekly')]]);
 const refresh=()=>{
  const item=d.repeatable.find(x=>x.id===source.value);
  brief.value=item.title.slice(0,1500);
  role.value=roles.some(([r])=>r===item.role)?item.role:roles[0][0];project.value='';
 };
 source.onchange=refresh;refresh();
 let prior,key;
 card.append(row(button(t('افتح الأصل','Open original'),()=>launch(source.value)),button(t('احفظ الجدول','Save repeat'),async()=>{
  if(!current())return;
  const due=new Date(date.value).getTime();
  if(!brief.value.trim()||!Number.isSafeInteger(due)||due<=Date.now()){date.focus();date.required=true;date.min=new Date(Date.now()-new Date().getTimezoneOffset()*60000+60000).toISOString().slice(0,16);date.reportValidity();return}
  const data={source:source.value,title:brief.value,project:project.value,role:role.value,period:Number(period.value),due};
  if(prior!==JSON.stringify(data)){prior=JSON.stringify(data);key=crypto.randomUUID()}
  await send('repeat',{...data,request:key});
  if(current())await open('routines');
 })));
 root.append(card);
}
