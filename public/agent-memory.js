// One opt-in note per OpenClaw agent. Keep drafts in this panel only.
export function memory({root,request,tr,active,access}){
  if(!active()||access?.memory!==true)return;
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
  const editor=el('div'),wrap=el('label',tr('ملاحظة دائمة','Saved note')),input=el('textarea');
  const count=el('small'),status=el('p','','muted'),buttons=el('div','','suite-row');
  input.rows=4;input.dir='auto';input.maxLength=1000;input.autocomplete='off';input.spellcheck=false;
  status.setAttribute('role','status');
  const current=()=>active()&&panel.isConnected;
  let loaded=null,busy=false,stale=false;
  function button(parent,label,fn,cls=''){
    const b=el('button',label,cls);b.type='button';
    b.onclick=()=>{if(!b.disabled&&current())return fn()};
    parent.append(b);return b;
  }
  const load=button(picker,tr('تحميل الملاحظة','Load note'),()=>send(false));
  const save=button(buttons,tr('حفظ الملاحظة','Save note'),()=>send(true),'primary');
  const reset=button(buttons,tr('تراجع عن التغييرات','Discard changes'),()=>fill(stale?null:loaded));
  const clear=button(buttons,tr('مسح الملاحظة','Clear note'),()=>send(true,true));
  const bytes=text=>new TextEncoder().encode(text).byteLength;
  const changed=()=>!!loaded&&input.value!==loaded.note;
  function sync(){
    const size=bytes(input.value),dirty=changed();
    editor.hidden=!loaded;
    role.disabled=load.disabled=busy||dirty;
    count.textContent=tr('حجم النص ','Text size ')+size+tr(' من ١٠٠٠ بايت',' of 1,000 bytes');
    input.readOnly=busy||stale;
    save.disabled=busy||stale||!dirty||size>1000||!input.value.trim();
    reset.disabled=busy||!dirty&&!stale;
    clear.disabled=busy||stale||!loaded?.note;
    panel.setAttribute('aria-busy',String(busy));
  }
  function fill(data){
    loaded=data;stale=false;input.value=data?.note??'';status.textContent='';sync();
  }
  role.onchange=()=>fill(null);
  input.oninput=()=>{
    status.textContent=bytes(input.value)>1000?tr('اختصر الملاحظة قبل الحفظ.','Shorten the note before saving.'):
      changed()&&!input.value.trim()&&loaded.note?tr('استخدم «مسح الملاحظة» لتأكيد الحذف.','Use Clear note to confirm removal.'):'';
    sync();
  };
  async function send(write,deleting=false){
    if(busy||write&&(!loaded||stale||loaded.role!==role.value))return;
    if(deleting&&!confirm(tr('مسح ملاحظة هذا الإيجنت والتغييرات غير المحفوظة؟ تظل المحادثات والمهام القديمة محفوظة.',
      'Clear this agent’s saved note and unsaved edits? Earlier conversations and tasks will remain.')))return;
    const agent=role.value;
    const body=write?{action:'memory.set',role:agent,revision:loaded.revision,note:deleting?'':input.value}:
      {action:'memory.get',role:agent};
    busy=true;sync();
    status.textContent=write?tr('جارٍ الحفظ والتحقق…','Saving and verifying…'):
      tr('جارٍ فتح مساحة الإيجنت. قد يستغرق التشغيل دقيقة.','Opening this agent’s workspace. Startup can take a minute.');
    try{
      const data=await request('/api/agent-memory',body);
      if(!current()||role.value!==agent)return;
      if(data?.role!==agent||typeof data.revision!=='string'||!/^[a-f0-9]{64}$/.test(data.revision)||
        typeof data.note!=='string'||bytes(data.note)>1000||write&&data.note!==body.note)throw Error('unverified');
      fill(data);
      status.textContent=deleting?tr('تم مسح الملاحظة.','Saved note cleared.'):write?tr('تم حفظ الملاحظة.','Note saved.'):
        data.note?tr('تم تحميل الملاحظة.','Note loaded.'):tr('لم تحفظ ملاحظة لهذا الإيجنت بعد.','You have no saved note for this agent yet.');
    }catch(e){
      if(!current()||role.value!==agent)return;
      if(e?.message==='forbidden'||e?.message==='service_disabled'){
        fill(null);status.textContent=tr('تعديل الذاكرة غير متاح لهذا الحساب.','Memory editing is unavailable for this account.');
      }else if(e?.message==='workspace_busy'){
        status.textContent=tr('انتظر انتهاء المهمة أو جلسة التحكم الخاص ثم أعد المحاولة.','Try again after your current task or private session.');
      }else if(e?.message==='invalid'){
        status.textContent=tr('راجع حجم الملاحظة واحذف أي بيانات سرية أو رموز خاصة.','Check the size and remove secrets or special control characters.');
      }else if(write){
        stale=true;
        status.textContent=(e?.message==='conflict'?tr('اتغيّرت الملاحظة. ','The saved note changed. '):tr('تعذر تأكيد الحفظ. ','Save unconfirmed. '))+
          tr('انسخ أي تعديلات تحتاجها، ثم تراجع عن التغييرات وحمّل الملاحظة من جديد.','Copy any edits you need, discard changes, then reload the note.');
      }else status.textContent=tr('تعذر التحقق من الملاحظة. حاول لاحقًا.','Could not verify the note. Try again later.');
    }finally{busy=false;sync()}
  }
  wrap.append(input);editor.append(wrap,count,buttons);
  panel.append(el('strong',tr('ذاكرة الإيجنت','Agent memory')),
    el('small',tr('قد يستخدم الإيجنت الملاحظة في جلساته الجديدة عبر كل مشاريعك. احتفظ بتفاصيل كل مشروع في ملاحظاته الخاصة. لا تضف كلمات سر أو مفاتيح وصول.',
      'This agent may use the note in new sessions across all your projects. Keep project details in project notes. Leave out passwords and access keys.')),
    picker,editor,status);
  root.append(panel);fill(null);
}
