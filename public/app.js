import {center} from './center.js';
const $ = id => document.getElementById(id);
let language = localStorage.getItem('language') || (navigator.language.startsWith('ar') ? 'ar' : 'en');
let mode = 'agent', tool = '', register = false, state = {user:null,work:[]}, noticeTimer;
const labels = {
ar:{spaceLabel:'مساحة العمل الخاصة',heading:'عايز تنجز إيه؟',subtitle:'ابدأ بمهمة، أو ارجع لشغلك من حيث توقفت.',leftLabel:'القائمة الأصلية',rightLabel:'القائمة الجديدة',visibility:'خاص بحسابك',historyHeading:'أعمالك الأخيرة',compareTool:'⇄  مقارنة قائمتين',freeTool:'✎  مسودة جديدة',feedTitle:'المجتمع',postLabel:'منشور عام',publish:'نشر',handleLabel:'اسم المستخدم · 3–32 حرفًا إنجليزيًا أو رقمًا أو _',passLabel:'كلمة المرور · 10 أحرف على الأقل',inviteLabel:'رمز الدعوة، إن وُجد',signIn:'دخول',signUp:'إنشاء حساب',signOut:'خروج',existing:'لدي حساب',newAccount:'إنشاء حساب جديد',empty:'هتلاقي هنا المسودات والنتائج اللي حفظتها.',noPosts:'لسه مفيش منشورات. اكتب أول منشور في المجتمع.',agent:'احفظ فكرة المهمة',chat:'اكتب رسالتك',draft:'حفظ مسودة',run:'تشغيل المقارنة',compare:'مقارنة قائمتين',lines:'اكتب عنصرًا واحدًا في كل سطر.',offline:'اتصال الموديل قيد الإعداد. تقدر تحفظ مسودة.',newer:'مضاف',removed:'محذوف',common:'مشترك',saved:'اتحفظ في مساحة عملك.',posted:'تم نشر المنشور.',auth:'سجّل الدخول لحفظ شغلك.',emptyValue:'لا يوجد',titleCompare:'عنوان المقارنة',done:'نتيجة',draftTag:'مسودة',postedAs:'اكتب منشورًا عامًا…',confirmOut:'تسجيل الخروج من الحساب؟',network:'تعذّر الاتصال. جرّب تاني.',invalid:'راجع البيانات المطلوبة.',credentials:'اسم المستخدم أو كلمة المرور غير صحيح.',credentials_format:'راجع شروط الاسم وكلمة المرور.',too_many:'طلبات كتير. جرّب بعد قليل.',handle_used:'الاسم مستخدم بالفعل.',invite:'رمز الدعوة غير صحيح.',too_large:'النص أكبر من الحد.',login:'سجّل الدخول أولًا.'},
en:{spaceLabel:'Private workspace',heading:'What will you work on?',subtitle:'Start a task or pick up where you left off.',leftLabel:'Original list',rightLabel:'Updated list',visibility:'Private to you',historyHeading:'Recent work',compareTool:'⇄  Compare two lists',freeTool:'✎  New draft',feedTitle:'Community',postLabel:'Public post',publish:'Publish',handleLabel:'Username · 3–32 letters, numbers or underscores',passLabel:'Password · at least 10 characters',inviteLabel:'Invite code, if provided',signIn:'Sign in',signUp:'Create account',signOut:'Sign out',existing:'I have an account',newAccount:'Create an account',empty:'Your saved drafts and results appear here.',noPosts:'No posts yet. Start the conversation.',agent:'Describe your task',chat:'Write your message',draft:'Save draft',run:'Compare lists',compare:'List comparison',lines:'Enter one item per line.',offline:'Model connection pending. Drafts are available.',newer:'Added',removed:'Removed',common:'In both',saved:'Saved to your workspace.',posted:'Post published.',auth:'Sign in to save your work.',emptyValue:'None',titleCompare:'Name this comparison',done:'Result',draftTag:'Draft',postedAs:'Write a public post…',confirmOut:'Sign out of this account?',network:'Connection failed. Try again.',invalid:'Check the required fields.',credentials:'Incorrect username or password.',credentials_format:'Check the username and password requirements.',too_many:'Too many requests. Try again later.',handle_used:'That username is taken.',invite:'Invalid invitation code.',too_large:'Your text exceeds the limit.',login:'Sign in first.'}
};
Object.assign(labels.ar,{send:'إرسال',reply:'ردّ',inference_pending:'الطلب مسجّل بالفعل. حدّث الصفحة للاطّلاع على النتيجة.',daily_cap:'وصلت لحد المحادثات اليومي.',provider_failed:'تعذّر تأكيد النتيجة من المزود. لم نكرر الطلب تلقائيًا.'});
Object.assign(labels.en,{send:'Send',reply:'Reply',inference_pending:'Request already recorded. Refresh to check its result.',daily_cap:'Daily chat limit reached.',provider_failed:'The provider result could not be confirmed. The request was not repeated.'});
Object.assign(labels.ar,{photo_invalid:'أضف وصفًا للصورة أو اختر صورة أصغر.',photo_limit:'وصلت لحد تخزين الصور.',balance:'الرصيد التجريبي غير كافٍ.',monthly_cap:'استهلكت حصة المهام لهذا الشهر.',forbidden:'هذه الصفحة تتطلب صلاحية الإدارة.'});
Object.assign(labels.en,{photo_invalid:'Add a photo description or choose a smaller photo.',photo_limit:'Image storage limit reached.',balance:'Insufficient demo credits.',monthly_cap:'Monthly task limit reached.',forbidden:'Administrator access required.'});
let pendingChat,pendingCompare,currentThread=null,threadVersion=0;
const t=k=>labels[language][k]||labels[language].network;
function node(tag,value,cls){const e=document.createElement(tag);e.textContent=value;if(cls)e.className=cls;return e}
async function request(path,data){
 const options=data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{};
 const response=await fetch(path,options);
 const value=await response.json();
 if(!response.ok)throw Error(value.error||'network');
 return value;
}
function notify(msg){$('notice').textContent=msg;clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>$('notice').textContent='',4800)}
function report(error){notify(t(error.message))}
function displayAccount(){
 $('account').textContent=state.user?'@'+state.user.handle:t('signIn');
 $('account').title=state.user?t('signOut'):t('signIn');
}
function history(){
 const list=$('historyList');list.replaceChildren();
 if(!state.work.length){list.append(node('p',t('empty'),'empty'));return}
 for(const item of state.work){
  const entry=document.createElement('details');entry.className='entry';
  const head=document.createElement('summary');
  head.append(node('span',item.title),node('span',t(item.mode==='compare'?'done':item.mode==='reply'?'reply':'draftTag')+' · '+new Date(item.created).toLocaleDateString(language),'meta'));
  entry.append(head);
  if(item.mode==='compare'){
   const result=JSON.parse(item.result);
   for(const [key,label] of [['added','newer'],['removed','removed'],['common','common']])
     entry.append(node('div',t(label)+' ('+result[key].length+')\n'+(result[key].join('\n')||t('emptyValue')),'result'));
  }else entry.append(node('p',item.result||item.title,'result'));
  if(item.mode==='agent'){
    const terms={queued:['في الانتظار','Queued'],running:['قيد التنفيذ','Running'],complete:['مكتملة','Completed'],uncertain:['تحتاج مراجعة','Needs review']};
    if(item.job)head.lastChild.textContent=terms[item.job]?.[language==='ar'?0:1]||item.job;
    else if(state.agentReady){const run=node('button',language==='ar'?'تشغيل المهمة':'Run task');run.onclick=async()=>{run.disabled=true;try{await request('/api/agent/submit',{id:item.id});await load()}catch(e){report(e)}finally{run.disabled=false}};entry.append(run);}
  }
  list.append(entry);
 }
}
const pages=center({request,state:()=>state,lang:()=>language,reload:load,auth,report,notify,useInAgent(body){
 if($('prompt').value&&!confirm(language==='ar'?'استبدال المسودة الحالية بنص المنشور؟':'Replace the current draft with this post?'))return;
 mode='agent';tool='';$('prompt').value=body;location.hash='#agent';composer();requestAnimationFrame(()=>$('prompt').focus());
}});
const feed=()=>pages.social();
function chatButton(label,action){
 const n=node('button',label);n.type='button';
 n.onclick=async()=>{try{await action();}catch(e){report(e);}};return n;
}
function useMessage(body){
 if($('prompt').value&&!confirm(language==='ar'?'استبدال النص الحالي؟':'Replace current text?'))return;
 mode='agent';tool='';composer();$('prompt').value=body.slice(0,2000);$('prompt').focus();
}
async function threadView(){
 const ar=language==='ar',ticket=++threadVersion;
 const rail=$('threadRail'),messages=$('messages');rail.hidden=messages.hidden=mode!=='chat';
 $('chatLayout').classList.toggle('thread-layout',mode==='chat');
 if(mode!=='chat'){messages.replaceChildren();return;}
 rail.replaceChildren(node('h2',ar?'محادثاتي':'My chats'),chatButton(ar?'＋ محادثة جديدة':'＋ New chat',()=>selectThread(null)));
 for(const row of state.threads||[]){
   const entry=chatButton(row.title,()=>selectThread(row.id));entry.setAttribute('aria-pressed',String(currentThread===row.id));rail.append(entry);
 }
 if(state.user)rail.append(chatButton(ar?'الأرشيف':'Archive list',async()=>{
   const rows=await request('/api/conversations/archived');if(ticket!==threadVersion)return;
   messages.replaceChildren(node('h2',ar?'المحادثات المؤرشفة':'Archived chats'));
   if(!rows.length)messages.append(node('p',ar?'الأرشيف فارغ.':'Archive is empty.','muted'));
   for(const row of rows)messages.append(chatButton((ar?'استعادة · ':'Restore · ')+row.title,async()=>{await request('/api/conversation/edit',{id:row.id,restore:true});currentThread=row.id;await load();}));
 }));
 messages.replaceChildren();
 if(!currentThread){messages.append(node('h2',ar?'محادثة جديدة':'New conversation'));return;}
 const data=await request('/api/conversation?id='+encodeURIComponent(currentThread));if(ticket!==threadVersion)return;
 const id=data.id;
 const tools=node('div','','thread-tools');tools.append(node('h2',data.title),
   chatButton(ar?'تسمية':'Rename',async()=>{const title=prompt(ar?'اسم المحادثة':'Conversation name',data.title);if(title?.trim()){await request('/api/conversation/edit',{id,title});await load();}}),
   chatButton(ar?'أرشفة':'Archive',async()=>{if(confirm(ar?'أرشفة المحادثة؟':'Archive conversation?')){await request('/api/conversation/edit',{id,archive:true});currentThread=null;await load();}}));
 messages.append(tools);
 for(const item of data.entries){
   const msg=node('div','','bubble mine');msg.append(node('small',item.mode==='chat'?t('draftTag'):(ar?'أنت':'You')),node('p',item.title));messages.append(msg);
   if(item.result){const reply=node('div','','bubble');reply.append(node('small','AI'),node('p',item.result));messages.append(reply);}
   const body=item.result||item.title;const move=chatButton(ar?'تحويل إلى مهمة':'Use in Agent',()=>useMessage(body));if(body.length<=2000)messages.append(move);
 }
 messages.scrollTop=messages.scrollHeight;
}
function selectThread(id){
 if(currentThread!==id && $('prompt').value && !confirm(language==='ar'?'تغيير المحادثة ومسح النص غير المرسل؟':'Switch and discard unsent text?'))return;
 currentThread=id;pendingChat=null;$('prompt').value='';return threadView();
}
function composer(){
 $('desk').classList.toggle('conversation-mode',mode==='chat');
 $('historyList').parentElement.hidden=mode==='chat';
 threadView().catch(report);
 const cmp=mode==='agent'&&tool==='compare';
 $('agentMode').setAttribute('aria-pressed',String(mode==='agent'));$('chatMode').setAttribute('aria-pressed',String(mode==='chat'));
 $('compareTool').setAttribute('aria-pressed',String(cmp));$('compareTool').hidden=mode==='chat';
 $('compareFields').hidden=!cmp;$('left').required=cmp;$('right').required=cmp;
 $('prompt').placeholder=cmp?t('titleCompare'):t(mode);$('promptLabel').textContent=$('prompt').placeholder;
 $('left').placeholder=$('right').placeholder=t('lines');$('submit').textContent=t(cmp?'run':mode==='chat'&&state.inference?'send':'draft');
 $('visibility').textContent=t(cmp||(mode==='chat'&&state.inference)?'visibility':'offline');
}
function route(){
 pages.invalidate();
 const place=location.hash.slice(1);
 const wallet=place==='wallet'&&state.wallet;
 const social=place==='social',plans=place==='plans',admin=place==='admin'&&state.user?.admin;
 $('desk').hidden=Boolean(social||plans||admin||wallet);$('social').hidden=!social;$('center').hidden=!(plans||admin||wallet);
 $('center').replaceChildren();
 $('walletNav').hidden=!state.wallet;$('walletNav').textContent=language==='ar'?'المحفظة':'Wallet';
 $('adminNav').hidden=!state.user?.admin;$('plansNav').textContent=language==='ar'?'الباقات':'Plans';$('adminNav').textContent=language==='ar'?'الإدارة':'Admin';
 for(const [id,selected] of [['agentNav',!$('desk').hidden],['socialNav',social],['plansNav',plans],['adminNav',admin]]){if(selected)$(id).setAttribute('aria-current','page');else $(id).removeAttribute('aria-current')}
 if(social)feed().catch(report);
 if(wallet)pages.wallet().catch(report);
 if(plans)pages.plans().catch(report);
 if(admin)pages.admin().catch(report);
}
function authLabels(){
 $('authTitle').textContent=$('authGo').textContent=t(register?'signUp':'signIn');$('authSwitch').textContent=t(register?'existing':'newAccount');
 $('inviteField').hidden=!register;$('password').autocomplete=register?'new-password':'current-password';
}
function render(){
 document.documentElement.lang=language;document.documentElement.dir=language==='ar'?'rtl':'ltr';
 $('lang').textContent=language==='ar'?'EN':'عربي';
 for(const id of ['spaceLabel','heading','subtitle','leftLabel','rightLabel','historyHeading','compareTool','freeTool','feedTitle','postLabel','publish','handleLabel','passLabel','inviteLabel']) $(id).textContent=t(id);
 for(const [id,ar,en] of [['extraLabel','إضافة صورة أو استطلاع','Add photo or poll'],['photoLabel','صورة','Photo'],['altLabel','وصف الصورة','Photo description'],['pollLabel','استطلاع ٢٤ ساعة · اكتب من خيارين إلى أربعة، كل خيار في سطر','24-hour poll · 2–4 choices, one per line']])$(id).textContent=language==='ar'?ar:en;
 $('post').placeholder=t('postedAs');displayAccount();composer();history();authLabels();route();
}
function auth(){register=false;authLabels();$('authError').textContent='';$('auth').showModal();$('handle').focus()}
async function load(){state=await request('/api/state');$('brand').textContent=state.brand;document.title=state.brand;render()}
$('account').onclick=async()=>{if(!state.user)return auth();if(confirm(t('confirmOut'))){try{await request('/api/logout',{});pages.reset();currentThread=null;pendingChat=null;pendingCompare=null;$('workForm').reset();$('postForm').reset();await load()}catch(e){report(e)}}};
$('close').onclick=()=>$('auth').close();
$('authSwitch').onclick=()=>{register=!register;$('authError').textContent='';authLabels()};
$('authForm').onsubmit=async e=>{e.preventDefault();$('authGo').disabled=true;try{await request(register?'/api/register':'/api/login',{handle:$('handle').value,password:$('password').value,code:$('invite').value});$('authForm').reset();$('auth').close();await load()}catch(err){$('authError').textContent=t(err.message)}finally{$('authGo').disabled=false}};
$('lang').onclick=()=>{language=language==='ar'?'en':'ar';localStorage.setItem('language',language);render()};
document.documentElement.dataset.theme=localStorage.getItem('theme')||'light';
$('theme').onclick=()=>{const next=document.documentElement.dataset.theme==='dark'?'light':'dark';document.documentElement.dataset.theme=next;localStorage.setItem('theme',next)};
$('agentMode').onclick=()=>{mode='agent';composer()};$('chatMode').onclick=()=>{mode='chat';composer()};
$('freeTool').onclick=()=>{tool='';$('workForm').reset();composer();$('prompt').focus()};
$('compareTool').onclick=()=>{tool='compare';composer();if(!$('prompt').value)$('prompt').value=t('compare');$('left').focus()};
$('workForm').onsubmit=async e=>{e.preventDefault();if(!state.user)return auth();$('submit').disabled=true;try{
 const cmp=mode==='agent'&&tool==='compare';
 if(mode==='chat'&&state.inference){
   const title=$('prompt').value;
   if(!pendingChat||pendingChat.title!==title||pendingChat.thread!==currentThread)pendingChat={title,thread:currentThread,requestId:crypto.randomUUID()};
   const response=await request('/api/chat',pendingChat);currentThread=response.thread;
   pendingChat=null;
 }else {
   const payload={mode:cmp?'compare':mode,title:$('prompt').value,left:$('left').value,right:$('right').value};
   if(cmp){const signature=JSON.stringify(payload);if(pendingCompare?.signature!==signature)pendingCompare={signature,id:crypto.randomUUID()};payload.requestId=pendingCompare.id;}
   if(mode==='chat')payload.thread=currentThread;
   const response=await request('/api/work',payload);if(response.thread)currentThread=response.thread;pendingCompare=null;
 }
 $('workForm').reset();await load();if(cmp||(mode==='chat'&&state.inference))$('historyList').querySelector('details')?.setAttribute('open','');notify(t('saved'));
 }catch(err){report(err)}finally{$('submit').disabled=false}};
