// Classify just the owner's instruction and trusted envelope metadata. No
// attachment text, assistant output, tool payloads or extra model requests.
export const kinds=['simple','reasoning','coding','browser','document','json','summary','review'];
export function taskKind(prompt,{attachment=false,format='txt'}={}){
  const s=String(prompt??'').slice(0,16000).normalize('NFKC').toLowerCase()
    .replace(/[\p{M}\u0640\p{Cf}]/gu,'').replace(/[إأآٱ]/g,'ا').replace(/\s+/g,' ');
  if(/\b(browse|navigate|visit|scrape|click|web search|search (the )?(web|internet)|read page|open (the )?(url|page|site|website|browser|https?))\b|تصفح|ابحث (علي|على|في) (الويب|النت|الانترنت)|افتح (ال)?(رابط|موقع|صفحة|متصفح|https?)|اقرا الصفحة|اضغط على/.test(s))return 'browser';
  // The agent designs a declarative project. Select the existing structured
  // output pool even when the initial brief contains "build a ... app".
  if(format==='txt'&&s.includes('return only json for lord studio. ')&&s.endsWith('no code.'))return 'json';
  if(format==='site'||/\b(cod(e|ing)|debug|refactor|implement|typescript|javascript|python|rust|sql|html|css|unit tests?|write a (function|script)|build a (site|website|app))\b|برمج|كود|بايثون|سكريبت|دالة|انشئ موقع|اعمل موقع|اصلح الخطا/.test(s))return 'coding';
  if(format==='json'||/\bjson\b|جيسون/.test(s))return 'json';
  if(/\b(summari[sz]e|summary|condense|tl;dr|brief overview)\b|لخص|تلخيص|اختصر|ملخص/.test(s))return 'summary';
  if(attachment||format==='csv'||/\b(pdf|document|xlsx|docx|spreadsheet|csv|attachment)\b|مستند|الملف|المرفق|الفاتورة|العقد|اكسل/.test(s))return 'document';
  if(s.length>600||/\b(analy[sz]e|analysis|reasoning|prove|compare|derive|strategy|trade-?offs|step by step|solve)\b|تحليل|حلل|قارن|مقارنة|بعمق|استنتاج|برهن|استراتيج|استدلال|حل المسالة/.test(s))return 'reasoning';
  return 'simple';
}
