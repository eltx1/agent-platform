import {policyEditor} from './quality-policy.js';
// Load operational data only when the operator actually opens the center.
export function qualityPanel({section,el,tr:t,request,active,report,reload,openTariffs}){
  const panel=section(t('التشغيل وجودة النتائج','Operations & quality'));
  const menu=el('div',null,'ops-nav'),body=el('div',null,'ops-view'),message=el('small');
  panel.classList.add('ops-center');message.setAttribute('role','status');
  panel.append(menu,message,body);
  const plans=report.plans.map(r=>r.plan).filter(Boolean),na='—';
  const fmt=x=>x==null?na:new Date(x).toLocaleString();
  const sec=x=>x==null?na:(x/1000).toFixed(1)+' s';
  const usd=x=>x==null?na:new Intl.NumberFormat('en',{style:'currency',currency:'USD',maximumFractionDigits:10}).format(x);
  let info,tab=0,busy=false;
  const btn=(name,action)=>{
    const b=el('button',name);b.type='button';b.onclick=action;return b;
  };
  const text=(s,cls='muted')=>body.append(el('p',s,cls));
  function table(head,rows,parent=body){
    if(!rows.length)return parent.append(el('p',t('لا توجد بيانات في الفترة دي.','No matching records for this period.'),'muted'));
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
    table.append(h,b);sc.append(table);parent.append(sc);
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
      if(reload&&data.action.startsWith('tariff')){await reload(report.month,true);return}
      busy=false;await load();
    }catch{
      message.textContent=t('لم يتم تأكيد التغيير. حدّث البيانات وراجع الاختيار.','Change unconfirmed. Refresh and check your selection.');
    }finally{busy=false}
  }
  const settings=group=>policyEditor({group,body,el,t,info,save});
  function capacity(){
    const c=info.capacity;
    tiles([[t('مهام جارية','Running'),c.running],[t('المهام المنتظرة','Queued'),c.queued],[t('مستخدمون منتظرون','Waiting users'),c.waiting],
      [t('سقف العامل','Worker limit'),c.ceiling],[t('سعة إضافية تقديرية','Est. extra starts'),c.spare],
      [t('أطول انتظار','Oldest wait'),sec(c.oldest)],[t('ذاكرة متاحة','Available MiB'),c.availableMiB],[t('حالة الجدولة','Scheduling'),c.status]]);
    const p=info.settings.capacity;
    text(t(`الذروة وأزمنة التنفيذ خلال ${p.windowHours} ساعة. تقدير السعة يخصم ${p.headroomMiB} ميبيبايت احتياطيًا ويخصص ${p.perJobMiB} لكل مهمة حتى سقف العامل. لا يغيّر قرار التشغيل.`,
      `Peak and durations cover ${p.windowHours}h. Estimates reserve ${p.headroomMiB} MiB and count ${p.perJobMiB} MiB per job up to the worker limit. Scheduling stays independent.`));
    settings('capacity');
    tiles([[t('ذروة المستخدمين المتزامنين','Peak concurrent users'),c.peakUsers],[t('ذروة المهام','Peak active tasks'),c.peakJobs],
      [t('مكتملة خلال ٢٤ ساعة','Completed in 24h'),c.completed],['P50',sec(c.p50)],['P95',sec(c.p95)],[t('عينات التنفيذ','Timed completions'),c.samples]]);
    if(c.partial)text(t('آخر ٢٠ ألف حدث فقط.','Latest 20,000 transitions only.'));
  }
  function health(){
    const p=info.settings.health;
    text(t(`آخر ٢٤ ساعة. عدد الأعطال المتتالية المؤكدة اللازم للإيقاف هو ${p.rejections} خلال ${p.windowMinutes} دقيقة. يستمر الإيقاف ${p.cooldownMinutes} دقيقة. تتحدّث المجموعات المُدارة عند المزامنة التالية ويُحفظ آخر بديل عند تعطل المجموعة.`,
      `Last 24h. A run of ${p.rejections} confirmed incidents within ${p.windowMinutes} min triggers a ${p.cooldownMinutes} min hold. Managed pools update on the next evaluator sync and keep a final route if all alternatives fail.`));
    settings('health');
    text(t('آخر مزامنة للمقيّم ','Last evaluator sync ')+fmt(info.evaluator?.at));
    const exceptions=info.evaluator?.exceptions||[];
    if(exceptions.length)text(t('استثناءات نقص البدائل ','No alternative for ')+exceptions.join(', '),'attention');
    const bar=el('div',null,'suite-row');body.append(bar);
    const mins=field(bar,t('مدة الإيقاف اليدوي بالدقائق','Manual hold in minutes'));
    const {min,max}=info.limits.health.cooldownMinutes;
    Object.assign(mins,{type:'number',required:true,min,max,step:1,value:p.cooldownMinutes});
    table([t('الموديل','Model'),t('استدعاءات','Calls'),t('أعطال','Incidents'),t('آخر استدعاء','Last seen'),t('متوقف لحد','Held until'),t('التحكم','Control')],
      info.models.map(r=>[r.model,r.calls,r.rejections,fmt(r.last),r.until?fmt(r.until)+' · '+r.source:na,
        btn(r.until?t('إعادة','Restore'):t('إيقاف مؤقت','Hold'),()=>{
          if(!r.until&&!mins.reportValidity())return;
          const minutes=r.until?0:mins.valueAsNumber;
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
        if(r.partial)out.append(el('p',t('العينة مقتصرة على آخر ٥٠٠٠ استدعاء.','Sample limited to the latest 5,000 calls.')));
        if(r.candidate)out.append(el('p',t('تكلفة المسار المقترح للتغطية المتاحة ','Available candidate subtotal ')+usd(r.candidateUSD)+' · '+r.candidate+'/'+r.samples));
        if(r.comparable)out.append(el('strong',usd(r.oldUSD)+' → '+usd(r.newUSD)+' · '+t('وفر متوقع للعينة ','Estimated sample savings ')+usd(r.oldUSD-r.newUSD)+
          t(' · منها تقديرات ',' · Including estimates ')+(r.quotedPairs+r.tariffPairs)));
        else out.append(el('p',t('لا توجد مقارنة مباشرة بتعريفة موحدة للمسار.','A direct route comparison is unavailable.')));
        if(r.history?.length){
          out.append(el('h4',t('الاستدعاءات الفعلية بما فيها نفس المسار','Recorded calls including unchanged routes')));
          table([t('المسار','Route'),t('الموديل والاتصال','Model and connection'),t('العدد','Calls'),t('مسعّر','Priced'),
            t('الراوتر','Router'),t('تعريفة','Tariff'),t('مجهول','Unknown'),t('إجمالي المغطّى','Covered subtotal')],
            r.history.map(x=>[x.route,connection(x),x.calls,x.priced,x.quoted,x.repriced,x.unknown,usd(x.usd)]),out);
        }
        if(!r.live)out.append(el('p',t('بيانات أعضاء الكومبو قديمة أو غير متاحة.','Pool membership is stale or unavailable.'),'attention'));
        if(r.targets?.length){
          out.append(el('h4',t('مقارنة أعضاء الكومبو','Compare pool members')),
            el('p',t('كل صف يفترض إرسال العينة كلها لموديل واحد بتعريفته الحالية، ويشمل نفس المسار. الوفر محسوب للاستدعاءات اللي لها سعران فقط. التوزيع الفعلي والبدائل قد تختلف.',
              'Each row sends the full sample, including unchanged routes, to one member at its current tariff. Savings use paired calls only. Traffic weights and failovers may differ.'),'muted'));
          table([t('الموديل والاتصال','Model and connection'),t('المصدر','Source'),t('التغطية','Coverage'),t('إجمالي المغطّى','Candidate subtotal'),
              t('أزواج','Pairs'),t('منها تقديرات','Of which estimates'),t('السابق','Before'),t('المقترح','After'),t('الوفر','Savings')],
            r.targets.map(x=>[connection(x)+(x.held?t(' · موقوف',' · held'):''),x.source,x.candidate+'/'+(r.samples+r.unchanged),
              usd(x.candidateUSD),x.comparable,x.quotedPairs+x.tariffPairs,usd(x.oldUSD),usd(x.newUSD),x.comparable?usd(x.oldUSD-x.newUSD):na]),out);
        }
      }catch{if(token===serial)out.textContent=t('تأكد من تفعيل القناة والمسار.','Check that the plan, channel and route are enabled.')}
      finally{if(token===serial)test.disabled=false}
    };
  }
  function connection(r){
    return (r.model||na)+(r.fingerprint?' · '+r.fingerprint.slice(0,12):'');
  }
  function tariffs(){
    const r=info.tariffs;
    text(t('التعريفة بالدولار لكل مليون توكن نصي للاتصال المحدد. نستخدمها كتقدير عند غياب السعر المسجّل وتقدير الراوتر. لا يتغير رصيد أو إيصال أو مسار.',
      'USD per million text tokens for a specific connection. Tariffs estimate calls missing both a recorded cost and a router quote. Balances, receipts and routing stay unchanged.'));
    if(!r.live)text(t('المزامنة قديمة أو متوقفة. تظهر الاتصالات المثبتة بإيصال فقط.','Sync stale or offline. Only connections backed by a receipt are available.'),'attention');
    if(!r.targets.length)text(t('بانتظار اتصال موثّق من الراوتر.','Awaiting a verified router connection.'));
    else{
      text(t('استخدم سعرًا ثابتًا موثّقًا يغطي الفترة كلها. لو قراءة الكاش بنفس سعر الإدخال، كرر السعر. لو السعر متدرج أو شروط الحساب مجهولة، اترك التعريفة غير مسجّلة.',
        'Enter a documented flat tariff valid for the entire interval. Repeat the input price if cache reads cost the same. Leave tiered or uncertain terms unpriced.'));
      const form=el('form');body.append(form);
      const target=field(form,t('الموديل والاتصال','Model and connection'),r.targets.map(connection));
      const rate=label=>{
        const x=field(form,label);x.type='number';x.min='0';x.max='1000000';x.step='0.0001';x.required=true;return x;
      };
      const input=rate(t('سعر الإدخال','Input rate')),output=rate(t('سعر الإخراج','Output rate')),cached=rate(t('سعر قراءة الكاش','Cache read rate'));
      const from=field(form,t('من UTC','From UTC')),until=field(form,t('قبل UTC','Until UTC (exclusive)'));
      for(const x of [from,until]){x.type='datetime-local';x.required=true}
      const source=field(form,t('مرجع التعريفة دون أسرار','Tariff reference without secrets'));
      source.required=true;source.minLength=3;source.maxLength=120;
      const error=el('small',null,'attention');error.setAttribute('role','status');
      form.append(el('button',t('تسجيل التعريفة','Add tariff')),error);
      form.onsubmit=e=>{
        e.preventDefault();error.textContent='';
        const {model,fingerprint}=r.targets[target.selectedIndex];
        const d={action:'tariff',model,fingerprint,input:input.valueAsNumber,output:output.valueAsNumber,cached:cached.valueAsNumber,
          from:Date.parse(from.value+'Z'),until:Date.parse(until.value+'Z'),source:source.value.trim()};
        if(!/^[\p{L}\p{N}\p{M} _./:()\-#]{3,120}$/u.test(d.source)){
          error.textContent=t('اكتب مرجعًا قصيرًا بالأحرف والأرقام من غير بيانات دخول.','Use a short text reference without credentials.');return;
        }
        if(!(d.from<d.until)||r.history.some(x=>x.revoked==null&&x.model===model&&x.fingerprint===fingerprint&&x.from<d.until&&x.until>d.from)){
          error.textContent=t('تأكد من ترتيب التاريخين وعدم تداخل الفترات.','Check the dates and avoid overlapping intervals.');return;
        }
        save(d,[connection(d),usd(d.input),usd(d.output),usd(d.cached),from.value,until.value,'UTC',d.source].join(' · '));
      };
    }
    const utc=x=>new Date(x).toISOString().replace('T',' ').replace('.000Z','Z');
    if(r.partial)text(t('ظاهرة ٥٠٠ تعريفة فقط.','Showing 500 tariff records.'));
    table(['#',t('الموديل والاتصال','Model and connection'),t('من UTC','From UTC'),t('قبل UTC','Until UTC'),
      t('الإدخال','Input'),t('الإخراج','Output'),t('الكاش','Cache'),t('المصدر','Source'),t('الحالة','Status'),t('تحكم','Control')],
      r.history.map(x=>[x.id,connection(x),utc(x.from),utc(x.until),usd(x.input),usd(x.output),usd(x.cached),
        x.source+(x.automatic?t(' · تلقائي',' · auto'):''),
        x.revoked!=null?t('ملغاة','Revoked'):x.from>info.now?t('لاحقة','Future'):x.until<=info.now?t('منتهية','Expired'):t('سارية','Active'),
        x.revoked!=null?na:btn(t('إلغاء','Revoke'),()=>save({action:'tariff-revoke',id:x.id},
          t('إلغاء التقديرات المبنية على التعريفة رقم ','Revoke estimates based on tariff #')+x.id+' · '+connection(x)))]));
  }
  function abuse(){
    const p=info.settings.abuse;
    text(t(`مؤشرات مراجعة باقة ${info.freePlan} خلال ${p.lookbackMinutes} دقيقة. تُراجع أحدث ٥٠٠٠ عملية بحثًا عن ${p.submissions} طلبًا أو ${p.duplicates} عناوين متطابقة في شريحة ${p.bucketMinutes} دقيقة. مؤشر مستقل عند ${p.calls} استدعاء خلال ${p.callWindowMinutes} دقيقة. الإيقاف يدوي ويخص الطلبات المجانية الجديدة.`,
      `Review ${info.freePlan} over ${p.lookbackMinutes} min. Check the latest 5,000 submissions for ${p.submissions} requests or ${p.duplicates} identical titles in a ${p.bucketMinutes} min bucket. Also flag ${p.calls} calls in ${p.callWindowMinutes} min. Manual holds only affect new free inference.`));
    settings('abuse');
    table([t('الحساب','Account'),t('ذروة الطلبات','Burst'),t('التكرار','Duplicates'),t('استدعاءات','Calls'),t('إيقاف لحد','Held until'),t('إجراء','Review')],
      info.abuse.map(r=>[r.handle,r.burst,r.repeats,r.calls,r.until>info.now?fmt(r.until):na,
        btn(r.until>info.now?t('رفع الإيقاف','Release'):t(`إيقاف ${p.holdMinutes} دقيقة`,`Hold ${p.holdMinutes} min`),()=>{
          const minutes=r.until>info.now?0:p.holdMinutes;
          save({action:'hold',handle:r.handle,minutes},r.handle+' · '+(minutes?t(`إيقاف الاستدلال المجاني ${minutes} دقيقة؟`,`Hold free inference for ${minutes} min?`):t('رفع الإيقاف؟','Release hold?')));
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
  const tabs=[['السعة','Capacity',capacity],['صحة الموديلات','Model health',health],['المحاكاة','Routing simulator',simulation],['تعريفات الموديلات','Model tariffs',tariffs],['إساءة الاستخدام','Abuse protection',abuse],['أسباب التعطل','Failure analysis',failures],['الطرح التدريجي','Feature flags',flags],['رضا المستخدمين','User satisfaction',ratings],['سجل التغييرات','Change log',history]];
  function draw(){
    [...menu.children].forEach((b,i)=>{if(i<tabs.length)b.setAttribute('aria-pressed',String(i===tab))});
    message.textContent=t('آخر تحديث ','Updated ')+fmt(info.now);
    body.replaceChildren();tabs[tab][2]();
  }
  tabs.forEach(([a,b],i)=>menu.append(btn(t(a,b),()=>{tab=i;if(info)draw();else load()})));
  menu.append(btn(t('تحديث','Refresh data'),load));
  panel.addEventListener('toggle',()=>{if(panel.open&&!info)load()});
  if(openTariffs){tab=tabs.findIndex(row=>row[2]===tariffs);panel.open=true}
}
