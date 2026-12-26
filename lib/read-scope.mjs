// The owner's task is the only source of destinations. This is a narrow
// read grant, independent of DNS pinning and OpenClaw's network policy.
export function publicReadUrl(raw){
  if(typeof raw!=='string'||raw.length>700||!/^https:\/\/[a-z0-9.-]+(?:\/[a-z0-9._~/-]*)?$/i.test(raw)||
     /\/(?:\.|\.\.)(?:\/|$)/.test(raw))return null;
  try{
    const u=new URL(raw);
    if(!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(u.hostname)||
       /(?:^|\.)(?:local|localdomain|internal|intranet|home|private|lan|arpa|onion|invalid|test|localhost|corp|lordai\.net)$/i.test(u.hostname)||
       /(?:^|[./_-])(?:admin|account|login|logout|sign[-_]?(?:in|out|up)|auth|oauth|private|reset|verify|callback|unsubscribe|subscribe|invite|accept|activate|confirm|delete|remove|edit|update|create|new|upload|send|share|token|key|password|pay|cart|checkout|buy|billing|purchase|transfer|redeem|cancel|revoke|download|api|redirect)(?:[./_-]|$)/i.test(u.hostname+u.pathname)||
       /[a-z0-9_-]{48,}/i.test(u.pathname))return null;
    return u.href;
  }catch{return null}
}
const intent=/\b(?:open|visit|browse|read|compare|summari[sz]e|research|extract|check|inspect|look up|find|review|analy[sz]e|search|heading|title)\b|(?:^|\s)و?(?:[اأ]فتح|افتح|زور|تصفح|ادخل|اقر[أا]|لخص|استخرج|ابحث|قارن|شوف|راجع|حلل|هات|عنوان)/iu;
const negative=/\b(?:do not|don['’]t|never|avoid|without|no tools)\s+(?:open|visit|browse|read|click|use|tools|browsing)|\bno tools\b|(?:^|\s)(?:لا ت|متفتح|ما تفتح|بدون أدوات|من غير أدوات)/iu;
export function scopedOpen(title,detail){
  if(typeof title!=='string'||!intent.test(title)||negative.test(title))return false;
  let steps;
  try{steps=JSON.parse(detail)}catch{return false}
  if(!Array.isArray(steps)||steps.length!==1)return false;
  const s=steps[0];
  if(s?.action!=='open'||Object.keys(s).some(k=>!['action','targetUrl','url','target','profile','timeoutMs'].includes(k))||
     s.target!==undefined&&s.target!=='host'||s.profile!==undefined&&s.profile!=='openclaw'||
     (s.targetUrl!==undefined)===(s.url!==undefined))return false;
  const address=publicReadUrl(s.targetUrl??s.url);
  if(!address)return false;
  for(const [,url] of title.matchAll(/(?:^|[\s(])((?:https:\/\/)[^\s<>"']+)/giu)){
    if(publicReadUrl(url.replace(/[),،؛!]+$/u,''))===address)return true;
  }
  return false;
}

// Route direct single-page questions through the existing signed reader.
// Leave multi-step, contextual and file-producing tasks with the main agent.
export function directRead(title){
  if(typeof title!=='string'||title.length>1150||negative.test(title)||/[\r\n]/.test(title))return title;
  const m=/^(?:(?:please )?(?:open|read|visit|browse)(?: the)?(?: website| site| page)?|(?:لو سمحت )?(?:افتح|إفتح|زور|ادخل|اقرأ|تصفح)(?: لي|لي)?(?: على| علي)?(?: موقع| صفحة)?)\s+((?:https:\/\/)?[a-z0-9.-]+(?:\/[a-z0-9._~/-]*)?)(?:[،,]?\s+(.+))?$/iu.exec(title);
  if(!m)return title;
  const url=publicReadUrl(/^https:/i.test(m[1])?m[1]:'https://'+m[1]);
  const question=m[2]||'';
  if(!url||/https?:|\w+\.\w+|\b(?:click|type|fill|download|file|save|create|then|screenshot|sign|send|submit|upload|buy|post|publish|csv|code)\b|اضغط|دوس|اكتب|نز[ّل]|سجل|ملف|بعدها|سكرين|صورة|انشر|ابعت|اشتري|احفظ/iu.test(question))return title;
  if(question&&!/\b(?:heading|title|summary|summari[sz]e|tell me|what|describe|extract|report|read)\b|عنوان|قولي|قول لي|قل لي|لخص|اقرأ|استخرج|ايه|إيه/iu.test(question))return title;
  const ar=/[\u0600-\u06ff]/.test(title[0]);
  return (ar?'اقرأ الصفحة ':'Read page ')+url+'\n'+(question||(ar?'ما عنوان الصفحة؟':'What is the page title?'));
}
