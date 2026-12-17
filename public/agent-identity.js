// Agent persona is opt-in and private to this account. The platform's name,
// routing and authorization remain independent of these two display fields.
export function identity({root,request,tr,active,access}){
  if(!active()||access?.preferences!==true)return;
  function el(tag,text='',cls=''){
    const e=document.createElement(tag);e.className=cls;e.textContent=text;return e;
  }
  const panel=el('section','','suite-panel'),picker=el('div','','suite-row');
  const role=el('select'),label=el('label',tr('الإيجنت','Agent'));
  const roles=[['platform',tr('الإيجنت العام','General agent')],['coding',tr('البرمجة','Programming')],
    ['marketing',tr('التسويق','Marketing')],['research',tr('البحث','Research')],['data',tr('تحليل البيانات','Data analysis')]];
  for(const [value,name] of roles)if(value==='platform'||access[value]===true){
    const option=el('option',name);option.value=value;role.append(option);
  }
  role.value='platform';label.append(role);picker.append(label);
  const editor=el('div'),fields=el('div','','suite-row'),buttons=el('div','','suite-row');
  const status=el('p','','muted');status.setAttribute('role','status');
  function field(text,max,placeholder){
    const wrap=el('label',text),input=el('input');
    input.type='text';input.autocomplete='off';input.dir='auto';input.maxLength=max;input.placeholder=placeholder;
    wrap.append(input);fields.append(wrap);return input;
  }
  const name=field(tr('اسم الإيجنت','Agent nickname'),40,tr('مثل نور','e.g. Nova'));
  const desc=field(tr('وصف الدور، اختياري','Role description, optional'),120,tr('باحث في التسويق','Marketing researcher'));
  const current=()=>active()&&panel.isConnected;
  let loaded=null,busy=false,stale=false;
  function button(parent,label,fn,cls=''){
    const b=el('button',label,cls);b.type='button';
    b.onclick=()=>{if(!b.disabled&&current())return fn()};
    parent.append(b);return b;
  }
  const load=button(picker,tr('تحميل الاسم والوصف','Load identity'),()=>send(false));
  const save=button(buttons,tr('حفظ الاسم والوصف','Save identity'),()=>send(true),'primary');
  const undo=button(buttons,tr('تراجع عن التغييرات','Discard changes'),()=>fill(stale?null:loaded));
  const reset=button(buttons,tr('استعادة الهوية الأصلية','Restore original identity'),()=>send(true,true));
  const line=(s,n)=>typeof s==='string'&&s.length<=n&&
    /^\p{L}[\p{L}\p{M}\p{N} .,'’،-]*$/u.test(s)&&
    !/lord-ai-identity|^(?:not set yet|pick something you like|your signature - pick one that feels right)$|\b(?:sk-[\w-]{16,}|bearer +\S{12,})/iu.test(s);
  const valid=(n,d)=>line(n,40)&&(d===''||line(d,120));
  const changed=()=>!!loaded&&(name.value.trim()!==loaded.displayName||desc.value.trim()!==loaded.description);
  function sync(){
    const dirty=changed();
    editor.hidden=!loaded;
    role.disabled=load.disabled=busy||dirty;
    name.readOnly=desc.readOnly=busy||stale;
    save.disabled=busy||stale||!dirty||!valid(name.value.trim(),desc.value.trim());
    undo.disabled=busy||!dirty&&!stale;
    reset.disabled=busy||stale||!loaded?.displayName;
    panel.setAttribute('aria-busy',String(busy));
  }
  function fill(data){
    loaded=data;stale=false;name.value=data?.displayName??'';desc.value=data?.description??'';status.textContent='';sync();
  }
  role.onchange=()=>fill(null);
  name.oninput=desc.oninput=()=>{
    status.textContent=changed()&&!valid(name.value.trim(),desc.value.trim())?
      tr('ابدأ الاسم والوصف بحرف. استخدم كلمات قصيرة بدون روابط أو أوامر.','Start each field with a letter. Use short phrases without links or commands.'):'';
    sync();
  };
  async function send(write,restoring=false){
    if(busy||write&&(!loaded||stale||loaded.role!==role.value))return;
    if(restoring&&!confirm(tr('إزالة اسم الإيجنت ووصفه المخصصين والتراجع عن التعديلات غير المحفوظة؟',
      'Remove this agent’s custom name and description, including unsaved edits?')))return;
    const agent=role.value;
    const body=write?{action:'identity.set',role:agent,revision:loaded.revision,
      displayName:restoring?'':name.value.trim(),description:restoring?'':desc.value.trim()}:
      {action:'identity.get',role:agent};
    busy=true;sync();
    status.textContent=write?tr('جارٍ الحفظ والتحقق…','Saving and verifying…'):
      tr('جارٍ فتح مساحة الإيجنت. قد يستغرق التشغيل دقيقة.','Opening the agent’s workspace. Startup can take a minute.');
    try{
      const data=await request('/api/agent-identity',body);
      if(!current()||role.value!==agent)return;
      if(data?.role!==agent||typeof data.revision!=='string'||!/^[a-f0-9]{64}$/.test(data.revision)||
         !(data.displayName===''&&data.description===''||valid(data.displayName,data.description))||
         write&&(data.displayName!==body.displayName||data.description!==body.description))throw Error('unverified');
      fill(data);
      status.textContent=restoring?tr('تمت استعادة الهوية الأصلية.','Original identity restored.'):
        write?tr('تم حفظ هوية الإيجنت.','Agent identity saved.'):
        data.displayName?tr('تم تحميل الهوية المخصصة.','Custom identity loaded.'):tr('الإيجنت يستخدم هويته الأصلية.','The agent uses its original identity.');
    }catch(e){
      if(!current()||role.value!==agent)return;
      if(e?.message==='forbidden'||e?.message==='service_disabled'){
        fill(null);status.textContent=tr('تعديل الهوية غير متاح حاليًا.','Identity editing is currently unavailable.');
      }else if(e?.message==='workspace_busy'){
        status.textContent=tr('انتظر انتهاء المهمة أو جلسة التحكم الخاص ثم أعد المحاولة.','Try again after your current task or private session.');
      }else if(write){
        stale=true;
        status.textContent=(e?.message==='conflict'?tr('تغيّرت الهوية. ','The saved identity changed. '):tr('تعذر تأكيد الحفظ. ','Save unconfirmed. '))+
          tr('انسخ تعديلاتك ثم تراجع عنها وأعد تحميل الهوية.','Copy your edits, discard changes and reload the identity.');
      }else status.textContent=tr('تعذر التحقق من الهوية. حاول لاحقًا.','Could not verify the identity. Try again later.');
    }finally{busy=false;sync()}
  }
  editor.append(fields,buttons);
  panel.append(el('strong',tr('هوية الإيجنت','Agent identity')),
    el('small',tr('اختر اسمًا ووصفًا مختصرًا للإيجنت في جلساته الجديدة عبر مشاريعك. يظل تخصصه وصلاحياته واسم المنصة كما هي.',
      'Choose a nickname and a short description for this agent’s new sessions across projects. Its specialty, permissions and platform name stay the same.')),
    picker,editor,status);
  root.append(panel);fill(null);
}
