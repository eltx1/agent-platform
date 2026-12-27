// All dynamic text uses textContent. Telegram and Slack import only an
// explicitly addressed, temporary draft. No implicit startup or dispatch.
const el=(tag,text='',className='')=>{
  const n=document.createElement(tag);n.textContent=text;if(className)n.className=className;return n;
};
const button=(label,handler)=>{
  const b=el('button',label);b.type='button';
  b.onclick=async()=>{if(b.disabled)return;b.disabled=true;try{await handler()}finally{b.disabled=false}};
  return b;
};
const labels={telegram:'Telegram',slack:'Slack'};
export function pairing({root,tr:t,request,active,compose,access,engine,channelOnly}){
  const here=()=>active()&&(channelOnly?channelCard?.isConnected:root.isConnected);
  let channelCard;
  const area=el('div','','engine-panel'),status=el('p','','muted');
  status.setAttribute('role','status');
  root.append(el('small',t('اختار قناة لاستيراد مسودة خاصة أو افحص طلبات الاقتران في مساحتك. لا تكتب مفاتيح الخدمة أو كلمات المرور هنا.','Choose a service to import a private draft or review pairing requests in your workspace. Never enter credentials here.')));
  for(const channel of ['telegram','slack']){
    if(channelOnly&&channel!==channelOnly)continue;
    const part=el('details','','work-source'),body=el('div','','engine-panel'),hint=el('p','','muted');
    hint.setAttribute('role','status');
    if(channelOnly)channelCard=part;
    const name=labels[channel];
    const refresh=button(t('فحص الربط','Check connection'),()=>run('status'));
    part.append(el('summary',name+' · '+t('رسائل خاصة','Direct messages')),refresh,hint,body);
    root.append(part);
    let busy=false,expiry;
    const draw=data=>{
      clearTimeout(expiry);
      body.replaceChildren();
      const rev=data.revision;
      const cmd=(label,action)=>button(label,()=>run(action,rev));
      if(data.until){
        const left=data.until-Date.now();
        expiry=setTimeout(()=>{
          if(!here())return;
          hint.textContent=t('حدّث حالة الاتصال.','Refresh this connection.');
          body.replaceChildren();
        },Math.max(0,left));
        body.append(el('small',t('ينتهي في ','Expires at ')+new Date(data.until).toLocaleTimeString()));
      }
      if(data.state==='setup'){
        hint.textContent=t('مطلوب إعداد البوت واستقبال الرسائل على الخادم.','An operator must set up the bot and callback first.');return;
      }
      if(data.state==='blocked'){
        hint.textContent=t('الربط غير متاح لهذه الباقة حاليًا.','Channel access is unavailable for this plan.');return;
      }
      if(data.state==='idle'){
        hint.textContent=t('غير متصل. تحتاج حسابًا خاصًا بك على الخدمة.','Not connected. Use your own account on this service.');
        body.append(button(t('إنشاء رمز ربط لمدة ٥ دقائق','Create a 5-minute link code'),()=>run('invite')));return;
      }
      if(data.state==='invited'){
        hint.textContent=t('أرسل السطر التالي في رسالة مباشرة للبوت من حسابك أنت، ثم افحص الربط. لا تشارك الرمز مع أي شخص.','Send the line below to the bot from your own account, then check again. Keep this code private.');
        const line=el('code','lord connect '+data.code);line.dir='ltr';
        const link=el('a',t('فتح ','Open ')+name);link.href=data.url;link.rel='noreferrer noopener';link.target='_blank';
        body.append(line,link);
      }else if(data.state==='other'){
        hint.textContent=t('هناك جلسة ربط أخرى لهذا الحساب. يمكنك إنهاؤها.','Your account has a link open in another session. You can end it here.');
      }else if(data.state==='pending'){
        hint.textContent=t('راجع آخر ٤ رموز من معرّف المرسل. ','Check the last 4 characters of your sender ID. ')+data.hint;
        body.append(el('small',t('الموافقة تسمح بعرض آخر أمر موجه إلى لورد لمدة ١٥ دقيقة في هذه الجلسة. لا يتم إرسال ردود أو تشغيل مهام تلقائيًا.','Approval lets this session see the latest addressed draft for 15 minutes. No automatic replies or task runs.')),
          cmd(t('تأكيد أن الحساب يخصني','Confirm this is my account'),'accept'));
      }else if(data.state==='active'){
        hint.textContent=t('متصل للاستيراد من المرسل المنتهي بـ ','Accepting drafts from sender ending in ')+data.hint;
        const line=el('code','lord task '+t('نص المهمة','your instructions'));line.dir='ltr';
        body.append(el('small',t('أرسل أمرًا واحدًا في رسالة خاصة ثم افحص الربط. تُحفظ آخر مسودة في الذاكرة مؤقتًا. راجع النص قبل التنفيذ.','Send a direct command and check again. Only the latest draft is kept temporarily in memory. Review the text before running.')),line);
        if(data.message){
          const content=el('p',data.message);content.dir='auto';body.append(content);
          if(compose)body.append(button(t('مراجعة كمسودة مهمة','Review in task editor'),()=>{
            if(here()&&Date.now()<data.until)return compose('research',data.message);
          }));
          body.append(cmd(t('مسح المسودة المؤقتة','Clear temporary draft'),'clear'));
        }
      }
      body.append(cmd(t('قطع الربط ومسح المسودة','Disconnect and clear draft'),'disconnect'));
    };
    async function run(action,revision){
      if(!here()||busy)return;
      busy=true;
      try{
        hint.textContent=t('جاري التحقق…','Checking…');
        const data=await request('/api/private-dm',{channel,action,...(revision?{revision}:{})});
        if(here())draw(data);
      }catch{
        if(here()){
          body.replaceChildren();
          hint.textContent=t('تعذّر التأكد. افحص حالة الربط مجددًا.','Could not verify. Check the connection again.');
        }
      }finally{busy=false}
    }
  }
  if(channelOnly||engine?.enabled===false)return;
  if(access?.pairing===false)root.append(el('small',t('تقدر تفصل جهاز أو ترفض طلب حتى بعد تغيير الباقة.','After a plan change, you can still disconnect a device or decline a request.')));
  const choices={
    start:t('بدء القناة','Start channel'),stop:t('إيقاف القناة','Stop channel'),
    acceptDM:t('السماح برسائل هذا المرسل','Allow this sender’s DMs'),dismissDM:t('رفض الطلب','Dismiss request'),
    acceptDevice:t('اقتران الجهاز فقط','Pair node identity only'),rejectDevice:t('رفض الاقتران','Reject pairing'),
    allowStatus:t('السماح بحالة الجهاز فقط','Allow device status only'),rejectStatus:t('رفض الصلاحيات','Reject permissions'),
    revoke:t('سحب اقتران الجهاز','Revoke node pairing')
  };
  const states={
    missing:t('لم يتم الإعداد','Setup required'),stopped:t('متوقفة','Stopped'),running:t('قيد التشغيل','Running'),
    disabled:t('معطلة','Disabled'),unavailable:t('تعذّر التحقق','Unknown'),waiting:t('بانتظار موافقتك','Awaiting review'),
    status:t('حالة الجهاز فقط','Device status only'),restricted:t('صلاحيات إضافية محظورة','Extra permissions blocked'),
    connected:t('متصل','Connected'),offline:t('غير متصل','Offline'),unknown:t('حالة الاتصال غير مؤكدة','Connection unconfirmed')
  };
  const title={
    device:t('هوية جهاز جديدة','New node identity'),surface:t('صلاحيات الجهاز','Node permissions'),
    paired:t('جهاز مقترن','Paired node'),dm:t('مرسل خاص','DM sender')
  };
  const inspect=button(t('فحص القنوات والأجهزة','Check channels and devices'),()=>run());
  root.append(el('h3',t('اقتران مساحة الإيجنت','Agent workspace pairing')),
    el('small',t('تظهر الطلبات بعد تجهيز القناة أو اتصال الجهاز ببوابة مساحتك الخاصة عبر مسار موثوق. راجع بصمة الجهاز أو آخر أرقام المرسل قبل الموافقة.','Requests appear after provisioning or when a device reaches your private gateway over a trusted path. Verify the node ID suffix or sender suffix before approving.')),
    inspect,status,area);
  let busy=false;
  async function run(intent){
    if(!here()||busy)return;
    busy=true;inspect.disabled=true;area.replaceChildren();
    status.textContent=t('جارٍ فحص مساحة الإيجنت…','Checking the workspace…');
    try{
      const data=await request('/api/agent-pairing',intent||{action:'pairing.list'});
      if(!here())return;
      if(intent){
        status.textContent=data.confirmed?t('أكدت البوابة القرار. أعد الفحص لمراجعة الحالة.','Gateway confirmed. Refresh to review the result.'):states.unavailable;
        return;
      }
      status.textContent=data.unavailable.length?t('تعذّر فحص بعض الخدمات. لا تفترض عدم وجود طلبات.','Some checks were unavailable. Other requests may exist.'):
        t('آخر فحص. راجع كل قرار خلال دقيقتين.','Snapshot ready. Review one decision within two minutes.');
      for(const item of data.rows){
        const label=[labels[item.channel],title[item.kind],item.hint!=='-'?'…'+item.hint:''].filter(Boolean).join(' · ');
        const box=el('div','','work-source');
        box.append(el('strong',label),el('small',states[item.state]));
        for(const decision of item.actions){
          const details=decision==='acceptDM'?t('سيتمكن المرسل من مراسلة الإيجنت مباشرة وقد يستهلك من رصيدك. الموافقة مستمرة حتى يسحبها مسؤول القناة. إيقاف القناة مؤقتًا لن يلغيها.','This sender can message your agent directly and may use your balance. Access lasts until a channel administrator revokes it. Stopping the channel will not revoke access.'):
            decision==='acceptDevice'?t('يسمح بالاتصال كجهاز فقط. صلاحيات التحكم تحتاج مراجعة منفصلة. قارن آخر عشرة رموز من معرّف جهازك أولاً.','Grants a node connection only. Device commands require separate review. Match the last ten characters of your device ID first.'):
            decision==='allowStatus'?t('يسمح بإتاحة أمر قراءة حالة الجهاز فقط.','Allows only the device.status capability.'):
            decision==='revoke'?t('ينقطع اتصال الجهاز وتُسحب صلاحية الاقتران فورًا.','This disconnects and unpairs the node.'):
            decision==='stop'?t('إيقاف التشغيل الحالي لا يلغي موافقات المرسلين السابقة.','Stopping this runtime does not remove existing sender grants.'):
            decision==='start'?t('ستبدأ القناة باستقبال الرسائل في المساحة.','The channel may begin receiving messages in this workspace.'):
            t('يخص هذا القرار الهوية المعروضة فقط.','This action applies to the shown identity only.');
          box.append(button(choices[decision],()=>{
            if(here()&&confirm(label+'\n'+choices[decision]+'?\n'+details))return run({action:'pairing.decide',ticket:data.ticket,ref:item.ref,decision});
          }));
        }
        area.append(box);
      }
      if(!data.unavailable.length&&!data.rows.some(x=>x.kind!=='channel'))
        area.append(el('small',t('لا توجد طلبات أو أجهزة قابلة للإدارة.','No requests or manageable nodes.')));
    }catch(e){
      if(here())status.textContent=e.message==='workspace_busy'?t('مساحتك مشغولة. حاول لاحقًا.','Workspace busy. Try later.'):
        t('تعذّر تأكيد الحالة. أعد الفحص قبل أي إجراء جديد.','State unconfirmed. Refresh before making another decision.');
    }finally{busy=false;inspect.disabled=false}
  }
}
