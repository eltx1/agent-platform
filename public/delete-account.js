const $=id=>document.getElementById(id);
let ar=(new URL(location.href).searchParams.get('lang')||navigator.language).startsWith('ar');
const t=(arabic,english)=>ar?arabic:english;
let account,failed=false,busy=false;
function render(){
  document.documentElement.dir=ar?'rtl':'ltr';document.documentElement.lang=ar?'ar':'en';
  $('switchLanguage').textContent=t('English','عربي');
  $('title').textContent=t('طلب حذف الحساب','Request account deletion');
  document.title=$('title').textContent+' · Lord AI';
  $('scope').textContent=t('اطلب من Lord AI حذف حسابك وبياناتك الشخصية المرتبطة به، بما فيها ملفك ومحادثاتك ومهامك وملفاتك ومحتواك على المجتمع وجلسات المتصفح.',
    'Ask Lord AI to delete your account and associated personal data, including your profile, chats, tasks, files, social content and browser sessions.');
  $('review').textContent=t('يراجع الفريق كل طلب قبل الحذف. إرسال الطلب لا يمسح البيانات فورًا. قد تُحفظ السجلات اللازمة للأمان أو منع الاحتيال أو المحاسبة عند وجود التزام قانوني.',
    'The team reviews each request before deletion. Sending a request does not immediately erase your data. Records required for security, fraud prevention or accounting may be retained where legally necessary.');
  $('lostAccess').textContent=t('مش قادر تدخل حسابك؟ راسل الدعم عشان يساعدك في إثبات ملكيتك للحساب. ما تبعتش كلمة السر أو أكواد التحقق.',
    "Can't sign in? Contact support for help verifying ownership. Never send passwords or verification codes.");
  $('privacyLink').textContent=t('سياسة الخصوصية','Privacy Policy');
  $('privacyLink').href=t('/privacy-ar.html','/privacy.html');
  $('back').textContent=t('العودة إلى Lord AI','Back to Lord AI');
  $('signIn').textContent=t('تسجيل الدخول','Sign in to Lord AI');
  $('retry').textContent=t('إعادة المحاولة','Retry');
  $('retry').hidden=!failed;
  $('signIn').hidden=account!==null||failed;
  $('deletion').hidden=!account||Boolean(account.requested)||failed;
  $('send').textContent=t('إرسال طلب الحذف','Submit deletion request');
  $('send').disabled=busy||!account||$('confirmHandle').value!==account.handle;
  $('label').textContent=t('للتأكيد اكتب اسم المستخدم بدون @','Type your username without @ to confirm');
  $('noticeText').textContent=failed?t('تعذّر التحقق من حالة الطلب. حدّث الحالة قبل المحاولة مجددًا.','Unable to confirm the request. Refresh its status before trying again.'):
    !account?t('سجّل الدخول لتأكيد ملكية الحساب، ثم اختر «طلب حذف الحساب» أسفل الصفحة. لا تحتاج إلى تثبيت التطبيق.',
      'Sign in to verify account ownership, then select “Request account deletion” at the bottom of the page. No app installation is needed.'):
    account.acknowledged?t('طلبك قيد المراجعة. الحساب لم يُحذف بعد.','Your request is under review. Your account has not been deleted yet.'):
    account.requested?t('استلمنا طلب الحذف. يمكنك متابعة حالته هنا.','Deletion requested. You can check its status here.'):
    t('الحساب الحالي ','Signed in as ')+'@'+account.handle;
}
async function update(submit=false){
  if(busy)return;
  busy=true;$('send').disabled=true;
  try{
    const response=await fetch('/api/account/deletion',{cache:'no-store',redirect:'error',...(submit?
      {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({confirmHandle:$('confirmHandle').value})}:{})});
    if(!response.ok&&response.status!==401)throw Error();
    account=response.status===401?null:await response.json();
    failed=false;
  }catch{failed=true;account=undefined}
  finally{busy=false;$('confirmHandle').value='';render()}
}
$('deletion').onsubmit=e=>{e.preventDefault();if(account&&!account.requested&&$('confirmHandle').value===account.handle)update(true)};
$('confirmHandle').oninput=()=>{$('send').disabled=busy||!account||$('confirmHandle').value!==account.handle};
$('retry').onclick=()=>update();
$('switchLanguage').onclick=()=>{ar=!ar;render()};
window.addEventListener('pageshow',()=>update());
