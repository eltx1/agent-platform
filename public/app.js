import {receiveChat,possibleStatusOnly} from './chat-delivery.js';
import {creativePanel} from './creative.js';
import {voiceChat} from './voice.js';
import {reportAnswer} from './report-answer.js';
import {livePanel} from './live.js';
import {rating} from './quality-rating.js';
import {appRequest} from './studio-targets.js';
import {transformButton} from './transform.js';
import {taskStudio} from './studio.js';
import {inlinePreview} from './studio-preview.js';
import {documentFile} from './documents.js';
import {attachmentPrivacy,privateAttachment} from './private-documents.js';
import {privateBrowser} from './private-browser.js';
import {agentComposer} from './agent-composer.js';
import {memberWalletView} from './member-wallet.js';
import {creatorRewardsPanel,stopRewardObservers} from './creator-rewards.js';
import {communityPanel} from './communities.js';
import {agentRuns} from './agent-runs.js';
import {videoComposer} from './social-video.js';
import {welcome} from './landing.js';
import {languageCookie, preferredLanguage, supportedLanguage} from './language.js';
import {center} from './center.js';
import {sharesPreparation,retryPreparation,composerWarmup,lowAgentBalance,workspaceArrival,workspaceRoute,changesWorkspace} from './workspace-preparation.js';
const $ = id => document.getElementById(id);
function stored(key){
 try{return localStorage.getItem(key);}catch{return null;}
}
function remember(key,value){
 try{localStorage.setItem(key,value);}catch{}
}
function rememberGuestLanguage(value){
 remember('language',value);
 try{document.cookie='lord_language='+value+'; Path=/; Max-Age=31536000; SameSite=Lax'+(location.protocol==='https:'?'; Secure':'');}catch{}
}
function guestPreference(){
 try{
   const cookie=languageCookie(document.cookie);
   if(cookie)return cookie;
 }catch{}
 const legacy=stored('language');
 if(!supportedLanguage(legacy))return null;
 rememberGuestLanguage(legacy);
 return legacy;
}
let guestLanguage=guestPreference();
const browserLanguage=()=>preferredLanguage(navigator.languages?.length?navigator.languages:[navigator.language]);
const resolveLanguage=user=>user?.language ?? guestLanguage ?? browserLanguage();
let language=document.body.hasAttribute('data-member')?document.documentElement.lang:resolveLanguage(null);
const guestExperience = welcome();
const webGoogleAllowed=()=>!/AgentPlatform(Android|IOS)\/|; wv\)/i.test(navigator.userAgent);
let stateReady = false;
let mode = 'agent', tool = '', register = false, state = {user:null,work:[]}, noticeTimer;
const labels = {
ar:{spaceLabel:'مساحة العمل الخاصة',heading:'عايز تنجز إيه؟',subtitle:'ابدأ بمهمة، أو ارجع لشغلك من حيث توقفت.',leftLabel:'القائمة الأصلية',rightLabel:'القائمة الجديدة',visibility:'خاص بحسابك',historyHeading:'أعمالك الأخيرة',compareTool:'⇄  مقارنة قائمتين',freeTool:'✎  مسودة جديدة',feedTitle:'المجتمع',postLabel:'منشور عام',publish:'نشر',handleLabel:'اسم المستخدم · 3–32 من الحروف الإنجليزية والأرقام و _ والنقطة',passLabel:'كلمة المرور · 10 أحرف على الأقل',signIn:'دخول',signUp:'إنشاء حساب',signOut:'خروج',existing:'لدي حساب',newAccount:'إنشاء حساب جديد',empty:'هتلاقي هنا المسودات والنتائج اللي حفظتها.',noPosts:'لسه مفيش منشورات. اكتب أول منشور في المجتمع.',agent:'احفظ فكرة المهمة',chat:'اكتب رسالتك',draft:'حفظ مسودة',run:'تشغيل المقارنة',compare:'مقارنة قائمتين',lines:'اكتب عنصرًا واحدًا في كل سطر.',offline:'الخدمة قيد الإعداد. تقدر تحفظ مسودة.',newer:'مضاف',removed:'محذوف',common:'مشترك',saved:'اتحفظ في مساحة عملك.',posted:'تم نشر المنشور.',auth:'سجّل الدخول لحفظ شغلك.',emptyValue:'لا يوجد',titleCompare:'عنوان المقارنة',done:'نتيجة',draftTag:'مسودة',postedAs:'اكتب منشورًا عامًا…',confirmOut:'تسجيل الخروج من الحساب؟',network:'تعذّر الاتصال. جرّب تاني.',invalid:'راجع البيانات المطلوبة.',credentials:'اسم المستخدم أو كلمة المرور غير صحيح.',credentials_format:'راجع شروط الاسم وكلمة المرور.',too_many:'طلبات كتير. جرّب بعد قليل.',handle_used:'الاسم مستخدم بالفعل.',too_large:'النص أكبر من الحد.',login:'سجّل الدخول أولًا.'},
en:{spaceLabel:'Private workspace',heading:'What can I help you get done?',subtitle:'Start a task or pick up where you left off.',leftLabel:'Original list',rightLabel:'Updated list',visibility:'Private to you',historyHeading:'Recent work',compareTool:'⇄  Compare two lists',freeTool:'✎  New draft',feedTitle:'Community',postLabel:'Public post',publish:'Publish',handleLabel:'Username · 3–32 letters, digits, dots or _',passLabel:'Password · at least 10 characters',signIn:'Sign in',signUp:'Create account',signOut:'Sign out',existing:'I have an account',newAccount:'Create an account',empty:'Your saved drafts and results appear here.',noPosts:'No posts yet. Start the conversation.',agent:'Describe your task',chat:'Write your message',draft:'Save draft',run:'Compare lists',compare:'List comparison',lines:'Enter one item per line.',offline:'Service setup is in progress. Drafts are available.',newer:'Added',removed:'Removed',common:'In both',saved:'Saved to your workspace.',posted:'Post published.',auth:'Sign in to save your work.',emptyValue:'None',titleCompare:'Name this comparison',done:'Result',draftTag:'Draft',postedAs:'Write a public post…',confirmOut:'Sign out of this account?',network:'Connection failed. Try again.',invalid:'Check the required fields.',credentials:'Incorrect username or password.',credentials_format:'Check the username and password requirements.',too_many:'Too many requests. Try again later.',handle_used:'That username is taken.',too_large:'Your text exceeds the limit.',login:'Sign in first.'}
};
Object.assign(labels.ar,{send:'إرسال',reply:'ردّ',inference_pending:'الطلب مسجّل بالفعل. حدّث الصفحة للاطّلاع على النتيجة.',daily_cap:'وصلت لحد المحادثات اليومي.',provider_failed:'تعذّر تأكيد نتيجة الطلب. لم نكرر الطلب تلقائيًا.'});
Object.assign(labels.en,{send:'Send',reply:'Reply',inference_pending:'Request already recorded. Refresh to check its result.',daily_cap:'Daily chat limit reached.',provider_failed:'The result could not be confirmed. The request was not repeated.'});
Object.assign(labels.ar,{photo_invalid:'أضف وصفًا للصورة أو اختر صورة أصغر.',photo_limit:'وصلت لحد تخزين الصور.',balance:'الرصيد التجريبي غير كافٍ.',monthly_cap:'استهلكت حصة المهام لهذا الشهر.',forbidden:'حسابك معندوش صلاحية الإجراء ده.'});
Object.assign(labels.en,{photo_invalid:'Add a photo description or choose a smaller photo.',photo_limit:'Image storage limit reached.',balance:'Insufficient demo credits.',monthly_cap:'Monthly task limit reached.',forbidden:'Your account does not have permission for this action.'});
Object.assign(labels.ar,{provider_rejected:'تعذّر قبول الطلب. المحاولة لم تُحسب؛ تقدر تعيد الإرسال.',inference_uncertain:'حالة الطلب غير مؤكدة. ما أعدناش إرساله لتفادي التكرار. النص لسه عندك.',inference_pending:'الطلب لسه شغّال. راجع حالته من «آخر إرسال».',chat_check:'تحقق من آخر إرسال',chat_missing:'لم نجد طلبًا مسجّلًا بالمعرّف ده. لو النص لسه في الخانة، أعد إرساله بنفسه.',chat_wait:'جاري انتظار الرد…',chat_truncated:'الرد وقف عند حد الإخراج ومش بالضرورة يكون كامل.',chat_continue:'كمّل الرد',chat_new_attempt:'ابدأ محاولة جديدة',chat_confirm_retry:'ممكن يكون الطلب الأول اتنفّذ. تبدأ محاولة منفصلة تُحسب من حصتك؟'});
Object.assign(labels.en,{provider_rejected:'The request was declined before a reply was generated. It was not counted; you can resend.',inference_uncertain:'The result is unconfirmed. It was not resent to avoid a duplicate. Your text is still here.',inference_pending:'This request is still running. Use “Check last send” to see its status.',chat_check:'Check last send',chat_missing:'No recorded request was found. If the draft is still here, send the same draft again.',chat_wait:'Waiting for the reply…',chat_truncated:'This reply reached the output limit and may be incomplete.',chat_continue:'Continue reply',chat_new_attempt:'Start a new attempt',chat_confirm_retry:'The first request may have run. Start a separate attempt that counts against your allowance?'});
Object.assign(labels.ar,{
  invalid_csv:'راجع تنسيق الملفين. لازم كل كشف يحتوي على أسماء الأعمدة وصف بيانات على الأقل، والقيم مفصولة بفواصل إنجليزية.',
  invalid_columns:'اختار عمودين مختلفين بنفس الأسماء في الكشفين، من غير عناوين مكررة.',
  invalid_key:'فيه صف من غير قيمة في عمود المطابقة.',invalid_amount:'راجع عمود المبالغ. استخدم أرقام من غير عملة أو نسبة مئوية.',
  csv_limit:'صغّر الكشفين أو قسّم المقارنة على دفعات.',file_count:'ارفق ملف واحد، أو كشفين CSV في مراجعة مستقلة.',
  file_pair:'اختار الكشفين الأول.',file_wait:'استنى لحد ما الملف يجهز.',request_conflict:'الطلب ده اتسجل ببيانات مختلفة. راجع مهامك.'
});
Object.assign(labels.en,{
  invalid_csv:'Choose two comma-separated CSVs with a header and at least one data row.',
  invalid_columns:'Choose two different columns with matching, unique names in both files.',
  invalid_key:'A row is missing its matching key.',invalid_amount:'Use numbers without currency symbols or percentages in the amount column.',
  csv_limit:'Reduce the size of the reports or compare them in batches.',file_count:'Attach one file, or compare two CSVs in a separate task.',
  file_pair:'Choose both CSV files first.',file_wait:'Wait for the attachment to finish loading.',request_conflict:'This request was already saved with different details. Check My tasks.'
});
let pendingChat,pendingCompare,currentThread=null,threadVersion=0,chatDelivery;
const chatStorageKey=owner=>'lordai.chat.request.'+owner;
function lastChat(owner,id){
 try{
   const key=chatStorageKey(owner);
   if(id===null){sessionStorage.removeItem(key);return null;}
   if(id)sessionStorage.setItem(key,id);
   return sessionStorage.getItem(key);
 }catch{return null;}
}
function checkChatResponse(response){
 const challenge=response.headers.get('cf-mitigated')==='challenge';
 if(challenge||response.status===403&&response.headers.get('content-type')?.includes('text/html')){
   throw Error(challenge?'chat_verify':'chat_connection');
 }
}
async function readChat(payload,onUpdate,onReserved,notice){
 const owner=state.user?.handle,id=payload.requestId;
 return receiveChat({
   submit:(signal,tick)=>chatStream(payload,onUpdate,onReserved,signal,tick),
   active:()=>!!owner&&state.user?.handle===owner&&lastChat(owner)===id,
   lookup:()=>request('/api/chat/status?id='+encodeURIComponent(id)),
   notice
 });
}
async function chatStream(payload,onUpdate,onReserved,signal,tick){
 const response=await fetch('/api/chat',{method:'POST',signal,headers:{'Content-Type':'application/json',Accept:'application/x-ndjson'},body:JSON.stringify(payload)});
 checkChatResponse(response);
 if(!response.ok||!response.headers.get('content-type')?.startsWith('application/x-ndjson')){
   const value=await response.json();
   if(!response.ok)throw Error(value.error||'network');
   return value;
 }
 const reader=response.body.getReader(),decode=new TextDecoder();
 let buffer='';
 try{
   for(;;){
     const {value,done}=await reader.read();
     if(done)throw Error('network');
     tick();
     buffer+=decode.decode(value,{stream:true});
     let end;
     while((end=buffer.indexOf('\n'))>=0){
       const line=buffer.slice(0,end);buffer=buffer.slice(end+1);
       if(!line.trim())continue;
       const event=JSON.parse(line);
       if(event.type==='done')return event;
       if(event.type==='error')throw Error(event.code||'network');
       if(event.type==='wait'&&event.stage==='reserved')onReserved?.();
       if(event.type==='delta')onUpdate(event.delta);
     }
   }
 }finally{reader.cancel().catch(()=>{});}
}
function showChatDelivery(){
 const panel=$('chatDelivery'),active=mode==='chat'&&state.user&&state.user.handle===chatDelivery?.owner;
 panel.hidden=!active;
 panel.textContent=active?t(chatDelivery.code):'';
}
function noteChatDelivery(owner,id,code){
 if(state.user?.handle!==owner||lastChat(owner)!==id)return;
 chatDelivery=code?{owner,id,code}:null;
 showChatDelivery();
}
async function checkChat(owner,id){
 const thread=currentThread;
 let status;
 try{status=await request('/api/chat/status?id='+encodeURIComponent(id));}
 catch(error){noteChatDelivery(owner,id,error.message);throw error;}
 if(state.user?.handle!==owner||lastChat(owner)!==id||mode!=='chat'||currentThread!==thread)return;
 if(status.state==='complete'){
   noteChatDelivery(owner,id,null);
   lastChat(owner,null);
   if(pendingChat?.requestId===id){
     // A replacement file can have exactly the same name as the submitted one.
     if(pendingChat.thread===thread&&$('prompt').value===pendingChat.title&&$('chatFile').files[0]===pendingChat.selection&&selectedPages()===(pendingChat.pages??'')){
       $('prompt').value='';clearChatFile();
     }
     pendingChat=null;
   }
   if(!$('prompt').value&&!$('chatFile').files.length&&status.thread){currentThread=status.thread;focusEntry=null;}
   await load();notify(t('saved'));return;
 }
 if(status.state==='rejected'&&!status.file&&status.thread&&!$('prompt').value&&!$('chatFile').files.length){
   currentThread=status.thread;focusEntry=null;$('prompt').value=status.title;
   pendingChat={title:status.title,thread:status.thread,requestId:id};await threadView();
 }
 if(status.state==='uncertain'){
   const button=chatButton(t('chat_new_attempt'),()=>{
     if(!confirm(t('chat_confirm_retry')))return;
     if(state.user?.handle!==owner||lastChat(owner)!==id)return;
     if(pendingChat?.requestId===id)pendingChat=null;
     noteChatDelivery(owner,id,null);lastChat(owner,null);return threadView();
   });
   const rail=$('threadRail');
   rail.querySelector('.chat-new-attempt')?.remove();
   button.className='chat-new-attempt';rail.append(button);
 }
 const code=({reserved:'inference_pending',rejected:'provider_rejected',uncertain:'inference_uncertain'})[status.state]||'chat_missing';
 noteChatDelivery(owner,id,code);
 notify(t(code));
}
Object.assign(labels.en,{service_disabled:'This service is disabled for your plan.',document_long:'Split the document into smaller parts. Up to 12 MB, 24 KB of text and 3 scanned pages.',invalid_file:'Choose a readable PDF, DOCX, XLSX, TXT, CSV, MD or image.',vision_unavailable:'Image analysis needs a vision route enabled by the administrator. Please try a text document.'});
Object.assign(labels.ar,{service_disabled:'الخدمة غير مفعلة لباقتك.',document_long:'قسّم الملف لأجزاء أصغر. الحد ١٢ ميجا و٢٤ كيلوبايت نص و٣ صفحات ممسوحة.',invalid_file:'اختار ملف سليم بصيغة PDF أو DOCX أو XLSX أو TXT أو CSV أو MD أو صورة.',vision_unavailable:'تحليل الصور محتاج تفعيل من الإدارة. تقدر تستخدم ملف نصّي.'});
Object.assign(labels.en,{pdf_range:'Enter a page or an ascending range within this PDF.',pdf_limit:'Choose up to 100 pages or split the PDF into smaller files.'});
Object.assign(labels.ar,{pdf_range:'أدخل رقم صفحة موجودة في الملف أو نطاقًا بالترتيب التصاعدي.',pdf_limit:'اختر حتى ١٠٠ صفحة أو قسّم ملف PDF إلى ملفات أصغر.'});
const t=k=>labels[language][k]||labels[language].network;
const authCopy=(ar,en)=>language==='ar'?ar:en;
Object.assign(labels.en,{private_file:'Choose a local file again to review the masked copy.',private_amount:'An amount needs masking. Use local reconciliation in Lord Apps to keep the amounts private.'});
Object.assign(labels.ar,{private_file:'اختار الملف من جهازك تاني عشان تراجع النسخة المنقحة.',private_amount:'مبلغ محتاج إخفاء. استخدم المطابقة المحلية في تطبيقات لورد عشان المبالغ تفضل على جهازك.'});
function authFailure(error){
 const reference=error.ray?' · Ray ID '+error.ray:'';
 if(error.message==='google_new')return authCopy('حساب Google ده مش مربوط. لو عندك كلمة مرور، ادخل بيها واربط Google من أمان الحساب. لو جديد، اختار إنشاء حساب.','This Google account is not linked. Sign in with your existing password and link it in Account security, or choose Create account if you are new.');
 if(error.message==='signup_closed')return authCopy('إنشاء حساب بكلمة مرور متوقف. يمكنك تسجيل الدخول لحسابك الحالي.','New password registrations are paused. You can still sign in to your existing account.');
 if(error.message==='verification')return authCopy('مطلوب تحقق من المتصفح. حدّث الصفحة وأكمل التحقق قبل المتابعة.','Browser verification required. Refresh the page and complete verification before continuing.')+reference;
 if(error.status===403){
   const detail=error.message==='origin'
    ?authCopy('رفض الخادم مصدر الطلب أو صيغته (403). افتح الموقع من عنوانه الرسمي.','Request origin or format not accepted (403). Open the official site directly.')
    :authCopy('اترفض الطلب (403). لو استمرت المشكلة، تواصل مع الدعم.','Request blocked (403). If this continues, contact support.');
   return detail+(error.detail?' ('+error.detail+')':'')+reference;
 }
 if(error.status===429)return t('too_many');
 if(error.status>=500)return authCopy('الخدمة غير متاحة مؤقتًا. جرّب بعد شوية.','Service temporarily unavailable. Try again shortly.');
 if(error.message==='google_failed')return authCopy('تعذّر الدخول بجوجل. حاول مرة تانية.','Google sign-in failed. Please try again.');
 if(error.message==='unexpected_reply')return authCopy('وصل رد غير متوقع. حدّث الصفحة للتحقق من حالة حسابك.','Unexpected response. Refresh to check your account status.');
 if(error.name==='AbortError')return authCopy('انتهت مهلة الطلب. حدّث الصفحة للتحقق من حالة حسابك.','Request timed out. Refresh to check your account status.');
 return t(error.message);
}
function node(tag,value,cls){const e=document.createElement(tag);e.textContent=value;if(cls)e.className=cls;return e}
import {estimateBox} from './lord.js';
// Reuse the existing state and usage checks. Never force a WebView reload,
// interrupt a running task or persist a device identifier.
const currentAssets=new URL(import.meta.url).searchParams.get('v');
let updatePrompted=false;
function checkInterface(next){
 if(updatePrompted||!currentAssets||!next||next===currentAssets||!/^[a-f0-9]{16}$/.test(next))return;
 updatePrompted=true;
 const ar=language==='ar',bar=node('aside','','interface-update');
 bar.setAttribute('role','status');
 const apply=node('button',ar?'تحديث':'Refresh'),later=node('button',ar?'لاحقًا':'Later');
 apply.type=later.type='button';
 later.onclick=()=>bar.remove();
 apply.onclick=()=>{
   if(confirm(ar?'احفظ أي مسودات قبل تحديث الصفحة. تحدّث دلوقتي؟':'Save any drafts first. Refresh the page now?'))location.reload();
 };
 bar.append(node('span',ar?'فيه إصدار جديد للواجهة':'A new interface is ready'),apply,later);
 document.body.append(bar);
}
async function request(path,data,signal){
 if(changesWorkspace(path,data)){
   chatWarmup.stop();
   preparation=null;
   preparationView();
 }
 const options=data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{};
 if(path==='/api/private-chat')options.headers.Accept='application/x-ndjson';
 const authRequest=['/api/register','/api/login','/api/auth/google','/api/auth/google/start'].includes(path);
 const browserRequest=path==='/api/browser';
 if(authRequest||browserRequest||['/api/work-tools','/api/lord','/api/custom-agents'].includes(path))Object.assign(options,{mode:'same-origin',referrerPolicy:'strict-origin',redirect:'error'});
 const adLookup=path.startsWith('/api/placement?');
 if(path==='/api/talk'&&data?.op==='close')options.keepalive=true;
 const nativeRequest=['/api/talk','/api/admin/engine/diagnostics','/api/agent-identity','/api/agent-insights','/api/admin/engine/inspect','/api/admin/engine/catalog','/api/project-session','/api/agent-memory','/api/agent-skills','/api/agent-preferences','/api/engine'].includes(path);
 const deliveryLookup=path.startsWith('/api/chat/status?');
 const bounded=path==='/api/agent/center'||deliveryLookup||path.startsWith('/api/conversation?')||path.startsWith('/api/agent/run?')||path.startsWith('/api/agent/runs')||path.startsWith('/api/usage')||path==='/api/subscriptions'||path==='/api/answer-report'||nativeRequest||adLookup||authRequest||browserRequest||path.startsWith('/api/admin')||path==='/api/state'||path==='/api/preferences/language';
 const viewCheck=!data&&(path==='/api/state'||path==='/api/usage');
 if(viewCheck&&currentAssets&&getComputedStyle(document.documentElement).getPropertyValue('--sky').trim()){
   const sheet=document.querySelector('link[rel="stylesheet"][href^="/aurora.css?"]');
   if(sheet?.sheet&&new URL(sheet.href).searchParams.get('v')===currentAssets)options.headers={'X-Lord-View':currentAssets};
 }
 const controller=bounded?new AbortController():null;
 const timer=controller&&setTimeout(()=>controller.abort(),deliveryLookup?4000:nativeRequest?100000:browserRequest?60000:adLookup?6500:20000);
 if(controller)options.signal=controller.signal;
 else if(signal)options.signal=signal;
 try{
   const response=await fetch(path,options);
   if(viewCheck&&response.ok)checkInterface(response.headers.get('x-lord-assets'));
   if(path.startsWith('/api/chat/status?'))checkChatResponse(response);
   if(path==='/api/private-chat'&&response.ok&&response.headers.get('content-type')?.startsWith('application/x-ndjson')){
     const line=(await response.text()).trim().split('\n').at(-1);
     const result=JSON.parse(line);
     if(result.type!=='private'||typeof result.answer!=='string')throw Error(result.code||'provider_failed');
     return result;
   }
   if(!authRequest&&path!=='/api/state'){
     const value=await response.json();
     if(!response.ok)throw Error(value.error||'network');
     return value;
   }
   const challenge=response.headers.get('cf-mitigated')==='challenge';
   const value=challenge?null:await response.json().catch(error=>{
     if(error.name==='AbortError')throw error;
     return null;
   });
   if(!response.ok||value===null){
     const ray=response.headers.get('cf-ray')||'';
     const code=challenge?'verification':value?.error||'unexpected_reply';
     const cause=response.headers.get('X-Lord-Request-Error');
     const detail=code==='origin'&&['missing','opaque','mismatch','format'].includes(cause)?cause:'';
     throw Object.assign(Error(code),{status:response.status,detail,ray:/^[a-f0-9]{12,24}(?:-[A-Z]{3})?$/i.test(ray)?ray:''});
   }
   return value;
 }finally{if(timer)clearTimeout(timer);}
}
Object.assign(labels.ar,{video_pending:'الفيديو لسه بيتجهّز. جرّب النشر تاني بعد شوية.',video_incomplete:'رفع الفيديو لم يكتمل. جرّب تاني.',reward_preview_changed:'الأرقام اتغيّرت. افتح الشهر تاني وراجع التوزيع.',reward_ineligible:'شروط برنامج المنشئين لسه مش مكتملة.',reward_funded:'ميزانية الشهر معتمدة بقيمة مختلفة.',insufficient_pool:'رصيد ميزانية الشهر غير كافٍ.',community_name_used:'اسم المجتمع مستخدم بالفعل.',transfer_owner:'انقل الملكية لعضو تاني الأول.',community_member_missing:'المستخدم مش عضو في المجتمع.',video_invalid:'اختار فيديو MP4 بترميز H.264 واكتب وصفه.',video_size:'الحد الأقصى للفيديو 16 ميبيبايت.',video_busy:'بيتم تجهيز فيديو آخر. حاول بعد قليل.',video_expired:'انتهت صلاحية الرفع. اختر الفيديو مجددًا.',video_limit:'وصلت لحد تخزين الفيديو.',video_unavailable:'معالجة الفيديو غير متاحة حاليًا.',task_cancelled:'المهمة اتلغت بالفعل.',cannot_cancel:'بدأ التنفيذ بالفعل. حدّث حالة المهمة.',not_found:'تعذّر العثور على العنصر في حسابك.'});
Object.assign(labels.en,{video_pending:'Video is still processing. Try publishing again shortly.',video_incomplete:'Upload incomplete. Try again.',reward_preview_changed:'Totals changed. Refresh and review the allocation.',reward_ineligible:'Creator program eligibility requirements are not met.',reward_funded:'This period already has a different approved budget.',insufficient_pool:'The period budget has insufficient funds.',community_name_used:'Community name already in use.',transfer_owner:'Transfer ownership to another member first.',community_member_missing:'User is not a community member.',video_invalid:'Choose an H.264 MP4 and add its description.',video_size:'Maximum video size is 16 MiB.',video_busy:'Another clip is processing. Try again shortly.',video_expired:'Upload expired. Select the clip again.',video_limit:'Video storage quota reached.',video_unavailable:'Video processing is unavailable.',task_cancelled:'Task already cancelled.',cannot_cancel:'Execution already started. Refresh the task.',not_found:'This item is unavailable.'});
Object.assign(labels.ar,{daily_task_cap:'وصلت لحد مهام اليوم. موعد التجديد في الباقات.',monthly_chat_cap:'وصلت لحد رسائل الشهر. موعد التجديد في الباقات.',stale_policy:'تغيّرت إعدادات التشغيل. أعد تحميل الإعدادات.'});
Object.assign(labels.en,{daily_task_cap:'Daily task limit reached. Check Plans for the reset time.',monthly_chat_cap:'Monthly chat limit reached. Check Plans for the reset time.',stale_policy:'Scheduling policy changed. Reload settings.'});
function notify(msg){
 const notice=$('notice');
 notice.textContent=msg;
 clearTimeout(noticeTimer);
 noticeTimer=setTimeout(()=>notice.textContent='',4800);
}
$('notice').addEventListener('click',()=>{$('notice').textContent='';clearTimeout(noticeTimer)});
Object.assign(labels.en,{chat_verify:'Browser verification needed. Keep this draft open and check your last send before retrying.',chat_connection:'Chat access interrupted. Keep this draft open and check your last send before retrying.'});
Object.assign(labels.ar,{chat_verify:'الموقع طلب التحقق من المتصفح. سيب المسودة مفتوحة وافحص آخر إرسال قبل إعادة المحاولة.',chat_connection:'تعذر الوصول للدردشة. سيب المسودة مفتوحة وافحص آخر إرسال قبل إعادة المحاولة.'});
Object.assign(labels.en,{release_pending:'A service update is finishing. Your message was not sent. Please retry shortly.'});
Object.assign(labels.ar,{release_pending:'التحديث بيخلص. الرسالة لسه ما اتبعتتش. جرّب بعد لحظات.'});
Object.assign(labels.en,{token_cap:'Not enough tokens for this request. Try a shorter conversation or check Plans for the reset time.'});
Object.assign(labels.ar,{token_cap:'رصيد التوكنات مش كافي للطلب ده. جرّب محادثة أقصر أو راجع موعد التجديد في الباقات.'});
function report(error){
 notify(t(error.message));
 if(!['chat_verify','chat_connection'].includes(error.message))return;
 const rail=$('threadRail');
 if(rail.querySelector('.chat-reconnect'))return;
 const link=node('a',language==='ar'?'افتح الموقع في تبويب آخر ثم ارجع وافحص آخر إرسال':'Open site in another tab, then return and check last send','chat-reconnect');
 link.href='/';link.target='_blank';link.rel='noopener noreferrer';rail.append(link);
}
function displayAccount(){
 $('account').textContent=state.user?'@'+state.user.handle:(language==='ar'?'تسجيل الدخول':'Sign in');
 $('account').title=state.user?t('signOut'):t('signIn');
 $('securityAccess').hidden=!state.user;
 $('securityAccess').textContent=language==='ar'?'أمان الحساب':'Account security';
}
// Update just the affected badge. Rebuilding the whole list here would
// discard open entries and the element the dialog returns focus to.
const recentTasks=new Map();
let historyVersion=0;
function updateRecentTask(id,job){
 const row=recentTasks.get(id);
 if(!row||row.item.job===job)return;
 row.item.job=job;
 row.show(job);
 historyVersion++;
}
function history(){
 recentTasks.clear();historyVersion++;
 const list=$('historyList');list.replaceChildren();
 $('historyHeading').parentElement.hidden=mode==='chat'||!state.work.length;
 for(const item of state.work){
  const entry=document.createElement('details');entry.className='entry';
  const head=document.createElement('summary');
  head.append(node('span',item.title),node('span',t(item.mode==='compare'?'done':item.mode==='reply'?'reply':'draftTag')+' · '+new Date(item.created).toLocaleDateString(language),'meta'));
  entry.append(head);
  if(item.mode==='compare'){
   const result=JSON.parse(item.result);
   for(const [key,label] of [['added','newer'],['removed','removed'],['common','common']])
     entry.append(node('div',t(label)+' ('+result[key].length+')\n'+(result[key].join('\n')||t('emptyValue')),'result'));
  }else if(item.mode==='agent'){
    const terms={paused:['متوقفة','Paused'],queued:['في الانتظار','Queued'],running:['قيد التنفيذ','Running'],complete:['مكتملة','Completed'],uncertain:['تحتاج مراجعة','Needs review'],cancelled:['أُلغيت','Cancelled']};
    const row=chatButton('',()=>runs.open(item.id));row.className='recent-task';
    const name=node('span',item.title);name.dir='auto';
    const status=node('span','','meta');
    const show=job=>{
      status.textContent=terms[job]?.[language==='ar'?0:1]||t('draftTag');
      status.dataset.state=job||'draft';
    };
    show(item.job);
    recentTasks.set(item.id,{item,show});
    row.append(name,status,node('time',new Date(item.created).toLocaleDateString(language)));
    list.append(row);continue;
  }else entry.append(node('p',item.result||item.title,'result'));
  list.append(entry);
 }
}
let focusEntry=null;
const privacy=attachmentPrivacy({owner:()=>state.user?.handle,t:authCopy,changed:enabled=>{
  // Never let a change of mode turn a private selection into a raw upload.
  const discard=task.hasFiles()||!enabled&&$('chatFile').files.length;
  task.clearFiles();
  if(!enabled)clearChatFile();
  if(enabled)chatWarmup.stop();
  if(discard)notify(authCopy('غيّرت إعداد الخصوصية. اختار الملف من جديد.','Attachment settings changed. Please select the file again.'));
  composer();
}});
const task=agentComposer({readChat,privacy,lang:()=>language,state:()=>state,changeTool,translate:t});
$('agentFoot').prepend(privacy.mount('agentPrivate'));
$('chatFile').before(privacy.mount('chatPrivate'));
function resetForm(){
 $('workForm').reset();chatFileChanged();task.clear();sourceEntry=null;agentSourceFile=null;tool='';
}
function mayReplace(){
 return !($('prompt').value||$('chatFile').files.length||task.hasFiles()||$('left').value||$('right').value)||
  confirm(language==='ar'?'تستبدل المسودة الحالية؟':'Replace the unsent draft?');
}
function openChatSource(thread,entry){
 if(!mayReplace())return false;
 resetForm();currentThread=thread;focusEntry=entry;mode='chat';location.hash='#agent';composer();
 // Studio closes its modal after this callback returns. Recheck the source
 // before scheduling the same guarded warmup as a sidebar selection.
 const owner=state.user?.handle;
 requestAnimationFrame(()=>{if(readingChat(owner,thread))prepareConversation()});
 return true;
}
function stageTask(title,format,file){
 if(!state.agentExtended&&(format!=='txt'||file))throw Error('offline');
 if($('submit').disabled||!mayReplace())return false;
 resetForm();mode='agent';
 if(format==='reconcile'){changeTool(format,true);return true}
 $('prompt').value=title;$('agentFormat').value=format;composer();
 if(file)task.addFiles([file],0).catch(report);
 requestAnimationFrame(()=>{
   if(!$('desk').hidden&&mode==='agent'&&$('prompt').value===title&&!document.querySelector('dialog[open]'))$('prompt').focus();
 });
 return true;
}
const runs=agentRuns({prepareTask,updateRecentTask,capabilities:()=>state,
 preparePageRead:title=>stageTask(title,'txt'),
 canFollowUp:()=>state.agentExtended,
 followUp(job,text=''){
   if(!mayReplace())return false;
   resetForm();task.follow(job);$('prompt').value=text;mode='agent';location.hash='#agent';composer();requestAnimationFrame(()=>$('prompt').focus());return true;
 },
 editResult:(id,tab='files')=>studioUI.open(tab,id),openSource:openChatSource,review:()=>studioUI.open('reviews'),request,lang:()=>language,owner:()=>state.user?.handle,enabled:()=>state.agentReady,reload:load,refreshUsage,report});
