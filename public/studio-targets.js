// Only a small enum travels with an app. No device fingerprinting, external
// lookups or raw model-supplied build settings.
export function targetOptions(t){
  return [['auto',t('اختيار تلقائي','Choose for me')],['web',t('ويب · أي جهاز','Web · any device')],
    ['android','Android'],['ios','iPhone / iPad'],['mobile','Android + iOS'],
    ['desktop',t('كمبيوتر','Desktop')],['all',t('كل المنصات','All platforms')]];
}
const plain=s=>s.normalize('NFKD').replace(/[\p{M}ـ]/gu,'').toLowerCase();
function positive(value){
  return plain(value).replace(/(?:\b(?:no|not|without|except)\s+|(?:مش|بدون|بلاش|غير)\s+)(?:for |لل|ال)?(?:android|ios|iphone|ipad|web|desktop|windows|linux|macos|اندرويد|ايفون|ايباد|ويب|كمبيوتر)/gu,' ');
}
export function inferTarget(value){
  const s=positive(value);
  if(/كل (?:ال)?(?:اجهزه|اجهزة|منصات)|جميع المنصات|\ball platforms\b/.test(s))return 'all';
  const ios=/ايفو?ن|ايباد|\b(?:iphone|ipad|ipados|ios|swiftui|xcode)\b/.test(s);
  const android=/اندرويد|اندرو يد|\b(?:android|apk|aab|kotlin)\b/.test(s);
  const desktop=/كمبيوتر|ويندوز|لينكس|سطح المكتب|لابتوب|ماك بوك|\b(?:desktop|windows|macos|macbook|linux|laptop|pc)\b/.test(s);
  const web=/الويب|متصفح|(?:^|\s)ويب|\b(?:pwa|web|browser)\b/.test(s);
  if(ios||android)return desktop||web?'all':ios&&android?'mobile':ios?'ios':'android';
  if(desktop)return web?'all':'desktop';
  return web?'web':null;
}

export function targetFor(value,selected='auto'){
  if(!targetOptions((a,b)=>b).some(([k])=>k===selected))throw Error('app');
  return selected==='auto'?inferTarget(value)||'web':selected;
}

