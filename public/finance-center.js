// Admin only. Each section loads its own bounded result page on demand.
export function financePanel({box,request,tr:t,notify,active,month,reload}){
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
  const exact=value=>value==null?'—':money.format(value);
  const basis=x=>x.basis==='routerEstimate'?t('يشمل تقديرات OmniRoute','Includes OmniRoute estimates'):
    x.basis==='priced'?t('تكاليف مسعّرة','Priced costs'):'—';
  const n=v=>v.toLocaleString();
  const coverage=x=>n(x.omni)+' / '+n(x.calls);
  const estimate=(amount,count)=>count?usd(amount)+' ('+n(count)+')':'—';
  const routerEstimate=x=>x.quoted?exact(x.routerUSD)+' ('+n(x.quoted)+')':'—';
  const valid=()=>active()&&box.isConnected;
  const note=(text,alert=false)=>el('p',text,alert?'attention':'muted');
  const problem=t('تعذر تحميل البيانات. أعد المحاولة.','Could not load this report. Try again.');
  const account=x=>x.handle?'@'+x.handle:'—';
  const entryNames={
    linked:t('قيد تنفيذ بحجز مطابق','Ledger with matching reservation'),
    ledgerOnly:t('قيد تنفيذ من غير حجز','Ledger without reservation'),
    unmatched:t('حجز من غير قيد تنفيذ','Reservation without ledger entry'),
    task:t('مهمة من غير قياس','Unmetered task')
  };
  const missingPrice={
    held:t('الحجز لسه معلّق','Reservation still open'),
    estimated:t('عدد التوكنات تقديري','Estimated tokens only'),
    unconfirmed:t('التنفيذ غير مؤكد','Execution unconfirmed'),
    orphan:t('إيصال استخدام من غير قيد تنفيذ','Usage receipt without ledger entry'),
    unmetered:t('مهمة من غير حجز أو قيد تنفيذ','Task without reservation or ledger entry'),
    counts:t('عدد توكنات الإدخال أو الإخراج ناقص أو غير صالح','Missing or invalid input or output counts'),
    differentTotal:t('إجمالي الإيصال مختلف عن مجموع الإدخال والإخراج','Receipt total differs from input plus output'),
    legacyUsage:t('الإدخال والإخراج مسجّلين من غير تحقق من تفاصيل الكاش','Input and output recorded without cache validation'),
    blocked:t('تفاصيل الكاش غير صالحة أو تكلفة الكتابة غير متاحة','Invalid cache split or unpriced cache writes'),
    identity:t('تحقق من الموديل وحساب المزوّد','Verify the model and provider account'),
    rate:t('راجع التعريفة في تاريخ التنفيذ','Check the tariff at the time of use'),
    cache:t('راجع عدد توكنات الكاش','Check cached token counts')
  };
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
  function routerBreakdown(output,router){
    output.append(el('h4',t('إجماليات مفتاح لورد داخل OmniRoute','Independent OmniRoute key totals')));
    if(!router?.months?.length){
      output.append(note(t('في انتظار قراءة موقّعة من الموجّه.','Awaiting a signed reading from the router.')));
      return;
    }
    output.append(note(t('توقيت الموجّه ','Router as of ')+new Date(router.at).toISOString().slice(0,19).replace('T',' ')+' UTC'));
    output.append(note(t('تشمل السجلات المتاحة لهذا المفتاح، وقد يدخل فيها الاختبار. سجل الاستخدام وسجل التكلفة مصدران متداخلان. لا تجمعهما أو تضفهما إلى تكلفة لورد.',
      'Retained records for this key may include tests. Usage history and the cost ledger overlap. Do not add them together or to Lord costs.')));
    const rows=[],logs=[];
    for(const x of router.months){
      for(const [label,s] of [[t('الاستخدام','Usage history'),x.history],[t('التكلفة','Cost ledger'),x.ledger]]){
        rows.push([x.month,label,...(s?[n(s.count),n(s.failed),n(s.priced),n(s.unpriced),n(s.zeros),
          n(s.provider),exact(s.providerUSD),n(s.estimate),exact(s.usd)]:Array(9).fill('—'))]);
      }
      if(x.logs)logs.push([x.month,...['count','reported','upstream','linked','chat'].map(k=>n(x.logs[k]))]);
    }
    table(output,[t('الشهر','Month'),t('المصدر','Source'),t('الكل','Total'),t('غير ناجح','Unsuccessful'),t('له سعر','Priced'),
      t('بلا سعر','Unpriced'),t('صفر صريح','Explicit zero'),t('رسوم مزود','Provider charges'),t('مبلغ المزود','Provider subtotal'),
      t('أسعار أخرى','Other prices'),t('إجمالي المسعّر','Priced subtotal')],rows);
    if(logs.length)table(output,[t('الشهر','Month'),t('طلبات ٢٠٠','HTTP 200'),t('توكِنات مُبلّغة','Reported tokens'),
      t('من المصدر','Upstream'),t('بمرجع','With reference'),t('نوع شات أو قديم','Chat or legacy')],logs);
    output.append(note(t('رسوم المزود ضمن الإجمالي. الأسعار المحسوبة تقديرية. المجموع يخص السجلات الناجحة المسعّرة فقط. الصفر الافتراضي في سجل التكلفة لا يثبت المجانية. الشرطة تعني عدم وجود قيمة موثقة.',
      'Provider subtotals are included. Calculated prices are estimates. Only priced successes contribute. Default ledger zeros cannot prove free access. A dash means unavailable.')));
    const split=source=>router.months.flatMap(x=>(x[source]?.byModel??[]).map(g=>[
      x.month,g.vendor??t('أخرى','Other'),g.model??t('موديلات أخرى','Other models'),n(g.success),n(g.priced),
      ...(source==='history'?[n(g.provider),exact(g.providerUSD)]:[]),exact(g.usd)
    ]));
    const ledger=split('ledger'),history=split('history');
    if(!ledger.length&&!history.length)return;
    const heads=[t('الشهر','Month'),t('المزوّد','Provider'),t('الموديل','Model'),t('ناجح','Successful'),t('له سعر','Priced')];
    if(ledger.length){
      output.append(el('h4',t('تقديرات سجل التكلفة حسب المزوّد والموديل','Ledger estimates by provider and model')));
      output.append(note(t('المبلغ تقدير من OmniRoute. راجع فاتورة المزوّد لتأكيد المبلغ المخصوم من الرصيد.',
        'OmniRoute estimates these amounts. Use the provider invoice to confirm any credit deductions.')));
      table(output,[...heads,t('التقدير بالدولار','Estimated USD')],ledger);
    }
    if(history.length){
      output.append(el('h4',t('سجل الاستخدام حسب المزوّد والموديل','Usage history by provider and model')));
      table(output,[...heads,t('رسوم مُبلّغة','Reported charges'),t('مبلغ المزوّد','Provider USD'),t('إجمالي المسعّر','Priced subtotal')],history);
    }
    output.append(note(t('كل جدول يطابق إجمالي مصدره. تظهر الأسماء الموجودة في دليل الموديلات فقط. تُجمّع الأسماء الخاصة والصفوف الزائدة ضمن أخرى.',
      'Each table reconciles to its own source. Only catalogue names are shown. Private names and additional rows are grouped under Other.')));
  }
  function operatingPanel(){
    const refresh=button(t('إعادة قراءة السجلات','Refresh operating review'),load);
    const {root,status,output}=panel(t('مراجعة التشغيل','Operating review'),refresh);
    const when=x=>new Date(x).toISOString().slice(0,19).replace('T',' ');
    const count=x=>x==null?'—':n(x);
    const seconds=x=>x==null?'—':(x/1000).toFixed(3);
    const metric=t('القياس','Measure');
    const heading=(ar,en)=>output.append(el('h4',t(ar,en)));
    const pairs=rows=>table(output,[metric,t('القيمة','Value')],rows);
    function books(months){
      heading('التكلفة والتحصيل بالدولار','Cost and cash in USD');
      output.append(note(t('الشهر السابق والشهر الجاري بتوقيت UTC، مستقلان عن اختيار الشهر. الشرطة تعني غياب القياس. التقديرات خارج حساب الصافي.',
        'Previous and current UTC months, independent of the month picker. A dash means unavailable. Estimates are excluded from net.')));
      const heads=[metric,...months.map(x=>x.month+(x.closed?'':t(' · حتى الآن',' · to date')))];
      const grid=rows=>table(output,heads,rows.map(([label,read])=>[label,...months.map(read)]));
      const amount=key=>x=>exact(x.cash[key]);
      grid([
        [t('المبيعات','Gross income'),amount('salesUSD')],
        [t('المبالغ المستردة','Refunds'),amount('refundsUSD')],
        [t('رسوم مسجلة','Recorded fees'),amount('feesUSD')],
        [t('المصروفات الأخرى','Other expenses'),amount('operatingUSD')],
        [t('مطابقات OmniRoute فقط','OmniRoute matches only'),x=>exact(x.ledger.matchedUSD)],
        [t('التكلفة المسعّرة شاملة المطابقات','Priced subtotal including matches'),x=>exact(x.ledger.pricedUSD)],
        [t('فاتورة الموديلات البديلة للإجمالي','Model invoice override'),amount('invoiceUSD')],
        [t('الصافي حسب السجلات','Recorded net'),x=>x.cash.netUSD==null?t('غير محسوم','Undetermined'):exact(x.cash.netUSD)],
        [t('تقدير الموجّه وحده','Router estimate only'),x=>exact(x.ledger.routerEstimateUSD)],
        [t('تقدير التعريفة وحده','Tariff estimate only'),x=>exact(x.ledger.tariffEstimateUSD)]
      ]);
      output.append(note(t('فاتورة الموديلات عند تسجيلها تحل محل إجمالي تكلفة الموديلات. الصافي يعكس القيود المتوفرة، ولا يثبت تسجيل كل المصروفات الخارجية.',
        'An entered model invoice replaces the aggregate model bill. Net reflects the recorded books. External expenses may be absent.')));
      if(months.some(x=>x.keyEstimate)){
        heading('تقدير مستقل على أساس سجل مفتاح OmniRoute','Independent estimate using the OmniRoute key ledger');
        grid([
          [t('وقت قراءة الموجّه بتوقيت UTC','Router observation in UTC'),x=>x.keyEstimate?when(x.keyEstimate.at):'—'],
          [t('عدد سجلات التكلفة','Cost ledger entries'),x=>count(x.keyEstimate?.rows)],
          [t('تكلفة المفتاح المقدّرة','Estimated key cost'),x=>exact(x.keyEstimate?.usd)],
          [t('تقدير الرصيد بعد تكلفة المفتاح','Estimated balance after key cost'),x=>exact(x.keyEstimate?.balanceUSD)]]);
        output.append(note(t('التحصيل المسجّل ناقص الردود والرسوم والمصاريف وتكلفة المفتاح مرة واحدة. قد يتضمن المفتاح اختبارات أو تنقصه طلبات. التقدير منفصل عن الفاتورة وصافي ربح الاشتراك.',
          'Recorded income less refunds, fees, expenses and the key subtotal once. Tests may be included and requests may be missing. This estimate is separate from invoices and subscription net.')));
      }
      heading('تغطية التكلفة وفجوات التسوية','Cost coverage and settlement gaps');
      grid([
        [t('قيود التنفيذ','Ledger calls'),x=>n(x.ledger.calls)],
        [t('مطابقات الموجّه','Router matches'),x=>n(x.ledger.matched)],
        [t('المزوّد / الحساب / السجل','Provider / calculated / ledger'),x=>[x.ledger.provider,x.ledger.calculated,x.ledger.ledger].map(n).join(' / ')],
        [t('منها صفر مؤكّد','Explicit router zeros'),x=>n(x.ledger.confirmedZero)],
        [t('بسعر القبول','Admission prices'),x=>n(x.ledger.admission)],
        [t('تقدير موجّه / تعريفة','Router / tariff estimates'),x=>[n(x.ledger.quote),n(x.ledger.tariff)].join(' / ')],
        [t('بلا سعر أو تقدير','No price or estimate'),x=>n(x.ledger.missing)],
        [t('مؤهل للفحص المحلي','Locally eligible for matching'),x=>n(x.gaps.eligible)],
        [t('حجوزات بلا قيد','Unmatched reservations'),x=>n(x.gaps.unmatched)],
        [t('مهام بلا قياس','Unmetered tasks'),x=>n(x.gaps.unmetered)],
        [t('تنفيذ غير مؤكد','Unconfirmed execution'),x=>n(x.gaps.unconfirmed)],
        [t('رسوم ناقصة / اختلافات','Missing fees / broken records'),x=>[n(x.gaps.missingFees),n(x.gaps.broken)].join(' / ')],
        [t('حركات نقدية','Cash entries'),x=>n(x.cash.entries)]
      ]);
      output.append(note(t('فجوات التسوية ممكن تتداخل. راجع تفاصيل أسباب غياب السعر في قسم مطابقة التكلفة.',
        'Settlement gaps can overlap. Inspect missing-price reasons in Verify costs.')));
    }
    function performance({week,previous,release},cap){
      heading('السرعة بالثواني','Latency in seconds');
      const periods=[[t('آخر ٧ أيام','Last 7 days'),week],[t('الإصدار السابق','Previous release'),previous],[t('الإصدار الحالي','Current release'),release]];
      for(const [title,row] of periods)if(row)output.append(note(title+' · '+when(row.start)+' – '+when(row.end)+' UTC'));
      const grid=rows=>table(output,[metric,...periods.map(([label])=>label)],
        rows.map(([label,read,format=seconds])=>[label,...periods.map(([,row])=>row?format(read(row)):'—')]));
      grid([
        [t('ردود الشات','Chat samples'),x=>x.chat?.count,count],
        [t('الردود المستبعدة','Chat excluded'),x=>x.chat?.excluded,count],
        [t('وسيط أول نص','Median first text'),x=>x.chat?.median],
        [t('أول نص P95','First text P95'),x=>x.chat?.p95],
        [t('الرد الكامل P95','Complete reply P95'),x=>x.chat?.totalP95],
        [t('قياسات الموجّه','Gateway samples'),x=>x.chat?.gatewayCount,count],
        [t('أول نص من الموجّه P95','Gateway first text P95'),x=>x.chat?.gatewayP95],
        [t('مهام الإيجنت','Agent samples'),x=>x.agent?.count,count],
        [t('المهام المستبعدة','Agent excluded'),x=>x.agent?.excluded,count],
        [t('الطابور P95','Queue P95'),x=>x.agent?.waitP95],
        [t('التحضير P95','Dispatch P95'),x=>x.agent?.dispatchP95],
        [t('عينات أول طلب','First model request samples'),x=>x.agent?.modelCount,count],
        [t('حتى أول طلب موديل P95','To first model request P95'),x=>x.agent?.modelP95],
        [t('التنفيذ P95','Execution P95'),x=>x.agent?.executionP95],
        [t('المراجعة P95','Review P95'),x=>x.agent?.reviewP95],
        [t('إجمالي المحاولة P95','Agent total P95'),x=>x.agent?.totalP95]
      ]);
      output.append(note(t('فترات الإصدارات قد تختلف في المدة وحجم العمل. كل مرحلة محسوبة وحدها. في عينة أقل من ٢٠، المئين ٩٥ يساوي أبطأ حالة.',
        'Release windows can differ in length and workload. Stages are measured separately. With fewer than 20 samples P95 is the slowest case.')));
      heading('السعة المرصودة في آخر ٢٤ ساعة','Observed capacity over 24 hours');
      if(!cap){output.append(note(t('لا توجد قراءة للسعة.','Capacity unavailable.')));return}
      pairs([[t('ذروة المهام المتزامنة','Peak concurrent tasks'),count(cap.peakJobs)],
        [t('ذروة المستخدمين المتزامنين','Peak concurrent users'),count(cap.peakUsers)],
        [t('مكتملة / عينات مدة التنفيذ','Completions / duration samples'),[count(cap.completed),count(cap.samples)].join(' / ')],
        [t('مدة التشغيل P95 بالثواني','Runtime P95 in seconds'),seconds(cap.p95)],
        [t('قيد التشغيل / الانتظار الآن','Running / queued now'),[count(cap.running),count(cap.queued)].join(' / ')],
        [t('الحد الأقصى حسب المعالجات والسياسة','Worker ceiling from CPUs and policy'),count(cap.workerCeiling)],
        [t('الحد الفعلي عند آخر فحص قبول','Limit at last admission check'),count(cap.workerLimit)],
        [t('تداخل استدعاءات مهام لحساب واحد','Overlapping tasks for one account'),count(cap.overlap?.width)]]);
      output.append(note(t('ذروة الاستخدام المرصودة لا تحدد الحد الآمن للسيرفر.','Observed peaks cannot establish the safe server limit.')));
      if(cap.partial)output.append(note(t('سجل التزامن جزئي.','Concurrency history is partial.'),true));
    }
    function checks({quota:q,browser:b,connections,reportedVoice,routes:r,comboPolicy:c}){
      heading('حماية المجاني','Free-plan coverage');
      const flag=v=>v==null?'—':v?t('مفعّل','Enabled'):t('غير مفعّل','Disabled');
      const ratio=(...values)=>values.map(count).join(' / ');
      pairs([[t('تقييد الباقة المجانية بالمجاني فقط','Free plan restricted to free calls'),flag(q?.freePlanStrict)],
        [t('خطط مقيّدة / الكل','Restricted plans / total'),ratio(q?.strictPlans,q?.plans)],
        [t('قصر الشات والإيجنت على الكومبوهات للباقة المجانية','Free plan limited to managed combos'),flag(c?.free)],
        [t('باقات مقيّدة بالكومبوهات','Plans limited to combos'),count(c?.plans)],
        [t('مجموعات الحصص','Quota pools'),count(q?.pools)],
        [t('مسارات مرتبطة / مؤهلة حاليًا','Bound / eligible routes'),ratio(q?.protectedRoutes,q?.eligibleRoutes)],
        [t('حوادث تحويل / تكلفة','Fallback / charge incidents'),ratio(q?.routeIncidents,q?.chargeIncidents)],
        [t('حجوزات مقيّدة خلال ٧ أيام','Restricted holds in 7 days'),count(q?.strictHolds)],
        [t('مسعّرة / موجبة / بلا سعر','Priced / positive / unpriced'),ratio(q?.strictPriced,q?.strictPositive,q?.strictNoPrice)],
        [t('استدعاءات الباقة المجانية خلال ٧ أيام','Free-plan calls in 7 days'),count(q?.freePlanCalls)],
        [t('لها دليل حماية / موجبة / بلا سعر','Protected evidence / positive / unpriced'),ratio(q?.freePlanProtected,q?.freePlanPositive,q?.freePlanNoPrice)]]);
      output.append(note(t('المبالغ الموجبة تشير لتكلفة مسجّلة في الموجّه. غياب السعر لا يثبت المجانية. تحقّق من حدود الحساب عند المزوّد.',
        'Positive amounts refer to router costs. Missing prices do not establish free use. Verify limits at the provider.'),!!(q?.strictPositive||q?.chargeIncidents||q?.freePlanPositive)));
      heading('مسارات الاستدعاء خلال ٧ أيام','Route evidence over 7 days');
      if(!r)output.append(note(t('أدلة التوجيه غير متاحة.','Route evidence unavailable.')));
      else{
        const off=v=>v==null?'—':flag(!v);
        pairs([[t('الكل / معروف الموديل / غير معروف','Total / resolved / unresolved'),ratio(r.total,r.resolved,r.unresolved)],
          [t('المطلوب حسب القائمة الحالية · كومبو / مباشر / غير معروف','Requested in current inventory · combo / direct / unknown'),ratio(r.comboSelections,r.directSelections,r.unknownSelections)],
          [t('تأكيد كومبو من الموجّه','Calls with combo evidence'),count(r.observedCombos)],
          [t('تحويل احتياطي مرصود','Calls with observed fallback'),count(r.observedFallbacks)],
          [t('التحويل الاحتياطي العام الآن','Current global fallback'),off(r.globalFallbackOff)],
          [t('تحويل الطوارئ للطلبات المباشرة الآن','Current direct emergency fallback'),off(r.emergencyFallbackOff)]]);
        if(!r.inventoryFresh)output.append(note(t('لا توجد قائمة مسارات موقعة حديثة.','No fresh signed inventory.'),true));
        output.append(note(t('تشمل الأرقام كل الخطط. يقارن التصنيف طلبات الفترة بالقائمة الحالية. غياب إشارة التحويل لا يثبت المسار أو التكلفة.',
          'All plans included. Requested routes are classified against today’s inventory. Missing signals cannot establish the actual path or charge.'),
          !!(r.observedFallbacks||r.globalFallbackOff===false||r.directSelections&&r.emergencyFallbackOff!==true)));
      }
      heading('الحسابات المتصلة خلال ٧ أيام','Connected accounts over 7 days');
      table(output,[t('الخدمة','Service'),t('مرتبط الآن','Linked now'),t('وصول','Accessed'),t('فصل','Disconnected'),t('وصول ثم فصل','Access then disconnect')],
        [['gmail','Gmail'],['drive','Drive'],['github','GitHub']].map(([key,label])=>[label,...['linked','accessed','disconnected','accessThenDisconnect'].map(k=>count(connections?.[key]?.[k]))]));
      output.append(note(t('الوصول يشمل فحص الهوية. الفصل المحلي لا يثبت إلغاء الإذن عند المزوّد.',
        'Access includes identity checks. Local disconnect does not confirm provider revocation.')));
      heading('استلام المتصفح والصوت','Browser handoff and voice');
      pairs([[t('تبويبات مفتوحة / محمّلة خلال ٧ أيام','Tabs opened / loaded in 7 days'),ratio(b?.tabOpened,b?.tabLoaded)],
        [t('استلام التحكم','Handoffs'),count(b?.handoffs)],[t('فتح العرض الخاص','Private views opened'),count(b?.privateOpened)],
        [t('إعادة التحكم للإيجنت','Returns to agent'),count(b?.returns)],[t('أخطاء التحكم','Control errors'),count(b?.controlErrors)],
        [t('اختبار الصوت على جهاز فعلي','Physical voice test'),t('يحتاج قياسًا على الجهاز','On-device evidence required')]]);
      output.append(note(t('عدادات التحكم تجمع ردود الخدمة في اليوم الحالي وآخر ستة أيام UTC منذ تفعيل التسجيل. لا تثبت تسجيل الدخول أو رفع ملف.',
        'Control counters cover service replies since tracking began, within today and the prior six UTC days. They do not verify a login or upload.')));
      heading('تقارير المصري الاختيارية','Opt-in Egyptian Arabic checks');
      output.append(note(t('آخر ٧ أيام تقويمية UTC. التقارير اختيارية ومصدرها المستخدم. نوع الجهاز غير موثّق. نجاح التشغيل وحده لا يؤكد وضوح الصوت.',
        'Seven UTC calendar days. Voluntary client reports cannot verify physical devices. Playback completion alone cannot establish clarity.')));
      const families=[['android-bridge',t('تطبيق Android','Android app')],['ios-bridge',t('تطبيق iOS','iOS app')],
        ['android-web',t('متصفح Android','Android browser')],['ios-web',t('متصفح iOS','iOS browser')],['browser',t('متصفح آخر','Other browser')]];
      const rows=families.flatMap(([key,label])=>{
        const r=reportedVoice?.[key];
        return r?[[label,n(r.reports),ratio(r.heard,r.mic),r.words?(r.errors*100/r.words).toFixed(1)+'%':'—',
          r.mic?seconds(r.listenMs/r.mic):'—',ratio(r.devicePlayed,r.device),ratio(r.deviceClear,r.deviceRated),
          ratio(r.serverPlayed,r.server),ratio(r.serverClear,r.serverRated)]]:[];
      });
      if(rows.length)table(output,[t('المسار','Route'),t('تقارير','Reports'),t('تعرف / محاولات','Recognized / attempts'),
        t('أخطاء الكلمات','Word error rate'),t('متوسط مدة المحاولة بالثواني','Mean listen duration (s)'),
        t('اكتمال / محاولات الجهاز','Device played / attempts'),t('وضوح / تقييمات الجهاز','Device clear / rated'),
        t('اكتمال / محاولات الخادم','Server played / attempts'),t('وضوح / تقييمات الخادم','Server clear / rated')],rows);
      else output.append(note(reportedVoice?t('لم تصل تقارير اختيارية في الفترة.','No voluntary reports in this period.'):
        t('قراءة التقارير غير متاحة.','Report data unavailable.')));
    }
    let serial=0;
    async function load(){
      if(!valid()||!root.open)return;
      const ticket=++serial;
      output.replaceChildren();refresh.disabled=true;
      status.textContent=t('جارٍ قراءة القياسات…','Reading measurements…');
      try{
        const data=await request(endpoint+'?view=operationsSnapshot');
        if(!valid()||serial!==ticket||!root.open)return;
        books(data.months);performance(data.timing,data.capacity);checks(data.acceptance);
        routerBreakdown(output,data.router);
        status.textContent=t('آخر قراءة ','Read at ')+when(data.asOf)+' UTC';
      }catch{
        if(valid()&&serial===ticket){output.replaceChildren();status.textContent=problem}
      }finally{if(serial===ticket)refresh.disabled=false}
    }
    root.ontoggle=()=>{
      if(root.open)load();
      else{serial++;output.replaceChildren();status.textContent='';refresh.disabled=false}
    };
  }
  operatingPanel();
  let inspectIssue;
  function report(profit){
    const form=el('form');
    const {root,status,output}=panel(profit?t('ربحية كل اشتراك','Profit monitor · subscriptions'):
      t('تكلفة المستخدمين والمهام والموديلات','Real cost · accounts, tasks and models'),form);
    const labels={account:t('المستخدم','Account'),task:t('المهمة','Task'),model:t('الموديل','Model'),call:t('الاستدعاء','Call')};
    const group=profit?null:field(form,t('تجميع حسب','Group by'),Object.entries(labels));
    const handle=field(form,t('اسم المستخدم','Account handle'));
    const job=profit?null:field(form,t('معرّف المهمة','Task ID'));
    const model=profit?null:field(form,t('الموديل أو المسار','Model or route'));
    const issue=profit?null:field(form,t('سبب غياب السعر','Missing price reason'),[['',t('الكل','All')],...Object.entries(missingPrice)]);
    const share=profit?field(form,t('محاكاة توزيع المصاريف المشتركة حسب التوكنات','Simulate shared costs by token use'),'checkbox'):null;
    const search=el('button',t('عرض','Show'));search.type='submit';form.append(search);
    let sequence=0;
    const reasons={unassigned:t('بلا اشتراك محدد','Unassigned'),overlap:t('استخدام غير منسوب','Usage not attributed'),
      noCash:t('بلا إيصال','No settlement'),fees:t('الرسوم غير معروفة','Fees unknown'),broken:t('اختلاف في القيود','Ledger mismatch'),cost:t('قياس ناقص','Incomplete metering'),
      invoice:t('تسوية مجمعة','Combined invoice'),overhead:t('تكاليف مشتركة','Shared costs')};
    function subscriptionRows(data){
      output.append(note(t('المساهمات المباشرة تخصم المرتجعات والرسوم المثبتة وتكلفة الموديلات المعروفة من المتحصلات. علامة — تعني أن صافي الربح غير متاح. لا تعتبر الاشتراكات اليدوية مبيعات.',
        'Direct contribution deducts refunds, recorded fees and known model costs from receipts. A dash means net profit is unavailable. Manual grants do not count as sales.')));
      output.append(note(t('اضغط اسم المستخدم لمراجعة كل استدعاءاته. التوقع يخصم من سعر الشهر الحالي تكلفة نفس الاستخدام ونصيب المصروفات قبل الرسوم والمرتجعات. تقديرات OmniRoute لا تدخل في الصافي المسجّل.',
        'Select an account to inspect all its calls. Projected contribution uses today’s monthly price less the same usage and allocated costs, before fees and refunds. OmniRoute estimates never enter recorded net.')));
      if(data.shared.length)output.append(note(t('المصروفات المشتركة للشهر ','Shared costs this month ')+
        data.shared.map(x=>(x.plan||t('عام','General'))+' '+cents(x.cents)).join(' · ')));
      if(data.allocate)output.append(note(t('المحاكاة تقسم مصاريف الباقة على توكناتها والمصاريف العامة على كل التوكنات، دون تعديل الحسابات.',
        'The scenario splits plan expenses within a plan and general expenses across all tokens. Ledger entries stay unchanged.')));
      table(output,[labels.account,t('الاشتراك','Subscription'),t('الباقة','Plan'),
        data.allocate?t('الصافي المتوقع','Simulated net'):t('صافي الربح المسجّل','Recorded net'),
        t('البيانات الناقصة','Pending'),t('تكلفة الموديلات المسعّرة','Priced cost'),t('من OmniRoute / كل الاستدعاءات','OmniRoute costs / all calls'),
        t('السعر الشهري الحالي','Current monthly price'),t('المساهمة المتوقعة','Projected contribution'),t('أساس التوقع','Projection basis'),
        t('المتحصلات','Gross'),t('المرتجعات','Refunds'),t('الرسوم المسجّلة','Known fees'),
        t('مساهمة جزئية','Partial contribution'),t('نصيب المصاريف','Cost share'),t('التوكنات','Tokens'),
        t('رسوم ناقصة','Missing fees'),t('استدعاءات غير مسعرة','Unpriced calls'),t('بلا سعر أو تقدير','No price or estimate'),
        t('تقدير الموجّه','Router estimate'),t('تقدير التعريفة','Tariff estimate')],
        data.items.map(x=>[x.handle&&x.calls?button(account(x),()=>inspectIssue('',x.handle)):account(x),x.ref?x.provider+' · '+x.ref:'—',x.plan,exact(x.amountsUSD.net),
          x.reasons.map(r=>reasons[r]).join(' · ')||'—',exact(x.amountsUSD.priced),coverage(x),
          x.price==null?'—':cents(x.price),exact(x.scenario.contributionUSD),basis(x.scenario),
          cents(x.sales),cents(x.refunds),cents(x.fees),exact(x.amountsUSD.partial),exact(x.amountsUSD.overhead),
          n(x.tokens),n(x.unknownFees),n(x.unknown),n(x.noPrice),routerEstimate(x),estimate(x.tariffEstimate,x.tariffed)]));
    }
    function costRows(data){
      const view=data.view;
      const route=t('المسار','Route');
      const header={account:[labels.account],task:[labels.account,labels.task],model:[labels.model,route],
        call:[labels.account,labels.call,labels.model,route,t('القناة','Channel'),t('الباقة','Plan'),'UTC',
          t('الإدخال','Input'),t('الإخراج','Output'),t('أسعار القبول لكل مليون · إدخال، كاش، إخراج','Admission rates per million · in, cached, out'),
          t('نوع السجل','Entry type'),t('الإيصال','Receipt'),t('مصدر الموديل','Model evidence'),t('مراجعة السعر','Price check')]};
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
            x.input,x.output,[x.unitIn,x.unitCache,x.unitOut].map(rate).join(' · '),entryNames[x.entry],x.state,x.origin,missingPrice[x.priceReason]];
        }
        if(view==='task')return [account(x),inspect(x,x.job)];
        if(view==='model')return [x.model||x.route?inspect(x,actual):actual,x.route];
        return [x.handle?inspect(x,account(x)):'—'];
      }
      const sources={provider:t('المزوّد','Provider'),calculated:t('حساب الموجّه','Router calculation'),ledger:t('سجل التكلفة','Cost ledger')};
      output.append(note(t('اضغط على الاسم للتفاصيل. تكلفة OmniRoute المطابقة لها الأولوية، ثم سعر القبول إن وُجد. الصفر يحتاج سجلًا صريحًا. التقديرات منفصلة. ≈ يرمز لمطابقة مبدئية.',
        'Select a label for details. Matched OmniRoute costs take precedence over admission rates. A zero requires an explicit record. Estimates remain separate. ≈ denotes provisional matches.')));
      table(output,[...header[view],t('التكلفة المسعّرة','Priced cost'),t('المسعّر من الإجمالي','Priced / total'),
        view==='call'?t('مصدر التكلفة','Cost source'):t('منها عبر OmniRoute','From OmniRoute'),
        t('التوكنات','Tokens'),t('قراءات الكاش المسجلة','Recorded cache reads'),t('قيود بتفاصيل الكاش / كل القيود','Cache reports / ledger entries'),t('تقدير الموجّه','Router estimate'),
        t('تقدير التعريفة','Tariff estimate'),t('بلا سعر أو تقدير','No price or estimate'),
        t('فجوات القياس','Receipt gaps'),t('موديل غير مؤكد','Unresolved model')],
        data.items.map(x=>[...fields(x),exact(x.pricedUSD),n(x.priced)+' / '+n(x.calls),
          view==='call'?(x.costSource?'OmniRoute · '+sources[x.costSource]:x.priced?t('سعر القبول','Admission rate'):'—'):n(x.omni??0),
          x.measured?n(x.tokens):'—',
          x.cacheReported?n(x.cached):'—',x.ledger?n(x.cacheReported)+' / '+n(x.ledger):'—',
          routerEstimate(x),estimate(x.tariffEstimate,x.tariffed),n(x.noPrice),n(x.gaps),n(x.unresolved)]));
    }
    async function load(offset=0){
      const id=++sequence;
      const params=new URLSearchParams({month,view:profit?'profit':group.value,handle:handle.value.trim(),offset});
      if(share?.checked)params.set('allocate','tokens');
      if(!profit){params.set('task',job.value.trim());params.set('model',model.value.trim());params.set('issue',issue.value)}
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
    if(issue){
      issue.onchange=()=>load();
      inspectIssue=(reason,owner='')=>{
        form.reset();group.value='call';issue.value=reason;handle.value=owner;
        if(root.open)load();else root.open=true;
        issue.focus();
      };
    }
    if(share)share.onchange=()=>load();
    root.ontoggle=()=>{if(root.open)load()};
  }
  report(false);report(true);
  // All values come from a single accepted response. Keep only supported
  // aggregates so a future drill-down cannot leak raw rows into the download.
  function verificationSnapshot(h,l,now,causes){
    const pick=(row,keys)=>row==null?null:Object.fromEntries(keys.split(' ').map(k=>[k,row[k]??null]));
    const chatKeys='count median p95 totalP95 gatewayP95 gatewayCount';
    const chat=x=>x&&({...pick(x,'start end excluded '+chatKeys),
      preparation:x.preparation.map(g=>pick(g,'prepared '+chatKeys))});
    const task=x=>pick(x,'start end count excluded waitP95 dispatchP95 modelP95 modelCount executionP95 reviewP95 totalP95');
    const windows=(data,fn)=>data?{month:fn(data.month),before:fn(data.before),after:fn(data.after),delta:data.delta}:null;
    return {schema:'lord-verification-1',monthUTC:month,readAt:new Date(now).toISOString(),
      ledgerCalls:{...pick(h,'calls matched confirmedZero eligibleNow reviewed'),
        sources:pick(h.sources,'provider calculated ledger admission quote tariff missing'),
        missingReasons:h.missingReasons.map(x=>({reason:Object.hasOwn(causes,x.reason)?x.reason:'unknown',count:x.count})),
        scan:h.run?.month===month?pick(h.run,'started windows answered dense matched state'):null},
      timing:{unit:'ms',cutoff:l.cutoff,source:l.source,web:pick(l.web,'revision observed'),
        chat:windows(l,chat),agent:windows(l.tasks,task)}};
  }
  function verificationPanel(){
    const form=el('form');
    const {root,status,output}=panel(t('مطابقة التكلفة وقياس سرعة الشات والإيجنت','Verify costs and chat P95 · Agent timing'),form);
    const cutoff=field(form,t('وقت الفصل الاختياري بالتوقيت العالمي UTC','Optional cutoff in UTC'),'datetime-local');
    cutoff.step='1';cutoff.dir='ltr';
    const days=field(form,t('أقصى عدد أيام لكل فترة','Maximum days per window'),'number',7);
    days.min=1;days.max=30;
    const refresh=el('button',t('تحديث المقارنة','Refresh comparison'));
    refresh.type='submit';form.append(refresh);
    const when=ms=>ms==null?'—':new Date(ms).toISOString().slice(0,19).replace('T',' ')+' UTC';
    const sec=ms=>ms==null?'—':(ms/1000).toFixed(3)+t(' ث',' s');
    const causes={...missingPrice,route:t('مسار لا يدعم المطابقة','Unsupported route'),
      receipt:t('حجز مفقود أو غير مؤكد','Missing or unconfirmed admission'),
      timing:t('تضارب في التوقيت','Timestamp conflict'),fallback:t('تحويل بديل أو محاولة مرفوضة','Fallback or rejected attempt'),
      identity:t('تضارب هوية الموديل أو الاتصال','Model or connection conflict'),
      expired:t('خارج نطاق الاستعادة','Outside the recovery period'),settling:t('بانتظار اكتمال التسجيل','Awaiting settlement'),
      waiting:t('بانتظار المطابقة','Awaiting matching'),noLog:t('لم يصل سجل مطابق من الموجّه','No matching router log'),
      noEvidence:t('سجل بلا تكلفة مؤكدة','No usable cost evidence'),ambiguous:t('أكثر من سجل محتمل','Ambiguous match'),
      duplicate:t('إيصال مرتبط باستدعاء آخر','Receipt already used'),dense:t('نافذة مكتظة','Overfull window')};
    const scanState={running:t('جارٍ الفحص','Running'),finished:t('اكتمل فحص الفترة','Scan finished'),
      expired:t('انتهت مهلة الفحص','Scan expired'),limit:t('تم بلوغ حد الفحص','Scan limit reached')};
    const outcomes={idle:t('لا توجد نافذة مطلوبة','Idle'),pending:t('في انتظار الرد','Pending'),
      unanswered:t('لم يصل رد صالح','No valid reply'),answered:t('وصل الرد','Answered'),
      empty:t('رد بدون سجلات','Empty reply'),dense:causes.dense};
    let serial=0;
    async function load(){
      if(!form.reportValidity())return;
      const ticket=++serial;
      const params=new URLSearchParams({view:'verification',month,days:days.value});
      if(cutoff.value)params.set('cutoff',String(Date.parse(cutoff.value+'Z')));
      output.replaceChildren();status.textContent=t('جارٍ القياس…','Loading measurements…');
      try{
        const {history:h,latency:l,now}=await request(endpoint+'?'+params);
        if(!valid()||serial!==ticket)return;
        status.textContent=month+' UTC · '+t('آخر قراءة ','Read at ')+when(now);
        const stats=el('div',null,'ai-stats');
        for(const [title,value] of [
          [t('مطابقات OmniRoute من قيود التنفيذ','OmniRoute matches / ledger calls'),n(h.matched)+' / '+n(h.calls)],
          [t('تكلفة المطابقات','Matched cost'),h.matchedUSD==null?'—':'$'+h.matchedUSD],
          [t('صفر مؤكد من الموجّه','Explicit router zero'),n(h.confirmedZero)],
          [t('بلا سعر أو تقدير','No price or estimate'),n(h.sources.missing)]]){
          const tile=el('div',title);tile.append(el('strong',value));stats.append(tile);
        }
        output.append(stats,note(t('لكل استدعاء مصدر واحد. قيود التنفيذ وحدها هنا، وباقي الفجوات في كشف الشهر.',
          'Each ledger call has one source. The monthly statement also includes unmatched reservations and unmetered tasks.')));
        const snapshot=verificationSnapshot(h,l,now,causes);
        const save=button(t('تنزيل ملخص التغطية والسرعة','Download coverage and latency summary'),()=>{
          if(!valid()||serial!==ticket||!save.isConnected)return;
          const link=el('a');
          link.download='lord-verification-'+month+'.json';
          link.href=URL.createObjectURL(new Blob([JSON.stringify(snapshot,null,2)],{type:'application/json'}));
          link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
        });
        output.append(save,note(t('ملخص آخر قراءة في ملف JSON. الأعداد والتوقيت فقط، من غير أسماء أو مبالغ أو محتوى.',
          'JSON snapshot of the last reading. Counts and timing only, without names, amounts or content.')));
        const sources={provider:t('إيصال المزوّد','Provider receipt'),calculated:t('حساب OmniRoute','OmniRoute calculation'),
          ledger:t('سجل تكلفة الموجّه','Router cost ledger'),admission:t('سعر القبول','Admission rate'),
          quote:t('تقدير الموجّه','Router estimate'),tariff:t('تقدير التعريفة','Tariff estimate'),missing:t('بلا سعر أو تقدير','No price or estimate')};
        table(output,[t('المصدر','Source'),t('العدد','Count')],Object.entries(h.sources).map(([key,count])=>[sources[key],n(count)]));
        if(h.ledgerEstimates?.count)output.append(note(
          t('ضمن تقدير الموجّه، تطابق الوقت والتوكنات بدون مرجع مشترك في ','Router estimates include time and token matches without a shared ID for ')+
          n(h.ledgerEstimates.count)+t(' استدعاء بقيمة ',' calls totalling ')+exact(h.ledgerEstimates.usd)+
          t('. مستبعدة من صافي الربح والخصم.','. Excluded from net and charges.')));
        if(h.missingReasons.length)table(output,[t('أسباب غياب التكلفة والتقدير','Missing cost and estimate'),t('العدد','Count')],
          h.missingReasons.map(x=>[causes[x.reason]||'—',n(x.count)]));
        output.append(el('h4',t('متابعة الفحص الموقّع','Signed scan progress')));
        if(h.streams.length)table(output,[t('المسار','Stream'),t('آخر اتصال','Last contact'),t('آخر نافذة','Latest window'),
          t('الرد','Response'),t('مطابقات','Matches')],h.streams.map(s=>[
          s.recent?t('حديث','Recent'):t('أرشيف','Archive'),when(s.heartbeat),when(s.start),outcomes[s.outcome],s.matched??'—']));
        else output.append(note(t('لسه موصلش اتصال من فاحص التكلفة.','No cost evaluator heartbeat yet.'),true));
        if(h.run)output.append(note([h.run.month,scanState[h.run.state],t('ردود من نوافذ مطلوبة ','Answered windows ')+n(h.run.answered)+' / '+n(h.run.windows),
          t('مطابقات جديدة ','New matches ')+n(h.run.matched),t('نوافذ مكتظة ','Overfull ')+n(h.run.dense)].join(' · ')));
        if(h.range){
          output.append(note(t('قيود بلا سعر أو تقدير تستوفي الشروط المحلية ','Locally eligible missing-price calls ')+n(h.eligibleNow)+' · '+
            when(h.range.floor)+' – '+when(h.range.ceiling)));
          const scan=button(t('إعادة فحص تكلفة الشهر','Rescan monthly costs'),async()=>{
            if(!valid()||serial!==ticket||scan.disabled||
              !confirm(t('إعطاء أولوية لفترة الشهر المتاحة في الفاحص الموقّع؟ لا تشغيل لموديلات ولا خصم رصيد.',
                'Prioritize this month’s available records in the signed evaluator? No model calls or balance changes.')))return;
            scan.disabled=true;
            try{
              await request(endpoint,{action:'rescanCosts',month,confirm:true});
              if(valid()&&serial===ticket)await load();
            }catch(e){
              if(valid()&&serial===ticket){
                status.textContent=e.message==='scan_busy'?t('الفحص جارٍ بالفعل. حدّث المقارنة.','Scan already active. Refresh the comparison.'):problem;
                scan.disabled=false;
              }
            }
          });
          scan.disabled=h.run?.state==='running'||h.calls===h.matched;
          output.append(scan,note(t('الفحص يراجع سجلات متاحة من آخر ٣٠ يومًا بالتدريج. انتهاء المرور لا يضمن وجود إيصالات.',
            'The evaluator scans available logs from the last 30 days in batches. Finished scans may still have missing receipts.')));
        }else output.append(note(t('الشهر خارج نطاق الفحص المتاح.','This month is outside the available scan period.')));
        output.append(el('h4',t('زمن أول نص والرد الكامل','Time to first text and completion')));
        if(l.cutoff)output.append(note((l.source==='web'?t('وقت رصد إصدار الويب ','Web release first observed ')+(l.web?.revision||''):
          t('وقت الفصل المختار','Selected cutoff'))+' · '+when(l.cutoff)));
        else output.append(note(t('اختار وقتًا للفصل لعرض فترتين متساويتين قبله وبعده.','Choose a cutoff to compare equal windows before and after it.')));
        const warnSample=x=>{
          if(!x.before||!x.after)return;
          const counts=[x.before.count,x.after.count];
          if(counts.includes(0))output.append(note(t('فترة واحدة على الأقل بلا عينة صالحة. لا يمكن استنتاج تحسّن.',
            'At least one window has no valid sample. No improvement can be inferred.'),true));
          else if(counts.some(v=>Math.ceil(95*v/100)===v))output.append(note(t(
            'العينة صغيرة. المئين ٩٥ يساوي أبطأ حالة في فترة واحدة على الأقل. راجع عدد العينات قبل الحكم.',
            'Small sample. P95 is the slowest case in at least one window. Check sample sizes before drawing conclusions.'),true));
        };
        warnSample(l);
        const rows=[];
        for(const [label,x] of [[t('الشهر','Month'),l.month],[t('قبل','Before'),l.before],[t('بعد','After'),l.after]]){
          if(!x)continue;
          rows.push([label,n(x.count),sec(x.median),sec(x.p95),sec(x.totalP95),sec(x.gatewayP95),n(x.gatewayCount),n(x.excluded)]);
          for(const g of x.preparation)rows.push([label+' · '+(g.prepared?t('مجهّز','Prepared'):t('غير مجهّز','Unprepared')),
            n(g.count),sec(g.median),sec(g.p95),sec(g.totalP95),sec(g.gatewayP95),n(g.gatewayCount),'—']);
        }
        table(output,[t('الفترة','Period'),t('الردود','Replies'),t('وسيط أول نص','First text median'),t('أول نص P95','First text P95'),
          t('الرد الكامل P95','Complete P95'),t('أول نص من الموجّه P95','Gateway first text P95'),
          t('قياسات الموجّه','Gateway samples'),t('مستبعد','Excluded')],rows);
        if(l.before&&l.after)output.append(note(when(l.before.start)+' – '+when(l.after.end)+' · '+
          t('تغيّر P95 لأول نص (بعد ناقص قبل) ','First text P95 change (after minus before) ')+sec(l.delta)));
        output.append(note(t('القياس على الخادم للردود المكتملة في الشات. المقارنة مستقلة عن شهر التكلفة وتستبعد الطلبات التي بدأت قبل حدود الفترة. اختلاف حجم العينات ونوع المهام قد يؤثر على النتيجة.',
          'Server measurements cover completed native chats. Equal comparison windows are independent of the finance month and exclude calls spanning a boundary. Workload and sample size can affect the result.')));
        if(l.tasks){
          output.append(el('h4',t('مراحل آخر محاولة مكتملة للإيجنت','Agent stages on the last completed attempt')));
          warnSample(l.tasks);
          const stages=[];
          for(const [label,x] of [[t('الشهر','Month'),l.tasks.month],[t('قبل','Before'),l.tasks.before],[t('بعد','After'),l.tasks.after]]){
            if(x)stages.push([label,n(x.count),sec(x.waitP95),sec(x.dispatchP95),sec(x.modelP95),n(x.modelCount),
              sec(x.executionP95),sec(x.reviewP95),sec(x.totalP95),n(x.excluded)]);
          }
          table(output,[t('الفترة','Period'),t('مهام','Tasks'),t('الطابور','Queue'),t('التحضير','Dispatch'),
            t('حتى أول طلب موديل','To first model request'),t('عينات الطلب','Request samples'),
            t('التنفيذ','Execution'),t('المراجعة','Review'),t('الإجمالي','Total'),t('مستبعد','Excluded')],stages);
          if(l.tasks.before&&l.tasks.after)output.append(note(t('تغيّر P95 لإجمالي المحاولة ','Change in attempt P95 ')+sec(l.tasks.delta)));
          output.append(note(t('كل زمن يمثل المئين ٩٥ على حدة. أول طلب موديل محسوب من دخول الطابور عند توفر سجل. الإجمالي يشمل التنفيذ والمراجعة. استبعدنا المحاولات بلا توقيت كامل.',
            'Each time is a separate P95. Time to first model request starts at queue entry when recorded. Total includes execution and review. Attempts with incomplete timings are excluded.')));
        }
      }catch{if(valid()&&serial===ticket)status.textContent=t('راجع وقت الفصل وأعد المحاولة.','Check the cutoff and try again.')}
    }
    form.onsubmit=e=>{e.preventDefault();load()};
    root.ontoggle=()=>{if(root.open)load()};
  }
  verificationPanel();
  function planPanel(){
    const form=el('form');
    const target=field(form,t('الهامش المستهدف ٪','Target margin (%)'),'number',0);
    target.max='99.99';target.step='0.01';
    const recalculate=el('button',t('إعادة حساب الباقات','Recalculate plans'));
    recalculate.type='submit';form.append(recalculate);
    const {root,status,output}=panel(t('ربحية الباقات بالسعر الحالي','Plan margins at current prices'),form);
    const pending={
      sample:t('لا يوجد استخدام','No sample'),price:t('السعر لم يُحدد','No price set'),
      cost:t('القياس ناقص','Metering incomplete'),invoice:t('فاتورة مجمعة','Combined invoice'),
      allocation:t('تعذر توزيع المصروف العام','Shared expense unallocated')
    };
    let serial=0,page=0;
    form.onsubmit=event=>{event.preventDefault();load(page)};
    target.oninput=()=>{
      ++serial;output.replaceChildren();
      status.textContent=t('أعد الحساب لعرض السعر المطلوب.','Recalculate to see the required price.');
    };
    async function load(offset=0){
      if(!target.reportValidity())return;
      const id=++serial,targetBps=Math.round(target.valueAsNumber*100);
      page=offset;
      output.replaceChildren();
      status.textContent=t('جار التحميل…','Loading…');
      try{
        const data=await request(endpoint+'?'+new URLSearchParams({view:'plans',month,offset,targetBps}));
        if(id!==serial||!valid())return;
        status.textContent=month+' UTC · '+t('سيناريو بالسعر الشهري الحالي','Scenario at today’s monthly price')+' · '+t('هامش مستهدف ','Target margin ')+(data.targetBps/100)+'%';
        output.append(note(t('نحسب سعر شهر واحد لكل حساب له استخدام في الباقة خلال الفترة المختارة، بما فيه الحساب اليدوي. نخصم تكاليف الموديلات ومصروفات الباقة ونوزع المصروفات العامة حسب التوكنات. لا يشمل التوقع رسوم التحصيل أو المرتجعات. تغيير السعر يعيد الحساب تلقائيًا عند فتح اللوحة، ولا يغيّر المتحصلات أو القيود السابقة.',
          'One current monthly price per account with usage on this plan in the selected month, including manual grants. Costs include measured models, plan expenses and shared expenses by token share. Before payment fees and refunds. Each view uses the latest price without changing past payments.')));
        output.append(note(t('نقرّب أقل سعر يحقق الهامش لأعلى لأقرب سنت. إذا كانت كل التكاليف الناقصة لها تقديرات من OmniRoute، نستخدمها في التوقع فقط وتبقى الربحية الفعلية معلّقة.',
          'Minimum price rounds up to the next cent. If OmniRoute estimates cover every missing cost, only the projection uses them. Actual profit stays pending.')));
        table(output,[t('الباقة','Plan'),t('السعر الشهري','Monthly price'),t('أقل سعر للهامش المستهدف','Minimum price for target'),
          t('أساس التوقع','Projection basis'),t('السعر الحالي والهدف','Current price vs target'),t('تكلفة التعادل للحساب','Break-even per account'),
          t('المساهمة المتوقعة للحساب','Projected contribution per account'),t('الهامش المسعّر','Margin on priced costs'),
          t('ما ينقص','Pending'),t('الحسابات النشطة','Accounts with usage'),t('من OmniRoute / كل الاستدعاءات','OmniRoute costs / all calls'),
          t('تكلفة الموديلات المسعّرة','Priced model costs'),t('نصيب المصروفات','Allocated expenses'),
          t('الاستدعاءات بلا سعر','Unpriced calls'),t('بلا سعر أو تقدير','No price or estimate')],
          data.items.map(x=>[x.plan,x.price==null?'—':cents(x.price),exact(x.scenario.minimumUSD),basis(x.scenario),
            x.scenario.meetsTarget==null?'—':x.scenario.meetsTarget?t('يحقق الهدف','Meets target'):t('أقل من المطلوب','Below target'),
            exact(x.scenario.unitUSD),exact(x.scenario.contributionUSD),
            x.ratio==null?'—':(x.ratio*100).toFixed(2)+'%',x.reasons.map(k=>pending[k]).join(' · ')||'—',
            n(x.accounts),coverage(x),exact(x.pricedUSD),exact(x.overheadUSD),n(x.unknown),n(x.noPrice)]));
        if(offset>0)output.append(button(t('السابق','Previous'),()=>load(offset-data.pageSize)));
        if(data.more)output.append(button(t('التالي','Next'),()=>load(offset+data.pageSize)));
      }catch{if(id===serial&&valid())status.textContent=problem}
    }
    root.ontoggle=()=>{if(root.open)load()};
  }
  planPanel();
  function statementPanel(){
    const {root,status,output}=panel(t('مطابقة كشف الشهر','Reconcile monthly statement'));
    const kinds={income:t('تحصيل','Income'),refund:t('رد مبلغ','Refund'),expense:t('مصروف','Expense')};
    const sources={settlement:t('تسوية موثّقة','Signed settlement'),fee:t('خصم رسوم','Fee debit'),manual:t('قيد يدوي','Manual')};
    const fees=t('رسوم التحصيل','Processing fee'),missing=t('غير معروفة','Unknown');
    let sequence=0;
    output.className='ops-view';
    function upload(ticket){
      const form=el('form'),preview=el('div'),message=el('p');
      const file=field(form,t('كشف رسوم CSV','Fee statement CSV'),'file');
      file.accept='.csv,text/csv';file.required=true;
      const inspect=el('button',t('معاينة المطابقة','Preview matches'));
      inspect.type='submit';form.append(inspect);message.setAttribute('role','status');
      const header=el('code','provider,transaction_id,day_utc,kind,amount_usd,fee_usd');header.dir='ltr';
      output.append(el('h4',t('استكمال رسوم التحصيل الناقصة','Complete missing processing fees')),
        note(t('ارفع كشف المزوّد بالدولار لنفس الشهر. حد أقصى ٢٠٠ قيد و٢٤٠٠٠ بايت. استخدم تاريخ YYYY-MM-DD و income أو refund والمبلغ الإجمالي. اكتب 0 لرسوم صفرية مؤكدة.',
          'Use the provider’s USD statement for this month. Limit 200 rows and 24,000 bytes. Use YYYY-MM-DD, income or refund, gross amounts and 0 for a confirmed zero fee.')),
        header,form,message,preview);
      let serial=0;
      const current=id=>valid()&&ticket===sequence&&serial===id&&root.open;
      file.onchange=()=>{serial++;preview.replaceChildren();message.textContent='';inspect.disabled=false};
      form.onsubmit=async event=>{
        event.preventDefault();
        const id=++serial,selected=file.files[0];
        if(!selected||!current(id))return;
        inspect.disabled=true;preview.replaceChildren();message.textContent=t('جاري المطابقة…','Matching…');
        try{
          if(selected.size>24000)throw Error();
          const csv=await selected.text();
          if(!current(id))return;
          const r=await request(endpoint,{action:'previewFees',month,csv});
          if(!current(id))return;
          const state={new:t('رسوم جديدة','New fee'),matched:t('مطابق','Matched'),
            conflict:t('اختلاف','Conflict'),missing:t('بلا تسوية موثّقة','No signed settlement')};
          message.textContent=t('رسوم جديدة ','New fees ')+n(r.newFees)+' · '+cents(r.feeCents)+
            t(' · مشكلات تمنع الحفظ ',' · Blocking issues ')+n(r.conflicts);
          table(preview,[t('صف','Row'),t('الحالة','Status'),t('مرجع','Reference'),t('الكشف','Statement'),
            t('المسجّل','Recorded'),fees,t('الرسوم المسجلة','Recorded fee')],
            r.items.map(x=>[x.row,state[x.status],x.ref,[x.date,kinds[x.kind],cents(x.amount)].join(' · '),
              x.recorded?[x.recorded.date,kinds[x.recorded.kind],cents(x.recorded.amount)].join(' · '):'—',
              cents(x.fee),x.recorded?.fee==null?missing:cents(x.recorded.fee)]));
          if(r.conflicts){
            preview.append(note(t('راجع معرّفات الحركات والتاريخ والمبلغ. أي اختلاف يوقف الملف كله. لا يمكن إضافة مبيعات من هنا.',
              'Check transaction IDs, dates and amounts. One discrepancy blocks the whole file. Imports cannot create sales.'),true));
          }else if(r.newFees){
            const commit=button(t('تسجيل الرسوم الناقصة','Record missing fees'),async()=>{
              if(!current(id)||commit.disabled||!confirm(t('تأكد أن الرسوم لم تُسجل يدويًا. إضافة مصروفات بقيمة ',
                'Check these fees were never entered manually. Record expenses of ')+cents(r.feeCents)+' · '+month+'?'))return;
              commit.disabled=true;inspect.disabled=true;file.disabled=true;
              try{
                await request(endpoint,{action:'applyFees',month,csv,confirm:true,fingerprint:r.fingerprint});
              }catch{
                if(current(id)){
                  preview.replaceChildren();file.disabled=false;inspect.disabled=false;
                  message.textContent=t('أعد المعاينة للتحقق من آخر حالة قبل الحفظ.','Preview again to verify the latest records before saving.');
                }
                return;
              }
              if(!valid())return;
              notify(t('تم تسجيل الرسوم','Fees recorded'));
              if(reload)await reload().catch(()=>notify(problem));else await load();
            });
            preview.append(commit);
          }
        }catch{
          if(current(id))message.textContent=t('راجع ترتيب الأعمدة والشهر والمبالغ وحجم الملف وتكرار المعرّفات.',
            'Check the column order, month, amounts, file size and duplicate references.');
        }finally{if(current(id))inspect.disabled=false}
      };
    }
    function render(data,ticket){
      const a=data.amountsUSD,c=data.coverage,stats=el('div',null,'ai-stats');
      for(const [label,value] of [[t('صافي الشهر المسجل','Recorded monthly net'),exact(a.net)],
        [t('استدعاءات مسعرة','Priced calls'),n(c.priced)+' / '+n(c.calls)],
        [t('تسويات بلا رسوم موثّقة','Missing fees'),n(data.missingFees)],
        [t('فرق الفاتورة المؤكد','Verified invoice difference'),exact(a.discrepancy)]]){
        const tile=el('div',label);tile.append(el('strong',value));stats.append(tile);
      }
      output.append(stats);
      if(!data.recorded)output.append(note(t('لا توجد قيود أو تكلفة مسجلة لهذا الشهر.','No ledger entries or model charges recorded this month.')));
      if(data.missingFees)output.append(note(t('راجع الرسوم الناقصة من كشف التحصيل أسفل الجدول. الصافي معلّق لحين مطابقتها.',
        'Match missing fees against the processor statement below to complete the net calculation.'),true));
      if(data.broken)output.append(note(t('راجع القيود غير المتطابقة مع المصدر وخطة الاشتراك ومبلغ الرسوم. عدد القيود ',
        'Review the source, plan and fee amount of inconsistent ledger entries. Count ')+n(data.broken),true));
      if(c.priced<c.calls||c.gaps)output.append(note(t('التقديرات خارج صافي الشهر. تقدير الموجّه ','Estimates excluded from net. Router ')+
        exact(c.routerUSD)+' ('+n(c.quoted)+') · '+t('التعريفة ','Tariff ')+estimate(c.tariffEstimate,c.tariffed)+
        t(' · بلا تقدير ',' · No estimate ')+n(c.noPrice)+t(' · فجوات قياس ',' · Receipt gaps ')+n(c.gaps),true));
      if(c.calls){
        output.append(note(t('قيود التنفيذ في لوحة التكلفة ','Ledger entries in the cost dashboard ')+n(c.ledger)+
          t(' · حجوزات بلا قيد ',' · Unmatched reservations ')+n(c.entries.unmatched.calls)+
          t(' · مهام بلا قياس ',' · Unmetered tasks ')+n(c.entries.task.calls)+
          t(' · إجمالي الكشف ',' · Statement total ')+n(c.calls)));
        table(output,[t('نوع السجل','Entry type'),t('العدد','Count'),t('فجوات القياس','Receipt gaps'),t('بلا سعر أو تقدير','No price or estimate')],
          Object.entries(c.entries).filter(([,e])=>e.calls).map(([key,e])=>[entryNames[key],n(e.calls),n(e.gaps),n(e.noPrice)]));
        if(c.ledger)output.append(note(t('قيود بتفاصيل كاش مسجّلة ','Ledger entries with reported cache reads ')+n(c.cacheReported)+' / '+n(c.ledger)));
      }
      if(c.noPrice)table(output,[t('اختار السبب لعرض الاستدعاءات','Select a reason to inspect calls'),t('العدد','Count')],
        Object.entries(c.reasons).map(([issue,count])=>[button(missingPrice[issue],()=>inspectIssue(issue)),n(count)]));
      if(data.invoice)output.append(note(t('مراجعة الفاتورة ','Invoice revision ')+data.invoice.revision+
        ' · '+(a.invoice==null?t('ملغاة','Reversed'):exact(a.invoice))+' · '+new Date(data.invoice.created).toISOString()));
      if(a.invoice!=null){
        output.append(note(a.discrepancy==null?
          t('الفرق بين الفاتورة والمبالغ المسعرة فقط غير منسوب. القياس غير مكتمل. المبلغ ',
            'The difference from the priced subtotal is unassigned because metering is incomplete. Amount ')+exact(a.invoiceRemainder):
          t('فرق الفاتورة يساوي إجمالي الفواتير ناقص تكلفة الاستخدام المسعّرة.','The invoice difference is combined invoices less the metered cost.')));
      }else if(c.priced<c.calls||c.gaps)output.append(note(data.closed?
        t('سجّل إجمالي الفواتير الفعلية في تسوية فواتير النماذج.','Enter the actual provider total under Reconcile model invoices.'):
        t('بعد نهاية الشهر يمكن تسجيل إجمالي فواتير المزوّدين.','Combined invoices can be entered when the month closes.')));
      output.append(note(t('يخصم التقرير تكلفة الاشتراكات المسعّرة ثم يطابقها بباقي دفتر النقدية. الفاتورة المجمعة تحل محل تكاليف الموديلات على مستوى الشهر فقط.',
        'The report starts with subscription receipts and priced calls, then adds other ledger entries. A combined invoice replaces model costs only for the full month.')));
      table(output,[t('التفصيل','Breakdown'),'USD'],[
        [t('التحصيل الموثّق بعد المرتجعات','Signed receipts less refunds'),exact(a.receipts)],
        [t('− رسوم مثبتة','− Known fees'),exact(a.fees)],
        [t('− تكلفة منسوبة للاشتراكات','− Subscription costs'),exact(a.linkedCost)],
        [t('مساهمة الاشتراكات الجزئية','Partial subscription contribution'),exact(a.subscriptionPartial)],
        [t('+ التحصيل اليدوي بعد المرتجعات','+ Manual receipts less refunds'),exact(a.manual)],
        [t('− مصروفات التشغيل','− Operating expenses'),exact(a.operating)],
        [t('− فرق خصم الرسوم','− Fee debit discrepancy'),exact(a.feeDifference)],
        [t('− تكلفة غير منسوبة','− Unassigned costs')+' ('+n(c.unassigned)+')',exact(a.otherCost)],
        [t('الهامش قبل تسوية الفاتورة','Partial margin before invoice'),exact(a.partial)]
      ]);
      if(data.groups.length){
        table(output,[t('المصدر','Source'),t('القيود','Entries'),t('التحصيل','Gross'),t('المرتجعات','Refunds'),
          t('المصروفات','Expenses'),t('رسوم ناقصة','Missing fees'),t('رسوم مستوردة','Imported fees')],
          data.groups.map(x=>[x.provider||sources[x.source],n(x.entries),cents(x.sales),cents(x.refunds),cents(x.expense),n(x.missingFees),n(x.imported)]));
        output.append(note(t('كل خصم رسوم مرتبط بمرجع الحركة الأصلية ويُخصم مرة واحدة.','Each fee debit is linked to the original reference and deducted once.')));
        table(output,[t('المرجع','Reference'),'UTC',t('المصدر','Source'),t('نوع القيد','Entry'),'USD',fees,
          t('مرجع الاشتراك أو الأصل','Subscription or original reference'),t('الخطة','Plan')],
          data.items.map(x=>[(x.broken?'⚠ ':'')+x.ref,new Date(x.created).toISOString().slice(0,10),x.provider||sources[x.source],
            kinds[x.kind],cents(x.cents),x.fee!=null?cents(x.fee)+(x.imported?t(' · كشف',' · Imported'):''):x.source==='settlement'?missing:'—',
            x.subscription||x.linked,x.plan]));
        const nav=el('div',null,'suite-row');
        if(data.offset)nav.append(button(t('السابق','Previous'),()=>load(data.offset-data.pageSize)));
        if(data.more)nav.append(button(t('التالي','Next'),()=>load(data.offset+data.pageSize)));
        if(nav.childElementCount)output.append(nav);
      }
      upload(ticket);
    }
    async function load(offset=0){
      const id=++sequence;
      status.textContent=t('بيتم التحميل…','Loading…');output.replaceChildren();
      try{
        const data=await request(endpoint+'?'+new URLSearchParams({view:'statement',month,offset}));
        if(!valid()||id!==sequence)return;
        status.textContent=month+' UTC · '+t('صفحة ','Page ')+n(1+offset/data.pageSize);
        render(data,id);
      }catch{if(valid()&&id===sequence)status.textContent=problem}
    }
    root.ontoggle=()=>{if(root.open)load()};
  }
  statementPanel();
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
      if(d.observed?.length){
        output.append(el('h4',t('أرصدة الاتصالات من الموجّه','Router connection allowances')),
          note(t('وقت المزامنة ','Synced ')+new Date(d.observedAt).toLocaleString()+' · '+
            t('النسب من المزوّد. غياب الرصيد لا يثبت مجانية الاتصال.','Provider figures. Missing data does not certify free access.'),!d.fresh));
        if(d.globalFallback!==false)output.append(note(t('تحتاج الباقة المقيّدة تأكيد تعطيل البديل العام في OmniRoute.','Free-only plans require verified deactivation of Global Fallback in OmniRoute.'),true));
        if(!d.fallbackOff)output.append(note(t('الحصص المرتبطة بالموجّه تنتظر تعطيل التحويل الطارئ في OmniRoute.','Router-bound pools require Emergency Fallback to be off in OmniRoute.'),true));
        table(output,[t('الموديل','Model'),t('الاتصال','Connection'),t('المتبقي حسب المزوّد','Provider remaining'),t('وقت القراءة','Measured'),t('التجديد','Reset')],
          d.observed.flatMap(r=>(r.windows.length?r.windows:[null]).map(w=>[r.model,r.id,
            w?n(w.percent)+'%':'—',w?new Date(w.at).toLocaleString():'—',w?.reset?new Date(w.reset).toLocaleString():'—'])));
      }
      function submit(form,text,read,warning,locked=false){
        const send=el('button',text);send.type='submit';send.disabled=!d.live||locked;form.append(send);
        form.onsubmit=async e=>{
          e.preventDefault();
          if(locked||!d.live||saving||!valid()||ticket!==serial||!confirm(warning))return;
          saving=true;send.disabled=true;
          try{
            await request(endpoint,{...read(),version:d.version,confirm:true});
            if(valid()){notify(t('تم الحفظ','Saved'));await refresh()}
          }catch(error){
            if(valid())status.textContent=error.message==='stale'?t('اتغيرت البيانات. حدّث الحصص.','The data changed. Refresh pools.'):
              error.message==='conflict'?t('سياسة أخرى أو مسار غير معتمد يمنع التفعيل. حدّث الحصص.','A conflicting policy or unsupported route prevents activation. Refresh pools.'):
              t('راجع القيم والمسارات.','Check the values and routes.');
          }finally{saving=false;send.disabled=false}
        };
      }
      const blockers={
        inventory:t('نحتاج سجل اتصالات موقّع وحديث','A fresh signed inventory is required'),
        fallback:t('تعطيل البديل العام والطارئ غير مؤكّد','Global and emergency fallbacks must both be off'),
        binding:t('راجع ربط المسار باتصال واحد','Verify the dedicated connection'),
        rate:t('نحتاج تعريفة صفرية سارية ومعتمدة لكل مكونات التكلفة','Confirm a current zero tariff for input, output and cache'),
        quota:t('الرصيد من المزوّد غير مؤكّد أو نفد','Provider balance is unconfirmed or exhausted'),
        charge:t('سجّل OmniRoute تكلفة موجبة، راجع الاتصال قبل الاستئناف','OmniRoute recorded a positive cost. Review this connection before resuming')
      };
      for(const p of d.pools){
        const header=el('h4',p.pool+' · '+labels[p.state]+' · '+units[p.unit]);
        output.append(header,note(p.routes.join(' · ')));
        for(const x of p.strictBlocks||[])output.append(note(t('محظور للباقات المقيّدة · ','Blocked for free-only plans · ')+x.route+' · '+blockers[x.reason],true));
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
        const warning=field(edit,t('تنبيه عند المتبقي ٪','Warn at remaining %'),'number',p.warning);
        warning.max=100;
        const rebind=p.state==='unverified'||p.paused||p.disabled||p.chargeAt?field(edit,t('تحققت من الاتصال البديل ومنع الدفع','Verified replacement connection and no paid fallback'),'checkbox'):null;
        base.min=p.baseline;cap.min=p.reserve;
        const bindings=Object.fromEntries(p.routes.map(v=>[v.toLowerCase(),d.bindings[v.toLowerCase()]??null]));
        submit(edit,p.disabled?t('إعادة تفعيل الحد','Enable guard'):t('حفظ الحد','Save limit'),()=>({action:'update',pool:p.pool,cap:+cap.value,baseline:+base.value,start:p.start,warning:+warning.value,rebind:!!rebind?.checked,bindings,paused:paused.checked}),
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
          bindings:Object.fromEntries(routes.filter(([,node])=>node.checked).map(([name])=>[name.toLowerCase(),d.bindings[name.toLowerCase()]??null])),
          unit:unit.value,cap:+cap.value,baseline:+base.value,reserve:+reserve.value,routes:routes.filter(([,node])=>node.checked).map(([name])=>name)}),
          t('تؤكد أن المسارات مجانية مباشرة دون أي بديل مدفوع وأن المزوّد يرفض تجاوز الحصة؟','Confirm these direct routes have no paid fallback and that the provider blocks overage?'));
        output.append(create);
      }
      if(Array.isArray(d.comboOnly)){
        output.append(el('h4',t('قصر الطلبات على الكومبوهات','Managed combos only')),
          note(t('يسمح للشات والإيجنت والمراجعة وتحليل الصور بمسارات الكومبو الحالية فقط. يوقف الطلب عند غياب قائمة موقّعة حديثة أو تفعيل البديل العام. إنشاء الصور والفيديو والأدوات الخارجية لها إعدادات منفصلة.',
            'Allows current managed combos for chat, agents, review and vision. Requests stop if signed inventory expires or global fallback is enabled. Image and video generation and external tools have separate controls.')),
          note(t('قد يختار الكومبو موديلًا مدفوعًا ضمن أعضائه. راجع عضوية الكومبو وحسابات المزوّدين.',
            'A combo can still select a paid member. Review combo membership and provider accounts.'),true));
        if(!d.comboReady)output.append(note(t('بانتظار مسارات معتمدة وتأكيد إيقاف البديل العام.',
          'Waiting for signed routes and confirmation that global fallback is off.'),true));
        for(const plan of d.plans){
          const f=el('form'),enabled=d.comboOnly.includes(plan),strict=d.strict.includes(plan);
          const blocked=d.comboBlocked.filter(x=>x.plan===plan).map(x=>x.route);
          if(blocked.length)f.append(el('small',plan+' · '+t('خارج الكومبوهات الحالية ','Outside current combos ')+blocked.join(' · ')));
          if(strict)f.append(el('small',plan+' · '+t('مقيّدة بحصة مجانية','Restricted to free pools')));
          submit(f,(enabled?t('فك قيد الكومبوهات','Remove combo limit'):t('قصر الطلبات على الكومبوهات','Limit to combos'))+' · '+plan,
            ()=>({action:'comboOnly',plan,enabled:!enabled}),plan+' · '+(enabled?
              t('السماح مجددًا بالمسارات المباشرة لهذه الباقة؟','Allow direct routes again for this plan?'):
              t('منع الطلبات المباشرة وإيقاف الطلبات عند غياب القائمة الموقّعة؟ قد تتضمن الكومبوهات موديلات مدفوعة.',
                'Block direct calls and stop requests when signed inventory is unavailable? Combos may contain paid models.')),
            !enabled&&(strict||!d.comboReady||!!blocked.length));
          output.append(f);
        }
      }
      output.append(el('h4',t('قصر الباقات على المجاني','Restrict plans to free pools')),
        note(t('التفعيل يمنع أي طلب غير مرتبط بحصة مجانية مؤهلة حتى عند وجود رصيد مستخدم. تأكد من ربط مسارات الباقة قبل التفعيل.',
          'Enabling a plan blocks all requests outside an eligible pool, even with a user balance. Configure its routes first.'),true));
      for(const plan of d.plans){
        const f=el('form'),strict=field(f,plan,'checkbox',d.strict.includes(plan));
        const locked=d.comboOnly?.includes(plan)===true;
        strict.disabled=locked;
        if(locked)f.append(el('small',t('قيد الكومبوهات مفعّل','Combo limit enabled')));
        const blocked=d.affected.filter(x=>x.plan===plan).map(x=>x.route);
        if(blocked.length)f.append(el('small',t('مسارات الباقة التي ستتوقف ','Plan routes that would be blocked ')+blocked.join(' · ')));
        submit(f,t('تحديث الباقة','Update plan'),()=>({action:'strict',plan,enabled:strict.checked}),
          t('تغيير سياسة الحصة المجانية لهذه الباقة؟','Change the free-only policy for this plan?')+' '+plan+
          t(' · عدد المسارات غير المؤهلة ',' · Ineligible plan routes ')+blocked.length,locked);
        output.append(f);
      }
    }catch{if(valid()&&serial===ticket)status.textContent=problem}
  }
  root.ontoggle=()=>{if(root.open)refresh()};
}
