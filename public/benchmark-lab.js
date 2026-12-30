// Admin-only inventory from the signed evaluation service. Never ask for
// provider URLs, credentials, prompts or customer identities in this panel.
export function benchmarkLab({section,el,tr,request,active,lab}){
  const box=section(tr('معمل تقييم الموديلات','Model Benchmark Lab'));
  const controls=el('div',null,'suite-row'),body=el('div',null,'suite-panel'),status=el('p');
  status.setAttribute('role','status');
  const picker=(label)=>{
    const field=el('label',label),select=el('select');select.setAttribute('aria-label',label);field.append(select);controls.append(field);return select;
  };
  const model=picker(tr('الموديل','Model')),rounds=picker(tr('تكرار كل اختبار','Rounds per check'));
  const button=(title,handle)=>{
    const b=el('button',title);b.type='button';b.onclick=handle;controls.append(b);return b;
  };
  const start=button(tr('اختبر وقيّم','Test & Evaluate'),()=>submit('start'));
  const stop=button(tr('إيقاف الاختبار','Stop test'),()=>submit('stop'));
  const refresh=button(tr('تحديث','Refresh'),()=>submit('status'));
  for(const v of [2,3])rounds.add(new Option(String(v),String(v)));
  rounds.value='2';
  const note=el('small'),budget=el('small'),gate=el('button');
  gate.type='button';
  gate.onclick=()=>{
    if(lab?.requested||confirm(tr('تفعيل فحص القبول؟ يبدأ اختبار مرشحي lord-lab الآن وعند إضافة مرشحين. قد يفرض المزوّد رسومًا وسيتطلب ضم موديل جديد نجاحه في الاختبارات.',
      'Enable the gate? Current and future lord-lab candidates will be tested. Provider charges may apply. Adding a new member will require a qualifying result.')))submit(lab?.requested?'pause':'arm');
  };
  box.append(el('p',tr('١٢ اختبارًا معزولًا ببيانات تجريبية. المحاولات تستخدم توكنات المزوّد وقد تُحتسب تكلفتها. النتائج لا تضيف الموديل إلى العملاء تلقائيًا.',
    '12 isolated checks with synthetic data. Provider tokens may incur charges. Results never automatically promote a model.')),
    note,gate,controls,budget,status,body);
  const label={
    arabic:tr('محادثة عربية','Arabic'),egyptian:tr('متابعة بالمصري','Egyptian Arabic follow-up'),reasoning:tr('تحليل مركب','Reasoning'),
    sites:tr('موقعان محليان','Two local sites'),tabs:tr('إدارة التبويبات','Tab handling'),invoice:tr('فاتورة ودفعات','Invoice and payments'),
    coding:tr('SQL وستة اختبارات','SQL and six checks'),json:'JSON',tools:tr('استدعاء أداة','Tool call'),
    sequence:tr('تسلسل الخطوات','Multi-step'),delegate:tr('تفويض لمساعد','Child delegation'),recovery:tr('استكمال بعد عطل','Recovery')
  };
  const verdict={chat:tr('للشات','Chat'),agent:tr('للإيجنت','Agent'),backup:tr('بديل للمراجعة','Review as backup'),
    insufficient:tr('القياس غير مكتمل','Insufficient evidence'),exclude:tr('استبعاد','Exclude'),pending:'—'};
  const state={running:tr('قيد التنفيذ','Running'),queued:tr('في الانتظار','Queued'),done:tr('اكتمل','Completed'),stopped:tr('متوقف','Stopped')};
  const pct=x=>x==null?'—':x+'%';
  const time=t=>t==null?'—':(t/1000).toFixed(2)+tr(' ثانية',' s');
  const price=(nano,priced,calls)=>priced?'$'+(nano/1e9).toFixed(9).replace(/0+$/,'').replace(/\.$/,'')+
    (priced<calls?' ('+priced+'/'+calls+')':''):'—';
  const current=()=>lab?.candidates?.find(r=>r.target===model.value);
  function draw(){
    const row=current(),r=row?.run,running=r?.state==='queued'||r?.state==='running';
    const stale=!lab||Date.now()-lab.at>600000;
    body.replaceChildren();
    gate.hidden=!lab?.staging&&!lab?.requested;
    gate.disabled=!lab?.requested&&(stale||lab?.requested!==lab?.armed);
    gate.textContent=lab?.requested?tr('إيقاف الفحص التلقائي وشرط القبول','Pause automatic checks and admission gate'):tr('تفعيل فحص المرشحين وشرط القبول','Enable automatic checks and admission gate');
    model.disabled=!row;
    start.disabled=rounds.disabled=!row||stale||running||!!row?.pending||!!row?.protected;
    stop.hidden=!running;stop.disabled=stale||!!row?.pending;
    budget.textContent=tr('حد الطلبات للدورة ','Suite call budget ')+(Number(rounds.value)*27)+
      tr('، وقد يلزم طلب إضافي لتأكيد الهوية. المتبقي من الحد المشترك لآخر ٢٤ ساعة ',' plus possible identity negotiation. Shared attempts left over 24h ')+(lab?.remaining??'—')+' / 450';
    if(stale)body.append(el('strong',tr('لم تصل إشارة حديثة من خدمة الاختبارات. راجع مؤقت lord-eval على الخادم.','No recent evaluator heartbeat. Check the lord-eval timer on the host.'),'attention'));
    if(!row)return;
    if(row.protected)body.append(el('strong',tr('الحصة المجانية للمسار محمية. الاختبارات الخارجية متوقفة.','This route has a protected free allowance. Evaluation calls are blocked.'),'attention'));
    if(row.pending)body.append(el('p',row.pending==='stop'?tr('طلب الإيقاف ينتظر المزامنة. قد تكتمل طلبات جارية.','Stop pending sync. Active calls may finish.'):
      tr('الطلب محفوظ وينتظر دورة التقييم التالية.','Saved for the next evaluator cycle.')));
    if(!r){body.append(el('p',tr('لم يُختبر هذا الموديل بعد.','No lab results for this model yet.')));return}
    const total=Object.keys(label).length*r.rounds;
    body.append(el('strong',state[r.state]+' · '+r.tested+'/'+total+' · '+new Date(r.updated).toLocaleString()),
      el('small',tr('نتائج قابلة للتقييم ','Graded ')+r.graded+'/'+r.tested+(r.automatic?tr(' · تلقائي',' · automatic'):'')));
    const cards=el('div',null,'ai-stats');
    const delta=r.change==null?'—':(r.change>0?'+':'')+r.change+tr(' نقطة',' pp');
    for(const [key,value] of [[tr('التوصية','Recommendation'),verdict[r.verdict]],[tr('الجودة','Quality'),pct(r.score)],
      [tr('الشات','Chat'),pct(r.chat)],[tr('الإيجنت','Agent'),pct(r.agent)],[tr('مقابل آخر تقييم','Change vs prior'),delta],
      [tr('زمن الاختبارات','Test time'),time(r.ms)],[tr('توكنات مقاسة','Metered tokens'),r.metered?(r.input+r.output).toLocaleString()+' ('+r.metered+'/'+r.calls+')':'—'],
      [tr('تقدير الموجّه','Router quote'),price(r.nanoUSD,r.priced,r.calls)]]){
      const card=el('div',key);card.append(el('strong',value));cards.append(card);
    }
    body.append(cards);
    if(r.change<0)body.append(el('strong',tr('تراجعت الجودة مقارنة بالدورة السابقة. راجع الاختبارات قبل تغيير التوجيه.','Quality fell versus the previous run. Check individual results before changing routing.'),'attention'));
    if(row.permit?.until>Date.now()&&(row.permit.chat||row.permit.agent)){
      body.append(el('p',tr('أهلية الإضافة اليدوية حتى ','Eligible for manual addition until ')+new Date(row.permit.until).toLocaleDateString()+' · '+
        [row.permit.chat?'Chat':'',row.permit.agent?'Agent':''].filter(Boolean).join(' + ')));
    }
    const scroll=el('div',null,'cost-scroll'),table=el('table');
    const line=(cells,tag='td')=>{const tr=el('tr');for(const item of cells)tr.append(el(tag,item));table.append(tr)};
    line([tr('الاختبار','Check'),tr('الجودة','Quality'),tr('عينات','Samples'),tr('متوسط الزمن','Avg time'),tr('تقدير التكلفة','Cost estimate'),tr('تعذّر القياس','Unavailable')],'th');
    for(const [k,name] of Object.entries(label)){
      const [score,n,miss,ms,cost,priced,calls,error]=r.byKind[k];
      line([name,pct(score),n+'/'+r.rounds,time(ms),price(cost,priced,calls),miss?miss+' · '+error:'—']);
    }
    scroll.append(table);
    body.append(scroll,el('small',tr('الشرطة تعني نقص البيانات. يظهر عدد الطلبات المسعّرة مع التقدير الجزئي. التصفح والتفويض في بيئة اختبار معزولة دون حسابات عملاء.',
      'A dash means missing evidence. Partial prices show coverage. Browsing and delegation use isolated fixtures without customer accounts.')));
  }
  function render(selected){
    const rows=lab?.candidates||[];
    model.replaceChildren();
    for(const row of rows){
      const badges=[row.staged?tr('مرشّح','Staged'):'',row.chat?'Chat':'',row.agent?'Agent':''].filter(Boolean).join(' + ');
      const tag=rows.some(x=>x!==row&&x.model===row.model)?' · '+row.target.slice(0,6):'';
      model.add(new Option(row.model+tag+' · '+badges,row.target));
    }
    if(rows.length)model.value=rows.some(x=>x.target===selected)?selected:rows[0].target;
    note.textContent=lab?.guard?tr('فحص القبول مفعّل للموديلات الجديدة. أضف المرشحين إلى lord-lab في OmniRoute للاختبار التلقائي.',
      'Admission gate active for new models. Stage candidates in OmniRoute’s lord-lab for automatic checks.'):
      tr('الفحص التلقائي متوقف. جهّز مجموعة مستقلة باسم lord-lab في OmniRoute ثم فعّل فحص القبول لإجراء جولتين على كل مرشح.',
      'Automatic checks are off. Create a separate lord-lab pool in OmniRoute and enable the gate to test each candidate twice.');
    if(lab&&lab.requested!==lab.armed)note.textContent+=tr(' · تغيير الإعداد بانتظار المزامنة',' · Setting change awaiting sync');
    if(lab?.exceptions?.length)note.textContent+=tr(' · مسارات بلا بديل سليم، احتفظنا بمرشح واحد مؤقتًا ',' · No healthy replacement, one authorized route retained for ')+lab.exceptions.join(', ');
    if(lab?.total>rows.length)note.textContent+=' · '+rows.length+'/'+lab.total;
    draw();
  }
  async function submit(action){
    const row=current(),target=model.value;
    const policy=action==='arm'||action==='pause';
    if(action!=='status'&&!policy&&!row)return;
    const data=action==='status'?{action}:policy?{action,acknowledged:true}:{action,target,rounds:Number(rounds.value),seen:row.run?.id??null,acknowledged:true};
    gate.disabled=model.disabled=rounds.disabled=start.disabled=stop.disabled=refresh.disabled=true;
    status.textContent=tr('جارٍ التحديث…','Updating…');
    try{
      const updated=await request('/api/admin/ai/benchmark',data);
      if(!active()||!box.isConnected)return;
      lab=updated.lab;status.textContent='';render(target);
    }catch{status.textContent=tr('تعذّر التنفيذ. حدّث القائمة وراجع حالة الخدمة.','Request failed. Refresh the inventory and check evaluator health.');draw()}
    finally{refresh.disabled=false}
  }
  model.onchange=rounds.onchange=draw;
  render();
}
