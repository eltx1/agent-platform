// Admin only. Each section loads its own bounded result page on demand.
export function financePanel({box,request,tr:t,notify,active,month}){
  const endpoint='/api/admin/finance';
  const el=(tag,text,cls)=>{
    const node=document.createElement(tag);
    if(text!=null)node.textContent=text;
    if(cls)node.className=cls;
    return node;
  };
  const money=new Intl.NumberFormat('en',{style:'currency',currency:'USD',maximumFractionDigits:10});
  const usd=micro=>micro==null?'—':money.format(micro/1e6);
  const cents=n=>money.format(n/100);
  const n=v=>v.toLocaleString();
  const valid=()=>active()&&box.isConnected;
  const note=(text,alert=false)=>el('p',text,alert?'attention':'muted');
  const problem=t('تعذر تحميل البيانات. أعد المحاولة.','Could not load this report. Try again.');
  const account=x=>x.handle?'@'+x.handle:'—';
  function button(text,action){
    const b=el('button',text);
    b.type='button';b.onclick=action;
    return b;
  }
  function field(form,label,type='text',value=''){
    const row=el('label',label);
    const select=Array.isArray(type);
    const input=el(select?'select':'input');
    if(select){for(const [value,name] of type)input.add(new Option(name,value))}
    else input.type=type;
    input.setAttribute('aria-label',label);
    if(type==='number'){input.min=0;input.max=1e10;input.step=1;input.required=true}
    if(type==='checkbox')input.checked=Boolean(value);
    else if(value!=='')input.value=value;
    row.append(input);form.append(row);
    return input;
  }
  function table(parent,heads,rows){
    if(!rows.length){parent.append(note(t('مفيش سجلات مطابقة.','No matching entries.')));return}
    const wrap=el('div',null,'cost-scroll'),grid=el('table'),head=el('thead'),body=el('tbody');
    wrap.tabIndex=0;
    function line(p,cells,tag){
      const row=el('tr');
      for(const value of cells){
        const node=el(tag);
        if(tag==='th')node.scope='col';
        if(value instanceof Element)node.append(value);
        else{node.textContent=String(value??'—');node.dir='auto'}
        row.append(node);
      }
      p.append(row);
    }
    line(head,heads,'th');
    for(const values of rows)line(body,values,'td');
    grid.append(head,body);wrap.append(grid);parent.append(wrap);
  }
  function panel(title,...tools){
    const root=el('details'),status=el('p',null,'muted'),output=el('div');
    status.setAttribute('role','status');
    root.append(el('summary',title),...tools,status,output);box.append(root);
    return {root,status,output};
  }
  function report(profit){
    const form=el('form');
    const {root,status,output}=panel(profit?t('ربحية كل اشتراك','Profit monitor · subscriptions'):
      t('تكلفة المستخدمين والمهام والموديلات','Real cost · accounts, tasks and models'),form);
    const labels={account:t('المستخدم','Account'),task:t('المهمة','Task'),model:t('الموديل','Model'),call:t('الاستدعاء','Call')};
    const group=profit?null:field(form,t('تجميع حسب','Group by'),Object.entries(labels));
    const handle=field(form,t('اسم المستخدم','Account handle'));
    const job=profit?null:field(form,t('معرّف المهمة','Task ID'));
    const model=profit?null:field(form,t('الموديل أو المسار','Model or route'));
    const share=profit?field(form,t('محاكاة توزيع المصاريف المشتركة حسب التوكنات','Simulate shared costs by token use'),'checkbox'):null;
    const search=el('button',t('عرض','Show'));search.type='submit';form.append(search);
    let sequence=0;
    const reasons={unassigned:t('بلا اشتراك محدد','Unassigned'),overlap:t('استخدام غير منسوب','Usage not attributed'),
      noCash:t('بلا إيصال','No settlement'),fees:t('الرسوم غير معروفة','Fees unknown'),cost:t('قياس ناقص','Incomplete metering'),
      invoice:t('تسوية مجمعة','Combined invoice'),overhead:t('تكاليف مشتركة','Shared costs')};
    function subscriptionRows(data){
      output.append(note(t('المساهمات المباشرة تخصم المرتجعات والرسوم المثبتة وتكلفة الموديلات المعروفة من المتحصلات. علامة — تعني أن صافي الربح غير متاح. لا تعتبر الاشتراكات اليدوية مبيعات.',
        'Direct contribution deducts refunds, recorded fees and known model costs from receipts. A dash means net profit is unavailable. Manual grants do not count as sales.')));
      if(data.shared.length)output.append(note(t('المصروفات المشتركة للشهر ','Shared costs this month ')+
        data.shared.map(x=>(x.plan||t('عام','General'))+' '+cents(x.cents)).join(' · ')));
      if(data.allocate)output.append(note(t('المحاكاة تقسم مصاريف الباقة على توكناتها والمصاريف العامة على كل التوكنات، دون تعديل الحسابات.',
        'The scenario splits plan expenses within a plan and general expenses across all tokens. Ledger entries stay unchanged.')));
      table(output,[labels.account,t('الاشتراك','Subscription'),t('الباقة','Plan'),
        data.allocate?t('الصافي المتوقع','Simulated net'):t('صافي الربح المسجّل','Recorded net'),
        t('البيانات الناقصة','Pending'),t('المتحصلات','Gross'),t('المرتجعات','Refunds'),t('الرسوم المسجّلة','Known fees'),
        t('تكلفة الموديلات المسعّرة','Priced cost'),t('مساهمة جزئية','Partial contribution'),t('نصيب المصاريف','Cost share'),t('التوكنات','Tokens')],
        data.items.map(x=>[account(x),x.ref?x.provider+' · '+x.ref:'—',x.plan,usd(x.net),
          x.reasons.map(r=>reasons[r]).join(' · ')||'—',cents(x.sales),cents(x.refunds),cents(x.fees),usd(x.cost),
          usd(x.partial),usd(x.overhead),n(x.tokens)]));
    }
    function costRows(data){
      const view=data.view;
      const route=t('المسار','Route');
      const header={account:[labels.account],task:[labels.account,labels.task],model:[labels.model,route],
        call:[labels.account,labels.call,labels.model,route,t('القناة','Channel'),t('الباقة','Plan'),'UTC',
          t('الإدخال','Input'),t('الإخراج','Output'),t('الأسعار لكل مليون · إدخال، كاش، إخراج','Rates per million · in, cached, out'),
          t('الإيصال','Receipt'),t('مصدر الموديل','Model evidence')]};
      const inspect=(x,value)=>button(value,()=>{
        if(x.handle)handle.value=x.handle;
        if(x.job)job.value=x.job;
        if(x.model||x.route)model.value=x.model||x.route;
        group.value=view==='account'?'task':'call';load();
      });
      function fields(x){
        const actual=(x.model||t('غير معروف','Unresolved'))+(x.provisional?' ≈':'');
        if(view==='call'){
          const rate=v=>v==null?'—':money.format(v/10000);
          return [account(x),x.work,actual,x.route,x.channel,x.plan,new Date(x.created).toISOString().slice(0,19).replace('T',' '),
            x.input,x.output,[x.unitIn,x.unitCache,x.unitOut].map(rate).join(' · '),x.state,x.origin];
        }
        if(view==='task')return [account(x),inspect(x,x.job)];
        if(view==='model')return [x.model||x.route?inspect(x,actual):actual,x.route];
        return [x.handle?inspect(x,account(x)):'—'];
      }
      output.append(note(t('اضغط على صف للتفاصيل. التكاليف مأخوذة من أسعار وقت التشغيل. التقديرات منفصلة. ≈ يرمز لمطابقة مبدئية، والمسار قد يضم أكثر من موديل.',
        'Select a label for details. Costs use recorded rates at invocation. Estimates remain separate. ≈ denotes provisional matches. One route may resolve to several models.')));
      table(output,[...header[view],t('التكلفة المسعّرة','Priced cost'),t('المسعّر من الإجمالي','Priced / total'),
        t('التوكنات','Tokens'),t('قراءات الكاش المسجلة','Recorded cache reads'),t('تقدير منفصل','Estimate only'),
        t('فجوات القياس','Receipt gaps'),t('موديل غير مؤكد','Unresolved model')],
        data.items.map(x=>[...fields(x),x.priced?usd(x.cost):'—',n(x.priced)+' / '+n(x.calls),n(x.tokens),n(x.cached),
          x.quoted?usd(x.estimate)+' ('+n(x.quoted)+')':'—',n(x.gaps),n(x.unresolved)]));
    }
    async function load(offset=0){
      const id=++sequence;
      const params=new URLSearchParams({month,view:profit?'profit':group.value,handle:handle.value.trim(),offset});
      if(share?.checked)params.set('allocate','tokens');
      if(!profit){params.set('task',job.value.trim());params.set('model',model.value.trim())}
      status.textContent=t('بيتم التحميل…','Loading…');output.replaceChildren();
      try{
        const data=await request(endpoint+'?'+params);
        if(!valid()||id!==sequence)return;
        status.textContent=month+' UTC · '+t('صفحة ','Page ')+n(1+offset/data.pageSize);
        if(profit)subscriptionRows(data);else costRows(data);
        const nav=el('div',null,'suite-row');
        if(offset>0)nav.append(button(t('السابق','Previous'),()=>load(offset-data.pageSize)));
        if(data.more)nav.append(button(t('التالي','Next'),()=>load(offset+data.pageSize)));
        if(nav.childElementCount)output.append(nav);
      }catch{if(valid()&&id===sequence)status.textContent=problem}
    }
    form.append(button(t('مسح الفلاتر','Reset filters'),()=>{form.reset();load()}));
    form.onsubmit=e=>{e.preventDefault();load()};
    if(group)group.onchange=()=>load();
    if(share)share.onchange=()=>load();
    root.ontoggle=()=>{if(root.open)load()};
  }
  report(false);report(true);
  const {root,status,output}=panel(t('الحصص المجانية وحدود المزوّدين','Free quota manager'));
  const units={requests:t('طلبات','Requests'),tokens:t('توكنات','Tokens'),units:t('وحدات المزوّد','Provider units')};
  const labels={disabled:t('الحد معطّل','Guard disabled'),paused:t('متوقفة','Paused'),offline:t('القياس معطّل','Metering offline'),unconfirmed:t('إيصال غير مؤكد','Unconfirmed usage'),
    unverified:t('راجع المسار والسعر','Check route and rates'),exhausted:t('المتبقي لا يكفي','Insufficient headroom'),
    low:t('قاربت على النفاد','Running low'),ready:t('جاهزة','Ready')};
  let serial=0,saving=false;
  async function refresh(){
    const ticket=++serial;
    status.textContent=t('بيتم التحميل…','Loading…');
    try{
      const d=await request(endpoint+'?view=quota');
      if(!valid()||serial!==ticket)return;
      status.textContent=t('حصص حالية لكل الحسابات · ','Live pools for all accounts · ')+new Date(d.now).toISOString().slice(0,16).replace('T',' ')+' UTC';
      output.replaceChildren(button(t('تحديث الحصص','Refresh pools'),refresh));
      output.append(note(t('لا تتغير المسارات إلا باختيارك. اربط مسارات مباشرة مجانية فقط بحساب يمنع الدفع والتحويل إلى بديل مدفوع عند المزوّد. لا يمكن اعتماد الكومبوهات المختلطة.',
        'Use dedicated direct routes on an account that blocks overage and paid fallback at the provider. Mixed combos cannot be certified. Only the policies you enable take effect.')));
      function submit(form,text,read,warning){
        const send=el('button',text);send.type='submit';send.disabled=!d.live;form.append(send);
        form.onsubmit=async e=>{
          e.preventDefault();
          if(saving||!valid()||ticket!==serial||!confirm(warning))return;
          saving=true;send.disabled=true;
          try{
            await request(endpoint,{...read(),version:d.version,confirm:true});
            if(valid()){notify(t('تم الحفظ','Saved'));await refresh()}
          }catch(error){
            if(valid())status.textContent=error.message==='stale'?t('اتغيرت البيانات. حدّث الحصص.','The data changed. Refresh pools.'):
              t('راجع القيم وتأكد من أن المسار مباشر ومجاني.','Check the values and confirm the route is direct and free.');
          }finally{saving=false;send.disabled=false}
        };
      }
      for(const p of d.pools){
        const header=el('h4',p.pool+' · '+labels[p.state]+' · '+units[p.unit]);
        output.append(header,note(p.routes.join(' · ')));
        if(p.incident)output.append(note(t('توقف تلقائيًا بعد تحويل أو تغيّر الموديل. راجع إعدادات المزوّد قبل الاستئناف. ',
          'Paused automatically after a fallback or unexpected model. Review provider settings before resuming. ')+new Date(p.incident).toISOString(),true));
        if(p.disabled)output.append(note(t('لا يتم احتساب الاستخدام أثناء تعطيل الحد. حدّث استهلاك الدورة الخارجي قبل إعادة التفعيل.',
          'Usage is untracked while disabled. Update external use for this cycle before enabling the pool again.'),true));
        const stats=el('div',null,'ai-stats');
        for(const [title,count] of [[t('متبقي','Remaining'),p.remaining],[t('مستهلك بالحجز التحفظي','Debited'),p.spent],
          [t('محجوز','Reserved'),p.holds],[t('غير مؤكد','Unconfirmed'),p.uncertain]]){
          const card=el('div',title);card.append(el('strong',n(count)));stats.append(card);
        }
        output.append(stats,note(t('سقف الطلب ','Per-call ceiling ')+n(p.reserve)+' · '+t('تجديد ','Reset ')+new Date(p.reset).toISOString().slice(0,10)+' UTC'));
        const edit=el('form'),cap=field(edit,t('حد الحصة','Pool cap'),'number',p.cap),
          base=field(edit,t('استهلاك خارجي تراكمي','External use this cycle'),'number',p.baseline),
          paused=field(edit,t('إيقاف الطلبات','Pause calls'),'checkbox',p.paused);
        base.min=p.baseline;cap.min=p.reserve;
        submit(edit,p.disabled?t('إعادة تفعيل الحد','Enable guard'):t('حفظ الحد','Save limit'),()=>({action:'update',pool:p.pool,cap:+cap.value,baseline:+base.value,start:p.start,paused:paused.checked}),
          t('تطبيق الحد على كل مستخدمي هذه المسارات؟','Apply these limits to everyone using these routes?'));
        output.append(edit);
        if(!p.disabled&&d.live){
          const revoke=el('form');
          submit(revoke,t('تعطيل الحد','Disable guard'),()=>({action:'disable',pool:p.pool,release:true}),
            t('تعطيل حماية الحصة قد يسمح برسوم على المسارات خارج الباقات المقيّدة. لو عايز توقف الطلبات استخدم الإيقاف. هل تؤكد تعطيل الحد؟',
              'Disabling this guard may allow paid use outside restricted plans. Choose Pause calls to block requests. Disable guard?'));
          output.append(revoke);
        }
      }
      if(!d.live){output.append(note(t('الحماية تحتاج إلى قياس مباشر. أي مسار محمي يظل مغلقًا.','Live metering is required. Protected routes stay closed.'),true));return}
      if(!d.available.length)output.append(note(t('لإضافة حصة سجّل موديل مباشر ومفعّل في لوحة الموديلات بسعر صفر للإدخال والإخراج والكاش.',
        'To add a pool, register an enabled direct model with zero input, output and cache rates.')));
      else{
        output.append(el('h4',t('حصة مشتركة جديدة','New shared pool')),note(t(
          'حدّد كل المسارات التابعة للحساب نفسه. مقدار الحجز هو أقصى استهلاك ممكن لطلب واحد. وحدات المزوّد تخصم الحد كله. أي قياس مفقود يوقف الحصة حتى التجديد. لا يمكن تغيير المسارات أو الفترة بعد الحفظ.',
          'Select all routes sharing one allowance. Set the maximum possible usage per call. Provider units debit the entire ceiling. Missing usage blocks the pool until reset. Period and routes lock after creation.')));
        const create=el('form'),pool=field(create,t('اسم قصير بالإنجليزية','Pool ID')),
          period=field(create,t('الفترة','Period'),[['day',t('يومي','Daily')],['month',t('شهري','Monthly')]]),
          unit=field(create,t('الوحدة','Unit'),Object.entries(units)),
          cap=field(create,t('الحصة المجانية','Free allowance'),'number'),
          base=field(create,t('مستهلك قبل الربط','Already used this cycle'),'number'),
          reserve=field(create,t('أقصى حجز للطلب','Maximum per call'),'number',1);
        pool.required=true;pool.maxLength=47;pool.pattern='[A-Za-z0-9][A-Za-z0-9._\\-]*';
        cap.min=1;reserve.min=1;reserve.disabled=true;
        unit.onchange=()=>{reserve.disabled=unit.value==='requests';reserve.value=reserve.disabled?'1':''};
        const routes=d.available.map(name=>[name,field(create,name,'checkbox')]);
        const time=new Date(d.now);
        submit(create,t('إضافة حصة','Add pool'),()=>({action:'create',pool:pool.value.trim(),period:period.value,
          start:Date.UTC(time.getUTCFullYear(),time.getUTCMonth(),period.value==='day'?time.getUTCDate():1),
          unit:unit.value,cap:+cap.value,baseline:+base.value,reserve:+reserve.value,routes:routes.filter(([,node])=>node.checked).map(([name])=>name)}),
          t('تؤكد أن المسارات مجانية مباشرة دون أي بديل مدفوع وأن المزوّد يرفض تجاوز الحصة؟','Confirm these direct routes have no paid fallback and that the provider blocks overage?'));
        output.append(create);
      }
      output.append(el('h4',t('قصر الباقات على المجاني','Restrict plans to free pools')),
        note(t('التفعيل يمنع أي طلب غير مرتبط بحصة مجانية مؤهلة حتى عند وجود رصيد مستخدم. تأكد من ربط مسارات الباقة قبل التفعيل.',
          'Enabling a plan blocks all requests outside an eligible pool, even with a user balance. Configure its routes first.'),true));
      for(const plan of d.plans){
        const f=el('form'),strict=field(f,plan,'checkbox',d.strict.includes(plan));
        const blocked=d.affected.filter(x=>x.plan===plan).map(x=>x.route);
        if(blocked.length)f.append(el('small',t('مسارات الباقة التي ستتوقف ','Plan routes that would be blocked ')+blocked.join(' · ')));
        submit(f,t('تحديث الباقة','Update plan'),()=>({action:'strict',plan,enabled:strict.checked}),
          t('تغيير سياسة الحصة المجانية لهذه الباقة؟','Change the free-only policy for this plan?')+' '+plan+
          t(' · عدد المسارات غير المؤهلة ',' · Ineligible plan routes ')+blocked.length);
        output.append(f);
      }
    }catch{if(valid()&&serial===ticket)status.textContent=problem}
  }
  root.ontoggle=()=>{if(root.open)refresh()};
}
