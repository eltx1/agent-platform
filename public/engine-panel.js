import {skillPanels,skillApprovals} from './skill-library.js';
import {identity} from './agent-identity.js';
import {pairing} from './agent-pairing.js';
import {diagnostics} from './agent-diagnostics.js';
import {insights} from './agent-insights.js';
import {preferences} from './agent-preferences.js';
import {memory} from './agent-memory.js';
import {skills} from './agent-skills.js';
const node=(tag,text='',cls='')=>{const n=document.createElement(tag);n.textContent=text;n.className=cls;return n};
const button=(label,click,cls='')=>{
  const b=node('button',label,cls);b.type='button';
  b.onclick=async()=>{if(b.disabled)return;b.disabled=true;try{await click()}finally{b.disabled=false}};
  return b;
};
function labels(t){return {
  team:t('تعاون التخصصات','Specialist teams'),webSearch:t('بحث متعدد المصادر','Multi-source search'),
  executeSkills:t('تشغيل المهارات','Run approved skills'),resume:t('استئناف وتوجيه','Resume and redirect'),
  pairing:t('القنوات والأجهزة','Channels and devices'),
  gmail:'Gmail',drive:'Google Drive',github:'GitHub',connections:t('ربط التطبيقات الإضافية','Additional app connections'),
  platform:t('العام','General'),coding:t('البرمجة','Programming'),marketing:t('التسويق','Marketing'),
  research:t('البحث','Research'),data:t('تحليل البيانات','Data analysis'),preferences:t('تعديل التفضيلات والهوية','Edit agent preferences and identity'),
  continuity:t('متابعة جلسة المشروع','Project conversations'),browser:t('استخدام الإيجنت للمتصفح','Agent browser access'),
  inspect:t('فحص المساحة والاستخدام','Workspace checks and usage'),skills:t('دليل المهارات','Skill catalog'),memory:t('تعديل ذاكرة الإيجنت','Edit agent memory')
}}
function stats(items){
  const grid=node('div','','ai-stats');
  for(const [title,value] of items){const tile=node('div',title);tile.append(node('strong',value??'—'));grid.append(tile)}
  return grid;
}
function inspector({root,request,tr:t,active,admin=false,access,show}){
  const panel=node('div','','engine-panel'),result=node('div','','engine-result'),notice=node('p','','muted');
  notice.setAttribute('role','status');
  const names=labels(t);
  const run=button(admin?t('فحص بوابتي','Inspect my gateway'):t('فحص مساحتي','Check my workspace'),async()=>{
    if(!active())return;
    result.replaceChildren();notice.textContent=t('جاري تشغيل المساحة وفحصها. قد يستغرق ذلك دقيقة.','Starting your workspace and checking its services. This can take a minute.');
    try{
      const d=await request(admin?'/api/admin/engine/inspect':'/api/engine',{action:'inspect'});
      if(!active())return;
      notice.textContent=(d.healthy?t('البوابة تستجيب','Gateway responding'):t('تعذر تأكيد سلامة البوابة','Gateway health unconfirmed'))+' · '+new Date(d.checkedAt).toLocaleString();
      result.append(stats([[t('الجلسات المسجلة','Recorded sessions'),d.sessions],
        [t('الإيجنتات المُعدّة','Configured agents'),d.agents],[t('المهارات المستوفية للشروط','Eligible skills'),d.skills?.eligible]]));
      if(d.profiles?.length){
        const group=node('div','','engine-chips');
        for(const id of d.profiles)group.append(show&&id!=='platform'&&access[id]?button(names[id],()=>show(id)):node('span',names[id]));
        result.append(group);
      }
      result.append(node('small',t('الأرقام تخص مساحتك فقط. ظهور مهارة في الفحص لا يضمن إتاحة أدواتها في باقتك. الرمز — يعني أن القيمة غير متاحة.','Counts are for your workspace. Skills may require tools outside your plan. A dash means the value was unavailable.')));
      if(!admin){
        if(d.runtimeBuild)result.append(node('small','OpenClaw · '+d.runtimeBuild));
        if(typeof d.distinctReceipts==='boolean')result.append(node('small',d.distinctReceipts?
          t('آخر إيصال للشات وآخر إيصال للإيجنت بمسارين مختلفين.','Latest chat and agent receipts used distinct routes.'):
          t('آخر إيصال للشات والإيجنت استخدما نفس المسار.','Latest chat and agent receipts used the same route.')));
        return;
      }
      result.append(stats([['OpenClaw',d.engineVersion],[t('مهارات مضمّنة','Bundled skills'),d.skills?.bundled],
        [t('أجهزة متصلة','Connected nodes'),d.nodes?.connected],[t('الأجهزة المقترنة','Paired nodes'),d.nodes?.paired],
        [t('مهام المجدول الداخلي','Native cron jobs'),d.cron?.jobs],[t('توكنات آخر ٣٠ يومًا','Tokens over 30 days'),d.tokens]]));
      result.append(node('small',t('قوائم المحرك تصف ما أعلنه وقت الفحص. إعدادات الباقة والاتصال والتفويض تحدد التشغيل الفعلي. قياس الفوترة من سجل المنصة.','Catalogs show what the gateway reported. Plans, connections and authorizations govern actual access. Use the platform ledger for billing.')));
      for(const [title,list] of [[t('الفحوص المستجيبة','Successful checks'),d.available],[t('مجموعات وظائف البوابة','Gateway capabilities'),d.families],
        [t('دليل الأدوات','Tool catalog'),d.tools],[t('المهارات المضمّنة المؤهلة','Eligible bundled skills'),d.skillNames],
        [t('إضافات المحرك','Engine plugins'),d.plugins],[t('القنوات المعروفة','Known channels'),d.channels]]){
        const part=node('details'),summary=node('summary',title+' · '+(list?.length??'—'));
        const values=node('p',list?.join('  ·  ')||t('لم يُبلغ المحرك عن عناصر.','No items reported.'));values.dir='auto';
        part.append(summary,values);result.append(part);
      }
    }catch(e){
      if(active())notice.textContent=e.message==='workspace_busy'?t('المساحة مشغولة أو في وضع خاص. أعد الفحص بعد انتهاء الجلسة.','Workspace busy or in private mode. Try after it ends.'):
      t('تعذّر تأكيد حالة المساحة. راجع صلاحياتك أو أعد المحاولة لاحقًا.','Unable to verify the workspace. Check permissions or try later.');
    }
  },'primary');
  panel.append(node('small',t('الفحص يشغّل بيئتك الخاصة دون خصم من رصيدك.','This wakes your private workspace without using your balance.')),run,notice,result);
  root.append(panel);
}
export function workspacePanel(opts){
  const {root,tr:t,engine,open}=opts,access=engine.access;
  root.append(node('strong',t('مساحة الإيجنت','Agent workspace')));
  if(!engine.enabled)root.append(node('p',t('الاتصال المباشر بمساحة الإيجنت غير متاح حاليًا. تقدر تستخدم أدوات المشاريع والجدولة.','The agent workspace is offline. Projects and scheduling are still available.')));
  else if(access.inspect)inspector({...opts,access});
  const links=node('div','','engine-chips');
  for(const [key,label] of [['projects',t('المشاريع والذاكرة','Projects and memory')],['reviews',t('الموافقات','Approvals')],['links',t('الأدوات المتصلة','Connected tools')],['routines',t('مواعيد التشغيل','Schedules')]]){
    links.append(button(label,()=>open(key)));
  }
  root.append(links);
  function section(key,title,render){
    if(!access[key]&&key!=='pairing')return;
    const box=node('details','','workspace-section'),body=node('div','','engine-panel');
    box.append(node('summary',title),body);
    root.append(box);
    render({...opts,root:body,access});
  }
  section('pairing',t('القنوات والأجهزة','Channels and devices'),pairing);
  if(!engine.enabled)return;
  section('preferences',t('لغة الرد وأسلوبه','Language and response style'),preferences);
  section('preferences',t('اسم الإيجنت ووصفه','Agent name and description'),identity);
  section('memory',t('الذاكرة الدائمة','Persistent memory'),memory);
  section('inspect',t('الاستخدام والاتصالات','Usage and connections'),insights);
  section('skills',t('استكشاف المهارات','Explore skills'),skills);
  skillPanels(opts);
}
export async function engineAdmin({root,request,tr:t,active}){
  const panel=node('div','','engine-panel'),notice=node('p','','muted');
  notice.setAttribute('role','status');panel.append(notice);root.append(panel);
  const current=()=>active()&&root.isConnected;
  try{
    const d=await request('/api/admin/engine');
    if(!current())return;
    notice.textContent=d.enabled?t('المضيف يدعم الربط المباشر. الفحص يخص مساحة الأدمن وحدها.','Direct integration supported. Inspection covers only your own admin workspace.'):
      t('الربط المباشر غير متاح حاليًا. يظهر الفحص بعد ترقية المضيف وعودة الاتصال.','Direct checks require a connected and upgraded host.');
    if(d.state)panel.append(stats([[t('بيئات نشطة','Active runtimes'),d.state.agents],[t('جلسات خاصة','Private sessions'),d.state.privateSessions],[t('قيد التشغيل','Starting'),d.state.starting]]));
    skillApprovals({root:panel,request,tr:t,active:current});
    const names=labels(t),picker=node('select'),wrap=node('label',t('باقة الإيجنت','Agent plan')),rules=node('div','','engine-rules');
    const saveNote=node('small');saveNote.setAttribute('role','status');
    const history=node('details');
    function log(){
      history.replaceChildren(node('summary',t('آخر تعديلات الصلاحيات','Recent permission changes')));
      for(const h of d.history)history.append(node('p',new Date(h.created).toLocaleString()+' · '+h.plan+' · '+(h.blocked.length?t('موقوف ','Disabled ')+h.blocked.map(k=>names[k]).join(' / '):t('كلها متاحة','All allowed'))));
      history.hidden=!d.history.length;
    }
    for(const p of d.plans)picker.add(new Option(p.plan,p.plan));
    wrap.append(picker);
    function draw(){
      const p=d.plans.find(x=>x.plan===picker.value);rules.replaceChildren();saveNote.textContent='';
      const access={...p.access};
      for(const [id,on] of Object.entries(access)){
        const box=node('input'),line=node('label');box.type='checkbox';box.checked=on;
        box.onchange=()=>access[id]=box.checked;line.append(box,node('span',names[id]));rules.append(line);
      }
      rules.append(button(t('حفظ الصلاحيات','Save permissions'),async()=>{
        if(!current()||!confirm(t('تطبيق الصلاحيات على باقة ','Apply permissions to ')+p.plan+'?'))return;
        const payload=JSON.parse(JSON.stringify({plan:p.plan,version:p.version,access}));
        picker.disabled=true;rules.querySelectorAll('input').forEach(i=>i.disabled=true);
        try{
          const saved=await request('/api/admin/engine',payload);
          if(!current())return;
          Object.assign(p,saved);
          d.history.unshift({plan:p.plan,created:Date.now(),blocked:Object.keys(p.access).filter(k=>!p.access[k])});
          log();draw();saveNote.textContent=t('اتحفظت صلاحيات الباقة.','Plan permissions saved.');
        }catch{saveNote.textContent=t('تعذّر الحفظ. أعد فتح الصفحة للتحقق من آخر تغيير.','Could not save. Reopen the page to check the latest changes.')}
        finally{picker.disabled=false;rules.querySelectorAll('input').forEach(i=>i.disabled=false)}
      },'primary'));
    }
    picker.onchange=draw;draw();log();
    if(!d.enabled){
      rules.querySelectorAll('input,button').forEach(i=>i.disabled=true);
      picker.onchange=()=>{draw();rules.querySelectorAll('input,button').forEach(i=>i.disabled=true)};
    }
    panel.append(wrap,node('small',t('تطبّق الخيارات على بدء المهام المتخصصة والجدولة وطلبات الأدوات التالية. تظل قيود الحساب والحصة سارية.','Applies to new specialist tasks, schedules and subsequent tool requests. Account and quota restrictions still apply.')),rules,saveNote,history);
    panel.append(node('small',t('إيقاف تعديل الذاكرة أو التفضيلات يحجب أدوات التعديل والقراءة. تظل البيانات المحفوظة متاحة للإيجنت حتى يمسحها صاحبها.',
      'Disabling the editors blocks reading and editing from the interface. Existing notes and preferences may still be used until cleared by their owner.')));
    if(d.enabled){
      inspector({root:panel,request,tr:t,active:current,admin:true});
      if(d.access?.inspect){
        const report=node('details','','workspace-section');
        report.append(node('summary',t('استخدامي واتصالاتي','My usage and connections')));
        panel.append(report);
        insights({root:report,request,tr:t,active:current});
      }
      diagnostics({root:panel,request,tr:t,active:current});
      const {catalog}=await import('./engine-catalog.js');
      if(current())catalog({root:panel,request,tr:t,active:current});
    }
  }catch{notice.textContent=t('تعذر تحميل صلاحيات الإيجنت.','Unable to load agent permissions.')}
}
