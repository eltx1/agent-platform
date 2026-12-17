const endpoint='/api/admin/alerts';
const preference='lord.admin.notifications';
const watchers=new WeakMap();
const supportsDesktop=()=>window.isSecureContext&&typeof window.Notification==='function'&&typeof Notification.requestPermission==='function';
function enabled(){
  try{return supportsDesktop()&&Notification.permission==='granted'&&localStorage.getItem(preference)==='on'}
  catch{return false}
}
function desktop(title,body){
  if(!enabled())return;
  try{
    // Keep lock-screen notifications generic. No account or operational details.
    const alert=new Notification(title,{body,tag:'lord-monitor'});
    alert.onclick=()=>{window.focus();alert.close()};
  }catch{/* Browsers without desktop support still show the admin badge. */}
}
let previous;
function announce(data,{tr,notify}){
  const ids=data.items.filter(x=>x.ack===null).map(x=>x.id);
  const problem=data.stale||ids.length>0;
  const fresh=data.stale&&!previous?.stale||ids.some(id=>!previous?.ids.includes(id));
  if(problem&&fresh){
    const title=tr('تنبيه من لورد','Lord AI alert');
    const body=tr('راجع التنبيهات في لوحة الإدارة.','Review alerts in the admin panel.');
    desktop(title,body);
    if(previous)notify(body);
  }else if(previous?.problem&&!data.stale&&!data.open){
    desktop(tr('لورد','Lord AI'),tr('لا توجد تنبيهات مفتوحة الآن.','There are no open alerts now.'));
  }
  previous={problem,ids,stale:data.stale};
}

// One poll loop per active admin view. Tabs that have been closed or replaced
// cannot publish stale responses or read another account's notifications.
export function watchMonitor(ctx){
  const {root,request,onChange,active,tr}=ctx;
  let serial=0,busy=false,timer,failures=0;
  const watcher={sync,save};
  watchers.set(root,watcher);
  const current=()=>active()&&watchers.get(root)===watcher;
  function publish(data){
    failures=0;
    onChange(data);
    watcher.update?.(data);
    announce(data,ctx);
  }
  async function sync(){
    if(!current()||busy)return;
    clearTimeout(timer);
    const revision=++serial;
    try{
      const data=await request(endpoint);
      if(current()&&revision===serial)publish(data);
    }catch{
      if(!current()||revision!==serial)return;
      onChange({open:0,critical:0,unread:0,stale:true});
      watcher.update?.(null);
      if(++failures===2)desktop(tr('تنبيه من لورد','Lord AI alert'),tr('تعذّر الاتصال بالمراقبة.','Monitoring connection unavailable.'));
    }finally{
      if(current()&&revision===serial)timer=setTimeout(sync,15000);
    }
  }
  async function save(body){
    if(!current()||busy)return;
    busy=true;serial++;clearTimeout(timer);
    try{
      const data=await request(endpoint,body);
      if(current())publish(data);
      return data;
    }finally{
      busy=false;
      if(current())timer=setTimeout(sync,15000);
    }
  }
  void sync();
}

