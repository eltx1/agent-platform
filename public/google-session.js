// Short-lived browser access. No access token in Lord requests, DOM, storage,
// a URL, or a draft. Separate explicit consent for each Google API.
const base='https://www.googleapis.com/';
const drive=base+'drive/v3/files',mail='https://gmail.googleapis.com/gmail/v1/users/me/messages';
const scopes={drive:'drive.readonly',docs:'drive.readonly',sheets:'drive.readonly',gmail:'gmail.readonly',
  calendar:'calendar.events.readonly',analytics:'analytics.readonly',admanager:'admanager.readonly'};
const docs='application/vnd.google-apps.document',sheets='application/vnd.google-apps.spreadsheet';
const types={[docs]:'text/plain',[sheets]:'text/csv','application/vnd.google-apps.presentation':'text/plain',
  'text/plain':'','text/csv':'','text/markdown':'','application/json':''};
const params=o=>new URLSearchParams(o).toString();
const fail=kind=>{throw Error(kind)};
const text=x=>typeof x==='string'?x.slice(0,500):'';
const oauth=()=>globalThis.google?.accounts?.oauth2;
const identityScopes=new Set(['openid','email','profile',base+'auth/userinfo.email',base+'auth/userinfo.profile']);
// Reject a second service or a write grant even if the expected read grant is present.
export function googleGrantStatus(raw,expected){
  const list=typeof raw==='string'&&raw.length<=4096?raw.trim().split(/\s+/).filter(Boolean):[];
  if(list.some(item=>item!==expected&&!identityScopes.has(item)))return 'unexpected';
  return list.includes(expected)?'ok':'missing';
}
// Sign-in alone can succeed when every optional read permission was declined.
// Project a single non-content field, validate it and discard it immediately.
export async function verifyGoogleRead(id,get){
  if(id==='gmail'){
    const profile=await get('https://gmail.googleapis.com/gmail/v1/users/me/profile?fields=messagesTotal');
    if(!Number.isSafeInteger(profile?.messagesTotal)||profile.messagesTotal<0)fail('invalid');
  }else if(['drive','docs','sheets'].includes(id)){
    const about=await get(base+'drive/v3/about?fields=kind');
    if(about?.kind!=='drive#about')fail('invalid');
  }else fail('provider');
}
// Only expose known error categories, never a provider message, ID or URL.
export async function googleReadFailure(response){
  const {status,body}=response;
  if(status!==403||!body){
    await body?.cancel();
    return status===401?'expired':status===403?'denied':status===429?'quota':'external';
  }
  const reader=body.getReader(), decoder=new TextDecoder();
  try{
    let raw='',size=0;
    for(;;){
      const {value,done}=await reader.read();
      if(done)break;
      if((size+=value.length)>16384)return 'denied';
      raw+=decoder.decode(value,{stream:true});
    }
    const error=JSON.parse(raw+decoder.decode())?.error;
    const reasons=[error?.details,error?.errors].flat().map(entry=>entry?.reason);
    if(reasons.includes('SERVICE_DISABLED')||reasons.includes('accessNotConfigured'))return 'disabled';
    if(reasons.includes('ACCESS_TOKEN_SCOPE_INSUFFICIENT')||reasons.includes('insufficientPermissions'))return 'scope';
    if(reasons.some(r=>['RATE_LIMIT_EXCEEDED','rateLimitExceeded','userRateLimitExceeded'].includes(r)))return 'quota';
  }catch{/* Invalid or truncated responses are unclassified. */}
  finally{await reader.cancel().catch(()=>{})}
  return 'denied';
}
let loading,firebaseClient;
function prepareFirebase(config){
  // Same project and registered OAuth handler as sign-in. A separate in-memory
  // Auth instance keeps provider consent independent of the Lord login flow.
  return firebaseClient??=Promise.all([
    import('https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js'),
    import('https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js')
  ]).then(([app,sdk])=>{
    const auth=sdk.initializeAuth(app.initializeApp(config,'lord-read'),{
      persistence:sdk.inMemoryPersistence,popupRedirectResolver:sdk.browserPopupRedirectResolver
    });
    return {auth,sdk};
  }).catch(error=>{firebaseClient=null;throw error});
}
async function firebaseGrant({auth,sdk},scope,prompt){
  const provider=new sdk.GoogleAuthProvider();
  provider.addScope(scope);
  provider.setCustomParameters({prompt,include_granted_scopes:'false'});
  auth.languageCode=document.documentElement.lang||'en';
  const result=await sdk.signInWithPopup(auth,provider);
  try{return sdk.GoogleAuthProvider.credentialFromResult(result)?.accessToken}
  finally{await sdk.signOut(auth)}
}

