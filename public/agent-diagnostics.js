const el=(tag,text='',cls='')=>{
  const n=document.createElement(tag);n.className=cls;n.textContent=text;return n;
};

function render(root,t,metrics){
  const num=k=>Number.isSafeInteger(metrics[k])&&metrics[k]>=0?metrics[k]:null;
  const yn=k=>metrics[k]===true?t('نعم','Yes'):metrics[k]===false?t('لا','No'):'—';
  const display=k=>num(k)?.toLocaleString()??'—';
  const bytes=k=>num(k)===null?'—':(num(k)/1048576).toLocaleString(undefined,{maximumFractionDigits:1})+' MiB';
  const date=k=>num(k)&&num(k)<=8640000000000000?new Date(num(k)).toLocaleString():'—';
  function uptime(){
    const ms=num('uptimeMs');
    if(ms===null)return '—';
    const h=Math.floor(ms/3600000),m=Math.floor(ms/60000)%60,s=Math.floor(ms/1000)%60;
    return h?h+t(' س ',' h ')+m+t(' د',' min'):m?m+t(' د ',' min ')+s+t(' ث',' s'):s+t(' ث',' s');
  }
  function tiles(rows){
    const grid=el('div','','ai-stats');
    for(const [heading,value] of rows){
      const card=el('div',heading);card.append(el('strong',value));grid.append(card);
    }
    return grid;
  }
  function group(title,rows,note){
    const part=el('details'),body=el('div','','engine-panel');
    body.append(tiles(rows),el('small',note));part.append(el('summary',title),body);root.append(part);
  }
  root.append(tiles([
    [t('جاهزية البوابة','Core ready'),yn('coreReady')],[t('مدة التشغيل','Uptime'),uptime()],
    [t('في انتظار التنفيذ الرئيسي','Main queue'),display('mainQueued')],
    [t('ذاكرة العملية','Process RSS'),bytes('rssBytes')]
  ]));
  const hints=[];
  if(metrics.healthy===false||metrics.coreReady===false||metrics.childReady===false)
    hints.push(t('أعد الفحص بعد اكتمال بدء البيئة. راجع تشغيل الخدمة إذا استمر تعذّر الجاهزية.',
      'Recheck after startup. If readiness stays low, review the gateway service.'));
  if(metrics.loopDegraded===true||num('mainQueued')>0||num('pressure')>0)
    hints.push(t('قارن طول الطابور وتأخير الاستجابة في فحصين قبل زيادة التوازي.',
      'Compare the queue and event loop across two checks before raising concurrency.'));
  if(num('crashes')>0||num('modelFailures')>0)
    hints.push(t('طابق أوقات الأعطال مع سجل المهام وتحقق من مسار النموذج قبل إعادة المحاولة.',
      'Compare crashes with the task log and check model routing before retrying.'));
  if(num('backupFailures')>0)
    hints.push(t('راجع وجهات النسخ التي فشلت وتحقق من إمكانية الاسترجاع.',
      'Review failed backup destinations and verify that a restore is possible.'));
  else if(num('backupTargets')===0)
    hints.push(t('لا توجد سجلات نسخ داخل هذه البوابة. راجع نسخ المضيف المنفصلة.',
      'No backup records in this gateway. Check separate host backups.'));
  if(metrics.updateReported===true)
    hints.push(t('تعلن البوابة عن تحديث. راجع توافقه مع صورة التشغيل المثبّتة قبل الترقية.',
      'The gateway announced an update. Check compatibility with the pinned image before upgrading.'));
  if(hints.length){
    const list=el('ul');
    for(const hint of hints)list.append(el('li',hint));
    root.append(list);
  }
  group(t('التشغيل والاستجابة','Runtime and responsiveness'),[
    [t('استجابة فحص الصحة','Health check OK'),yn('healthy')],[t('تشغيل العمليات الفرعية متاح','Child runtime available'),yn('childReady')],
    [t('تدهور الاستجابة','Event loop degraded'),yn('loopDegraded')],[t('أقصى تأخير بالعينة (ملّي ثانية)','Sample peak delay (ms)'),display('lagMs')],
    [t('ذاكرة الكائنات المستخدمة','Heap used'),bytes('heapBytes')],[t('أعطال مسجّلة مؤخرًا','Recorded recent crashes'),display('crashes')],
    [t('آخر عطل مسجّل','Last recorded crash'),date('lastCrashAt')],[t('إشعار تحديث','Update announced'),yn('updateReported')]
  ],t('مدة التشغيل تخص عملية البوابة الحالية. غياب إشعار تحديث لا يؤكد أن الإصدار هو الأحدث.',
      'Uptime is for the current gateway process. An absent update notice cannot confirm the latest release.'));
  group(t('طوابير OpenClaw','OpenClaw queues'),[
    [t('قيد التنفيذ الرئيسي','Main active'),display('mainActive')],[t('حد التوازي الرئيسي','Main concurrency limit'),display('mainLimit')],
    [t('انتظار المهام المجدولة','Cron queued'),display('cronQueued')],[t('انتظار الإيجنتات الفرعية','Subagent queue'),display('subQueued')],
    [t('مسارات ديناميكية بها انتظار','Dynamic lanes with queued work'),display('waitingLanes')]
  ],t('تعرض القيم طوابير البوابة الخاصة. تظهر حالة طابور المنصة في لوحة التشغيل.',
      'These are your gateway queues. The platform queue is shown under Operations.'));
  group(t('أحداث الاستقرار','Stability events'),[
    [t('أحداث محتفظ بها','Retained events'),display('events')],[t('أحداث لم تعد محفوظة','Dropped events'),display('dropped')],
    [t('ضغط الذاكرة','Memory pressure events'),display('pressure')],[t('نداءات نموذج فاشلة','Model call errors'),display('modelFailures')],
    [t('رسائل كبيرة مرفوضة','Large payloads rejected'),display('rejected')]
  ],t('يتغيّر نطاق العينة مع امتلاء سجل التشخيص. الأعداد لا تخص فترة زمنية ثابتة.',
      'The diagnostic buffer rolls over. Counts cover the retained sample without a fixed time window.'));
  group(t('النسخ الاحتياطي داخل البوابة','Gateway backup history'),[
    [t('وجهات مسجّلة','Recorded targets'),display('backupTargets')],[t('وجهات تعثّرت آخر محاولة لها','Targets with latest failure'),display('backupFailures')],
    [t('جداول مفعّلة','Enabled schedules'),display('backupSchedules')],[t('آخر نجاح مسجّل','Last recorded success'),date('lastBackupAt')],
    [t('الموعد التالي المعلن','Next reported run'),date('nextBackupAt')]
  ],t('يشمل الفشل تعذّر إرسال النسخة. راجع نسخ الخادم خارج OpenClaw بصورة مستقلة.',
      'Failures include uploads. Check host backups outside OpenClaw separately.'));
  group(t('الذاكرة والبحث والصوت والأحداث','Memory, search, speech and hooks'),[
    [t('مزود الذاكرة جاهز','Memory provider ready'),yn('memoryReady')],[t('جاهزية التضمينات المسجّلة','Cached embedding readiness'),yn('embeddingsReady')],
    [t('مسار بحث متاح','Search route reported'),yn('searchRouted')],[t('مزودو بحث مُعدّون ومتاحون','Configured search providers available'),display('searchProviders')],
    [t('قراءة صوتية تلقائية','Automatic speech'),yn('ttsEnabled')],[t('مزودو صوت مُعدّون','Configured speech providers'),display('ttsProviders')],
    [t('معالجات أحداث قابلة للتحميل','Loadable hooks'),display('readyHooks')],[t('معالجات مفعّلة تعذّر تحميلها','Enabled hooks blocked'),display('blockedHooks')]
  ],t('تخص الذاكرة والبحث والأحداث الإيجنت العام. راجع إعدادات الربط عند التعطل. يظل الاستخدام خاضعًا لأذونات الأدوات والباقة.',
      'Memory, search and hooks refer to the general agent. Check connection settings for unavailable services. Tool and plan permissions still apply.'));
}