function el(tag,text,cls){
  const node=document.createElement(tag);
  if(text!=null)node.textContent=text;
  if(cls)node.className=cls;
  return node;
}
function group(cls,...parts){
  const n=el('div',null,cls);n.append(...parts);return n;
}
function button(label,click,cls){
  const b=el('button',label,cls);b.type='button';b.onclick=click;return b;
}
export function renderMonitor(ctx){
  const {root,tr,notify,active}=ctx;
  if(!watchers.has(root))watchMonitor(ctx);
  const watcher=watchers.get(root);
  const locale=tr('ar-EG','en-US');
  const fmt=new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeStyle:'short'});
  const number=n=>n.toLocaleString(locale);
  const metric=(label,v)=>group('mon-metric',el('small',label),el('strong',number(v)));
  const names={
    isolation:tr('عزل الحسابات','Account isolation'),
    broker:tr('تعذّر قياس سعة التشغيل','Runtime capacity unavailable'),
    worker:tr('انقطع اتصال عامل المهام','Worker heartbeat lost'),
    cpu:tr('ضغط مستمر على المعالج','Sustained CPU pressure'),
    memory:tr('ذاكرة الخادم منخفضة','Low server memory'),
    telemetry:tr('تعذّرت قراءة حالة التشغيل','Runtime status unavailable'),
    errors:tr('ارتفاع أخطاء الخدمة','Service error spike'),
    queue:tr('انتظار طويل للمهام','Long queue wait'),
    uncertain:tr('نتائج مهام غير مؤكدة','Unconfirmed task outcomes')
  };
  function advice({signal,value}){
    const n=number(value);
    return {
      isolation:value===0?tr('راجع التفعيل التلقائي للحسابات الجديدة.','Check automatic enrollment of new accounts.'):
        tr('حسابات تحتاج لمراجعة العزل ','Check isolation for these accounts · ')+n,
      broker:tr('راجع اتصال وسيط التشغيل وحالة الخدمة.','Check the runtime broker and its connection.'),
      worker:tr('راجع العامل وإشارة الاتصال في قسم التشغيل.','Check the worker and its heartbeat under Operations.'),
      cpu:tr('راجع عدد المهام المتزامنة في قسم التشغيل.','Review task concurrency under Operations.'),
      memory:tr('الذاكرة المتاحة ','Available memory · ')+n+' MiB',
      telemetry:tr('راجع اتصال الخدمة بقاعدة البيانات وإعدادات الإدارة.','Check the database connection and admin configuration.'),
      errors:tr('أخطاء الويب والشات خلال دقيقة ','Web and chat errors in 60 seconds · ')+n,
      queue:tr('أطول انتظار بالثواني ','Longest wait in seconds · ')+n,
      uncertain:tr('مهام خلال آخر ساعة دون تأكيد. راجعها قبل إعادة التنفيذ. ','Tasks in the last hour. Verify outcomes before retrying. ')+n
    }[signal];
  }
  const loading=el('p',tr('جارٍ تحميل التنبيهات…','Loading alerts…'),'muted');
  const summary=group('mon-overview',loading);
  const connection=el('p',null,'mon-status');
  connection.setAttribute('role','status');
  const refresh=button(tr('تحديث الآن','Refresh now'),watcher.sync);
  const open=group('mon-open'),archive=el('details',null,'panel mon-history');
  const heading=el('summary',tr('آخر التنبيهات المنتهية','Recent recoveries'));
  const closed=group('mon-closed');
  archive.append(heading,closed);
  const reload=button(tr('تحديث الحدود','Reload thresholds'),()=>{if(latest)hydrate(latest)});
  const note=el('p',null,'muted');
  const form=el('form',null,'panel mon-form');
  const fields=group('mon-fields');
  const controls={};
  for(const [key,title,min,max] of [
    ['memoryMiB',tr('أقل ذاكرة متاحة (MiB)','Minimum free RAM (MiB)'),128,1048576],
    ['waitSeconds',tr('الانتظار بالثواني','Queue wait (seconds)'),30,86400],
    ['errorLimit',tr('الأخطاء في الدقيقة','Errors per minute'),1,10000]
  ]){
    const label=el('label',title);
    const input=el('input');
    input.type='number';input.min=min;input.max=max;input.required=true;input.step=1;
    label.append(input);fields.append(label);controls[key]=input;
  }
  const apply=el('button',tr('حفظ الحدود','Save thresholds'),'primary');
  apply.type='submit';
  const blocked=el('p',null,'mon-conflict');
  blocked.setAttribute('role','status');
  form.append(el('h2',tr('متى يصلك تنبيه؟','When to alert')),fields,
    el('small',tr('يستمر فحص عزل الحسابات والخدمات تلقائيًا. لا نحسب انتظار تسجيل الدخول الخاص ضمن تأخير الطابور.',
      'Isolation and service checks run automatically. Queue alerts exclude private sign-in waits.')),
    blocked,group('mon-actions',apply,reload));
  let version,latest,saving=false,rendered;
  const healthy=()=>Boolean(latest&&version===latest.version);
  function hydrate(policy){
    for(const [key,input] of Object.entries(controls))input.value=policy[key];
    version=policy.version;
    blocked.textContent='';reload.hidden=true;apply.disabled=false;
  }
  async function send(body){
    if(saving||!active())return;
    saving=true;form.setAttribute('aria-busy','true');
    try{
      const data=await watcher.save(body);
      if(!active()||!data)return;
      if(body.action==='settings')hydrate(data.policy);
      notify(body.action==='settings'?tr('تم حفظ حدود التنبيهات.','Alert thresholds saved.'):
        tr('تم تأكيد الاطلاع. يظل التنبيه مفتوحًا حتى عودة الخدمة.','Acknowledged. This alert stays open until recovery.'));
    }catch{
      if(!active())return;
      notify(tr('تعذّر الحفظ. راجع آخر تحديث.','Could not save. Review the latest data.'));
      void watcher.sync();
    }finally{saving=false;form.removeAttribute('aria-busy')}
  }
  form.onsubmit=e=>{
    e.preventDefault();
    if(!healthy()||!form.reportValidity())return;
    void send({action:'settings',version,...Object.fromEntries(Object.entries(controls).map(([k,v])=>[k,v.valueAsNumber]))});
  };
  function incident(item){
    const level=item.level==='critical'?tr('حرج','Critical'):tr('تحذير','Warning');
    const card=el('article',null,'mon-incident');card.dataset.level=item.level;
    const ack=item.ack==null?button(tr('تأكيد الاطلاع','Acknowledge'),()=>send({action:'ack',id:item.id})):
      el('small',tr('تم الاطلاع ','Acknowledged · ')+fmt.format(item.ack));
    card.append(group('mon-content',
      group('mon-line',el('strong',names[item.signal]),el('span',level,'mon-pill')),
      el('p',advice(item)),el('small',tr('منذ ','Since ')+fmt.format(item.opened))),ack);
    return card;
  }
  const opt=button('',async()=>{
    if(!active())return;
    try{
      if(enabled())localStorage.removeItem(preference);
      else if(await Notification.requestPermission()==='granted'&&active())localStorage.setItem(preference,'on');
      else notify(tr('إشعارات المتصفح غير مفعلة.','Desktop notifications are unavailable.'));
    }catch{notify(tr('تعذّر تشغيل الإشعارات على هذا الجهاز.','This device cannot enable notifications.'))}
    describe();
  });
  function describe(){
    opt.hidden=!supportsDesktop();
    opt.textContent=enabled()?tr('إيقاف إشعارات المتصفح','Turn off desktop alerts'):tr('تفعيل إشعارات المتصفح','Enable desktop alerts');
    note.textContent=opt.hidden?tr('التنبيهات متاحة داخل اللوحة على هذا الجهاز.','Alerts are available in this dashboard on this device.'):
      tr('تعمل إشعارات المتصفح أثناء فتح لوحة الإدارة. يحتفظ الخادم بالسجل عند إغلاقها.',
        'Desktop alerts work while the admin panel is open. The server keeps incident history when you leave.');
  }
  describe();
  const device=group('panel mon-device',group('mon-content',el('h2',tr('إشعارات هذا الجهاز','Device notifications')),note),opt);
  form.hidden=archive.hidden=true;
  root.append(group('mon-top',connection,refresh),summary,open,form,device,archive);
  watcher.update=data=>{
    if(!active())return;
    if(!data){
      connection.textContent=tr('تعذّر تحديث المراقبة. سنحاول مجددًا.','Monitoring unavailable. Retrying automatically.');
      summary.replaceChildren();open.replaceChildren();closed.replaceChildren();rendered=undefined;
      form.hidden=archive.hidden=true;return;
    }
    connection.textContent=data.stale?tr('لا توجد قراءة حديثة.','No recent sample.'):
      (data.live?tr('فحص تلقائي كل ١٥ ثانية','Checked every 15 seconds'):tr('فحص الويب فقط','Web checks only'))+
        ' · '+new Date(data.checked).toLocaleTimeString(locale);
    summary.replaceChildren(metric(tr('تنبيهات مفتوحة','Open alerts'),data.open),metric(tr('حرجة','Critical'),data.critical),
      metric(tr('لم تُراجع','Unacknowledged'),data.unread),metric(tr('أخطاء في دقيقة','Errors in 60s'),data.errors));
    const signature=JSON.stringify([data.items.map(({id,ack,value})=>[id,ack,value]),data.history.map(x=>x.id),data.stale]);
    if(rendered!==signature){
      rendered=signature;
      open.replaceChildren(...data.items.map(incident));
      if(!data.items.length&&!data.stale)open.append(group('mon-clear',
        el('strong',tr('لا توجد أعطال مرصودة','No active incidents')),
        el('small',tr('ستظهر التنبيهات الجديدة هنا.','New alerts will appear here.'))));
      closed.replaceChildren(...data.history.map(item=>group('mon-row',
        el('strong',names[item.signal]),el('small',fmt.format(item.opened)+' – '+fmt.format(item.closed)))));
      if(!data.history.length)closed.append(el('small',tr('لا توجد تنبيهات سابقة.','No recent recoveries.')));
    }
    form.hidden=archive.hidden=false;
    latest=data.policy;
    if(version===undefined)hydrate(latest);
    if(!healthy()){
      blocked.textContent=tr('تغيّرت الحدود في صفحة أخرى. أعد تحميلها قبل الحفظ.','Thresholds changed in another tab. Reload them before saving.');
      reload.hidden=false;apply.disabled=true;
    }
  };
}
