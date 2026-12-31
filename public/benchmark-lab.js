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
  const options=el('details'),fields=el('div',null,'suite-row'),save=el('button',tr('حفظ سياسة التقييم','Save evaluation policy'));
  const fieldLabels={daily:tr('طلبات المعمل كل ٢٤ ساعة','Lab calls per rolling day'),chat:tr('نجاح الشات ٪','Chat pass %'),
    agent:tr('نجاح الإيجنت ٪','Agent pass %'),required:tr('الحد لكل مهارة أساسية ٪','Core skill floor %'),backup:tr('تقييم البديل ٪','Backup score %'),
    days:tr('أيام صلاحية الترشيح','Eligibility in days'),rounds:tr('الجولات المطلوبة','Required rounds'),retest:tr('أيام إعادة الاختبار، صفر للإيقاف','Retest days, 0 disables'),
    nearTie:tr('فارق نقاط التعادل','Tie margin in points'),speedWeight:tr('وزن سرعة الشات السريع','Simple chat speed weight'),
    speedMs:tr('زمن أساس السرعة بالمللي ثانية','Speed baseline in ms'),freshDays:tr('مدة صلاحية القياس بالأيام','Probe history in days'),
    probeDays:tr('الفاصل بين الفحوص بالأيام','Probe interval in days'),pauseMs:tr('فاصل الطلبات بالمللي ثانية','Delay per worker in ms')};
  const inputs={};
  options.append(el('summary',tr('ضوابط الاختبار وإعادة التقييم','Evaluation and retest policy')),
    el('p',tr('الحد مشترك بين الفحوص والمعمل. صفر يوقف إرسال طلبات جديدة بعد المزامنة. تغيير شروط النجاح يلغي أذونات القبول السابقة.',
      'The budget covers probes and lab runs. Set it to zero to pause dispatch after sync. Changing eligibility requirements invalidates existing grants.')),fields,save);
  save.type='button';
  const authorization=el('button'),scope=el('p');
  const routing=el('div',null,'suite-panel'),archived=el('div',null,'suite-panel');
  const pools={chat:{action:'admitChat',name:tr('الشات','Chat')},agent:{action:'admitAgent',name:tr('الإيجنت','Agent')}};
  const admissionPool=action=>Object.keys(pools).find(key=>pools[key].action===action);
  let busy=false,expiry;
  // The service decides which channels are eligible. Never infer a grant
  // from the overall recommendation or from a provider or model name.
  function admissionAllowed(row,key){
    const now=Date.now();
    return Array.isArray(row?.admit)&&row.admit.includes(key)&&row[key]===false&&
      lab.token&&Number.isSafeInteger(lab.revision)&&now-lab.at<=600000&&
      lab.guard===true&&lab.globalFallback===false&&lab.fallbackOff===true&&lab.change?.result!=='pending'&&
      row.authorized===true&&row.tariff&&row.until>now&&row.bound&&row.automatic===false&&
      !row.pending&&!row.protected&&!row.incident&&!row.reason&&
      row.run?.state==='done'&&row.run[key+'Ok']===true&&
      row.permit?.until>now&&row.permit[key]===1;
  }
  function admissionControls(row){
    const available=Object.keys(pools).filter(key=>admissionAllowed(row,key));
    if(!available.length)return;
    const until=Math.min(lab.at+600000,row.until,row.permit.until);
    expiry=setTimeout(()=>{
      if(!busy&&active()&&box.isConnected&&current()===row)draw();
    },Math.max(1,until-Date.now()+1));
    const controls=el('div',null,'suite-row'),token=lab.token,revision=lab.revision;
    routing.append(el('strong',tr('إضافة اتصال معتمد إلى الكومبو','Admit an approved connection')),
      el('small',tr('اختار الكومبو المطلوب. الإضافة تغيّر مسار طلبات العملاء بعد تأكيد الموجّه.',
        'Choose a destination. Customer routing changes only after the router confirms admission.')),controls);
    for(const key of available){
      const {action,name}=pools[key];
      const b=el('button',tr('طلب الإضافة إلى ','Request admission to ')+name);
      b.type='button';
      const currentSnapshot=()=>active()&&b.isConnected&&current()===row&&lab.token===token&&lab.revision===revision&&admissionAllowed(row,key);
      const stale=()=>{
        if(!active()||!b.isConnected)return;
        draw();
        status.textContent=tr('حدّث القائمة وراجع أهلية الاتصال من جديد.','Refresh the inventory and recheck eligibility.');
      };
      b.onclick=()=>{
        if(busy)return;
        if(!currentSnapshot())return stale();
        if(!confirm(row.model+' · '+name+'\n'+tr(
          'إرسال طلب إضافة هذا الاتصال المجاني المحدد إلى كومبو '+name+' لخدمة العملاء؟ لن يتغير الكومبو الآخر.',
          'Request admission of this pinned free-only connection to the '+name+' combo for customer traffic? The other combo is unchanged.')))return;
        if(!currentSnapshot())return stale();
        submit(action,{target:row.target,token});
      };
      controls.append(b);
    }
  }
  // Deployment diagnostics describe the isolated qualification, independent
  // of the selected inventory row, live membership and admission controls.
  function supplemental({trials,passed,graded,issues,recheck}){
    if(!recheck)return;
    const {kind,round,reason,originalPassed,originalTrials,originalGraded,state}=recheck;
    const rounds=trials/Object.keys(label).length,issue=issues[0];
    if(!['arabic','egyptian','reasoning','coding','json'].includes(kind)||![1,2,3].includes(round)||
      !['http-408','http-500','http-502','http-503','http-504'].includes(reason)||
      !['pending','completed','stopped'].includes(state)||originalTrials!==trials||
      ![2,3].includes(rounds)||round>rounds||originalGraded!==originalTrials-1||
      originalPassed!==originalGraded||passed<originalPassed||graded<originalGraded||
      (issue&&(issue.kind!==kind||issue.round!==round))||(state!=='completed'&&issue?.reason!==reason))return;
    const summary=el('div',null,'suite-panel');
    summary.dataset.recheck=state;
    const progress={pending:tr('قيد الانتظار','Pending'),completed:tr('اكتمل','Completed'),stopped:tr('توقّف','Stopped')};
    summary.append(
      el('p',tr('الاختبار الأصلي · الدرجة الكاملة ','Original run · Full marks ')+originalPassed+'/'+originalTrials+
        tr(' · محاولات لها تقييم ',' · Graded ')+originalGraded+'/'+originalTrials),
      el('p',label[kind]+' · '+tr('الجولة ','Round ')+round+tr(' · بدون تقييم · ',' · Ungraded · ')+'HTTP '+reason.slice(5)),
      el('strong',tr('فحص تكميلي واحد · ','Single supplemental check · ')+progress[state]));
    if(state==='completed'){
      summary.append(el('small',tr('كل بند بيتحسب مرة واحدة في النتيجة المجمّعة. اتعملت محاولة تكميلية واحدة للبند اللي ما اتقيّمش. إجمالي المحاولات ',
        'The combined result counts each check once, including the single supplemental attempt for the missing grade. Total attempts ')+(originalTrials+1)));
    }
    summary.append(el('small',tr('شروط النجاح كما هي. الفحص التكميلي يخص عطلًا مؤقتًا فقط. الإجابات اللي اتقيّمت بتحتفظ بدرجاتها.',
      'Thresholds are unchanged. Only the transient failure qualifies for this check. Every scored answer keeps its grade.')));
    return summary;
  }
  function qualification(result){
    const {trials,passed,graded,issues,secondary}=result;
    if(![trials,passed,graded].every(Number.isSafeInteger)||trials<=0||passed<0||
       graded<passed||graded>trials||!Array.isArray(issues)||issues.length!==trials-passed||
       graded!==passed+issues.filter(x=>x?.reason==='answer').length)return;
    const reasons={
      answer:tr('إجابة أقل من الدرجة الكاملة','Answer below full marks'),
      timeout:tr('انتهت مهلة الرد','Response timed out'),
      transport:tr('تعذّر الاتصال','Transport error'),
      interrupted:tr('انقطع التنفيذ','Execution interrupted'),
      identity:tr('تعذّر التحقق من هوية المسار','Route identity check failed'),
      'not-provisioned':tr('الخدمة غير مهيّأة','Service not provisioned'),
      unverified:tr('تعذّر التحقق من النتيجة','Unverified result'),
      removed:tr('أُزيل المسار','Route removed'),
      stopped:tr('توقف الاختبار','Test stopped'),
      missing:tr('لا توجد نتيجة قابلة للتقييم','No score recorded')
    };
    const list=el('ul'),seen=new Set();
    for(const issue of issues){
      const {kind,round,reason}=issue??{};
      if(typeof kind!=='string'||!Object.hasOwn(label,kind)||![1,2,3].includes(round)||
         typeof reason!=='string'||seen.has(kind+round))return;
      seen.add(kind+round);
      const cause=Object.hasOwn(reasons,reason)?reasons[reason]:
        /^http-[1-5]\d\d$/.test(reason)?'HTTP '+reason.slice(5):null;
      if(!cause)return;
      const detail=reason==='answer'?cause:tr('بدون تقييم','Ungraded')+' · '+cause;
      list.append(el('li',label[kind]+' · '+tr('الجولة ','Round ')+round+' · '+detail));
    }
    const report=el('div',null,'suite-panel');
    report.dataset.qualification='';
    report.append(el('strong',tr('آخر اختبار تأهيل معزول','Last isolated qualification')));
    const original=supplemental(result);
    if(original)report.append(original);
    if(!original||original.dataset.recheck==='completed'){
      report.append(el('p',(original?tr('النتيجة المجمّعة · ','Combined result · '):'')+
        tr('الدرجة الكاملة ','Full marks ')+passed+'/'+trials+' · '+tr('محاولات لها تقييم ','Graded ')+graded+'/'+trials+
        ' · '+tr('أقل من الدرجة الكاملة ','Below full marks ')+(graded-passed)+' · '+tr('بدون تقييم ','Ungraded ')+(trials-graded)));
      if(issues.length)report.append(list);
    }
    if(['queued','testing','pending'].includes(secondary))
      report.append(el('small',tr('الاختبار لسه مستمر. الأرقام تخص المحاولات المسجّلة حتى الآن.','Qualification in progress. Counts cover recorded trials so far.')));
    else{
      if(['failed','gated','blocked','rejected'].includes(secondary))
        report.append(el('strong',tr('التأهيل لم يُعتمد.','Qualification was not approved.'),'attention'));
      report.append(el('small',tr('لكل قناة شروط نجاح ومهارات مطلوبة وضوابط قبول. راجع العضوية الحالية أعلاه لمعرفة المسارات المفعّلة.',
        'Each channel has its own thresholds, required skills and admission rules. Check current membership above for active routes.')));
    }
    routing.append(report);
  }
  function comboInfo(row,stale){
    clearTimeout(expiry);
    routing.replaceChildren();archived.replaceChildren();
    routing.hidden=archived.hidden=!lab?.token;
    if(!lab?.token)return;
    const pending=lab.change?.result==='pending';
    const yes=tr('مفعّل','On'),no=tr('مغلق','Off');
    const channel=list=>list.map(k=>k==='chat'?'Chat':'Agent').join(' + ')||'—';
    routing.append(el('strong',tr('التوجيه في OmniRoute','OmniRoute routing')),
      el('small',tr('حالة الإعدادات في ','Configuration as of ')+new Date(lab.at).toLocaleString()),
      el('p',tr('البديل العام بعد فشل الكومبو ','Global fallback after combo failure ')+
        (lab.globalFallback==null?'—':lab.globalFallback?yes:no)+
        tr(' · تحويل الطوارئ للطلبات المباشرة ',' · Emergency fallback for direct calls ')+(lab.fallbackOff?no:yes)),
      el('small',tr('اسم المسار وسعر الموجّه لا يثبتان خصمًا أو مجانية الحساب. راجع كشف المزوّد لتأكيد المبلغ.',
        'A route name or router quote cannot confirm billing or free access. Check the provider statement for charges.')));
    if(lab.providers){
      routing.append(el('strong',tr('الاتصالات النشطة من إجمالي المسجلة، بما فيها خارج الكومبوهات','Enabled / configured connections, including outside combos')),
        el('p',lab.providers.map(p=>p.name+' '+p.active+'/'+p.total).join(' · ')||'—'));
    }
    if(lab.rollout){
      const r=lab.rollout;
      const pools=(chat,agent)=>channel([...(chat?['chat']:[]),...(agent?['agent']:[])]);
      routing.append(el('strong',tr('آخر فحص للتوجيه بعد النشر','Latest deployment routing check')),
        el('p',tr('نقل مسار الشات','Chat extension')+' · '+r.primary+' · '+pools(r.chat,r.agent)),
        el('p',tr('اختبار المزوّد الإضافي','Additional provider test')+' · '+r.secondary+' · '+pools(r.secondaryChat,r.secondaryAgent)+
          (r.recheck?'':' · '+r.passed+'/'+r.trials+' '+tr('محاولة ناجحة','trials passed'))));
      qualification(r);
    }
    function control(item,restore){
      const b=el('button',restore?tr('استعادة في الكومبو','Restore to combos'):tr('إيقاف مؤقت في الكومبو','Pause in combos'));
      b.type='button';
      b.disabled=stale||pending||!!item.pending||['queued','running'].includes(item.run?.state);
      const token=lab.token;
      b.onclick=()=>{
        const names=restore?item.channels:['chat','agent'].filter(k=>item[k]);
        const question=restore?tr('استعادة المسار للعملاء بنفس الإعدادات بعد مراجعة حساب المزوّد؟','Restore this member for customers with its saved settings after checking provider access?'):
          tr('إيقاف المسار للعملاء في الكومبوهات الموضحة؟ هتفضل باقي الاختيارات متاحة. قد تكمل الطلبات الحالية، ولن تتغير أي مسارات مباشرة.',
          'Pause this member for customers in the listed combos? Other members remain available. In-flight calls may finish. Direct routes are unchanged.');
        if(confirm(item.model+' · '+channel(names)+'\n'+question)){
          b.disabled=true;
          submit(restore?'restore':'suspend',{target:item.target,token});
        }
      };
      return b;
    }
    if(row&&row.usable){
      routing.append(el('p',tr('الكومبوهات اللي لها اتصال مفعّل حسب الإعدادات ','Configured pools with an enabled connection ')+channel(row.usable)+
        tr(' · عدد الاتصالات المفعّلة ',' · Enabled connections ')+row.connections));
      if(row.automatic)routing.append(el('small',tr('المعمل يثبّت الاتصال الوحيد المتاح لكل طلب فحص. تغيير الاتصال يلغي الإذن.',
        'Checks pin the sole matching connection per request. A change invalidates approval.')));
      const t=row.traffic;
      routing.append(el('p',t?tr('آخر ٢٤ ساعة للاتصال الحالي · نجح ','Current connection in 24h · successful ')+t.ok+
        tr(' · فشل ',' · failed ')+t.failed+tr(' · آخر محاولة ',' · latest ')+new Date(t.last).toLocaleString():
        tr('مفيش محاولات موثقة للكومبوهات على الاتصال الحالي خلال ٢٤ ساعة.','No attributable combo attempts for this binding in the last 24h.')));
      if(row.canPause)routing.append(control(row,false));
    }
    admissionControls(row);
    if(lab.change){
      const result={pending:tr('التغيير بانتظار تأكيد الموجّه. اضغط تحديث بعد المزامنة.','Awaiting router confirmation. Refresh after sync.'),
        rejected:tr('الموجّه رفض التغيير. راجع الاتصالات والبدائل وسياسة القبول.','Router declined the change. Check bindings, alternatives and the admission gate.'),
        expired:tr('انتهت مهلة الأمر. راجع الحالة الحالية.','Command timed out. Review the current membership.'),
        changed:tr('الموجّه أكّد تعديل الكومبو.','Router confirmed the combo change.')};
      const key=admissionPool(lab.change.action);
      if(key){
        const candidate=lab.candidates.find(r=>r.target===lab.change.target),name=pools[key].name;
        archived.append(el('strong',tr('آخر طلب إضافة إلى ','Last admission request for ')+name+(candidate?' · '+candidate.model:'')));
        result.pending=tr('الطلب في الانتظار. لم يؤكد الموجّه الإضافة بعد. حدّث بعد المزامنة.',
          'Request pending. Admission is not confirmed yet. Refresh after sync.');
        result.changed=candidate?.[key]?
          tr('الموجّه أكّد الإضافة إلى ','Router confirmed admission to ')+name+'.':
          tr('الموجّه أكّد تعديلًا سابقًا. القائمة الحالية لا تثبت وجود الاتصال في الكومبو.',
            'The router confirmed a past change. Current inventory does not show this membership.');
      }
      archived.append(el('p',result[lab.change.result]));
    }
    for(const held of lab.holds??[]){
      archived.append(el('strong',(held.conflict?tr('تعارض مع تعديل خارجي','External change detected'):tr('موقوف في الكومبو','Paused in combos'))+' · '+held.model+' · '+channel(held.channels)));
      if(held.restorable)archived.append(control(held,true));
      else archived.append(el('small',tr('الإعدادات اتغيّرت. راجع المسار في OmniRoute.','Settings changed. Review this member in OmniRoute.')));
    }
    archived.hidden=!archived.childElementCount;
  }
  authorization.type='button';
  authorization.onclick=()=>{
    const row=current();
    if(!row)return;
    if(row.authorized||confirm(tr('أؤكد أن هذا الاتصال مخصص للمجاني فقط، وأن المزوّد يوقفه عند النفاد ولا يوجد تحويل مدفوع. السماح بالفحص وإعادة الاختبار تلقائيًا؟',
      'I verified a free-only connection with a provider hard stop and no paid fallback. Allow automatic checks and retests?')))
      submit('authorize',{enabled:!row.authorized,target:row.target,tariff:row.tariff});
  };
  function settings(){
    options.hidden=!lab?.rules;
    if(!lab?.rules)return;
    fields.replaceChildren();
    for(const [name,value] of Object.entries(lab.rules)){
      const label=el('label',fieldLabels[name]),field=el('input');
      field.type='number';field.required=true;field.step=1;
      [field.min,field.max]=lab.ranges[name];
      field.value=value;
      label.append(field);fields.append(label);inputs[name]=field;
    }
    if(!rounds.dataset.selected)rounds.value=String(lab.rules.rounds);
    const syncing=Object.keys(lab.rules).some(k=>lab.rules[k]!==lab.applied?.[k]);
    if(syncing)fields.append(el('small',tr('بانتظار تطبيق الإعدادات في الموجّه','Waiting for the router to apply the policy')));
  }
  save.onclick=()=>{
    if(!Object.values(inputs).every(f=>f.reportValidity()))return;
    const rules=Object.fromEntries(Object.entries(inputs).map(([k,v])=>[k,v.valueAsNumber]));
    submit('rules',{rules});
  };
  function showScope(row,stale){
    authorization.hidden=!row?.tariff||row.protected;
    authorization.disabled=stale;
    authorization.textContent=row?.authorized?tr('إلغاء إذن الفحص','Revoke check permission'):tr('اعتماد اتصال مجاني فقط','Approve free-only connection');
    scope.replaceChildren();
    if(!row||!Object.hasOwn(row,'bound'))return;
    const hint={incident:tr('توقفت الاختبارات بسبب تكلفة أو تحويل غير متوقع. تحقّق من الاتصال واستبدله بعد المراجعة.','Unexpected cost or fallback. Review and replace this binding before testing.'),
      global:tr('يلزم التحقق من إيقاف البديل العام قبل الفحص.','Verify the global fallback is off before testing.'),
      fallback:tr('عطّل التحويل الطارئ في OmniRoute قبل الفحص.','Disable Emergency Fallback in OmniRoute before testing.'),
      excluded:tr('لا يوجد اتصال مفعّل ومسموح به لهذا المسار.','No enabled and permitted connection for this route.'),
      pin:tr('تعذّر تحديد اتصال واحد. ثبّت الاتصال في الموجّه قبل الفحص.','Unable to identify one connection. Pin it in the router before testing.'),
      inventory:tr('بانتظار بيانات الاتصال.','Waiting for connection inventory.'),
      empty:tr('المزوّد أبلغ بنفاد الحصة.','The provider reported no remaining capacity.'),
      rate:tr('يلزم تسجيل تعريفة صفر موثقة لنفس الاتصال، دون تعارض مع سعر الموجّه.','A verified zero tariff for this connection is required. A positive router rate blocks testing.'),
      authority:tr('يلزم تأكيد أن المزوّد يمنع التحويل للمدفوع.','Confirm a provider hard stop before automated tests.')};
    scope.append(el('small',hint[row.reason]??tr('فحوص الاتصال المجاني مسموحة','Free-only checks allowed')));
    for(const w of row.windows??[]){
      scope.append(el('small',tr('المتبقي حسب المزوّد ','Provider remaining ')+w.percent+'% · '+new Date(w.at).toLocaleString()+
        (w.reset?tr(' · تجديد ',' · resets ')+new Date(w.reset).toLocaleString():'')));
    }
  }

  const note=el('small'),budget=el('small'),gate=el('button');
  gate.type='button';
  gate.onclick=()=>{
    if(lab?.requested||confirm(tr('تفعيل فحص القبول؟ يبدأ اختبار المرشحين المعتمدين للمجاني فقط وسيتطلب ضم موديل جديد نجاحه في الاختبارات.',
      'Enable the gate? Only approved free-only candidates will be tested. Adding a new member will require a qualifying result.')))submit(lab?.requested?'pause':'arm');
  };
  box.append(el('p',tr('١٢ اختبارًا معزولًا ببيانات تجريبية. كل محاولة تستهلك من حصة الاتصال المعتمد. النتائج لا تضيف الموديل إلى العملاء تلقائيًا.',
    '12 isolated checks with synthetic data. Calls consume the approved connection’s allowance. Results never automatically promote a model.')),
    options,note,gate,controls,scope,authorization,budget,status,routing,archived,body);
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
    gate.textContent=lab?.requested?tr('إيقاف فحص المرشحين وشرط القبول','Pause staging checks and admission gate'):tr('تفعيل فحص المرشحين وشرط القبول','Enable automatic checks and admission gate');
    showScope(row,stale);
    comboInfo(row,stale);
    model.disabled=!row;
    start.disabled=rounds.disabled=!row||stale||running||!!row?.pending||!!row?.protected||!!row?.reason||lab?.rules?.daily===0;
    stop.hidden=!running;stop.disabled=stale||!!row?.pending;
    budget.textContent=tr('حد الطلبات للدورة ','Suite call budget ')+(lab?.costPerRound?Number(rounds.value)*lab.costPerRound:'—')+
      tr('، وقد يلزم طلب إضافي لتأكيد الهوية. المتبقي من الحد المشترك لآخر ٢٤ ساعة ',' plus possible identity negotiation. Shared attempts left over 24h ')+(lab?.remaining??'—')+' / '+(lab?.applied?.daily??'—');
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
      body.append(el('p',tr('اجتاز شروط التقييم حتى ','Benchmark qualification valid until ')+new Date(row.permit.until).toLocaleString()+' · '+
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
    settings();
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
      tr('إعادة التقييم حسب السياسة للاتصالات المجانية المعتمدة. جهّز مجموعة lord-lab منفصلة لفرض شرط قبول المرشحين الجدد.',
      'The retest policy applies to approved free connections. Create a separate lord-lab pool to enforce admission checks for new candidates.');
    if(lab&&lab.requested!==lab.armed)note.textContent+=tr(' · تغيير الإعداد بانتظار المزامنة',' · Setting change awaiting sync');
    if(lab?.exceptions?.length)note.textContent+=tr(' · مسارات بلا بديل سليم، احتفظنا بمرشح واحد مؤقتًا ',' · No healthy replacement, one authorized route retained for ')+lab.exceptions.join(', ');
    if(lab?.total>rows.length)note.textContent+=' · '+rows.length+'/'+lab.total;
    draw();
  }
  async function submit(action,changes){
    if(busy||!active()||!box.isConnected)return;
    const row=current(),target=model.value;
    const policy=action==='arm'||action==='pause';
    if(action!=='status'&&!policy&&!row&&!changes)return;
    const data=changes?{action,...changes,revision:lab.revision,acknowledged:true}:action==='status'?{action}:policy?{action,acknowledged:true}:{action,target,rounds:Number(rounds.value),seen:row.run?.id??null,acknowledged:true};
    busy=true;
    for(const b of [...routing.querySelectorAll('button'),...archived.querySelectorAll('button')])b.disabled=true;
    save.disabled=authorization.disabled=gate.disabled=model.disabled=rounds.disabled=start.disabled=stop.disabled=refresh.disabled=true;
    status.textContent=tr('جارٍ التحديث…','Updating…');
    try{
      const updated=await request('/api/admin/ai/benchmark',data);
      if(!active()||!box.isConnected)return;
      lab=updated.lab;status.textContent=changes&&!['suspend','restore'].includes(action)&&!admissionPool(action)?tr('تم حفظ الإعدادات','Settings saved'):'';render(target);
    }catch{status.textContent=tr('تعذّر التنفيذ. حدّث القائمة وراجع حالة الخدمة.','Request failed. Refresh the inventory and check evaluator health.');draw()}
    finally{busy=false;save.disabled=refresh.disabled=false}
  }
  model.onchange=draw;rounds.onchange=()=>{rounds.dataset.selected='yes';draw()};
  render();
}