$('postForm').onsubmit=async e=>{e.preventDefault();if(!state.user)return auth();$('publish').disabled=true;try{const payload={body:$('post').value};
 const lines=$('choices').value.trim();if(lines)payload.choices=lines.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
 const file=$('photoFile').files[0];
 if(file){
   if(file.size>12*1048576||!$('photoAlt').value.trim())throw Error('photo_invalid');
   const img=await createImageBitmap(file);
   try{
     const scale=Math.min(1,1024/Math.max(img.width,img.height));const canvas=document.createElement('canvas');
     canvas.width=Math.max(1,Math.round(img.width*scale));canvas.height=Math.max(1,Math.round(img.height*scale));
     canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);
     payload.photo=canvas.toDataURL('image/png').split(',')[1];payload.alt=$('photoAlt').value;
     if(payload.photo.length>1500000)throw Error('photo_invalid');
   }finally{img.close();}
 }
 await request('/api/posts',payload);$('postForm').reset();$('postOptions').open=false;await feed();notify(t('posted'))}catch(err){report(err)}finally{$('publish').disabled=false}};
window.addEventListener('hashchange',route);render();load().catch(report);

if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js').catch(()=>{});

// Refresh only the work history while a private task is pending; keep editors intact.
let checkingJobs=false;
setInterval(async()=>{
 if(checkingJobs||document.hidden||$('desk').hidden||!state.user||!state.work.some(item=>['queued','running'].includes(item.job)))return;
 const handle=state.user.handle;
 checkingJobs=true;
 try{const latest=await request('/api/state');if(state.user?.handle===handle&&latest.user?.handle===handle){state.work=latest.work;history();}}catch{}finally{checkingJobs=false;}
},5000);
