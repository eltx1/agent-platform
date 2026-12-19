// A manual read avoids waking a sleeping workspace on every page load.
// Admin and member share this component and inspect only their own runtime.
export function insights({root,tr:t,request,active}){
  if(!active())return;
  const node=(tag,text='',cls='')=>{
    const n=document.createElement(tag);n.textContent=text;n.className=cls;return n;
  };
  const fmt=new Intl.NumberFormat(t('ar-EG','en'));
  const num=x=>Number.isSafeInteger(x)&&x>=0?fmt.format(x):'—';
  const flag=(v,on,off)=>v===true?on:v===false?off:'—';
  const panel=node('section','','engine-panel'),controls=node('div','','suite-row');
  const result=node('div','','engine-result'),note=node('p','','muted');
  note.setAttribute('role','status');
  const label=node('label',t('فترة الاستخدام','Usage period')),select=node('select');
  for(const days of [7,30]){
    const opt=node('option',t('آخر '+num(days)+' أيام','Last '+num(days)+' days'));
    if(days===30)opt.textContent=t('آخر ٣٠ يومًا','Last 30 days');
    opt.value=String(days);select.append(opt);
  }
  select.value='7';label.append(select);
  const read=node('button',t('تقرير المحرك الخام','Engine report'));read.type='button';
  const current=()=>active()&&panel.isConnected;
  const ledger=node('div','','engine-result');
  const receipts=node('button',t('سجل خصم التوكنات','Token charges'));
  receipts.type='button';
  controls.append(label,receipts,read);
  receipts.onclick=async()=>{
    if(!current()||receipts.disabled)return;
    const days=Number(select.value);
    read.disabled=receipts.disabled=select.disabled=true;
    ledger.replaceChildren();
    note.textContent=t('تحميل سجل الخصم…','Loading receipts…');
    try{
      const x=await request('/api/usage/history?days='+days);
      if(!current()||Number(select.value)!==days)return;
      if(x.days!==days||!x.totals||!Array.isArray(x.daily))throw Error();
      const a=x.totals;
      ledger.append(node('strong',t('خصومات الباقة حسب تاريخ الحجز · UTC','Plan charges by reservation date · UTC')),
        grid([[t('المخصوم','Charged'),num(a.tokens)],[t('الشات والصور','Chat & images'),num(a.chat)],
          [t('الإيجنت','Agent'),num(a.agent)],[t('محجوز مؤقتًا','Reserved'),num(a.held)]]));
      if(a.missing)ledger.append(node('small',t('طلبات بدون إيصال نهائي ولم تُخصم · ','Unbilled calls without a final receipt · ')+num(a.missing)));
      for(const row of x.daily){
        const line=node('div','','suite-row'),day=node('time',row.date);
        day.dir='ltr';day.dateTime=row.date;
        line.append(day,node('small',t('شات ','Chat ')+num(row.chat)+t(' · إيجنت ',' · Agent ')+num(row.agent)),node('strong',num(row.tokens)));
        ledger.append(line);
      }
      if(!x.daily.length)ledger.append(node('p',t('لا يوجد استهلاك مسجّل في الفترة دي.','No metered activity in this period.')));
      note.textContent=t('اتحدّث سجل الخصم.','Receipts updated.');
    }catch{if(current())note.textContent=t('تعذّر تحميل سجل الخصم.','Could not load receipts.')}
    finally{receipts.disabled=read.disabled=select.disabled=false}
  };
  function grid(entries){
    const box=node('div','','ai-stats');
    for(const [key,value] of entries){
      const cell=node('div',key);cell.append(node('strong',value));box.append(cell);
    }
    return box;
  }
  function draw({usage,tools,channels,nodes,voice,search}){
    result.append(node('strong',t('إحصائيات الجلسات الخام','Raw session statistics')),
      node('small',t('قد لا يشمل التقرير كل الاستدعاءات. راجع سجل خصم التوكنات لمعرفة ما خُصم من الباقة.',
        'Session statistics can omit calls. See Token charges for the amounts deducted from your plan.')),
      grid([[t('توكنات الجلسات','Session tokens'),num(usage?.tokens)],
      [t('استدعاءات الأدوات','Tool calls'),num(tools?.calls)]]));
    if(usage){
      const daily=node('details');
      daily.append(node('summary',t('التوكنات حسب اليوم والفئة','Tokens by day and category')),
        node('small',t('الأيام المسجّلة فقط، حسب التوقيت العالمي UTC.','Only reported days are shown, in UTC.')));
      const peak=Math.max(1,...usage.daily.map(row=>row.tokens));
      for(const {date,tokens} of [...usage.daily].reverse()){
        const row=node('div','','suite-row'),bar=node('meter');
        const dateLabel=node('time',date);dateLabel.dateTime=date;dateLabel.dir='ltr';
        bar.min=0;bar.max=peak;bar.value=tokens;bar.setAttribute('aria-hidden','true');
        row.append(dateLabel,bar,node('strong',num(tokens)));daily.append(row);
      }
      if(!usage.daily.length)daily.append(node('p',t('لا توجد أيام مسجّلة.','No recorded days.')));
      daily.append(grid([[t('الإدخال','Input'),num(usage.input)],[t('الإخراج','Output'),num(usage.output)],
        [t('القراءة من التخزين المؤقت','Cache reads'),num(usage.cacheRead)],
        [t('الكتابة في التخزين المؤقت','Cache writes'),num(usage.cacheWrite)]]));
      result.append(daily);
    }
    if(tools){
      result.append(grid([[t('استدعاءات المتصفح','Browser calls'),num(tools.browser)],
        [t('استعلامات حالة الجلسة','Session status calls'),num(tools.sessionStatus)]]),
        node('small',t('قد يشمل الإجمالي أدوات أخرى. يمثّل الرقم عدد طلبات الأدوات وقد لا تكتمل كلها.',
          'The total can include other tools. A call is an attempt and may fail.')));
    }
    const routes={native:t('مدمج','Built in'),managed:t('خدمة مُعدّة','Service configured'),
      external:t('يحدده المشغّل','Runtime dependent'),disabled:t('متوقف','Disabled'),unavailable:t('غير متاح','Unavailable')};
    result.append(node('strong',t('حالة الخدمات الآن','Current service status')),
      grid([[t('قنوات مُعدّة','Configured channels'),num(channels?.configured)],
        [t('قنوات قيد التشغيل','Running channels'),num(channels?.running)],
        [t('أجهزة مقترنة','Paired nodes'),num(nodes?.paired)],
        [t('أجهزة متصلة','Connected nodes'),num(nodes?.connected)],
        [t('خدمة تحويل النص لصوت','Text to speech'),flag(voice?.configured,t('مُعدّة','Configured'),t('غير مُعدّة','Unconfigured'))],
        [t('القراءة التلقائية','Automatic speech'),flag(voice?.enabled,t('مفعّلة','Enabled'),t('متوقفة','Disabled'))],
        [t('بحث الويب للإيجنت العام','General agent web search'),Object.hasOwn(routes,search)?routes[search]:'—']]),
      node('small',t('تعرض الأرقام ما أبلغه المحرك عن القنوات والأجهزة. لم نختبر الاتصال بالخدمات الخارجية. الرمز — يعني أن المعلومة غير متاحة.',
        'Counts reflect the channels and nodes reported by the engine. No external connections were tested. A dash indicates missing data.')));
  }
  select.onchange=()=>{note.textContent='';result.replaceChildren();ledger.replaceChildren()};
  read.onclick=async()=>{
    if(!current()||read.disabled||!['7','30'].includes(select.value))return;
    const days=Number(select.value);
    select.disabled=read.disabled=receipts.disabled=true;
    result.replaceChildren();result.setAttribute('aria-busy','true');
    note.textContent=t('جاري فحص مساحتك الخاصة. قد يستغرق التشغيل دقيقة.','Checking your private workspace. Startup can take a minute.');
    try{
      const data=await request('/api/agent-insights',{action:'insights',days});
      if(!current()||select.value!==String(days))return;
      if(data?.days!==days)throw Error('unverified');
      draw(data);
      note.textContent=data.usage?t('تم تحديث التقرير.','Report updated.'):
        t('قياس التوكنات غير متاح حاليًا. أعد المحاولة لاحقًا.','Token usage is currently unavailable. Try again later.');
    }catch(e){
      if(!current()||select.value!==String(days))return;
      result.replaceChildren();
      note.textContent=e?.message==='workspace_busy'?t('أعد المحاولة بعد انتهاء المهمة أو التحكم الخاص.','Try again after your task or private session ends.'):
        e?.message==='forbidden'||e?.message==='service_disabled'?t('التقرير غير متاح لهذا الحساب.','Reports are unavailable for this account.'):
        t('تعذّر التحقق من التقرير. حاول لاحقًا.','Could not verify the report. Try again later.');
    }finally{select.disabled=read.disabled=receipts.disabled=false;result.setAttribute('aria-busy','false')}
  };
  panel.append(node('small',t('يعرض التقرير نشاط الإيجنتات خلال الفترة المختارة. فتحه مجاني. راجع الباقات لرصيد الشات والإيجنت في دورة التجديد الحالية.',
    'This report shows agent activity for the selected dates. Viewing is free. See Plans for your Chat and Agent balance in the current cycle.')),
    controls,note,ledger,result);
  root.append(panel);
}
