import {googleSession,sessionOption} from './google-session.js';
import {pairing} from './agent-pairing.js';

// Only server-projected metadata is displayed. Opening this section never
// contacts a provider, reveals a token or claims a remote grant was revoked.
export function connectionAccess(box,state,add,t){
  if(!state?.linked&&!state?.disconnected)return;
  const note=value=>box.append(add('small',value));
  if(state.linked){
    if(state.scopes?.length){
      const scopes=state.scopes.map(s=>s.replace('https://www.googleapis.com/auth/',''));
      note(t('صلاحيات الربط المطلوبة','Requested scopes')+' · '+scopes.join(' · '));
    }else if(state.permission==='installation'){
      note(t('صلاحيات المستودعات يحددها تثبيت تطبيق GitHub.','Repository permissions depend on your GitHub App installation.'));
    }else if(state.permission==='provider-token'){
      note(t('الخدمة بتحدد صلاحيات الرمز. لورد بيستخدمه للقراءة هنا.','The provider controls token permissions. Lord uses it for reads here.'));
    }
    if(state.connected)note(t('تاريخ الربط','Linked')+' · '+new Date(state.connected).toLocaleString());
    if(!state.accessed)note(t('لسه مفيش وصول ناجح مسجل.','No successful access recorded yet.'));
  }
  if(state.accessed)note(t('آخر وصول ناجح مسجل','Last successful access')+' · '+new Date(state.accessed).toLocaleString());
  if(!state.linked&&state.disconnected)note(t('اتشال الربط من لورد','Disconnected from Lord')+' · '+new Date(state.disconnected).toLocaleString());
  note(t('لإلغاء الصلاحية عند الخدمة نفسها، راجع التطبيقات أو الرموز في إعدادات حسابك هناك.',
    'To revoke provider access, check apps or tokens in the provider’s account settings.'));
}

const catalog=[
  [['gmail','Gmail'],['drive','Google Drive'],['github','GitHub']],
  [['sheets','Google Sheets'],['docs','Google Docs'],['calendar','Google Calendar'],['onedrive','OneDrive']],
  [['telegram','Telegram'],['slack','Slack'],['discord','Discord'],['notion','Notion']],
  [['wordpress','WordPress'],['shopify','Shopify'],['woocommerce','WooCommerce']],
  [['analytics','Google Analytics'],['googleads','Google Ads'],['metaads','Meta Ads'],['admanager','Ad Manager']]
];