// Avoid intercepting questions, software engineering tasks or an explicit
// request for another format. Studio can still be chosen manually.
export function appRequest(text){
  if(typeof text!=='string'||!text.trim()||text.length>1500)return false;
  const s=positive(text).trim();
  // A job application, assets for an existing app and account support are
  // requests for the regular agent, even when a platform is mentioned.
  if(/^(?:هل |اقدر |ينفع |ممكن اعرف |(?:do|does|did|can|could|should|would|must) (?:i|we|he|she|they|it)\b|(?:is|are|what|when|where|which|who)\b)/.test(s)||
    /\b(?:job|visa|college|grant|loan|scholarship|school|rental|employment) application\b|\bapplication (?:form|letter|essay|status)\b|(?:\b(?:logos?|ads?|advertisement|icons?|landing page|mockup|banner|campaign|copywriting|video|script|account|post|email|illustration|images?)\b.*\b(?:app|application)\b)|\bapp (?:icon|logo|description|store listing|screenshot|name|review|account)\b/.test(s)||
    /(?:لوجو|شعار|ايقون|بنر|اعلان|حملة|صورة|صوره|فيديو|بوست|وصف|اسم|حساب|بروفايل|منشور|تصميم واجهة).*(?:تطبيق|ابلكيشن)|(?:على|علي|في|من|داخل)\s+(?:ال)?(?:تطبيق|ابلكيشن)(?:\s|$)/.test(s))return false;
  if(/\b(?:explain|why|how|ideas?|plan|tutorial|compare|don't|dont|avoid|never|not|code|api|debug|test|audit|review|existing|repository|backend|react|python|website|csv|excel|report|word|pdf|slides|game|json|login|payments?|multiplayer|ecommerce|marketplace|database|authentication|tutorials?|social network)\b|https?:|(?:ازاي|اشرح|مقارن|افكار|خطه |خطة |دليل |تقرير|بلاش|متعملش|ماتعملش|مش عاي|مش عاو|مراجعة|مراجعه|كود|لعبة|لعبه|اكسل|بايثون|موقع |اصلح|الحالي|تسجيل دخول|قاعدة بيانات|متجر الكتروني|دفع الكتروني|شبكة اجتماعية|العاب|دردش)|(?:^|\s)(?:كيف|لا)\s/.test(s))return false;
  return /(?:اعمل|صمم|ابني|ابنى|انش[ايء]|برمج|عايز|عاوز|محتاج|جهز|اريد|تعمل|تبني|\b(?:build|make|create|design|generate|want|need)\b)/.test(s)&&
    /(?:تطبيق|ابلكيشن|حاسب[ةه]|لوح[ةه] (?:ل|تحكم|متابع)|برنامج (?:ل|حساب|ادار)|\b(?:app|application|calculator|tracker|dashboard|pwa)\b)/.test(s);
}

export function appInstruction(value,selected='auto',preset='auto'){
  if(!['auto','tasks','ledger','multi','calculator','register'].includes(preset))throw Error('app');
  const template=preset==='auto'?'':preset==='multi'?' Use multiple pages.':' Use app='+preset+'.';
  const target=selected==='auto'?inferTarget(value):targetFor(value,selected);
  const choice=target?'target='+target:'Pick target web(default)/ios/android/desktop/mobile/all';
  return 'Return only JSON for Lord Studio. '+choice+'.'+template+' {"title":"App","language":"ar","theme":"mint","target":"'+(target||'web')+'","app":"tasks","columns":["Task"],"rows":[]}. ar/en, mint/night/sunset. For more tools add "home":"First","pages":[{app,title,columns,rows}] (1-5, no nesting). No data. tasks 1 label, register 1-6, ledger unit + ["البيان","المبلغ"], calculator 2 labels + unit + operation sum/product/difference/ratio. No code.';
}

export function appTargetFromTask(title){
  const [brief,format]=title.split('\n\nReturn only JSON for Lord Studio. ');
  return format?.match(/^target=(ios|android|desktop|web|mobile|all)\./)?.[1]||inferTarget(brief);
}

// One predictable, non-destructive edit at a time. Unsupported requests
// leave the draft intact, including any data typed in the preview.
export function editInstruction(text){
  const prompt=text.trim(),s=plain(prompt);
  const rename=prompt.match(/^(?:rename(?: (?:the )?app)?(?: to)?|(?:غيّر|غير|عدّل|عدل|خلي|سم[هي]) (?:اسم|عنوان)(?: التطبيق|ه)?(?: الى| إلى| لـ)?)\s+(.{1,100})$/iu);
  if(rename)return {title:rename[1].trim()};
  const add=s.match(/^(?:add|append|اضف|ضيف|زود)\s+(?:a |an |new )?(?:صفحة |صفحه |تبويب |شاشة )?(?:لل|ل|ال)?(مهام|المهام|عملاء|العملاء|مخزون|المخزون|مصروفات|مصاريف|مبيعات|حاسبة|حاسبه|سجل|tasks?|customers?|inventory|sales|expenses|calculator|register)(?: (?:page|tab|screen))?$/u);
  if(add){
    const kind=add[1].replace(/^ال/,'');
    return {page:/عملاء|customer/.test(kind)?'customers':/مخزون|inventory/.test(kind)?'inventory':
      /حاسب|calculator/.test(kind)?'calculator':/مهام|task/.test(kind)?'tasks':/سجل|register/.test(kind)?'register':'ledger'};
  }
  const theme=s.match(/^(?:(?:make it|switch to|use|غير|خلي|خليه|خليها|خلي اللون|غير اللون|خلي التصميم|الوضع)\s+)?(?:ال|ل)?(ليلي|داكن|غامق|نعناعي|برتقالي|غروب|dark|night|sunset|mint)(?: mode| theme)?$/);
  if(theme)return {theme:/غروب|برتقالي|sunset/.test(theme[1])?'sunset':/نعناعي|mint/.test(theme[1])?'mint':'night'};
  return null;
}
