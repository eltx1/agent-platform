// Load operational data only when the operator actually opens the center.
export function qualityPanel({section,el,tr:t,request,active,report}){
  const panel=section(t('التشغيل وجودة النتائج','Operations & quality'));
  const menu=el('div',null,'ops-nav'),body=el('div',null,'ops-view'),message=el('small');
  panel.classList.add('ops-center');message.setAttribute('role','status');
  panel.append(menu,message,body);
  const plans=report.plans.map(r=>r.plan).filter(Boolean),na='—';
  const fmt=x=>x==null?na:new Date(x).toLocaleString();
  const sec=x=>x==null?na:(x/1000).toFixed(1)+' s';
  const usd=x=>x==null?na:new Intl.NumberFormat('en',{style:'currency',currency:'USD',maximumFractionDigits:8}).format(x);
  let info,tab=0,busy=false;
  const btn=(name,action)=>{
    const b=el('button',name);b.type='button';b.onclick=action;return b;
  };
  const text=(s,cls='muted')=>body.append(el('p',s,cls));
  function table(head,rows){
    if(!rows.length)return text(t('لا توجد بيانات في الفترة دي.','No matching records for this period.'));
    const sc=el('div',null,'cost-scroll'),table=el('table'),row=el('tr'),h=el('thead'),b=el('tbody');
    sc.tabIndex=0;
    for(const name of head){const n=el('th',name);n.scope='col';row.append(n)}
    h.append(row);
    for(const data of rows){
      const line=el('tr');
      for(const value of data){
        const cell=el('td');
        if(value instanceof Node)cell.append(value);
        else cell.textContent=value??na;
        cell.dir='auto';line.append(cell);
      }
      b.append(line);
    }
    table.append(h,b);sc.append(table);body.append(sc);
  }
  function field(parent,name,options){
    const label=el('label',name),x=el(options?'select':'input');
    for(const v of options||[])x.add(new Option(v,v));
    x.setAttribute('aria-label',name);label.append(x);parent.append(label);return x;
  }
  function tiles(list){
    const row=el('div',null,'ai-stats');
    for(const [name,value] of list){
      const tile=el('div',name);tile.append(el('strong',value??na));row.append(tile);
    }
    body.append(row);
  }
  async function load(){
    if(busy||!active())return;
    busy=true;message.textContent=t('تحديث القياسات…','Refreshing measurements…');
    try{
      info=await request('/api/admin/quality');
      if(active())draw();
    }catch{message.textContent=t('تعذر جلب القياسات. أعد المحاولة.','Measurements unavailable. Try again.')}
    finally{busy=false}
  }
  async function save(data,label){
    if(busy||!active()||!confirm(label))return;
    busy=true;
    try{
      await request('/api/admin/quality',{...data,revision:info.revision});
      busy=false;await load();
    }catch{
      message.textContent=t('لم يتم تأكيد التغيير. حدّث البيانات وراجع الاختيار.','Change unconfirmed. Refresh and check your selection.');
    }finally{busy=false}
  }
  function capacity(){
    const c=info.capacity;
    tiles([[t('مهام جارية','Running'),c.running],[t('المهام المنتظرة','Queued'),c.queued],[t('مستخدمون منتظرون','Waiting users'),c.waiting],
      [t('سقف العامل','Worker limit'),c.ceiling],[t('سعة إضافية تقديرية','Est. extra starts'),c.spare],
      [t('أطول انتظار','Oldest wait'),sec(c.oldest)],[t('ذاكرة متاحة','Available MiB'),c.availableMiB],[t('حالة الجدولة','Scheduling'),c.status]]);
    text(t('التقدير مبني على الذاكرة المتاحة وسقف العامل. قرار القبول النهائي لخدمة التشغيل. الذروة مقاسة خلال آخر ٢٤ ساعة.','Estimated from available memory and worker slots. The runtime makes final admission decisions. Peaks cover the last 24h.'));
    tiles([[t('ذروة المستخدمين المتزامنين','Peak concurrent users'),c.peakUsers],[t('ذروة المهام','Peak active tasks'),c.peakJobs],
      [t('مهام مكتملة','Completed'),c.completed],['P50',sec(c.p50)],['P95',sec(c.p95)],[t('عينات التنفيذ','Timed completions'),c.samples]]);
    if(c.partial)text(t('آخر ٢٠ ألف حدث فقط.','Latest 20,000 transitions only.'));
  }
  function health(){
    text(t('آخر ٢٤ ساعة. أربع حالات عطل متتالية مؤكدة خلال ٥ دقائق توقف الموديل ١٠ دقائق. الاستبعاد من مجموعات التوجيه المُدارة ينتظر المزامنة مع المقيّم الخاص. يبقى آخر بديل متاح عند تعطل المجموعة بالكامل.',
      'Last 24h. Four consecutive attributed access or server errors in 5 minutes trigger a 10-minute hold. Managed pools update on the next evaluator sync and keep a last route if all alternatives fail.'));
    text(t('آخر مزامنة للمقيّم ','Last evaluator sync ')+fmt(info.evaluator?.at));
    const exceptions=info.evaluator?.exceptions||[];
    if(exceptions.length)text(t('استثناءات نقص البدائل ','No alternative for ')+exceptions.join(', '),'attention');
    const bar=el('div',null,'suite-row');body.append(bar);
    const mins=field(bar,t('مدة الإيقاف بالدقائق','Hold minutes'),[10,30,60]);
    table([t('الموديل','Model'),t('استدعاءات','Calls'),t('أعطال','Incidents'),t('آخر استدعاء','Last seen'),t('متوقف لحد','Held until'),t('التحكم','Control')],
      info.models.map(r=>[r.model,r.calls,r.rejections,fmt(r.last),r.until?fmt(r.until)+' · '+r.source:na,
        btn(r.until?t('إعادة','Restore'):t('إيقاف مؤقت','Hold'),()=>{
          const minutes=r.until?0:Number(mins.value);
          save({action:'model',model:r.model,minutes},r.model+' · '+(minutes?minutes+' min':t('إعادة الآن؟','Restore now?')));
        })]));
  }
  function simulation(){
    text(t('إعادة تسعير آخر ٥٠٠٠ استدعاء خلال ١٤ يومًا بنفس التوكنات. تقدير أسعار فقط دون فحص الحصة أو تغيير التوجيه. يتم استثناء الحسابات المثبّتة والتسعير المجهول.',
      'Reprice up to 5,000 calls in the last 14 days using the same token counts. Price comparison only. Quota eligibility is not evaluated. No inference or routing changes. Pins and missing prices are excluded from savings.'));
    const form=el('form'),out=el('div');body.append(form,out);
    const plan=field(form,t('الباقة محل التجربة','Simulated plan'),plans);
    const channel=field(form,t('القناة','Channel to simulate'),['agent','chat']);
    const kind=field(form,t('نوع المهمة','Workload'),report.routingKinds);
    const route=field(form,t('المسار المقترح','Candidate route'),report.models.filter(m=>m.enabled&&report.providers.some(p=>p.name===m.provider&&p.enabled)).map(m=>m.route));
    const test=el('button',t('محاكاة فقط','Simulate only'));form.append(test);
    if(!route.options.length){
      test.disabled=true;
      out.textContent=t('أضف مسارًا مفعّلًا للأدمن أولًا.','Configure an enabled route first.');
      return;
    }
    let serial=0;
    form.oninput=()=>{serial++;out.replaceChildren();test.disabled=false};
    form.onsubmit=async e=>{
      e.preventDefault();const token=++serial;test.disabled=true;
      try{
        const r=await request('/api/admin/simulate',{plan:plan.value,channel:channel.value,kind:kind.value,route:route.value});
        if(token!==serial||!active())return;
        out.replaceChildren(el('p',t('الكومبو الأساسي ','Base combo ')+r.base+' · '+t('المتأثرة ','Affected ')+r.samples+
          ' · '+t('مسعّرة بالكامل ','Priced pairs ')+r.comparable+' · '+t('مثبتة ','Pinned ')+r.pinned+' · '+t('نفس المسار ','Unchanged ')+r.unchanged+' · '+t('غير مصنفة ','Unclassified ')+r.unknownKind));
        if(r.held)out.append(el('p',t('المسار موقوف حاليًا.','This route is currently held.'),'attention'));
        if(r.comparable)out.append(el('strong',usd(r.oldUSD)+' → '+usd(r.newUSD)+' · '+t('وفر متوقع للعينة ','Estimated sample savings ')+usd(r.oldUSD-r.newUSD)));
        else out.append(el('p',t('لا يوجد سعران قابلان للمقارنة في العينة.','No comparable priced pairs in this sample.')));
      }catch{if(token===serial)out.textContent=t('تأكد من تفعيل القناة والمسار.','Check that the plan, channel and route are enabled.')}
      finally{if(token===serial)test.disabled=false}
    };
  }
  function abuse(){
    text(t('مؤشرات للمراجعة على Starter خلال الساعة الأخيرة. ٢٠ طلبًا أو ٨ طلبات بنفس النص في شريحة ٥ دقائق، أو ١٠٠ استدعاء خلال ١٠ دقائق. لا حظر تلقائي. الإيقاف يخص الطلبات الجديدة على الباقة المجانية.',
      'Starter review signals. At least 20 submissions or 8 identical titles in a 5-minute bucket in the last hour, or 100 calls in 10 minutes. Review before holding new free inference. No automatic ban.'));
    table([t('الحساب','Account'),t('ذروة الطلبات','Burst'),t('التكرار','Duplicates'),t('استدعاءات','Calls'),t('إيقاف لحد','Held until'),t('إجراء','Review')],
      info.abuse.map(r=>[r.handle,r.burst,r.repeats,r.calls,r.until>info.now?fmt(r.until):na,
        btn(r.until>info.now?t('رفع الإيقاف','Release'):t('إيقاف ١٥ دقيقة','Hold 15 min'),()=>{
          const minutes=r.until>info.now?0:15;
          save({action:'hold',handle:r.handle,minutes},r.handle+' · '+(minutes?t('إيقاف الاستدلال المجاني ١٥ دقيقة؟','Hold free inference for 15 min?'):t('رفع الإيقاف؟','Release hold?')));
        })]));
  }
  function failures(){
    text(t('الحالة الأخيرة لكل مهمة خلال ٧ أيام. التوقف والانتظار والإلغاء منفصلة عن الإخفاق.','Latest task states over 7 days. Pauses, queueing and cancellations are separate from failures.'));
    if(info.failures.partial)text(t('آخر ٥٠٠٠ مهمة فقط.','Last 5,000 tasks only.'));
    table([t('الحالة','State'),t('آخر مرحلة','Last stage'),t('السبب','Reason'),t('المهمة','Kind'),t('العدد','Count'),t('آخر مرة','Last seen'),t('رقم المهمة','Latest job')],
      info.failures.groups.map(r=>[r.state,r.stage,r.why,r.kind,r.n,fmt(r.last),r.job]));
  }
  function flags(){
    text(t('اختيار ثابت للحسابات داخل الباقة. اترك الحساب فارغًا للنسبة العامة، أو حدد حسابًا واختر ٠ أو ١٠٠. صلاحيات الباقة تظل الحد الأعلى.',
      'Stable cohorts within each plan. Leave account empty for a percentage or choose 0 or 100 for one account. Plan permissions remain the upper bound.'));
    const form=el('form');body.append(form);
    const plan=field(form,t('باقة الطرح','Rollout plan'),plans),feature=field(form,t('الخاصية','Feature'),info.features);
    const handle=field(form,t('حساب اختياري','Optional handle'));handle.maxLength=64;
    const pct=field(form,t('نسبة التفعيل','Rollout %'));pct.type='number';pct.min='0';pct.max='100';pct.required=true;pct.value='100';
    form.append(el('button',t('تطبيق التوزيع','Apply rollout')));
    form.onsubmit=e=>{
      e.preventDefault();
      const data={action:'flag',plan:plan.value,feature:feature.value,handle:handle.value.trim(),percent:pct.valueAsNumber};
      if(data.handle&&![0,100].includes(data.percent)){message.textContent=t('الحساب الواحد يقبل ٠ أو ١٠٠.','Individual exceptions use 0 or 100.');return}
      save(data,[data.plan,data.feature,data.handle||'*',data.percent+'%'].join(' · '));
    };
    table([t('الباقة','Plan'),t('الخاصية','Feature'),t('الحساب','Account'),'%',''],
      info.flags.map(r=>[r.plan,r.feature,r.handle??'*',r.percent,btn(t('حذف القاعدة','Reset rule'),()=>save({action:'flag',...r,percent:null},t('حذف القاعدة؟ ','Reset rule? ')+r.plan+' / '+r.feature+' / '+(r.handle||'*')))]));
  }
  function ratings(){
    text(t('تقييم واحد قابل للتعديل لكل نتيجة، آخر ٣٠ يومًا. التقييمات الضعيفة هي ١ و٢ من ٥.','One editable vote per result in the last 30 days. Low ratings are 1 or 2 of 5.'));
    table([t('القناة','Channel'),t('المهمة','Task'),t('وضع التنفيذ','Mode'),t('الموديل','Model'),t('عدد التقييمات','Votes'),t('المتوسط','Mean / 5'),t('ضعيفة','Low')],
      info.ratings.map(r=>[r.channel,r.kind,r.mode,r.model,r.n,r.avg,r.low]));
  }
  function history(){
    table([t('الوقت','When'),t('التغيير','Change'),t('الهدف','Target'),t('القيمة','Value')],info.history.map(r=>[fmt(r.created),r.action,r.target,r.change]));
  }
  const tabs=[['السعة','Capacity',capacity],['صحة الموديلات','Model health',health],['المحاكاة','Routing simulator',simulation],['إساءة الاستخدام','Abuse protection',abuse],['أسباب التعطل','Failure analysis',failures],['الطرح التدريجي','Feature flags',flags],['رضا المستخدمين','User satisfaction',ratings],['سجل التغييرات','Change log',history]];
  function draw(){
    [...menu.children].forEach((b,i)=>{if(i<tabs.length)b.setAttribute('aria-pressed',String(i===tab))});
    message.textContent=t('آخر تحديث ','Updated ')+fmt(info.now);
    body.replaceChildren();tabs[tab][2]();
  }
  tabs.forEach(([a,b],i)=>menu.append(btn(t(a,b),()=>{tab=i;if(info)draw();else load()})));
  menu.append(btn(t('تحديث','Refresh data'),load));
  panel.addEventListener('toggle',()=>{if(panel.open&&!info)load()});
}