function prepare(){
  if(oauth()?.initTokenClient)return Promise.resolve();
  return loading??=new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    const stop=()=>{clearTimeout(timer);script.remove();loading=null;reject(Error('sdk'))};
    const timer=setTimeout(stop,16000);
    script.src='https://accounts.google.com/gsi/client';script.async=true;
    script.onload=()=>{if(!oauth()?.initTokenClient)return stop();clearTimeout(timer);resolve()};
    script.onerror=stop;
    document.head.append(script);
  });
}
export function sessionOption(d,id){
  return !!d.googleSessionClient&&Object.hasOwn(scopes,id)&&!/AgentPlatform(Android|IOS)\/|; wv\)/i.test(navigator.userAgent);
}
function content(part,depth=0){
  if(!part||depth>8||part.filename)return '';
  if(part.mimeType==='text/plain'&&typeof part.body?.data==='string'){
    const binary=atob(part.body.data.replaceAll('-','+').replaceAll('_','/'));
    return new TextDecoder().decode(Uint8Array.from(binary,c=>c.charCodeAt(0)));
  }
  return (part.parts||[]).map(p=>content(p,depth+1)).filter(Boolean).join('\n');
}
export async function googleRead(id,query,selected,get){
  if(selected&&!/^[\w-]{1,200}$/.test(selected))fail('id');
  if(id==='gmail'){
    if(selected){
      const r=await get(mail+'/'+selected+'?format=full');
      return {body:content(r.payload)||text(r.snippet)};
    }
    const list=await get(mail+'?'+params({q:query,maxResults:6}));
    const items=await Promise.all((list.messages??[]).slice(0,6).map(async m=>{
      if(!/^[\da-f]+$/i.test(m.id))fail('id');
      const r=await get(mail+'/'+m.id+'?format=metadata&metadataHeaders=Subject&metadataHeaders=From');
      const name=(r.payload?.headers||[]).filter(h=>/^(subject|from)$/i.test(h?.name)).map(h=>text(h.value)).join(' · ');
      return {id:m.id,name:name||'Gmail'};
    }));
    return {items};
  }
  if(['drive','docs','sheets'].includes(id)){
    const accept=id==='docs'?[docs]:id==='sheets'?[sheets]:Object.keys(types);
    if(selected){
      const file=drive+'/'+selected;
      const info=await get(file+'?fields=mimeType');
      if(!accept.includes(info.mimeType))fail('type');
      const mime=types[info.mimeType];
      return {body:await get(file+(mime?'/export?mimeType='+encodeURIComponent(mime):'?alt=media'),{plain:true})};
    }
    const term=query.replaceAll('\\','\\\\').replaceAll("'","\\'");
    const q='trashed=false and ('+accept.map(type=>"mimeType='"+type+"'").join(' or ')+')'+(term?" and name contains '"+term+"'":'');
    const list=await get(drive+'?'+params({q,pageSize:20,orderBy:'modifiedTime desc',fields:'files(id,name)'}));
    return {items:(list.files||[]).slice(0,20).map(f=>({name:text(f.name),id:f.id}))};
  }
  if(id==='calendar'){
    const now=Date.now();
    const list=await get(base+'calendar/v3/calendars/primary/events?'+params({timeMin:new Date(now).toISOString(),
      timeMax:new Date(now+604800000).toISOString(),singleEvents:true,orderBy:'startTime',maxResults:25,fields:'items(summary,start,end,status)'}));
    return {body:(list.items||[]).slice(0,25).map(e=>[text(e.start?.dateTime||e.start?.date),text(e.end?.dateTime||e.end?.date),text(e.summary),text(e.status)].join(' · ')).join('\n')};
  }
  if(id==='analytics'){
    if(!/^[1-9]\d{0,19}$/.test(query))fail('property');
    const list=await get('https://analyticsdata.googleapis.com/v1beta/properties/'+query+':runReport',{data:{
      dateRanges:[{startDate:'7daysAgo',endDate:'yesterday'}],dimensions:[{name:'date'}],
      metrics:['activeUsers','sessions','screenPageViews'].map(name=>({name})),limit:'7'}});
    return {body:list.rows?.length?'Date,Active users,Sessions,Views\n'+list.rows.slice(0,7).map(x=>[...x.dimensionValues,...x.metricValues].map(y=>text(y.value)).join(',')).join('\n'):''};
  }
  if(id==='admanager'){
    const list=await get('https://admanager.googleapis.com/v1/networks?pageSize=25');
    return {body:(list.networks||[]).slice(0,25).map(x=>[x.displayName,x.networkCode,x.currencyCode,x.timeZone].map(text).join(' · ')).join('\n')};
  }
  fail('provider');
}