export function connectionDirectory({root,d,field,button,add,row,request,open,current,t,compose,api,runButton}){
  const rights=d.engine?.access||{},cards=new Map(),groups=[];
  const title=[t('البريد والملفات والكود','Mail, files and code'),t('المستندات والمواعيد','Documents and schedule'),
    t('التواصل والمعرفة','Messaging and knowledge'),t('النشر والمتاجر','Publishing and commerce'),t('التحليلات والإعلانات','Analytics and advertising')];
  const purpose={
    calendar:t('مواعيد الأسبوع القادم من التقويم الأساسي.','Upcoming seven days from your primary calendar.'),
    onedrive:t('أسماء وأحجام ما يصل إلى ٢٥ عنصرًا في المجلد الرئيسي.','Names and sizes of up to 25 items in your root folder.'),
    discord:t('أسماء خوادمك وأعداد الأعضاء التقريبية فقط.','Your server names and approximate member counts only.'),
    notion:t('عناوين الصفحات المشتركة مع التكامل وتاريخ تعديلها.','Page titles and edit dates shared with the integration.'),
    wordpress:t('عناوين المقالات المنشورة وتواريخها على موقع مرتبط بـ WordPress.com.','Published post titles and dates for a WordPress.com-connected site.'),
    shopify:t('عناوين المنتجات وحالتها والمورّد. استخدم read_products فقط.','Product titles, status and vendor. Use read_products only.'),
    woocommerce:t('المنتجات والأسعار وحالة المخزون لمتجر معتمد على الخادم.','Products, prices and stock in an operator-approved store.'),
    analytics:t('المستخدمون النشطون والجلسات والمشاهدات لآخر ٧ أيام مكتملة.','GA4 active users, sessions and views over seven complete days.'),
    googleads:t('أداء الحملات في ٧ أيام. التكلفة بأجزاء المليون من العملة. تفويض Google يسمح أيضًا بالتعديل. لورد يقرأ التقرير فقط.','Seven days of campaign performance. Costs in millionths of the currency. Google permits edits too. Lord only reads the report.'),
    metaads:t('أداء الحملات والإنفاق في ٧ أيام. استخدم ads_read فقط.','Seven days of campaign performance and spend. Use ads_read only.'),
    admanager:t('أسماء الشبكات والأكواد والعملات. صلاحية قراءة قائمة الشبكات فقط.','Network names, codes and currencies. Read-only access. Lord lists networks only.')
  };
  const section=add('section','','connection-directory'),heading=add('h3',t('ربط التطبيقات','App connections'));
  const search=field(section,t('ابحث عن تطبيق','Find an app'),'','search',70);
  search.placeholder='Gmail, Sheets, Shopify…';search.autocomplete='off';
  section.prepend(heading);
  // A linked Drive account supplies three app views. Count one grant.
  // Channel pairing and temporary browser grants are separate, transient flows.
  const provider=id=>id==='docs'||id==='sheets'?'drive':id;
  const account=id=>d.accounts?.[provider(id)]??d.applications?.[provider(id)];
  const access=field(section,t('التفويضات عند آخر تحديث','Access at last refresh'),'all',[
    ['all',t('كل التطبيقات','All apps')],['linked',t('تفويضات محفوظة','Saved connections')],
    ['unused',t('بدون وصول ناجح مسجل','No successful access recorded')],
    ['disconnected',t('مفصولة من لورد','Disconnected from Lord')] ]);
  access.dataset.connectionFilter='';
  section.append(button(t('تحديث حالة الربط','Refresh saved connections'),()=>current()&&open('links')));
  const count=add('small');count.setAttribute('role','status');section.append(count);root.append(section);
  function register(id,card){
    cards.set(id,card);card.dataset.connection=id;
    card.addEventListener('toggle',()=>{
      if(card.open)for(const other of cards.values())if(card!==other)other.open=false;
      if(!card.open){
        for(const input of card.querySelectorAll('input[type=password],input[data-link-code]'))input.value='';
        for(const input of card.querySelectorAll('input[data-grant-consent]'))input.checked=false;
      }
    });
  }
  function application(id,name){
    const state=d.applications?.[id],card=add('details','','work-source'),box=add('div','','suite-panel');
    if(['telegram','slack'].includes(id)){
      const holder=add('div');
      pairing({root:holder,tr:t,request,active:current,compose,access:rights,engine:d.engine,channelOnly:id});
      const item=holder.querySelector('details');
      register(id,item);
      return;
    }
    register(id,card);
    const enabled=rights.connections===true;
    const temporary=enabled&&!state?.linked&&!state?.configured&&sessionOption(d,id);
    const status=state?.linked?t('تفويض محفوظ','Saved access'):!enabled?t('خارج الباقة','Plan restricted'):
      state?.configured?t('ربط الحساب','Connect'):temporary?t('قراءة مؤقتة','Temporary read'):t('يحتاج إعداد','Setup required');
    card.append(add('summary',name+' · '+status),box);
    box.append(add('small',purpose[id]));
    connectionAccess(box,state,add,t);
    const notice=add('small');notice.setAttribute('role','status');
    const call=data=>api({...data,provider:id});
    function control(label,fn,style=''){
      return button(label,async()=>{
        if(!current())return;
        notice.textContent=t('لحظة…','Working…');
        try{await fn();notice.textContent=''}
        catch(error){
          if(!current())return;
          notice.textContent=error.message==='reconnect'?t('افصل الحساب وأعد ربطه.','Disconnect and reconnect this account.'):
            error.message==='invalid'?t('راجع الحقول والصلاحيات.','Check the fields and permissions.'):
            t('تعذّر إتمام الطلب. راجع صلاحيات الحساب وإعدادات الخدمة.','Could not complete the request. Check access and provider setup.');
        }
      },style);
    }
    if(state?.linked)box.append(control(t('فصل الحساب محليًا','Disconnect locally'),async()=>{
      await call({action:'disconnect'});await open('links');
    }));
    if(temporary){
      googleSession({d,id,box,card,current,compose,field,button,add,t});
      return;
    }
    if(!state?.configured||!enabled){
      box.append(add('small',!enabled?t('القراءة غير متاحة لباقة الحساب.','Reading is disabled on this plan.'):
        t('يلزم إعداد الخدمة على الخادم أولًا.','This service needs operator setup first.')),notice);return;
    }
    const resource=()=>{
      const labels={wordpress:'example.com',shopify:'store.myshopify.com',woocommerce:'shop.example.com',
        metaads:t('رقم الحساب بدون act_','Account ID without act_'),analytics:t('رقم موقع GA4','GA4 property ID'),
        googleads:t('رقم حساب العميل بدون شرطات','Customer ID without dashes')};
      if(!labels[id])return;
      const f=field(box,labels[id],'','text',180);f.dir='ltr';f.autocomplete='off';f.spellcheck=false;
      return f;
    };
    if(!state.linked&&state.token){
      const site=resource(),woo=id==='woocommerce';
      const secret=label=>{
        const f=field(box,label,'','password',4096);
        f.dir='ltr';f.autocomplete='new-password';f.spellcheck=false;f.autocapitalize='none';
        return f;
      };
      const key=woo?secret('Consumer key'):null;
      const access=secret(woo?'Consumer secret':t('رمز وصول للقراءة فقط','Read-only access token'));
      const consent=add('input');consent.type='checkbox';consent.dataset.grantConsent='';
      const check=add('label','','work-choice');
      check.append(consent,add('span',t('أوافق على اختبار القراءة وحفظ الرمز مشفّرًا في حسابي.','Test read access and save the encrypted token in my account.')));
      box.append(add('small',t('استخدم رمزًا مقيّدًا فقط. لا تكتب كلمة مرور أو رمزًا في المحادثة. افصل الحساب هنا واسحب الرمز من الخدمة لإلغائه.','Use a scoped token only. Never enter passwords or tokens in chat. Disconnect here and revoke at the provider to cancel access.')),check,
        control(t('اختبار وحفظ الربط','Test and save connection'),async()=>{
          const data={action:'authorize',access:access.value.trim(),key:key?.value.trim(),resource:site?.value.trim().toLowerCase(),consent:consent.checked};
          if(!data.consent||!data.access||site&&!data.resource||key&&!data.key)throw Error('invalid');
          access.value='';if(key)key.value='';consent.checked=false;
          await call(data);if(current())await open('links');
        },'primary'));
    }else if(!state.linked){
      const panel=add('div','','suite-panel');
      box.append(control(t('بدء الربط','Start linking'),async()=>{
        const result=await call({action:'connect'});
        const link=add('a',t('افتح صفحة التفويض','Open authorization page'));
        link.href=result.url;link.target='_blank';link.rel='noopener noreferrer';
        panel.replaceChildren(link,add('small',t('بعد الموافقة ارجع هنا بالكود. صلاحيته ١٠ دقائق من بدء الربط.','Return with the code after authorization. Expires 10 minutes after starting.')));
        const code=field(panel,t('كود الربط','Link code'),'','text',12);code.autocomplete='off';code.dataset.linkCode='';
        panel.append(control(t('تأكيد الربط','Confirm link'),async()=>{
          await call({action:'confirm',receipt:code.value.trim()});if(current())await open('links');
        }));
      }),panel);
    }else{
      const param=state.token?null:resource(),manager=id==='googleads'?field(box,t('رقم الحساب الإداري إن لزم','Manager ID if required'),'','text',10):null;
      const query=id==='notion'?field(box,t('ابحث بالعنوان','Find by title'),'','text',100):null;
      const output=add('div','','suite-panel');let revision=0;
      const clear=()=>{revision++;output.replaceChildren()};
      for(const f of [param,manager,query])if(f)f.oninput=clear;
      card.addEventListener('toggle',()=>{if(!card.open)clear()});
      box.append(control(t('قراءة ومعاينة','Read and preview'),async()=>{
        const stamp=++revision;output.replaceChildren();
        const r=await call({action:'snapshot',resource:param?.value.trim(),manager:manager?.value.trim(),query:query?.value.trim()});
        if(stamp!==revision||!current()||!card.open)return;
        if(r.empty){output.append(add('small',t('نجح الاتصال، مفيش نتائج.','Connected. No results.')));return}
        const preview=add('pre',r.content,'work-preview');preview.dir='auto';
        output.append(add('strong',r.name),preview);
        if(r.partial)output.append(add('small',t('المعروض عينة محدودة.','Limited sample.')));
        if(!d.engine?.work)return;
        output.append(add('small',t('بعد التشغيل، هيتحفظ النص المعروض مع المهمة حتى بعد فصل الحساب.','Running saves this copy with the task, including after disconnect.')));
        const title=field(output,t('المطلوب','Instructions'),t('حلل البيانات المعروضة وحدد أهم نقاط المتابعة.','Analyze the displayed data and prioritize follow-ups.'),'area');
        runButton(output,()=>({ticket:r.ticket,role:'platform',title:title.value}),t('إرفاق وتشغيل','Attach and run'),
          ()=>output.replaceChildren(add('small',t('أعد القراءة لتحديث المعاينة.','Read again to refresh this preview.'))));
      }),output);
    }
    box.append(notice);
  }
  function finish(){
    for(const [i,items] of catalog.entries()){
      const group=add('section','','connection-group');
      group.append(add('h4',title[i]));
      for(const [id,name] of items){
        if(!cards.has(id))application(id,name);
        const card=cards.get(id);card.dataset.label=(name+' '+title[i]+' '+id).toLowerCase();group.append(card);
      }
      section.append(group);groups.push(group);
    }
    function filter(){
      const q=search.value.trim().toLowerCase();
      let found=0;
      const linked=new Set();
      for(const [id,card] of cards){
        const state=account(id);
        const match=access.value==='all'||access.value==='linked'&&state?.linked||
          access.value==='unused'&&state?.linked&&!state.accessed||
          access.value==='disconnected'&&!state?.linked&&state?.disconnected;
        card.hidden=!match||!card.dataset.label.includes(q);
        if(card.hidden)card.open=false;
        else{
          found++;
          if(state?.linked)linked.add(provider(id));
        }
      }
      for(const group of groups)group.hidden=![...group.querySelectorAll('details')].some(el=>!el.hidden);
      count.textContent=found?t('عدد التطبيقات المعروضة ','Apps shown ')+found+
        t(' · تفويضات محفوظة ',' · Saved connections ')+linked.size:t('مفيش تطبيق مطابق.','No matching app.');
    }
    search.oninput=access.onchange=filter;filter();
  }
  return {register,finish};
}