export function diagnostics({root,request,tr:t,active}){
  const panel=el('details'),box=el('div','','engine-panel'),button=el('button',t('فحص الأداء','Check performance'));
  const notice=el('p','','muted'),result=el('div','','engine-result');
  const current=()=>active()&&panel.isConnected;
  notice.setAttribute('role','status');button.type='button';
  panel.append(el('summary',t('أداء بوابتي والنسخ الاحتياطي','My gateway performance and backups')),box);
  box.append(el('small',t('يوقظ الفحص بيئتك الخاصة فقط. لا يرسل طلبات اختبار إلى المزودين ولا يغيّر الإعدادات. الرمز — يعني أن القياس غير متاح.',
    'Checks wake only your workspace. No provider tests or configuration changes are requested. A dash means the metric was unavailable.')),button,notice,result);
  root.append(panel);
  button.onclick=async()=>{
    if(button.disabled||!current())return;
    button.disabled=true;result.replaceChildren();
    notice.textContent=t('جارٍ قراءة حالة البوابة…','Reading gateway status…');
    try{
      const data=await request('/api/admin/engine/diagnostics',{action:'diagnostics'});
      if(!current())return;
      if(data?.version!==1||!Number.isSafeInteger(data.checkedAt)||data.checkedAt<=0||data.checkedAt>8640000000000000||
         !data.metrics||typeof data.metrics!=='object'||Array.isArray(data.metrics))throw Error();
      render(result,t,data.metrics);
      notice.textContent=t('وقت الفحص ','Checked ')+new Date(data.checkedAt).toLocaleString();
    }catch(e){
      if(!current())return;
      result.replaceChildren();
      notice.textContent=e?.message==='workspace_busy'?
        t('أعد الفحص بعد انتهاء الجلسة الخاصة أو المهمة الجارية.','Retry after the private session or active task ends.'):
        t('تعذّر تأكيد مؤشرات الأداء. حاول لاحقًا.','Unable to verify diagnostic metrics. Try again later.');
    }finally{button.disabled=false}
  };
}