export function googleSession({d,id,box,card,current,compose,field,button,add,t}){
  const scope=base+'auth/'+scopes[id];
  const firebase=d.googleSessionFirebase;
  let sdkClient;
  const info=add('small'),result=add('div','','suite-panel'),preview=add('div','','suite-panel');
  info.setAttribute('role','status');
  const active=()=>current()&&box.isConnected&&card.open&&!d.connectionSignal?.aborted;
  let bearer='',timer,epoch=0,controller,retryConsent=false;
  const grantLabel=t('ربط مؤقت مع Google','Temporary Google access');
  const clear=()=>{
    epoch++;clearTimeout(timer);controller?.abort();bearer='';
    retryConsent=false;grant.textContent=grantLabel;
    result.replaceChildren();preview.replaceChildren();tools.hidden=true;grant.hidden=false;cancel.hidden=true;
    info.textContent='';
    if(q)q.value='';
  };
  const missingPermission=()=>{
    clear();
    retryConsent=true;
    grant.textContent=t('مراجعة إذن القراءة مع Google','Review read permission with Google');
    info.textContent=t('إذن القراءة ناقص. يمكنك إعادة فتح شاشة Google ومراجعة خيار القراءة قبل المتابعة، أو إغلاق البطاقة.',
      'Read permission is missing. You can reopen Google to review the read checkbox before continuing, or close this card.');
  };
  const tools=add('div');
  const label=id==='analytics'?t('رقم موقع GA4','GA4 property ID'):id==='gmail'?t('بحث البريد','Search mail'):
    ['drive','docs','sheets'].includes(id)?t('اسم الملف','File name'):'';
  const q=label?field(tools,label,'','text',180):null;
  if(q){q.autocomplete='off';q.oninput=()=>{epoch++;controller?.abort();result.replaceChildren();preview.replaceChildren();info.textContent=''}}

  async function read(selected,verify=false){
    const version=++epoch;
    const fresh=()=>version===epoch&&active()&&bearer;
    if(!fresh())return;
    controller?.abort();controller=new AbortController();
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(18000)]);
    const get=async(url,{data,plain}={})=>{
      if(!fresh())fail('closed');
      const r=await fetch(url,{signal,credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',cache:'no-store',
        headers:{Authorization:'Bearer '+bearer,...(data?{'Content-Type':'application/json'}:{})},
        ...(data?{method:'POST',body:JSON.stringify(data)}:{})});
      if(!r.ok)fail(await googleReadFailure(r));
      let raw='',size=0;
      const decoder=new TextDecoder();
      const reader=r.body.getReader();
      for(;;){
        const {value,done}=await reader.read();
        if(done)break;
        if((size+=value.length)>2000000){await reader.cancel();fail('large')}
        raw+=decoder.decode(value,{stream:true});
      }
      raw+=decoder.decode();
      if(!fresh()||raw.includes(bearer))fail('invalid');
      return plain?raw:JSON.parse(raw);
    };
    preview.replaceChildren();if(!selected)result.replaceChildren();
    info.textContent=verify?t('جارٍ التحقق من إذن القراءة…','Checking read permission…'):t('جارٍ القراءة…','Reading…');
    try{
      if(verify){
        await verifyGoogleRead(id,get);
        if(!fresh())return;
        tools.hidden=false;cancel.hidden=true;
        info.textContent=t('تأكدنا من صلاحية القراءة. اختر ما تريد معاينته.','Read access verified. Choose what to preview.');
        return;
      }
      const data=await googleRead(id,q?.value.trim()||'',selected,get);
      if(!fresh())return;
      info.textContent='';
      if(data.items?.length){
        for(const item of data.items)result.append(button(item.name,()=>read(item.id)));
      }else if(data.body?.trim()){
        const value=data.body.slice(0,12000).toWellFormed();
        const block=add('pre',value,'work-preview');block.dir='auto';preview.append(block);
        if(value.length<data.body.length)preview.append(add('small',t('معاينة مقتطف فقط','Excerpt only')));
        const draft=field(preview,t('نص للمراجعة قبل نقله للمهمة · حتى ١٤٠٠ حرف','Review excerpt before drafting · up to 1,400 characters'),value.slice(0,1400).toWellFormed(),'area',1400);
        preview.append(button(t('نقل لمسودة بدون تشغيل','Use in unsent task'),()=>{
          if(fresh()&&draft.value.trim())return compose('research',draft.value);
        }));
      }else info.textContent=t('تم الاتصال ولا توجد نتائج.','Connected. No results.');
    }catch(e){
      if(!fresh())return;
      if(e.message==='scope')return missingPermission();
      if(verify||['expired','disabled'].includes(e.message))clear();
      info.textContent=e.message==='disabled'?t('واجهة الخدمة غير مفعّلة في مشروع Google. اطلب من مسؤول لورد تفعيلها.','Google reports the API is disabled in this project. Ask the Lord administrator to enable it.'):
        e.message==='quota'?t('وصلت إلى حد طلبات Google. حاول لاحقًا.','Google rate limit reached. Try again later.'):
        e.message==='denied'?t('رفضت Google القراءة. راجع الإذن وتفعيل واجهة الخدمة في المشروع.','Google denied access. Check consent and API activation in the project.'):
        e.message==='property'?t('اكتب رقم موقع GA4.','Enter the numeric property ID.'):
        e.message==='large'?t('حجم الرد أكبر من ٢ مليون بايت.','Response exceeds two million bytes.'):
        t('تعذّرت القراءة. راجع الإذن أو أعد الاتصال.','Cannot read. Check access or reconnect.');
    }
  }
  const cancel=button(t('إلغاء انتظار Google','Stop waiting for Google'),clear);
  cancel.hidden=true;
  const grant=button(grantLabel,()=>{
    if(!active()||bearer||grant.hidden)return;
    if(firebase?!sdkClient:!oauth()?.initTokenClient)return load();
    const prompt=retryConsent?'select_account consent':'select_account';
    clear();
    const version=epoch;
    const stop=()=>{
      if(version!==epoch||!active())return;
      clear();info.textContent=t('لم يكتمل الإذن. تحقق من حساب Google وإعدادات التطبيق.','Access was not granted. Check your Google account and application settings.');
    };
    grant.hidden=true;cancel.hidden=false;
    timer=setTimeout(()=>{
      if(version!==epoch||!active())return;
      clear();
      info.textContent=t('انتهى وقت انتظار Google. أغلق النافذة القديمة وأعد المحاولة.','Google approval timed out. Close the old popup and try again.');
    },300000);
    info.textContent=t('راجع الإذن في نافذة Google.','Review access in Google’s window.');
    const granted=(token,seconds)=>{
      if(version!==epoch||!active())return;
      if(typeof token!=='string'||!token||!Number.isFinite(seconds)||seconds<=10)return stop();
      clearTimeout(timer);
      bearer=token;
      timer=setTimeout(clear,Math.min(300000,(seconds-5)*1000));
      if(['drive','gmail','docs','sheets'].includes(id))return void read(null,true);
      tools.hidden=false;cancel.hidden=true;
      info.textContent=t('تم اختيار الحساب. جرّب القراءة للتحقق من الصلاحية.','Account selected. Read to verify access.');
    };
    try{
      if(firebase){
        // Firebase returns a provider token without a scope list. Google enforces
        // the grant on the selected service. Only a successful API read proves it.
        // Never tie the Studio button lock to an abandoned popup. The epoch
        // rejects late grants after a timeout, cancellation or card close.
        void firebaseGrant(sdkClient,scope,prompt).then(token=>granted(token,305),stop);
        return;
      }
      const client=oauth().initTokenClient({client_id:d.googleSessionClient,scope,include_granted_scopes:false,prompt,
        error_callback:stop,callback:r=>{
          if(version!==epoch||!active())return;
          if(r?.error||!r?.access_token)return stop();
          const status=googleGrantStatus(r.scope,scope);
          if(status==='missing')return missingPermission();
          if(status!=='ok')return stop();
          granted(r.access_token,Number(r.expires_in));
        }});
      client.requestAccessToken();
    }catch{stop()}
  },'primary');
  const load=async()=>{
    grant.disabled=true;
    info.textContent=t('تجهيز Google…','Loading Google…');
    try{
      if(firebase)sdkClient=await prepareFirebase(firebase);
      else await prepare();
      if(active()&&!bearer)info.textContent='';
    }
    catch{if(active())info.textContent=t('تعذر تحميل Google. افتح الربط في المتصفح.','Google could not load. Open connections in a browser.')}
    finally{grant.disabled=false}
  };
  tools.append(button(t('قراءة ومعاينة','Read and preview'),()=>read()),button(t('إنهاء الجلسة','End access'),clear));
  tools.hidden=true;
  const mailbox=id==='gmail',files=['drive','docs','sheets'].includes(id);
  if(mailbox||files){
    box.append(add('small',mailbox?
      t('الإذن يتيح قراءة بريد Gmail، دون إرسال أو تعديل. نتحقق من الاتصال بطلب عدد الرسائل فقط ولا نحتفظ به.','Read access covers Gmail messages. No sending or editing. To check access we request only the message count and discard it.'):
      t('الإذن يتيح قراءة وتنزيل ملفات Drive دون تعديلها. نتحقق من الاتصال بطلب نوع المورد فقط، دون أسماء الملفات.','Access covers reading and downloading Drive files, without editing. We check only the resource type, without retrieving file names.')));
    box.append(add('small',t('يمكنك التراجع في أي وقت. إنهاء الجلسة هنا لا يسحب موافقة Google من حسابك.','You can cancel at any time. Ending this session does not revoke consent in your Google account.')));
    const manage=add('a',t('مراجعة التطبيقات المرتبطة بحساب Google','Review connected apps at Google'));
    manage.href='https://myaccount.google.com/connections';manage.target='_blank';manage.rel='noopener noreferrer';box.append(manage);
  }
  box.append(add('small',t('قراءة لمدة ٥ دقائق أو حتى إغلاق البطاقة. رمز الوصول يظل في المتصفح. تُراجع النص قبل نقله للمهمة. الربط الدائم يحتاج إعداد المسؤول.',
    'Read for up to 5 minutes or until this card closes. The token stays in your browser. Review text before drafting. Persistent linking requires operator setup.')),grant,cancel,info,tools,result,preview);
  if(firebase)box.prepend(add('small',t('التفويض عبر Firebase الخاص بلورد. تختار حساب Google وتراجع إذن القراءة. يظل حساب لورد الحالي كما هو.',
    'Use Lord’s Firebase sign-in to choose a Google account and review read access. Your current Lord account stays signed in.')));
  card.addEventListener('toggle',()=>{if(!card.open)clear();else void load()});
  d.connectionSignal?.addEventListener('abort',clear,{once:true});
}