const video=videoComposer($('postOptions'),()=>language);
let sourceEntry=null;
const pages=center({request,refreshUsage,state:()=>state,lang:()=>language,reload:load,auth,report,notify,useInAgent(body){
 if(!mayReplace())return;
 resetForm();mode='agent';$('prompt').value=body;location.hash='#agent';composer();requestAnimationFrame(()=>$('prompt').focus());
}});
const groups=communityPanel({request,state:()=>state,lang:()=>language,auth,report,openPost(id){pages.selectPost(id);location.hash='#social';}});
const walletView=memberWalletView({request,state:()=>state,lang:()=>language,auth,report});
const creatorView=creatorRewardsPanel({request,state:()=>state,lang:()=>language,auth,report});
const feed=()=>pages.social();
function chatButton(label,action){
 const n=node('button',label);n.type='button';
 n.onclick=async()=>{n.disabled=true;try{await action();}catch(e){report(e);}finally{n.disabled=false;}};return n;
}
import {conversationTools} from './conversation-tools.js';
const conversationsUI=conversationTools({request,state:()=>state,lang:()=>language,usage:refreshUsage,translate:t,
 async onResult(id){
   if(mode==='chat'&&!$('prompt').value&&!$('chatFile').files.length){currentThread=id;focusEntry=null;pendingChat=null}
   else notify(language==='ar'?'اتحفظت المقارنة في محادثة جديدة.':'Saved comparison in a new chat.');
   await load();
 }
});
let agentSourceFile=null;
function useMessage(body,source,filename,original){
 if(!mayReplace())return;
 resetForm();mode='agent';sourceEntry=source;agentSourceFile=filename||null;
 $('prompt').value=body.length<=2000?body:(original||'');composer();$('prompt').focus();
}
async function threadView(){
 const ar=language==='ar',ticket=++threadVersion;
 const rail=$('threadRail'),messages=$('messages');rail.hidden=messages.hidden=mode!=='chat';
 $('chatLayout').classList.toggle('thread-layout',mode==='chat');
 showChatDelivery();
 if(mode!=='chat'){messages.replaceChildren();return;}
 rail.replaceChildren(node('h2',ar?'محادثاتي':'My chats'),chatButton(ar?'+ محادثة جديدة':'+ New chat',()=>selectThread(null)));
 if(state.user){
   const toggle=chatButton(ar?'محادثاتي':'My chats',()=>setExpanded(!rail.classList.contains('expanded')));
   toggle.className='rail-toggle';
   function setExpanded(isOpen){
     rail.classList.toggle('expanded',isOpen);
     toggle.setAttribute('aria-expanded',String(isOpen));
   }
   rail.append(toggle);setExpanded(false);
   const menu=node('div','','conversation-menu');
   if(state.inference)menu.append(chatButton(ar?'محادثة مؤقتة':'Temporary chat',conversationsUI.privateChat));
   menu.append(chatButton(ar?'تعليمات شخصية':'Personal instructions',conversationsUI.instructions));
   if(state.inference)menu.append(chatButton(ar?'مقارنة الإجابات':'Compare answers',()=>conversationsUI.compare()));
   rail.append(menu);
 }
 const owner=state.user?.handle,latest=owner&&lastChat(owner);
 if(latest){const check=chatButton(t('chat_check'),()=>lastChat(owner)&&checkChat(owner,lastChat(owner)));check.className='chat-check-send';rail.append(check);}
 if(state.user){
   const search=node('form','','chat-search');const input=document.createElement('input');input.type='search';input.maxLength=160;input.required=true;input.placeholder=ar?'ابحث في محادثاتك':'Search your chats';input.setAttribute('aria-label',input.placeholder);
   const go=node('button',ar?'بحث':'Find');search.append(input,go);rail.append(search);
   search.onsubmit=async event=>{event.preventDefault();try{
     const rows=await request('/api/conversations/search?q='+encodeURIComponent(input.value));if(ticket!==threadVersion||!input.isConnected)return;
     messages.replaceChildren(node('h2',ar?'نتائج البحث':'Search results'));
     if(!rows.length)messages.append(node('p',ar?'مفيش محادثات مطابقة.':'No matching chats.'));
     for(const r of rows)messages.append(chatButton(r.title,()=>selectThread(r.id)));
   }catch(e){report(e)}};
 }
 for(const row of state.threads||[]){
   const entry=chatButton(row.title,()=>selectThread(row.id));entry.dir='auto';entry.setAttribute('aria-pressed',String(currentThread===row.id));rail.append(entry);
 }
 if(state.user)rail.append(chatButton(ar?'الأرشيف':'Archive list',async()=>{
   const rows=await request('/api/conversations/archived');if(ticket!==threadVersion)return;
   messages.replaceChildren(node('h2',ar?'المحادثات المؤرشفة':'Archived chats'));
   if(!rows.length)messages.append(node('p',ar?'الأرشيف فارغ.':'Archive is empty.','muted'));
   for(const row of rows)messages.append(chatButton((ar?'استعادة · ':'Restore · ')+row.title,async()=>{await request('/api/conversation/edit',{id:row.id,restore:true});currentThread=row.id;await load();}));
 }));
 messages.replaceChildren();
 if(!currentThread){messages.append(node('h2',ar?'محادثة جديدة':'New conversation'));return;}
 const data=await request('/api/conversation?'+new URLSearchParams({id:currentThread,...(focusEntry?{focus:focusEntry}:{})}));if(ticket!==threadVersion)return;
 const id=data.id;
 const heading=node('h2',data.title);heading.dir='auto';
 const tools=node('div','','thread-tools');tools.append(heading,
   chatButton(ar?'تسمية':'Rename',async()=>{const title=prompt(ar?'اسم المحادثة':'Conversation name',data.title);if(title?.trim()){await request('/api/conversation/edit',{id,title});await load();}}),
   chatButton(ar?'أرشفة':'Archive',async()=>{if(confirm(ar?'أرشفة المحادثة؟':'Archive conversation?')){await request('/api/conversation/edit',{id,archive:true});currentThread=null;await load();}}));
 if(data.branch)tools.append(chatButton((ar?'↰ الأصل · ':'↰ Parent · ')+data.branch.title,()=>openChatSource(data.branch.id,data.branch.anchor)));
 if(focusEntry)tools.append(chatButton(ar?'أحدث الرسائل':'Latest messages',()=>{focusEntry=null;return threadView();}));
 const tokens=x=>(x.estimated?'≈ ':'')+x.tokens.toLocaleString(language)+(ar?' توكن':' tokens');
 if(data.tokenUsage)tools.append(node('small',(ar?'إجمالي المحادثة · ':'Thread total · ')+tokens(data.tokenUsage),'usage-note'));
 messages.append(tools);
 const turns=node('div','','chat-turns');
 const older=chatButton(ar?'عرض الرسائل الأقدم':'Load earlier messages',async()=>{
   const page=await request('/api/conversation?id='+encodeURIComponent(id)+'&before='+encodeURIComponent(data.before));
   if(ticket!==threadVersion)return;
   const height=messages.scrollHeight;turns.prepend(renderEntries(page.entries));data.before=page.before;older.hidden=!data.before;
   messages.scrollTop+=messages.scrollHeight-height;
 });older.hidden=!data.before;messages.append(older,turns);
 function renderEntries(items){const frag=document.createDocumentFragment();for(const item of items){
   const msg=node('div','',item.id===focusEntry?'bubble mine focused-entry':'bubble mine');
   if(item.mode==='chat')msg.append(node('small',t('draftTag')));
   if(item.inherited)msg.append(node('small',ar?'من المسار السابق':'From parent'));
   msg.append(chatText(item.title));frag.append(msg);
   if(item.filename)msg.append(chatButton('📎 '+item.filename,async()=>{const f=await request('/api/chat-file?id='+encodeURIComponent(item.id));if(ticket===threadVersion){const preview=node('pre',f.content,'file-text');msg.replaceChildren(node('strong',f.name),preview);}}));
    if(item.result){
      const reply=node('div','','bubble');reply.append(node('small','Lord AI'),chatText(item.result));
      if(item.mode==='reply'){
        const preview=inlinePreview(item.result,ar);
        if(preview)reply.append(preview);
      }
      if(item.tokenUsage)reply.append(node('small',tokens(item.tokenUsage),'usage-note'));
      const statusOnly=item.mode==='reply'&&!item.truncated&&possibleStatusOnly(item.result);
      if(item.truncated||statusOnly){
        const warning=ar?'الرد انتهى وقد يكون مجرد تحديث للحالة. طلب الإجابة هيستهلك توكنات لو أرسلته.':'The reply ended with what may be a status update. Sending a follow-up uses tokens.';
        reply.append(node('small',statusOnly?warning:t('chat_truncated'),'muted'));
        if(item===data.entries.at(-1)&&!focusEntry)reply.append(chatButton(statusOnly?(ar?'تجهيز طلب الإجابة':'Draft a follow-up'):t('chat_continue'),()=>{
          if($('prompt').value)return $('prompt').focus();
          $('prompt').value=statusOnly?(ar?'جاوب على سؤالي السابق بالنتيجة النهائية مباشرة، من غير رسالة انتظار.':'Give the final answer to my previous question directly, without a progress update.'):ar?'كمّل آخر رد من مكان ما وقف من غير ما تعيد اللي اتكتب.':'Continue the last reply where it stopped, without repeating the earlier text.';
          $('prompt').focus();
        }));
      }
      if(item.mode==='reply')reply.append(reportAnswer(request,()=>language,item.id),
        chatButton(ar?'تحرير أو مشاركة':'Edit or share',()=>studioUI.open('files',item.id)));
      if(item.mode==='reply'){
        reply.append(transformButton({value:item.result,title:item.title,ar,request,current:()=>ticket===threadVersion&&owner===state.user?.handle}));
        if(appRequest(item.title))reply.append(chatButton(ar?'ابني التطبيق':'Build app',()=>studioUI.open('files',{appBrief:item.title})));
      }
      const actions=node('div','','turn-tools');
      const forkId=crypto.randomUUID(),runId=crypto.randomUUID();
      actions.append(chatButton(ar?'تفرّع من هنا':'Branch from here',async()=>{
        if(!mayReplace())return;
        const result=await request('/api/conversation/fork',{thread:id,anchor:item.id,requestId:forkId});
        if(ticket!==threadVersion||owner!==state.user?.handle)return;
        resetForm();currentThread=result.id;focusEntry=null;pendingChat=null;await load();$('prompt').focus();
      }));
      if(state.inference)actions.append(chatButton(ar?'قارن الرد':'Compare reply',()=>conversationsUI.compare(item)));
      if(state.agentExtended&&state.agentReady&&item.mode==='reply'&&new TextEncoder().encode(item.result).length<=64000){
        // Only the owner's original prompt can authorize execution. Never
        // upgrade a model response to an instruction or copy prior grants.
        const run=chatButton(ar?'نفّذ طلبي بالإيجنت':'Run my request in Agent',async()=>{
          if(item.filename&&privacy.enabled){
            useMessage(item.title,item.id,item.filename,item.title);
            notify(authCopy('اختار نسخة محلية من الملف لتنقيحها قبل التشغيل.','Choose a local copy of the attachment to mask it before running.'));
            return;
          }
          const result=await request('/api/work',{mode:'agent',run:true,title:item.title,
            sourceEntry:item.id,sourceThread:id,includeSource:true,includeAttachment:Boolean(item.filename),requestId:runId});
          if(state.user?.handle!==owner)return;
          if(result.review)await studioUI.open('reviews');else runs.open(result.id).catch(report);
          await load();
        });
        run.title=ar?'تشغيل الطلب الأصلي مع الرد والمرفق وآخر ٦ جولات كسياق. تُحتسب التوكنات.':'Run the original request with attached text and up to 6 earlier turns as references. Uses tokens.';
        actions.append(run);
      }
      reply.append(actions);
      if(!item.inherited&&item.mode==='reply'&&item.result)reply.append(rating(item,request,ar));
      frag.append(reply);
    }
   const body=item.result||item.title;const move=chatButton(ar?'تحويل إلى مهمة':'Use in Agent',()=>useMessage(body,item.id,item.filename,item.title));move.className='chat-to-task';if(body.length<=2000||state.agentExtended)frag.append(move);
 }return frag;}turns.append(renderEntries(data.entries));
 messages.scrollTop=messages.scrollHeight;
}
function chatText(text){const paragraph=node('p',text);paragraph.dir='auto';return paragraph;}
function selectThread(id){
 if(id&&currentThread===id){focusEntry=null;return threadView();}
 if(($('prompt').value||$('chatFile').files.length) && !confirm(language==='ar'?'تغيير المحادثة وحذف المسودة ومرفقاتها؟':'Switch chats and discard the draft and its attachments?'))return;
 focusEntry=null;currentThread=id;pendingChat=null;preparationView();prepareConversation();clearChatFile();$('prompt').value='';return threadView();
}
function changeTool(next,withFiles=false){
 if(!withFiles){
   if(!mayReplace())return;
   resetForm();
 }
 mode='agent';tool=next;
 if(!$('prompt').value)$('prompt').value=next==='compare'?t('compare'):(language==='ar'?'مطابقة كشفين':'Reconcile two reports');
 composer();
 $(next==='compare'?'left':withFiles&&!$('columnFields').hidden?'keyColumn':task.hasFiles()?'secondFile':'firstFile').focus();
}
function startIdea(ar,en){
 if(!mayReplace())return;
 resetForm();
 const field=$('prompt'),text=language==='ar'?ar:en;
 field.value=text;composer();field.focus();field.setSelectionRange(text.indexOf('['),text.indexOf(']')+1);
}
let preparation;
function balanceView(){
 const link=$('tokenBalance'),b=state.user?.membership?.tokens,ar=language==='ar',n=x=>x.toLocaleString(language);
 link.hidden=!b?.enabled;
 link.replaceChildren();
 if(!link.hidden){
   const bar=node('progress','');bar.max=b.cap||1;bar.value=Math.min(b.cap,b.remaining);
   bar.setAttribute('aria-label',ar?'التوكنات المتاحة':'Tokens remaining');
   const note=node('span',n(b.remaining)+(ar?' توكن متاح':' tokens left'));
   const reset=new Date(b.resetAt).toLocaleString(language,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
   link.append(note,bar,node('small',(ar?'التجديد ':'Resets ')+reset));
   const caution=lowAgentBalance(b,mode,tool);
   link.classList.toggle('low',b.remaining<=b.cap*.1||caution);
   if(caution){
     const hint=b.remaining===0
       ?(ar?'الرصيد المتاح حاليًا صفر. راجع الحصة قبل تشغيل مهمة.':'No tokens available. Check your balance before running a task.')
       :(ar?'قد لا يكفي الرصيد لسياق الإيجنت حتى لو كان الطلب قصيرًا. استخدم الشات للأسئلة البسيطة.':'Even short agent tasks may need more context than your balance allows. Try Chat for simple questions.');
     link.append(node('small',hint,'balance-advice'));
   }
 }
 link.parentElement.hidden=link.hidden&&$('prepareStatus').hidden;
}
let usageRefresh=0;
async function refreshUsage(){
 const owner=state.user?.handle,snapshot=state,ticket=++usageRefresh;
 if(!owner||!state.user.membership?.tokens?.enabled||document.hidden)return;
 try{
   const v=await request('/api/usage');
   if(snapshot===state&&ticket===usageRefresh&&v.handle===owner&&state.user?.handle===owner){state.user.membership={...state.user.membership,...v.membership};balanceView()}
 }catch{}
}
document.addEventListener('visibilitychange',refreshUsage);
setInterval(()=>{if(!$('desk').hidden&&state.user?.membership?.tokens?.enabled)refreshUsage()},30000);
function preparationView(){
 const label=$('prepareStatus'),ar=language==='ar';
 const x=preparation;
 label.hidden=!(x&&x.mode===mode&&x.owner===state.user?.handle&&x.thread===(mode==='chat'?currentThread:null)&&!tool&&x.until>Date.now()&&!x.skip);
 label.toggleAttribute('data-busy',!label.hidden&&!x.ready);
 label.textContent=label.hidden?'':x.ready?(ar?'بيئتك جاهزة':'Workspace ready'):(ar?'بنجهّز بيئتك الخاصة…':'Preparing private workspace…');
 balanceView();
}
function mayPrepareWorkspace(){
 return Boolean(!privacy.enabled&&state.user&&state.privateBrowserLive&&!tool&&!document.hidden&&!$('desk').hidden&&!$('submit').disabled);
}
const chatWarmup=composerWarmup(),arrived=workspaceArrival();
function onWorkspaceEntry(){
 const owner=state.user?.handle,intent=mode,thread=currentThread;
 const visible=!document.hidden&&!$('desk').hidden&&workspaceRoute(location.hash)&&
   !document.querySelector('dialog[open]')&&!tool;
 if(!arrived(owner,visible))return;
 const eligible=()=>owner===state.user?.handle&&intent===mode&&thread===currentThread&&
   workspaceRoute(location.hash)&&mayPrepareWorkspace()&&!document.querySelector('dialog[open]')&&
   !navigator.connection?.saveData&&!preparation&&!lastChat(owner)&&
   (intent==='chat'?state.inference:state.agentReady)&&state.user.membership?.tokens?.remaining!==0;
 chatWarmup.plan(eligible,intent==='chat'?prepareSelectedChat:()=>prepareWorkspace(),intent,thread);
}
function readingChat(owner,thread){
 return mode==='chat'&&thread===currentThread&&owner===state.user?.handle&&state.inference&&
   workspaceRoute(location.hash)&&mayPrepareWorkspace()&&!document.querySelector('dialog[open]')&&
   !navigator.connection?.saveData&&navigator.onLine!==false&&!lastChat(owner)&&state.user.membership?.tokens?.remaining!==0;
}
function prepareSelectedChat(){
 if(readingChat(state.user?.handle,currentThread))return prepareWorkspace({intent:'chat',selected:true});
}
function prepareConversation(){
 if(!state.talk||!state.voice)return prepareSelectedChat();
 const owner=state.user?.handle,thread=currentThread;
 chatWarmup.plan(()=>mode==='chat'&&owner===state.user?.handle&&thread===currentThread&&
   !document.querySelector('dialog[open]')&&mayPrepareWorkspace(),prepareSelectedChat,'chat',thread);
}
// Keep only a weak association between a task control and its current
// preparation. Dialog retries must never follow focus to unrelated forms.
const taskComposers=new WeakMap();
function mayPrepareTask(){
 return state.agentReady&&!navigator.connection?.saveData&&state.user?.membership?.tokens?.remaining!==0;
}
function prepareTask(event,researchTicket){
 const target=event.currentTarget;
 if(!target?.isConnected||!target.closest('dialog[open]')||!mayPrepareTask())return;
 return prepareWorkspace({intent:'agent',researchTicket,taskTarget:researchTicket?null:target});
}
async function prepareWorkspace({retried=false,intent=mode,researchTicket,taskTarget,selected=false}={}){
 chatWarmup.stop();
 if(!mayPrepareWorkspace())return;
 const thread=intent==='chat'?currentThread:null,owner=state.user.handle;
 if(sharesPreparation(preparation,owner,intent,thread)){
   preparation.mode=intent;
   if(selected)preparation.selected=true;
   if(taskTarget)taskComposers.set(taskTarget,preparation.prepareId);
   preparationView();
   preparation.wake?.();
   return;
 }
 const prepareId=crypto.randomUUID();
 const x=preparation={owner,mode:intent,thread,prepareId,selected,until:Date.now()+150000};
 if(taskTarget)taskComposers.set(taskTarget,prepareId);
 preparationView();
 setTimeout(()=>{if(preparation===x){preparation=null;preparationView()}},150000);
 let result;
 try{result=await request('/api/prepare-workspace',{mode:intent,thread,prepareId,...(researchTicket?{researchTicket}:{})})}catch{}
 x.ready=result?.ready===true;x.skip=!x.ready;
 if(preparation===x)preparationView();
 function focusedTask(){
   const active=document.activeElement;
   if(x.mode!=='agent'||researchTicket||!mayPrepareTask()||!active?.closest('dialog[open]')||
      active.closest('[hidden],details:not([open])'))return false;
   for(let n=active;n;n=n.parentElement)if(taskComposers.get(n)===prepareId)return true;
   return false;
 }
 x.wake=retryPreparation(result,{retried,
   composing:focusedTask()||document.activeElement===$('prompt')&&Boolean($('prompt').value.trim()),
   eligible:()=>preparation===x&&owner===state.user?.handle&&x.until>Date.now()&&mayPrepareWorkspace()&&
     (focusedTask()||
      // A reader can still be waiting for a deferred launch without typing.
      x.selected&&x.mode==='chat'&&!researchTicket&&!taskTarget&&readingChat(owner,thread)||
      x.mode===mode&&(mode==='agent'||thread===currentThread)&&
      document.activeElement===$('prompt')&&!document.querySelector('dialog[open]')),
   run:()=>{preparation=null;prepareWorkspace({retried:true,intent:x.mode})}
 });
}
$('prompt').addEventListener('focus',()=>prepareWorkspace());
$('workForm').addEventListener('pointerdown',event=>{
 if(!event.isTrusted||!event.isPrimary||event.button!==0||document.querySelector('dialog[open]')||
    !event.target.closest('#effortBar,#attachTask,#agentFormat,#chatFile,#firstFile,#secondFile'))return;
 if(!navigator.connection?.saveData&&!lastChat(state.user?.handle))prepareWorkspace();
});
document.addEventListener('close',()=>onWorkspaceEntry(),true);
function resumeComposer(){
 onWorkspaceEntry();
 if(!document.hidden&&state.user&&!$('desk').hidden&&document.activeElement===$('prompt')&&
    !document.querySelector('dialog[open]')&&mayPrepareWorkspace())prepareWorkspace();
}
document.addEventListener('visibilitychange',resumeComposer);
window.addEventListener('pageshow',resumeComposer);
$('prompt').addEventListener('input',()=>{
 const out=$('tokenPlan').querySelector('p');if(out)out.textContent='';
 if(document.activeElement===$('prompt')&&!document.querySelector('dialog[open]'))prepareWorkspace();
});
const creativeUI=creativePanel({owner:()=>state.user?.handle,request,lang:()=>language,refresh:refreshUsage,explain:t});
const voiceUI=voiceChat({owner:()=>state.user?.handle,lang:()=>language,explain:t,
  liveTalk:()=>state.talk,thread:()=>currentThread,request,
  async turn(title,delta,talkId){
    const owner=state.user?.handle,thread=currentThread;
    if(!owner||!state.voice||mode!=='chat'||$('submit').disabled)throw Error('inference_pending');
    const requestId=crypto.randomUUID();
    const sent={title,thread,requestId,expectedHandle:owner,voice:true,...(talkId?{talkId}:{})};
    if(preparation?.owner===owner&&preparation.mode==='chat'&&preparation.thread===thread)sent.prepareId=preparation.prepareId;
    preparation=null;preparationView();lastChat(owner,requestId);
    $('submit').disabled=true;
    try{
      const result=await readChat(sent,delta,refreshUsage);
      if(state.user?.handle!==owner)return;
      if(lastChat(owner)===requestId)lastChat(owner,null);
      if(currentThread===thread&&mode==='chat'&&!$('desk').hidden){
        currentThread=result.thread;focusEntry=null;pendingChat=null;
      }
      await load();
    }catch(e){
      if(state.user?.handle===owner)noteChatDelivery(owner,requestId,e.message);
      throw e;
    }finally{$('submit').disabled=false;refreshUsage()}
  }
});
$('voiceOpen').onclick=()=>{if(!$('submit').disabled){chatWarmup.stop();if(!state.talk)prepareWorkspace();else{
   preparation=null;preparationView();
   request('/api/prepare-workspace',{mode:'voice',thread:currentThread,prepareId:crypto.randomUUID()}).catch(()=>{});
 }voiceUI.open()}};
$('imageOpen').onclick=()=>creativeUI.open('image');
$('videoOpen').onclick=()=>creativeUI.open('video');
let budgetKey='';
function composer(){
 preparationView();
 privacy.render();
 $('agentPrivate').hidden=tool==='compare'||!state.agentExtended&&tool!=='reconcile';
 $('imageSample').hidden=privacy.enabled;
 $('attachmentHint').textContent=privacy.enabled?
   authCopy('هنراجع النص على جهازك قبل الإرسال. لو الصورة أو الملف الممسوح من غير نص، الصق النص بنفسك في شاشة المراجعة.',
     'Review text on this device before sharing. For an image or scan without selectable text, paste the text in the review dialog.'):
   authCopy('PDF وDOCX وXLSX وTXT وCSV وMD وصور. نرسل النص المستخرج والصور للتحليل. الحد ١٢ ميجا و٢٤ كيلوبايت نص.','PDF, DOCX, XLSX, TXT, CSV, MD and images. Extracted text and images are sent for analysis. Up to 12 MB and 24 KB of text.');
 const budgetState=[language,mode,state.user?.handle,tool,currentThread].join('|');
 const box=$('tokenPlan');box.hidden=!state.user||!state.inference||!!tool;
 if(budgetKey!==budgetState){
   budgetKey=budgetState;box.replaceChildren();
   if(!box.hidden)estimateBox({root:box,add:node,request,perCall:mode==='agent'&&state.privateBrowserLive,tr:(ar,en)=>language==='ar'?ar:en,
     current:()=>budgetKey===budgetState,read:()=>({text:$('prompt').value,channel:mode}),
     button:(label,fn)=>chatButton(label,()=>fn().catch(report)),
     field:(parent,text)=>{const wrap=node('label',text),item=node('input','');item.maxLength=10;wrap.append(item);parent.append(wrap);return item}
   });
 }

 const agent=mode==='agent',cmp=agent&&tool==='compare';
 $('creativeTools').hidden=!state.user||!state.inference||(agent&&!!tool);
 $('voiceOpen').hidden=agent||!state.voice;
 if(agent||!state.voice)voiceUI.clear();
 for(const [key,ar,en] of [['voice','صوت','Voice'],['image','صورة','Image'],['video','فيديو','Video']]){
   $(key+'Open').querySelector('span').textContent=$(key+'Open').title=language==='ar'?ar:en;
 }
 $('chatAttachment').hidden=agent;
 $('desk').classList.toggle('conversation-mode',!agent);
 $('desk').setAttribute('aria-labelledby',agent?'heading':'chatMode');
 $('historyList').parentElement.hidden=!agent||!state.work.length;
 threadView().catch(report);
 $('agentMode').setAttribute('aria-pressed',String(agent));$('chatMode').setAttribute('aria-pressed',String(!agent));
 $('compareFields').hidden=!cmp;$('left').required=cmp;$('right').required=cmp;
 $('left').placeholder=$('right').placeholder=t('lines');
 if(!agent){
   $('prompt').placeholder=t('chat');$('submit').textContent=t(state.inference?'send':'draft');
   $('visibility').textContent=t(state.inference?'visibility':'offline');
 }
 $('launchApps').parentElement.hidden=!agent||!state.user;
 $('launchApps').querySelector('small').textContent=language==='ar'?'١٢ أداة متخصصة':'12 specialized tools';
 task.render({agent,tool,source:sourceEntry,sourceFile:agentSourceFile});
}
const broadcast=livePanel({request,lang:()=>language,report});
function enrollmentPaused(){
 return state.passwordSignup===false&&!state.googleClientId;
}
function route(){
 pages.invalidate();walletView.invalidate();stopRewardObservers();
 const guest=!state.user;
 const authPage=['#login','#signup'].includes(location.hash);
 if(authPage && !guest)window.history.replaceState(null,'','#agent');
 const place=authPage && guest ? (window.history.state?.authFrom||'#agent').slice(1) : location.hash.slice(1);
 const wallet=place==='wallet'&&state.wallet, demo=place==='demo-wallet'&&state.user&&state.demoWallet;
 const creator=place==='creator'&&state.user,adminRewards=place==='admin-rewards'&&state.user?.admin;
 const community=place==='communities',social=place==='social',plans=place==='plans',admin=place==='admin'&&state.user?.admin;
 const other=Boolean(social||community||plans||admin||wallet||demo||creator||adminRewards);
 $('desk').hidden=guest||other;
 $('landing').hidden=!guest||other;
 $('social').hidden=!social;broadcast.sync(social&&state.user?.handle);
 $('center').hidden=!(community||plans||admin||wallet||demo||creator||adminRewards);
 document.body.classList.toggle('guest',guest);
 document.body.classList.toggle('intro-page',!$('landing').hidden);
 $('plansNav').hidden=guest;
 $('agentNav').textContent=guest?(language==='ar'?'نظرة عامة':'Overview'):(language==='ar'?'مساحة العمل':'Workspace');
 $('socialNav').textContent=language==='ar'?'المجتمع':'Social';
 $('center').replaceChildren();
 $('walletNav').hidden=!state.wallet;$('walletNav').textContent=language==='ar'?'المحفظة':'Wallet';
 $('adminNav').hidden=!state.user?.admin;$('plansNav').textContent=language==='ar'?'الباقات':'Plans';$('adminNav').textContent=language==='ar'?'الإدارة':'Admin';
 for(const [id,selected] of [['agentNav',!$('desk').hidden||!$('landing').hidden],['socialNav',social||community],['plansNav',plans],['adminNav',admin||adminRewards],['walletNav',wallet||demo||creator]]){if(selected)$(id).setAttribute('aria-current','page');else $(id).removeAttribute('aria-current')}
 if(social)feed().catch(report);
 if(community)groups.show($('center')).catch(report);
 if(wallet)walletView.open($('center')).catch(report);
 if(demo)pages.wallet().catch(report);
 if(creator)creatorView.show($('center')).catch(report);
 if(adminRewards)creatorView.admin($('center')).catch(report);
 if(plans)pages.plans().catch(report);
 if(admin)pages.admin().catch(report);
 const inline=!$('landing').hidden;
 const form=$('authForm');
 const container=inline?$('quickAccess'):$('auth');
 if(form.parentElement!==container){
   form.reset();
   $('authError').textContent='';
   googleLocale='';
   container.append(form,$('authTools'));
 }
 const signingUp=authPage?location.hash==='#signup':inline&&!enrollmentPaused();
 if(register!==signingUp){
   $('authError').textContent='';
   $('authStatus').textContent='';
   $('password').value='';
 }
 register=signingUp;
 authLabels();
 const modal=guest&&authPage&&stateReady&&!inline;
 if(modal&&!$('auth').open){
   $('auth').showModal();
   $('handle').focus();
 }else if(!modal&&$('auth').open)$('auth').close();
 onWorkspaceEntry();
}
function authLabels(){
 const paused=enrollmentPaused();
 const launch=document.querySelector('.pitch-actions .launch');
 launch.setAttribute('href',paused?'#login':'#signup');
 launch.querySelector('[data-copy]').textContent=paused?authCopy('تسجيل الدخول','Sign in'):authCopy('إنشاء حساب','Create account');
 document.querySelector('.guest-signup').hidden=paused;
 document.querySelector('.welcome-actions').hidden=paused&&!register;
 $('authSwitch').hidden=paused&&!register;
 $('enrollmentNotice').hidden=!paused||register;
 $('enrollmentNotice').textContent=authCopy('التسجيل متوقف مؤقتًا. ادخل بحسابك الحالي.','New registrations are paused. Sign in with your existing account.');
 const closed=register&&(!stateReady||state.passwordSignup===false);
 $('authPasswordFields').hidden=$('authGo').hidden=closed;
 $('handle').disabled=$('password').disabled=closed;
 if(closed){$('password').value='';$('handle').removeAttribute('aria-invalid')}
 renderGoogleButton();
 const action=t(register?'signUp':'signIn');
 $('authTitle').textContent=$('authGo').textContent=action;
 $('authSwitch').textContent=t(register?'existing':'newAccount');
 for(const link of document.querySelectorAll('.welcome-actions a')){
   if(link.hash===(register?'#signup':'#login'))link.setAttribute('aria-current','true');
   else link.removeAttribute('aria-current');
 }
 const ar=language==='ar';
 $('authTools').hidden=Boolean(state.user)||!['#signup','#login'].includes(location.hash);
 $('authCheck').textContent=authCopy('فحص الاتصال','Check connection');
 $('handle').placeholder=ar?'اسم المستخدم':'Username';
 $('password').placeholder=ar?'كلمة المرور':'Password';
 $('handle').title=t('handleLabel');
 if($('handle').hasAttribute('aria-invalid'))showHandleHint(true);
 $('password').title=t('passLabel');
 $('close').setAttribute('aria-label',language==='ar'?'إغلاق':'Close');$('password').autocomplete=register?'new-password':'current-password';
}
let appsUI;
$('launchApps').onclick=async()=>{
 const current=state.user?.handle;
 if(!current||$('submit').disabled)return;
 try{
   const {lordApps}=await import('./lord-apps.js');
   if(state.user?.handle!==current||$('desk').hidden||document.querySelector('dialog[open]'))return;
   appsUI??=lordApps({
     request,language:()=>language,owner:()=>state.user?.handle,
     prepare:e=>{if(!navigator.connection?.saveData&&state.user?.membership?.tokens?.remaining!==0)prepareTask(e)},
     privateBrowser:()=>{if($('openBrowser').hidden)return notify(language==='ar'?'المتصفح غير متاح':'Browser unavailable');$('openBrowser').click()},
     studio:(tab,seed)=>studioUI.open(tab,tab==='files'&&seed?.appBrief?seed:'',seed).catch(report),
     generate:prompt=>{creativeUI.open('image');$('mediaPrompt').value=prompt},
     async vision(title,file,active){
       const expectedHandle=state.user?.handle,requestId=crypto.randomUUID();
       const current=()=>active()&&expectedHandle&&state.user?.handle===expectedHandle;
       if(!current()||!state.inference)throw Error('vision_unavailable');
       // One new, metered vision turn. Never bind the result to an existing chat
       // or replay the request during recovery from a broken stream.
       const payload={title,file,expectedHandle,requestId};
       let answer='';
       try{
         const result=await receiveChat({
           submit:(signal,tick)=>chatStream(payload,delta=>{answer+=delta},refreshUsage,signal,tick),
           active:current,lookup:()=>request('/api/chat/status?id='+encodeURIComponent(requestId))
         });
         if(!current())throw Error('inactive');
         if(result.truncated)throw Error('incomplete');
         if(!Object.hasOwn(result,'truncated')&&result.thread&&result.id){
           const saved=await request('/api/conversation?'+new URLSearchParams({id:result.thread,focus:result.id}));
           const item=saved.entries.find(x=>x.id===result.id&&x.mode==='reply');
           if(!current()||!item||item.truncated)throw Error('incomplete');
           answer=item.result;
         }
         if(!answer.trim())throw Error('incomplete');
         return answer;
       }finally{refreshUsage()}
     },
     stage:stageTask
   });
   appsUI.open();
 }catch(err){report(err)}
};
const studioUI=taskStudio({prepareTask,request,video,openChatSource,lang:()=>language,user:()=>state.user,refresh:load,show:id=>runs.open(id),report});
const showBrowser=privateBrowser({request,language:()=>language,owner:()=>state.user?.handle});
function render(){
 showBrowser(state);studioUI.sync();
 guestExperience.render(language);video.refresh();runs.sync();
 $('runsButton').lastElementChild.textContent=language==='ar'?'مهامي':'My tasks';
 for(const id of ['runsButton','openBrowser','openStudio']){
   const control=$(id);
   control.title=control.textContent.trim();
   control.setAttribute('aria-label',control.title);
 }
 $('imageSample').textContent=language==='ar'?'تجربة صورة ألوان':'Try a sample image';
 $('attachmentLabel').textContent=language==='ar'?'إرفاق مستند أو صورة':'Attach a document or image';
 $('removeChatFile').textContent=language==='ar'?'إزالة المرفق':'Remove attachment';
 $('pdfPagesLabel').textContent=language==='ar'?'صفحات PDF (اختياري)':'PDF pages (optional)';
 $('pdfPages').placeholder=language==='ar'?'٣ أو ٣–٨':'3 or 3–8';
 $('pdfHint').textContent=language==='ar'?'اترك الحقل فارغًا لإرسال كل الصفحات. الحد ١٠٠ صفحة، منها ٣ ممسوحة ضوئيًا كحد أقصى.':'Leave blank for all pages. Up to 100 pages, including at most 3 scanned pages.';
 if(!$('pdfError').hidden)pdfError($('pdfError').dataset.code);
 $('privacyLink').textContent=language==='ar'?'سياسة الخصوصية':'Privacy Policy';
 $('privacyLink').href=language==='ar'?'/privacy-ar.html':'/privacy.html';
 $('deletionLink').textContent=language==='ar'?'طلب حذف الحساب':'Request account deletion';
 $('deletionLink').href='/delete-account.html?lang='+language;
 $('blogLink').textContent=language==='ar'?'مدونة Lord AI':'Lord AI Blog';
 document.documentElement.lang=language;document.documentElement.dir=language==='ar'?'rtl':'ltr';
 $('lang').textContent=language==='ar'?'EN':'عربي';
 for(const id of ['spaceLabel','heading','subtitle','leftLabel','rightLabel','historyHeading','compareTool','freeTool','feedTitle','postLabel','publish','handleLabel','passLabel']) $(id).textContent=t(id);
 for(const [id,ar,en] of [['extraLabel','وسائط واستطلاع','Media and poll'],['photoLabel','صورة','Photo'],['altLabel','وصف الصورة','Photo description'],['pollLabel','استطلاع ٢٤ ساعة · اكتب من خيارين إلى أربعة، كل خيار في سطر','24-hour poll · 2–4 choices, one per line']])$(id).textContent=language==='ar'?ar:en;
 $('post').placeholder=t('postedAs');displayAccount();composer();history();route();
}
function auth(view='login', example){
 const hash=view==='signup'?'#signup':'#login';
 const switching=['#login','#signup'].includes(location.hash);
 const authFrom=switching?(window.history.state?.authFrom||'#agent'):(location.hash||'#agent');
 const navigation=window.history;
 const selectedExample=example??(switching?navigation.state?.example:null);
 if(switching)navigation.replaceState({authFrom,fromLink:navigation.state?.fromLink,example:selectedExample},'',hash);
 else navigation.pushState({authFrom,fromLink:true,example:selectedExample},'',hash);
 $('authError').textContent='';route();
 if(!$('landing').hidden){
   $('quickAccess').scrollIntoView({block:'nearest'});
   ($('handle').disabled?$('googleButton'):$('handle')).focus({preventScroll:true});
 }
}
function dismissAuth(){
 if(window.history.state?.fromLink){window.history.back();return;}
 window.history.replaceState(null,'',window.history.state?.authFrom||'#agent');route();
}
document.addEventListener('click',event=>{
 const link=event.target.closest('a[href="#signup"],a[href="#login"]');
 if(!link||event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
 event.preventDefault();auth(link.hash.slice(1));
});
$('auth').addEventListener('cancel',event=>{event.preventDefault();dismissAuth();});
$('auth').addEventListener('close',()=>{$('authForm').reset();$('authError').textContent='';});

$('useExample').onclick=()=>auth(enrollmentPaused()?'login':'signup',guestExperience.example());
function startExample(example){
 if(!example)return;
 const {kind,prompt,left,right}=example;
 resetForm();mode='agent';tool=kind==='compare'?'compare':'';
 $('prompt').value=prompt;composer();
 if(tool){$('left').value=left;$('right').value=right;}
 $('prompt').focus();
 notify(language==='ar'?'المثال جاهز للتعديل. مفيش مهمة اتشغّلت تلقائيًا.':'Example ready to edit. Nothing has been run automatically.');
}
function applyState(next){
 if(state.user&&next.user?.handle!==state.user.handle){
   privacy.reset();resetForm();pendingChat=null;pendingCompare=null;currentThread=null;
 }
 if(next.user?.handle!==state.user?.handle){appsUI?.close();conversationsUI.clear();chatWarmup.stop();preparation=null;chatDelivery=null;voiceUI.clear();creativeUI.reset();}
 state=next;
 language=resolveLanguage(state.user);
 if(!stateReady)$('authGo').disabled=false;
 stateReady=true;
 $('brand').textContent=state.brand;document.title=state.brand;render();
}
async function load(){applyState(await request('/api/state'));}
$('account').onclick=async()=>{if(!state.user)return auth();if(confirm(t('confirmOut'))){try{await request('/api/logout',{});clearNativeGoogle();lastChat(state.user.handle,null);pages.reset();video.reset();focusEntry=null;sourceEntry=null;currentThread=null;pendingChat=null;pendingCompare=null;mode='agent';resetForm();$('postForm').reset();await load()}catch(e){report(e)}}};
$('close').onclick=dismissAuth;
$('authSwitch').onclick=()=>auth(register?'login':'signup');
let googleLibrary,linkNonce='',linkRevision=0;
let googleLocale='',googleChallenge=null,googleTimer;
const nativeGoogle=()=>window.LordGoogle||window.webkit?.messageHandlers?.LordGoogle;
function clearNativeGoogle(){
 try{window.LordGoogle?.postMessage(JSON.stringify({action:'clear'}))}catch{}
}
function nativeButton(parent,nonce,receive,failed){
 const control=node('button',authCopy('المتابعة باستخدام Google','Continue with Google'),'native-google');
 control.type='button';
 control.onclick=async()=>{
   if(control.disabled)return;
   control.disabled=true;
   const message=JSON.stringify({clientId:state.googleClientId,nonce});
   const bridge=nativeGoogle();
   let timeout;
   try{
     const result=await Promise.race([
       new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('timeout')),120000)}),
       window.LordGoogle?new Promise((resolve,reject)=>{
         bridge.onmessage=event=>{
           try{
             const value=JSON.parse(event.data);
             if(value.nonce===nonce)resolve(value);
           }catch{reject(Error('invalid'))}
         };
         bridge.postMessage(message);
       }):bridge.postMessage(message)
     ]);
     const value=typeof result==='string'?JSON.parse(result):result;
     if(value.nonce!==nonce)throw Error('invalid');
     if(value.error==='cancelled')return;
     if(!value.credential)throw Error('unavailable');
     await receive({credential:value.credential});
   }catch{failed()}
   finally{clearTimeout(timeout);control.disabled=false}
 };
 parent.replaceChildren(control);
}
let firebaseLoading;
function firebaseButton(parent,nonce,receive,failed){
 const control=node('button',authCopy('جارٍ تجهيز Google…','Loading Google…'),'native-google');
 control.type='button';
 control.disabled=true;
 parent.replaceChildren(control);
 const config=state.googleFirebase;
 // Initialize before the click so that the popup keeps its user gesture.
 firebaseLoading??=Promise.all([
   import('https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js'),
   import('https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js')
 ]).then(([app,sdk])=>{
   const auth=sdk.initializeAuth(app.initializeApp(config,'lord-login'),{
     persistence:sdk.inMemoryPersistence,popupRedirectResolver:sdk.browserPopupRedirectResolver
   });
   return {auth,sdk};
 }).catch(error=>{firebaseLoading=null;throw error});
 const active=()=>parent.contains(control);
 const timer=setTimeout(()=>{if(active())failed()},20000);
 firebaseLoading.then(({auth,sdk})=>{
   clearTimeout(timer);
   if(!active())return;
   control.textContent=authCopy('المتابعة باستخدام Google','Continue with Google');
   control.disabled=false;
   control.onclick=async()=>{
     if(control.disabled||!active())return;
     control.disabled=true;
     const signup=register;
     const provider=new sdk.GoogleAuthProvider();
     provider.setCustomParameters({prompt:'select_account'});
     auth.languageCode=language;
     try{
       const result=await sdk.signInWithPopup(auth,provider);
       let idToken;
       try{idToken=await result.user.getIdToken()}
       finally{await sdk.signOut(auth)}
       if(active()&&signup===register)await receive({credential:{provider:'firebase-google',nonce,idToken}});
     }catch(error){
       if(!active()||['auth/popup-closed-by-user','auth/cancelled-popup-request'].includes(error?.code))return;
       if(error?.code==='auth/popup-blocked'){
         control.textContent=authCopy('اسمح بالنوافذ المنبثقة وحاول تاني','Allow pop-ups and retry Google');
       }else failed();
     }finally{control.disabled=false}
   };
 },()=>{clearTimeout(timer);if(active())failed()});
}
function ensureGoogle(loaded,failed){
 const identity=window.google?.accounts?.id;
 if(identity)return identity;
 if(!googleLibrary){
   const script=document.createElement('script');
   script.src='https://accounts.google.com/gsi/client';
   script.onerror=()=>{script.remove();googleLibrary=null;};
   googleLibrary=script;
   document.head.append(script);
 }
 googleLibrary.addEventListener('load',loaded,{once:true});
 googleLibrary.addEventListener('error',failed,{once:true});
 return null;
}
function clearGoogleButton(){
 clearTimeout(googleTimer);
 googleLocale='';
 googleChallenge=null;
 $('googleButton').replaceChildren();
}
function renderGoogleButton(){
 const access=$('googleAccess'),button=$('googleButton');
 const clientId=state.googleClientId;
 const closed=register&&state.passwordSignup===false;
 const native=!webGoogleAllowed();
 access.hidden=Boolean(state.user)||(!clientId&&!closed);
 if(access.hidden){clearGoogleButton();return}
 $('googleOr').hidden=closed;
 $('googleOr').textContent=authCopy('أو','or');
 $('googleHint').hidden=!clientId;
 $('googleHint').textContent=register
   ?authCopy('عندك حساب بكلمة مرور؟ سجّل الدخول أولًا واربط Google من أمان الحساب عشان تحتفظ بمحادثاتك.','Already use a password? Sign in first and link Google in Account security to keep your chats.')
   :authCopy('استخدم Google لو حسابك مربوط، أو ادخل بكلمة المرور.','Use Google if linked, or sign in with your password.');
 if(!clientId||native&&!nativeGoogle()){
   clearGoogleButton();
   button.textContent=!clientId?authCopy('إنشاء حساب جديد متوقف مؤقتًا.','New registrations are paused.')
     :authCopy('حدّث التطبيق أو افتح lordai.net في المتصفح للمتابعة باستخدام Google.','Update the app or open lordai.net in your browser to continue with Google.');
   return;
 }
 if(googleLocale===language&&googleChallenge?.clientId===clientId)return;
 const current=googleChallenge?.clientId===clientId?googleChallenge:null;
 googleLocale=language;
 button.textContent=authCopy('جارٍ تجهيز Google…','Loading Google…');
 function retry(){
   clearGoogleButton();
   const again=node('button',authCopy('تعذّر تحميل Google. حاول مجددًا','Google unavailable. Retry'));
   again.type='button';again.onclick=renderGoogleButton;
   button.replaceChildren(again);
 }
 function show(challenge){
   if(challenge!==googleChallenge||state.user)return;
   clearTimeout(googleTimer);
   googleTimer=setTimeout(()=>{
     if(googleChallenge!==challenge)return;
     clearGoogleButton();
     if(!document.hidden)renderGoogleButton();
   },Math.max(0,challenge.renewAt-Date.now()));
   const receive=async({credential})=>{
     if(challenge!==googleChallenge||state.user||$('authGo').disabled)return;
     clearGoogleButton();
     button.textContent=authCopy('جارٍ تسجيل الدخول…','Signing in…');
     await authenticate('/api/auth/google',{credential,verifier:challenge.verifier,signup:register});
     if(!state.user)renderGoogleButton();
   };
   const failed=()=>{if(googleChallenge===challenge)retry()};
   if(native)return nativeButton(button,challenge.nonce,receive,failed);
   if(state.googleFirebase)return firebaseButton(button,challenge.nonce,receive,failed);
   const identity=window.google?.accounts?.id;
   if(!identity)return retry();
   if(!challenge.initialized){
     identity.initialize({client_id:clientId,nonce:challenge.nonce,auto_select:false,callback:receive});
     challenge.initialized=true;
   }
   button.replaceChildren();
   identity.renderButton(button,{type:'standard',theme:'outline',size:'large',text:'continue_with',locale:language});
 }
 if(current){
   if(current.nonce)show(current);
   return;
 }
 const verifier=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
 const challenge=googleChallenge={clientId,verifier};
 const failed=()=>{if(challenge===googleChallenge)retry()};
 const start=async()=>{
   if(challenge!==googleChallenge)return;
   try{
     challenge.renewAt=Date.now()+9*60000;
     challenge.nonce=(await request('/api/auth/google/start',{verifier})).nonce;
     if(!challenge.nonce)throw Error('invalid');
     show(challenge);
   }catch{failed()}
 };
 clearTimeout(googleTimer);
 googleTimer=setTimeout(failed,25000);
 if(native||state.googleFirebase||ensureGoogle(start,failed))start();
}
document.addEventListener('visibilitychange',()=>{
 if(!document.hidden&&!state.user&&stateReady&&state.googleClientId&&!googleChallenge)renderGoogleButton();
});
$('authCheck').onclick=async()=>{
 const signup=register, status=$('authStatus'), button=$('authCheck');
 if(state.user||button.disabled||$('authGo').disabled)return;
 button.disabled=true;
 status.removeAttribute('data-failed');
 status.textContent=authCopy('جارٍ فحص الاتصال…','Checking connection…');
 try{
   // Never read or submit either input while testing the route.
   const result=await request(signup?'/api/register':'/api/login',{check:true});
   if(result?.ready!==true)throw Error('unexpected_reply');
   if(register===signup)status.textContent=authCopy('الاتصال جاهز. الفحص ما بعتش أي بيانات دخول.','Connection ready. No login details were sent.');
 }catch(error){
   if(register===signup){
     status.toggleAttribute('data-failed',true);
     status.textContent=authFailure(error);
   }
 }finally{button.disabled=false;}
};
async function authenticate(path,payload){
 if(state.user||$('authGo').disabled)return;
 const example=window.history.state?.example;
 $('authGo').disabled=true;
 $('authTools').hidden=true;
 $('authStatus').textContent='';
 $('authGo').textContent=language==='ar'?'لحظة…':'Please wait…';
 $('authError').textContent='';
 let accepted=false;
 try{
   const result=await request(path,payload);
   if(result?.ok!==true)throw Error('unexpected_reply');
   accepted=true;
   $('password').value='';
   // Retry only the read if a successful signup was followed by a transient outage.
   const next=await request('/api/state').catch(error=>{
     if(error.message==='verification'||(error.status&&error.status<500))throw error;
     return request('/api/state');
   });
   if(!next.user)throw Error('session_missing');
   if(payload.handle && next.user.handle!==payload.handle.trim().toLowerCase()){
     $('authForm').reset();
     $('authError').textContent=authCopy('الجلسة اتغيّرت في تبويب تاني. راجع الحساب المفتوح قبل ما تكمّل.','Session changed in another tab. Check which account is open before continuing.');
     return;
   }
   $('authForm').reset();
   window.history.replaceState(null,'','#agent');
   applyState(next);
   window.scrollTo(0,0);
   startExample(example);
 }catch(error){
   if(accepted){
     const message=path==='/api/register'
       ?authCopy('اتعمل حسابك. حدّث الصفحة أو سجّل الدخول لفتح مساحة العمل.','Account created. Refresh or sign in to open your workspace.')
       :authCopy('تم قبول الدخول. تأكد إن الكوكيز مسموحة وحدّث الصفحة.','Sign-in accepted. Allow cookies and refresh the page.');
     if(state.user)notify(message);
     else{
       if(path==='/api/register')auth('login');
       $('authError').textContent=message;
     }
   }else{
     if(error.message==='signup_closed'){state.passwordSignup=false;authLabels()}
     $('authError').textContent=authFailure(error);
     $('authTools').hidden=false;
   }
 }finally{
   $('authGo').disabled=false;
   $('authGo').textContent=t(register?'signUp':'signIn');
 }
}
const securityText=(arabic,english)=>language==='ar'?arabic:english;
function securityStatus(ar,en){$('linkGoogleStatus').textContent=securityText(ar,en);}
function resetGoogleLink(){
 linkRevision++;
 linkNonce='';
 $('linkGoogleButton').replaceChildren();
 $('linkPasswordForm').reset();
 $('linkContinue').disabled=false;
 $('linkPasswordForm').hidden=state.googleLink!=='available';
}
$('securityAccess').onclick=()=>{
 if(!state.user)return;
 resetGoogleLink();securityStatus('','');
 $('securityTitle').textContent=securityText('أمان الحساب','Account security');
 $('securityClose').setAttribute('aria-label',securityText('إغلاق','Close'));
 $('securityPassLabel').textContent=securityText('كلمة مرور Lord AI الحالية','Current Lord AI password');
 $('linkContinue').textContent=securityText('تأكيد كلمة المرور ثم اختيار Google','Verify password and choose Google');
 $('securityHelp').textContent=state.googleLink==='linked'
   ? securityText('حساب Google مربوط بالفعل. كلمة مرور Lord AI ما زالت تعمل لو كان الحساب اتعمل بيها.','Google is connected. Your Lord AI password still works if this account was created with one.')
   : securityText('اربط Google بحسابك الحالي عشان ترجع لنفس محادثاتك. مش هنضم حسابين لبعض.','Link Google to this account to keep the same workspace. Separate accounts are not merged.');
 const google=(webGoogleAllowed()||nativeGoogle())&&state.googleLink;
 $('securityHelp').hidden=!google;
 $('linkPasswordForm').hidden=!google||google!=='available';
 const generation=linkRevision,owner=state.user.handle,area=$('sessionList');
 area.replaceChildren();
 $('accountSecurity').showModal();
 let deviceRequest=0;
 async function sessions(action='list',deviceId){
   const requestId=++deviceRequest;
   const {items}=await request('/api/account/sessions',{action,deviceId,confirm:action==='revokeOthers'||action==='revoke'});
   if(requestId!==deviceRequest||generation!==linkRevision||owner!==state.user?.handle||!$('accountSecurity').open)return;
   area.replaceChildren(node('strong',securityText('الأجهزة المسجّل عليها الدخول','Signed-in devices')));
   for(const x of items){
     const card=node('article','','work-source'),title=node('strong',x.device+(x.current?securityText(' · الجهاز الحالي',' · This device'):''));
     card.append(title);
     if(x.started)card.append(node('small',securityText('تسجيل الدخول ','Signed in ')+new Date(x.started).toLocaleString()));
     if(!x.current&&x.last_seen)card.append(node('small',securityText('آخر نشاط تقريبي ','Last active around ')+new Date(x.last_seen).toLocaleString()));
     card.append(node('small',securityText('انتهاء الجلسة ','Expires ')+new Date(x.expires).toLocaleString()));
     if(!x.current&&x.deviceId){
       const one=node('button',securityText('الخروج من هذا الجهاز','Sign out this device'));
       one.type='button';
       one.onclick=async()=>{
         if(!confirm(securityText('إنهاء جلسة ','End session on ')+x.device+'?'))return;
         one.disabled=true;
         try{await sessions('revoke',x.deviceId)}
         catch(e){if(e.message==='not_found')sessions().catch(report);else report(e)}
         finally{one.disabled=false}
       };
       card.append(one);
     }
     area.append(card);
   }
   if(items.length>1){
     const b=document.createElement('button');b.type='button';
     b.textContent=securityText('الخروج من الأجهزة الأخرى','Sign out other devices');
     b.onclick=()=>{if(confirm(b.textContent+'?'))sessions('revokeOthers').catch(report)};
     area.append(b);
   }
 }
 sessions().catch(report);
};
$('securityClose').onclick=()=>$('accountSecurity').close();
$('accountSecurity').addEventListener('close',resetGoogleLink);
$('linkPasswordForm').onsubmit=async event=>{
 event.preventDefault();
 $('linkContinue').disabled=true;
 securityStatus('','');
 const generation=++linkRevision;
 try{
   const password=$('securityPass').value;
   $('securityPass').value='';
   const {nonce}=await request('/api/auth/google-link/start',{password});
   if(generation!==linkRevision||!$('accountSecurity').open)return;
   linkNonce=nonce;
   $('linkPasswordForm').hidden=true;
   securityStatus('اختار حساب Google اللي عايز تربطه. الكود صالح ٥ دقايق.','Choose the Google account to link. This step expires in 5 minutes.');
   const onError=()=>{
     if(generation!==linkRevision)return;
     resetGoogleLink();securityStatus('تعذّر تحميل Google. جرّب مرة تانية.','Google could not load. Please try again.');
   };
   function showButton(){
     if(linkNonce!==nonce||generation!==linkRevision||!$('accountSecurity').open)return;
     const receive=async ({credential})=>{
       if(linkNonce!==nonce||generation!==linkRevision||!$('accountSecurity').open)return;
       linkNonce='';$('linkGoogleButton').replaceChildren();
       try{
         await request('/api/auth/google-link/complete',{credential});
         if(generation!==linkRevision)return;
         state.googleLink='linked';
         resetGoogleLink();
         $('securityHelp').textContent=securityText('حساب Google بقى مربوط. شغلك وكلمة مرورك زي ما هم.','Google is connected. Your workspace and password are unchanged.');
         securityStatus('تم الربط.','Google connected.');
       }catch(error){
         if(generation!==linkRevision)return;
         resetGoogleLink();
         if(error.message==='google_conflict')
           securityStatus('الربط غير متاح: حساب Google مستخدم بالفعل أو عندك ربط قائم. مفيش حسابات اتمسحت أو اتدمجت.','Cannot link: this Google account is in use or a link already exists. No accounts were merged.');
         else securityStatus('الربط ما تمّش. ابدأ من تأكيد كلمة المرور.','Could not link. Start again by confirming your password.');
       }
     };
     if(!webGoogleAllowed())return nativeButton($('linkGoogleButton'),nonce,receive,onError);
     if(state.googleFirebase)return firebaseButton($('linkGoogleButton'),nonce,receive,onError);
     const identity=window.google?.accounts?.id;
     if(!identity)return onError();
     identity.initialize({client_id:state.googleClientId,nonce,auto_select:false,callback:receive});
     identity.renderButton($('linkGoogleButton'),{type:'standard',theme:'outline',size:'large',text:'continue_with',locale:language});
   }
   if(!webGoogleAllowed()||state.googleFirebase||ensureGoogle(showButton,onError))showButton();
 }catch(error){
   if(generation!==linkRevision)return;
   resetGoogleLink();
   if(error.message==='credentials')securityStatus('كلمة مرور Lord AI مش صحيحة.','Incorrect Lord AI password.');
   else securityStatus('تعذّر بدء الربط. جرّب مرة تانية بعد شوية.','Could not start linking. Try again later.');
 }
};
function showHandleHint(submitted=false){
 const input=$('handle'), value=input.value, ar=language==='ar';
 let hint='';
 if(value.includes('@')){
   hint=ar?'اكتب اسم مستخدم من غير البريد الإلكتروني، زي sara.ali.':'Enter a username such as sara.ali. Email addresses aren’t accepted here.';
 }else if(value.startsWith('.')||value.includes('..')||(submitted&&value.endsWith('.'))){
   hint=ar?'النقطة بين أجزاء الاسم فقط، من غير نقطتين ورا بعض.':'Use single dots between parts of your username.';
 }else if(/[^a-zA-Z0-9_.]/.test(value)||(submitted&&!input.validity.valid)){
   hint=t('handleLabel');
 }
 if(hint)input.setAttribute('aria-invalid','true');
 else input.removeAttribute('aria-invalid');
 $('authError').textContent=hint;
}
$('handle').addEventListener('input',()=>showHandleHint());
$('handle').addEventListener('invalid',()=>showHandleHint(true));
$('authForm').addEventListener('reset',()=>$('handle').removeAttribute('aria-invalid'));
$('authForm').onsubmit=event=>{
 event.preventDefault();
 if(register&&state.passwordSignup===false)return;
 authenticate(register?'/api/register':'/api/login',{handle:$('handle').value,password:$('password').value});
};
$('lang').onclick=async()=>{
 const next=language==='ar'?'en':'ar', member=state.user;
 if(!member){
   guestLanguage=next;
   rememberGuestLanguage(next);
 }else{
   member.language=next;
   $('lang').disabled=true;
 }
 language=next;
 render();
 if(!member)return;
 try{
   await request('/api/preferences/language',{language:next,handle:member.handle});
 }catch{
   if(state.user?.handle===member.handle)notify(next==='ar'?'تعذّر حفظ اللغة في حسابك.':'Could not save your language to your account.');
 }finally{$('lang').disabled=false;}
};
window.addEventListener('languagechange',()=>{
 const next=resolveLanguage(state.user);
 if(next!==language){language=next;render();}
});
document.documentElement.dataset.theme=stored('theme')==='dark'?'dark':'light';
$('theme').onclick=()=>{const next=document.documentElement.dataset.theme==='dark'?'light':'dark';document.documentElement.dataset.theme=next;remember('theme',next)};
function switchMode(next){
 if(next===mode)return;
 if((tool||task.hasFiles()||$('chatFile').files.length)&&!mayReplace())return;
 const carry=tool?'':$('prompt').value;resetForm();$('prompt').value=carry;mode=next;composer();
 if(next==='chat'&&!carry.trim())prepareConversation();
 else prepareWorkspace();
}
$('localApp').onclick=()=>{
 const appBrief=$('prompt').value;
 if(!$('appChoice').hidden&&!$('localApp').hidden&&appRequest(appBrief))studioUI.open('files',{appBrief,target:$('appChoiceSelect').value}).catch(report);
};
$('agentMode').onclick=()=>switchMode('agent');
$('chatMode').onclick=()=>switchMode('chat');
$('workspaceModes').addEventListener('keydown',event=>{
 if(event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
 const first=$('agentMode'),last=$('chatMode'),rtl=language==='ar';
 const target={Home:first,End:last,ArrowLeft:rtl?last:first,ArrowRight:rtl?first:last}[event.key];
 if(!target)return;
 event.preventDefault();
 if(event.repeat)return;
 target.click();
 // A cancelled attachment warning keeps focus on the original mode.
 $('workspaceModes').querySelector('[aria-pressed=true]').focus({preventScroll:true});
});
$('runsButton').onclick=()=>state.user?runs.open():auth();
$('freeTool').onclick=()=>{
 if(tool==='compare'&&($('left').value||$('right').value)&&!mayReplace())return;
 if(tool==='reconcile'&&task.hasFiles()&&!mayReplace())return;
 $('workForm').reset();tool='';task.back();composer();$('prompt').focus();
};
$('compareTool').onclick=()=>changeTool('compare');
$('reconcileTool').onclick=()=>changeTool('reconcile');
$('draftIdea').onclick=()=>startIdea('حوّل الملاحظات دي لخطة مرتبة حسب الأولوية، وحدد الخطوة الجاية لكل بند. [اكتب ملاحظاتك هنا]','Turn these notes into a prioritized plan with next steps. [Add your notes]');
$('siteIdea').onclick=()=>startIdea('صمّم صفحة هبوط لـ[اسم المشروع ووصفه] تعرض المميزات وطريقة البدء.','Design a landing page for [project name and description] with benefits and getting started steps.');
function selectedPages(){return $('pdfPages').disabled?'':$('pdfPages').value}
function pdfError(code=''){
 const error=$('pdfError');
 error.dataset.code=code;error.hidden=!code;error.textContent=code?t(code):'';
 $('pdfPages').setAttribute('aria-invalid',String(!!code));
}
function chatFileChanged(){
 privacy.invalidate();
 const file=$('chatFile').files[0];
 $('samplePreview').hidden=true;
 $('removeChatFile').hidden=!file;
 $('pdfPages').value='';
 $('pdfOptions').hidden=$('pdfPages').disabled=!file||!/\.pdf$/i.test(file.name);
 pdfError();
}
function clearChatFile(){$('chatFile').value='';chatFileChanged()}
$('removeChatFile').onclick=clearChatFile;
$('chatFile').onchange=chatFileChanged;
// Cancelling the device picker may leave the previous file selected.
$('chatFile').oncancel=()=>{if(!$('chatFile').files.length)chatFileChanged()};
$('pdfPages').oninput=()=>{privacy.invalidate();pdfError()};
$('pdfPages').onkeydown=e=>{if(e.key==='Enter')e.preventDefault()};
$('imageSample').onclick=()=>{
 if(!mayReplace())return;
 const canvas=$('samplePreview'),ctx=canvas.getContext('2d');
 const choices=['#d62f36','#058142','#154bad','#ecbb13','#8126c7'];
 for(let i=0;i<3;i++){
   const color=choices.splice(Math.floor(Math.random()*choices.length),1)[0];
   ctx.fillStyle=color;ctx.fillRect(110*i,0,110,108);
 }
 const owner=state.user?.handle;
 canvas.toBlob(blob=>{
   if(!blob||owner!==state.user?.handle||mode!=='chat')return;
   const transfer=new DataTransfer();transfer.items.add(new File([blob],'sample.jpg',{type:'image/jpeg'}));
   $('chatFile').files=transfer.files;chatFileChanged();canvas.hidden=false;
   $('prompt').value=language==='ar'?'اذكر ألوان المربعات من اليسار لليمين بالترتيب.':'Name the colors of the squares in order from left to right.';
   $('prompt').focus();
 },'image/jpeg');
};
$('workForm').onsubmit=async e=>{
 e.preventDefault();if(!state.user)return auth();if($('submit').disabled)return;
 $('submit').disabled=$('saveTask').disabled=true;
 $('agentError').hidden=true;
 let preview,chatAttempt,submitted=false,approvedOwner;
 try{
 const cmp=mode==='agent'&&tool==='compare';
 const owner=state.user.handle,targetThread=currentThread,submittedMode=mode,submittedText=$('prompt').value;
 const selectedFile=mode==='chat'?$('chatFile').files[0]:null;
 const pages=selectedPages(),originalTool=tool,version=privacy.revision,inference=state.inference,agentReady=state.agentReady;
 const stillEditing=()=>version===privacy.revision&&state.user?.handle===owner&&mode===submittedMode&&
   originalTool===tool&&currentThread===targetThread&&$('prompt').value===submittedText&&
   (submittedMode==='chat'?state.inference===inference&&$('chatFile').files[0]===selectedFile&&selectedPages()===pages:state.agentReady===agentReady);
 if(mode==='agent'&&!cmp){
   const run=tool==='reconcile'||(state.agentReady&&e.submitter!==$('saveTask'));
   const ready=await task.payload(submittedText,run,stillEditing);
   if(!ready||!stillEditing()||task.changed(ready.revision))return;
   const {path,data,revision}=ready;
   // A second tab can replace the session cookie without changing this
   // page's identity. Bind reviewed attachments to the approving account.
   if(privacy.enabled&&(data.file||data.left)){
     approvedOwner=owner;data.expectedHandle=approvedOwner;
   }
   if(run)$('submit').setAttribute('aria-busy','true');
   submitted=true;
   const response=await request(path,data);
   if(state.user?.handle!==owner)return;
   const same=stillEditing()&&!task.changed(revision);
   if(same)resetForm();
   if(response.review)await studioUI.open('reviews');
   else if(run&&same&&!$('desk').hidden)runs.open(response.id).catch(report);
   else notify(t('saved'));
   await load();return;
 }
 let responseThread;
 let file,title=submittedText;
 if(selectedFile){
   try{
     if(privacy.enabled){
       const local=await privateAttachment(selectedFile,pages);
       if(!stillEditing())return;
       const approved=await privacy.review({title,files:[local],draft:!inference},stillEditing);
       if(!approved)return;
       approvedOwner=owner;
       ({file,title}=approved);
     }else file=await documentFile(selectedFile,inference,pages);
   }
   catch(error){
     if(!stillEditing())return;
     if(!['pdf_range','pdf_limit'].includes(error.message))throw error;
     $('chatAttachment').open=true;pdfError(error.message);$('pdfPages').focus();return;
   }
 }
 if(!stillEditing())return;
 submitted=true;
 if(mode==='chat'&&inference){
   if(!pendingChat||pendingChat.title!==title||pendingChat.thread!==currentThread||pendingChat.file?.name!==file?.name||pendingChat.file?.content!==file?.content||JSON.stringify(pendingChat.file?.images)!==JSON.stringify(file?.images))pendingChat={title,file,thread:currentThread,requestId:crypto.randomUUID()};
    // Keep the original File for local recovery checks only, never in the API payload.
    const draft=pendingChat;
    draft.selection=privacy.enabled?undefined:selectedFile;draft.pages=pages;
    const sent={title,file,thread:currentThread,requestId:draft.requestId};
    if(approvedOwner)sent.expectedHandle=approvedOwner;
    if(preparation?.owner===owner&&preparation.mode==='chat'&&preparation.thread===currentThread)sent.prepareId=preparation.prepareId;
    preparation=null;preparationView();
    lastChat(owner,sent.requestId);
    chatAttempt={owner,id:sent.requestId};noteChatDelivery(owner,sent.requestId,null);
    const rail=$('threadRail');
    if(!rail.querySelector('.chat-check-send')){
      const check=chatButton(t('chat_check'),()=>lastChat(owner)&&checkChat(owner,lastChat(owner)));
      check.className='chat-check-send';rail.append(check);
    }
    preview=node('div','','chat-turns live-turn');preview.setAttribute('aria-live','off');
    const mine=node('div','','bubble mine'),reply=node('div','','bubble');
    mine.append(chatText(sent.title));
    const live=chatText(state.user?.membership?.tokens?.enabled?
      (language==='ar'?'بنجهّز المحادثة الخاصة…':'Preparing your private conversation…'):t('chat_wait'));reply.append(node('small','Lord AI'),live);
    preview.append(mine,reply);
    $('messages').append(preview);$('messages').scrollTop=$('messages').scrollHeight;
    let answer='';
    const response=await readChat(sent,delta=>{
      answer+=delta;
      if(!preview.isConnected||state.user?.handle!==owner||mode!=='chat'||currentThread!==targetThread)return;
      live.textContent=answer;
      const messages=$('messages');messages.scrollTop=messages.scrollHeight;
    },()=>{
      if(answer||!preview.isConnected||state.user?.handle!==owner||mode!=='chat'||currentThread!==targetThread)return;
      live.textContent=t('chat_wait');
      refreshUsage();
    },stage=>{
      if(answer||!preview.isConnected||state.user?.handle!==owner||mode!=='chat'||currentThread!==targetThread)return;
      live.textContent=stage==='checking'
        ?authCopy('بنتأكد إن الرد اتحفظ، من غير إعادة الإرسال…','Checking for a saved answer without resending…')
        :authCopy('الرد اتأخر شوية. طلبك لسه قيد المعالجة…','Still working on your reply. No need to resend.');
    });
    responseThread=response.thread;
    if(state.user?.handle===owner&&lastChat(owner)===sent.requestId){noteChatDelivery(owner,sent.requestId,null);lastChat(owner,null);}
    if(pendingChat===draft)pendingChat=null;
 }else {
   const payload=cmp?{mode:'compare',title,left:$('left').value,right:$('right').value}:{mode,title};
   if(cmp){const signature=JSON.stringify(payload);if(pendingCompare?.signature!==signature)pendingCompare={signature,id:crypto.randomUUID()};payload.requestId=pendingCompare.id;}
   if(mode==='chat'){payload.thread=currentThread;payload.file=file;}
   if(approvedOwner)payload.expectedHandle=approvedOwner;
   const response=await request('/api/work',payload);responseThread=response.thread;pendingCompare=null;
 }
 if(state.user?.handle!==owner)return;
 if(stillEditing()){focusEntry=null;if(responseThread)currentThread=responseThread;resetForm();}
 await load();
 if(cmp)$('historyList').querySelector('details')?.setAttribute('open','');
 if(mode!=='chat'||!state.inference)notify(t('saved'));
  }catch(err){
   if(approvedOwner&&err.message==='login'){
     if(chatAttempt&&lastChat(approvedOwner)===chatAttempt.id)lastChat(approvedOwner,null);
     if(state.user?.handle!==approvedOwner)return;
     // The session changed. Drop any private material before refreshing,
     // even if the current account cannot be read while offline.
     privacy.reset();resetForm();pendingChat=null;pendingCompare=null;
     await load().catch(report);
     notify(authCopy('الجلسة اتغيّرت. لم تُحفظ النسخة. راجع الحساب قبل اختيار الملف من جديد.',
       'Session changed. The copy was not saved. Check the account before selecting the file again.'));
     return;
   }
   if(chatAttempt){noteChatDelivery(chatAttempt.owner,chatAttempt.id,err.message);if(mode==='chat')report(err);}
   else if(mode==='agent')task.error(err);else report(err);
 }
 finally{$('submit').removeAttribute('aria-busy');preparation=null;preparationView();if(submitted)refreshUsage();preview?.remove();$('submit').disabled=$('saveTask').disabled=false;}
};
$('postForm').onsubmit=async e=>{e.preventDefault();if(!state.user)return auth();$('publish').disabled=true;try{const payload={body:$('post').value,...pages.socialPostExtras()};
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
 await video.attach(payload);payload.requestId=pages.socialRequestId(payload);await request('/api/posts',payload);video.reset();pages.resetSocialPost();$('postForm').reset();$('postOptions').open=false;await feed();notify(t('posted'))}catch(err){report(err)}finally{$('publish').disabled=false}};
window.addEventListener('hashchange',event=>{
 const authWasOpen=$('auth').open;
 if(['#agent-workspace','#tools'].includes(location.hash))studioUI.sync();
 route();
 if(!authWasOpen&&!$('auth').open&&new URL(event.oldURL).hash!==location.hash)window.scrollTo(0,0);
});
if(!document.body.hasAttribute('data-member')){guestExperience.select(window.history.state?.example?.kind);render();}
load().catch(()=>{
 const retry=node('button',language==='ar'?'إعادة المحاولة':'Retry');
 retry.type='button';retry.onclick=()=>location.reload();
 $('notice').replaceChildren(t('network')+' ',retry);
});

if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js').catch(()=>{});

// Refresh only the work history while a private task is pending; keep editors intact.
let checkingJobs=false;
setInterval(async()=>{
 if(checkingJobs||document.hidden||$('desk').hidden||!state.user||!state.work.some(item=>['queued','running'].includes(item.job)))return;
 const handle=state.user.handle,version=historyVersion;
 checkingJobs=true;
 try{
   const latest=await request('/api/state');
   if(version===historyVersion&&state.user?.handle===handle&&latest.user?.handle===handle){
     state.work=latest.work;history();
   }
 }catch{}finally{checkingJobs=false;}
},5000);

// Android resizes the layout around the IME. WKWebView can resize only the
// visual viewport. Keep Send reachable without scrolling the prompt offscreen.
let editorFrame;
function fitEditor(){
 if(document.activeElement!==$('prompt')||editorFrame)return;
 editorFrame=requestAnimationFrame(()=>{
   editorFrame=0;
   const field=$('prompt'),view=window.visualViewport;
   if(document.activeElement!==field||innerWidth>820||(view&&view.scale!==1))return;
   const top=view?.offsetTop||0,height=view?.height||innerHeight;
   const nav=document.querySelector('header nav').getBoundingClientRect();
   const bottom=Math.min(top+height,nav.height?nav.top:Infinity);
   const delta=Math.min($('submit').getBoundingClientRect().bottom+10-bottom,
     field.getBoundingClientRect().top-top-10);
   if(delta>0)window.scrollBy({top:Math.ceil(delta),behavior:'instant'});
 });
}
$('prompt').addEventListener('focus',fitEditor);
window.addEventListener('resize',fitEditor);
window.visualViewport?.addEventListener('resize',fitEditor);
if('ResizeObserver' in window){
 const editorLayout=new ResizeObserver(fitEditor);
 editorLayout.observe($('workForm'));
 editorLayout.observe($('prepareStatus').parentElement);
}
