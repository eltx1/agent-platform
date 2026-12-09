const $ = id => document.getElementById(id);
let language = localStorage.getItem('language') || (navigator.language.startsWith('ar') ? 'ar' : 'en');
let mode = 'agent', tool = '', register = false, state = {user:null,work:[]}, noticeTimer;
const labels = {
ar:{spaceLabel:'مساحة العمل الخاصة',heading:'عايز تنجز إيه؟',subtitle:'ابدأ بمهمة، أو ارجع لشغلك من حيث توقفت.',leftLabel:'القائمة الأصلية',rightLabel:'القائمة الجديدة',visibility:'خاص بحسابك',historyHeading:'أعمالك الأخيرة',compareTool:'⇄  مقارنة قائمتين',freeTool:'✎  مسودة جديدة',feedTitle:'المجتمع',postLabel:'منشور عام',publish:'نشر',handleLabel:'اسم المستخدم · 3–32 حرفًا إنجليزيًا أو رقمًا أو _',passLabel:'كلمة المرور · 10 أحرف على الأقل',inviteLabel:'رمز الدعوة، إن وُجد',signIn:'دخول',signUp:'إنشاء حساب',signOut:'خروج',existing:'لدي حساب',newAccount:'إنشاء حساب جديد',empty:'هتلاقي هنا المسودات والنتائج اللي حفظتها.',noPosts:'لسه مفيش منشورات. اكتب أول منشور في المجتمع.',agent:'احفظ فكرة المهمة',chat:'اكتب رسالتك',draft:'حفظ مسودة',run:'تشغيل المقارنة',compare:'مقارنة قائمتين',lines:'اكتب عنصرًا واحدًا في كل سطر.',offline:'اتصال الموديل قيد الإعداد. تقدر تحفظ مسودة.',newer:'مضاف',removed:'محذوف',common:'مشترك',saved:'اتحفظ في مساحة عملك.',posted:'تم نشر المنشور.',auth:'سجّل الدخول لحفظ شغلك.',emptyValue:'لا يوجد',titleCompare:'عنوان المقارنة',done:'نتيجة',draftTag:'مسودة',postedAs:'اكتب منشورًا عامًا…',confirmOut:'تسجيل الخروج من الحساب؟',network:'تعذّر الاتصال. جرّب تاني.',invalid:'راجع البيانات المطلوبة.',credentials:'اسم المستخدم أو كلمة المرور غير صحيح.',credentials_format:'راجع شروط الاسم وكلمة المرور.',too_many:'طلبات كتير. جرّب بعد قليل.',handle_used:'الاسم مستخدم بالفعل.',invite:'رمز الدعوة غير صحيح.',too_large:'النص أكبر من الحد.',login:'سجّل الدخول أولًا.'},
en:{spaceLabel:'Private workspace',heading:'What will you work on?',subtitle:'Start a task or pick up where you left off.',leftLabel:'Original list',rightLabel:'Updated list',visibility:'Private to you',historyHeading:'Recent work',compareTool:'⇄  Compare two lists',freeTool:'✎  New draft',feedTitle:'Community',postLabel:'Public post',publish:'Publish',handleLabel:'Username · 3–32 letters, numbers or underscores',passLabel:'Password · at least 10 characters',inviteLabel:'Invite code, if provided',signIn:'Sign in',signUp:'Create account',signOut:'Sign out',existing:'I have an account',newAccount:'Create an account',empty:'Your saved drafts and results appear here.',noPosts:'No posts yet. Start the conversation.',agent:'Describe your task',chat:'Write your message',draft:'Save draft',run:'Compare lists',compare:'List comparison',lines:'Enter one item per line.',offline:'Model connection pending. Drafts are available.',newer:'Added',removed:'Removed',common:'In both',saved:'Saved to your workspace.',posted:'Post published.',auth:'Sign in to save your work.',emptyValue:'None',titleCompare:'Name this comparison',done:'Result',draftTag:'Draft',postedAs:'Write a public post…',confirmOut:'Sign out of this account?',network:'Connection failed. Try again.',invalid:'Check the required fields.',credentials:'Incorrect username or password.',credentials_format:'Check the username and password requirements.',too_many:'Too many requests. Try again later.',handle_used:'That username is taken.',invite:'Invalid invitation code.',too_large:'Your text exceeds the limit.',login:'Sign in first.'}
};
Object.assign(labels.ar,{send:'إرسال',reply:'ردّ',inference_pending:'الطلب مسجّل بالفعل. حدّث الصفحة للاطّلاع على النتيجة.',daily_cap:'وصلت لحد المحادثات اليومي.',provider_failed:'تعذّر تأكيد النتيجة من المزود. لم نكرر الطلب تلقائيًا.'});
Object.assign(labels.en,{send:'Send',reply:'Reply',inference_pending:'Request already recorded. Refresh to check its result.',daily_cap:'Daily chat limit reached.',provider_failed:'The provider result could not be confirmed. The request was not repeated.'});
let pendingChat;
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
  }else entry.append(node('p',item.mode==='reply'?item.result:item.title,'result'));
  list.append(entry);
 }
}
async function feed(){
 const posts=await request('/api/posts');const parent=$('feed');parent.replaceChildren();
 if(!posts.length)parent.append(node('p',t('noPosts'),'empty'));
 for(const post of posts){const card=document.createElement('article');card.className='post';card.append(node('strong','@'+post.handle),node('p',post.body));parent.append(card)}
}
function composer(){
 const cmp=mode==='agent'&&tool==='compare';
 $('agentMode').setAttribute('aria-pressed',String(mode==='agent'));$('chatMode').setAttribute('aria-pressed',String(mode==='chat'));
 $('compareTool').setAttribute('aria-pressed',String(cmp));$('compareTool').hidden=mode==='chat';
 $('compareFields').hidden=!cmp;$('left').required=cmp;$('right').required=cmp;
 $('prompt').placeholder=cmp?t('titleCompare'):t(mode);$('promptLabel').textContent=$('prompt').placeholder;
 $('left').placeholder=$('right').placeholder=t('lines');$('submit').textContent=t(cmp?'run':mode==='chat'&&state.inference?'send':'draft');
 $('visibility').textContent=t(cmp||(mode==='chat'&&state.inference)?'visibility':'offline');
}
function route(){
 const social=location.hash==='#social';$('social').hidden=!social;$('desk').hidden=social;
 for(const [id,selected] of [['agentNav',!social],['socialNav',social]]){if(selected)$(id).setAttribute('aria-current','page');else $(id).removeAttribute('aria-current')}
 if(social)feed().catch(report);
}
function authLabels(){
 $('authTitle').textContent=$('authGo').textContent=t(register?'signUp':'signIn');$('authSwitch').textContent=t(register?'existing':'newAccount');
 $('inviteField').hidden=!register;$('password').autocomplete=register?'new-password':'current-password';
}
function render(){
 document.documentElement.lang=language;document.documentElement.dir=language==='ar'?'rtl':'ltr';
 $('lang').textContent=language==='ar'?'EN':'عربي';
 for(const id of ['spaceLabel','heading','subtitle','leftLabel','rightLabel','historyHeading','compareTool','freeTool','feedTitle','postLabel','publish','handleLabel','passLabel','inviteLabel']) $(id).textContent=t(id);
 $('post').placeholder=t('postedAs');displayAccount();composer();history();authLabels();route();
}
function auth(){register=false;authLabels();$('authError').textContent='';$('auth').showModal();$('handle').focus()}
async function load(){state=await request('/api/state');$('brand').textContent=state.brand;document.title=state.brand;render()}
$('account').onclick=async()=>{if(!state.user)return auth();if(confirm(t('confirmOut'))){try{await request('/api/logout',{});$('workForm').reset();$('postForm').reset();await load()}catch(e){report(e)}}};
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
   if(!pendingChat||pendingChat.title!==title)pendingChat={title,requestId:crypto.randomUUID()};
   await request('/api/chat',pendingChat);
   pendingChat=null;
 }else await request('/api/work',{mode:cmp?'compare':mode,title:$('prompt').value,left:$('left').value,right:$('right').value});
 $('workForm').reset();await load();if(cmp||(mode==='chat'&&state.inference))$('historyList').querySelector('details')?.setAttribute('open','');notify(t('saved'));
 }catch(err){report(err)}finally{$('submit').disabled=false}};
$('postForm').onsubmit=async e=>{e.preventDefault();if(!state.user)return auth();$('publish').disabled=true;try{await request('/api/posts',{body:$('post').value});$('post').value='';await feed();notify(t('posted'))}catch(err){report(err)}finally{$('publish').disabled=false}};
window.addEventListener('hashchange',route);render();load().catch(report);
