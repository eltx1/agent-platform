// Only these declarative fields cross the preview boundary. Also used by the
// server before saving a draft and by the self-contained, offline HTML file.
export function readApp(value){
  const invalid=()=>{throw Error('app')};
  if(typeof value!=='string'||value.length>64000)invalid();
  const spec=JSON.parse(value);
  const clean=(s,n)=>typeof s==='string'&&s.trim()&&s.length<=n&&
    !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(s)&&!/[\ud800-\udfff]/u.test(s);
  const keys=['app','title','columns','rows','unit','operation'];
  const object=x=>x&&typeof x==='object'&&!Array.isArray(x);
  if(!object(spec)||!['ar','en'].includes(spec.language)||!['mint','sunset','night'].includes(spec.theme))invalid();
  if(spec.target!==undefined&&!['ios','android','mobile','web','desktop','all'].includes(spec.target))invalid();
  if(spec.pages===undefined){
    if(spec.home!==undefined)invalid();
  }else if(!Array.isArray(spec.pages)||!spec.pages.length||spec.pages.length>5||!clean(spec.home,100))invalid();
  // A flat list. Extra pages cannot embed children or override the common theme.
  for(const page of [spec,...(spec.pages||[])]){
    const allowed=page===spec?[...keys,'language','theme','home','pages','target']:keys;
    if(!object(page)||Object.keys(page).some(k=>!allowed.includes(k)))invalid();
    const {app,title,columns,rows,unit,operation}=page;
    if(!['ledger','tasks','register','calculator'].includes(app)||!clean(title,100)||
       !Array.isArray(columns)||!columns.length||columns.length>6||columns.some(c=>!clean(c,36))||
       !Array.isArray(rows)||rows.length>200)invalid();
    if((app==='ledger'||app==='calculator')?!clean(unit,12):unit!==undefined)invalid();
    if(app==='calculator'){
      if(!['sum','product','difference','ratio'].includes(operation)||columns.length!==2||rows.length)invalid();
    }else if(operation!==undefined)invalid();
    if((app==='tasks'&&columns.length!==1)||(app==='ledger'&&columns.length!==2))invalid();
    for(const row of rows){
      if(!Array.isArray(row))invalid();
      if(app==='ledger'){
        if(row.length!==3||!clean(row[0],90)||!['in','out'].includes(row[1])||
           !Number.isSafeInteger(row[2])||row[2]<1||row[2]>999999999999)invalid();
      }else if(app==='tasks'){
        if(row.length!==2||!clean(row[0],90)||typeof row[1]!=='boolean')invalid();
      }else if(row.length!==columns.length||row.some(cell=>!clean(cell,90)))invalid();
    }
  }
  return spec;
}

// Preserve the original wire format for one page, including all old drafts.
// In the visual editor each view is the same flat type, so reordering also
// moves the rows, headers, unit and operation of the former first page.
export function appPages({language,theme,target,home,title,pages,...first}){
  return [{...first,title:home||title},...(pages||[])];
}
export function appBook({language,theme,title,target},[first,...rest]){
  return {...first,language,theme,title,...(target?{target}:{}),...(rest.length?{home:first.title,pages:rest}:{})};
}
export function multiBrief(text){
  return /(?:متعدد[ةه]?\s*(?:ال)?(?:صفحات|شاشات|تبويبات)|صفحتين|شاشتين|صفحات|تبويبات|multi[\s-]?(?:page|view|tab)|\b(?:pages|tabs|screens)\b)/iu.test(text);
}
export function appIntent(text){
  return typeof text==='string'&&/(?:لوح[هة]|حاسب[هة]|تطبيق|ابلكيشن|متعقب|سجل|\b(?:app|application|pwa|dashboard|calculator|tracker)\b)/i.test(text)&&
    /(?:اعمل|اعملي|اعمللي|أعمل|صمم|ابني|ابنى|أنش|انش|عايز|عاوز|أنشئ|اريد|أريد|محتاج|جهز|build|make|create|design)/i.test(text);
}

export function fromBrief(value,t,preset='auto'){
  const text=value.trim().replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu,' ');
  const ar=/[\u0600-\u06ff]/.test(text)||!text&&t(true,false);
  const tr=(a,b)=>ar?a:b;
  const theme=/داكن|غامق|ليلي|أسود|اسود|dark|night/i.test(text)?'night':/برتقالي|داف[ئي]|orange|warm/i.test(text)?'sunset':'mint';
  if(preset==='multi'||preset==='auto'){
    const choices=[
      ['ledger',/مصاريف|مصروف|إيراد|ايراد|ربح|رباح|ميزاني|دخل|نفقات|مبيعات|profit|income|revenue|budget|expenses?|sales|ledger/i],
      ['customers',/عملاء|عميل|customers?|clients?/i],
      ['inventory',/مخزون|منتج|inventory|stock/i],
      ['tasks',/مهام|واجب|مذاكر|\b(?:tasks?|checklist|todo|study)\b/i],
      ['calculator',/حاسب[هة]|ضرب|نسب|calculat|multiply|ratio|percentage/i],
      ['register',/حقول|أعمدة|اعمدة|columns|fields|سجل(?!\s+(?:ال)?(?:عملاء|مخزون))|(?<!customer )(?<!inventory )register/i]
    ];
    const selected=choices.filter(([,pattern])=>pattern.test(text)).map(([kind])=>kind);
    if(preset==='multi'||multiBrief(text)||selected.filter(k=>k!=='register').length>1&&!/(?:columns|fields|حقول|أعمدة|اعمدة)/i.test(text)){
      if(!selected.length)selected.push('ledger','tasks','register');
      if(selected.length===1)selected.push(selected[0]==='tasks'?'register':'tasks');
      const title=text.match(/(?:باسم|بعنوان|called|named)\s+["«“]?([^"»”\n،,]{1,100})/iu)?.[1]?.trim()||tr('لوحة العمل','Workspace');
      const settings={title,theme,language:ar?'ar':'en'};
      return readApp(JSON.stringify(appBook(settings,selected.map(type=>newPage(type,settings.language,text)))));
    }
  }
  const app=preset!=='auto'?preset:
    /مصاريف|مصروف|إيراد|ايراد|ربح|رباح|ميزاني|دخل|نفقات|مبيعات|profit|income|revenue|budget|expenses?|sales|ledger/i.test(text)?'ledger':
    /مهام|واجب|مذاكر|\b(?:tasks?|checklist|todo|study)\b/i.test(text)?'tasks':
    /حاسب[هة]|ضرب|نسب|حساب|calculat|multiply|ratio|percentage/i.test(text)?'calculator':'register';
  const names={ledger:tr('الأرباح والمصاريف','Profits & expenses'),tasks:tr('قائمة المهام','Task list'),
    calculator:tr('حاسبة','Calculator'),register:tr('السجل','Register')};
  const title=text.match(/(?:باسم|بعنوان|called|named)\s+["«“]?([^"»”\n،,]{1,100})/iu)?.[1]?.trim()||
    (app==='register'&&text?text.slice(0,90).toWellFormed():names[app]);
  const spec={app,title,theme,language:ar?'ar':'en',rows:[]};
  if(app==='ledger'){
    spec.columns=tr(['البيان','المبلغ'],['Description','Amount']);
    spec.unit=/ريال|\bSAR\b/i.test(text)?'SAR':/درهم|\bAED\b/i.test(text)?'AED':/يورو|\bEUR\b|€/i.test(text)?'EUR':
      /دولار|\bUSD\b|\$/i.test(text)?'USD':/جنيه|\bEGP\b/i.test(text)?'EGP':tr('EGP','USD');
  }else if(app==='tasks')spec.columns=[tr('المهمة','Task')];
  else if(app==='calculator'){
    spec.columns=tr(['القيمة الأولى','القيمة الثانية'],['First number','Second number']);
    spec.operation=/ضرب|multiply|product/i.test(text)?'product':/فرق|طرح|subtract|difference/i.test(text)?'difference':
      /نسب|ratio|percent/i.test(text)?'ratio':'sum';
    spec.unit=spec.operation==='ratio'?'%':tr('وحدة','units');
  }else{
    const fields=text.split(/(?:حقول|أعمدة|اعمدة|fields|columns)\s*[:：]?\s*/i)[1]?.split(/[,،]/).map(s=>s.trim());
    spec.columns=fields?.length&&fields.length<=6&&fields.every(c=>c&&c.length<=36)?fields:
      /عملاء|عميل|customers?|clients?/i.test(text)?tr(['الاسم','وسيلة التواصل','الحالة'],['Name','Contact','Status']):
      /مخزون|منتج|inventory|stock/i.test(text)?tr(['الصنف','الكمية','السعر'],['Item','Quantity','Price']):
      tr(['الاسم','التفاصيل'],['Name','Details']);
  }
  return readApp(JSON.stringify(spec));
}

export function newPage(type,language,context=''){
  const t=(ar,en)=>language==='ar'?ar:en;
  const kind=['customers','inventory'].includes(type)?'register':type;
  const names={customers:t('العملاء','Customers'),inventory:t('المخزون','Inventory'),register:t('السجل','Register'),
    ledger:t('الأرباح والمصاريف','Profits & expenses'),tasks:t('المهام','Tasks'),calculator:t('حاسبة','Calculator')};
  const hint=type==='register'?context.match(/(?:حقول|أعمدة|اعمدة|fields|columns).*/i)?.[0]||'':kind==='register'?names[type]:context;
  const [page]=appPages(fromBrief(t('صفحة ','Page ')+hint,t,kind));
  return {...page,title:names[type]};
}

// Self-contained by design. Called only inside the sandbox or in an exported file.
// All variables derived from a model or a user are rendered via textContent.
function runApp(spec,changed,validate,start=0){
  const {language,title,theme}=spec;
  const ar=language==='ar',t=(a,b)=>ar?a:b;
  const format=(x,places=2)=>x.toLocaleString(ar?'ar-EG':'en-US',{minimumFractionDigits:places,maximumFractionDigits:places});
  document.documentElement.lang=language;document.documentElement.dir=ar?'rtl':'ltr';
  document.title=title;document.body.className=theme;
  const node=(tag,text,cls)=>{
    const el=document.createElement(tag);
    if(text!==undefined)el.textContent=text;
    if(cls)el.className=cls;
    return el;
  };
  const action=(name,fn)=>{
    const b=node('button',name);b.type='button';b.onclick=fn;return b;
  };
  const main=node('main');
  document.body.replaceChildren(node('small','LORD  /  STUDIO'),node('h1',title),main);
  let updateSummary;
  function commitPage(page,next){
    const previous=page.rows;
    page.rows=next;
    try{validate(JSON.stringify(spec))}
    catch{page.rows=previous;return false}
    changed(spec);updateSummary?.();
    return true;
  }
  if(!spec.pages)return runPage(spec,main,commitPage,node,action,t,format);
  const nav=node('nav'),pages=[spec,...spec.pages],views=[];
  nav.setAttribute('aria-label',t('صفحات التطبيق','App pages'));
  const overview=node('details'),stats=node('div',undefined,'overview');
  overview.append(node('summary',t('ملخص كل الصفحات','All pages at a glance')),stats);
  main.before(nav,overview);
  updateSummary=()=>{
    const cards=[];
    for(const [i,page] of pages.entries()){
      const card=node('div');
      let value;
      if(page.app==='ledger'){
        const net=page.rows.reduce((n,[,kind,amount])=>n+(kind==='in'?amount:-amount),0);
        value=t('صافي الربح ','Net profit ')+format(net/100)+' '+page.unit;
      }else if(page.app==='tasks'){
        value=t('المهام المكتملة ','Tasks complete ')+format(page.rows.filter(r=>r[1]).length,0)+t(' من ',' of ')+format(page.rows.length,0);
      }else if(page.app==='calculator'){
        value=page.columns[0]+{sum:' + ',difference:' − ',product:' × ',ratio:' ÷ '}[page.operation]+page.columns[1]+(page.operation==='ratio'?' × 100':'');
      }else value=t('عدد الصفوف ','Rows ')+format(page.rows.length,0);
      card.append(node('small',i?page.title:spec.home),node('bdi',value));cards.push(card);
    }
    stats.replaceChildren(...cards);
  };
  updateSummary();
  function activate(index){
    for(const [i,item] of views.entries()){
      if(i===index){
        item.button.setAttribute('aria-current','page');
        if(!item.panel.hasChildNodes())runPage(pages[i],item.panel,commitPage,node,action,t,format);
      }else item.button.removeAttribute('aria-current');
      item.panel.hidden=i!==index;
    }
  }
  for(const [i,page] of pages.entries()){
    const label=i?page.title:spec.home;
    const button=action(label,()=>activate(i)),panel=node('div');
    panel.setAttribute('role','region');panel.setAttribute('aria-label',label);
    panel.id='page-'+i;button.setAttribute('aria-controls',panel.id);
    button.dir='auto';nav.append(button);main.append(panel);views.push({button,panel});
  }
  activate(Number.isInteger(start)&&start>=0&&start<pages.length?start:0);
}

function runPage(page,mount,commitPage,node,action,t,format){
  const {app,columns,unit,operation}=page;
  let rows=page.rows;
  const controls=node('section'),summary=node('div',undefined,'stats'),list=node('div'),note=node('p','');
  mount.append(summary,controls,note,list);
  summary.setAttribute('aria-live','polite');note.setAttribute('role','status');
  const field=(name,numeric=false)=>{
    const label=node('label',name),input=node('input');label.append(input);controls.append(label);
    if(numeric)input.inputMode='decimal';
    input.dir='auto';input.maxLength=numeric?15:90;input.autocomplete='off';return input;
  };
  const stat=(name,value,cls='')=>{
    const card=node('div',undefined,cls);card.append(node('span',name),node('bdi',value));summary.append(card);
  };
  const decimal=s=>s.trim().replace(/[٠-٩]/g,d=>String(d.charCodeAt(0)-1632)).replace(/[۰-۹]/g,d=>String(d.charCodeAt(0)-1776)).replace(/[٫,]/,'.');
  if(app==='calculator'){
    const fields=columns.map(name=>field(name,true));
    const calculate=()=>{
      const values=fields.map(x=>decimal(x.value));
      const [a,b]=values.map(Number);
      summary.replaceChildren();
      const ok=values.every(s=>/^-?\d{1,10}(?:\.\d{1,4})?$/.test(s))&&!(operation==='ratio'&&!b);
      if(!ok)return stat(t('النتيجة','Result'),'—');
      const total={sum:a+b,difference:a-b,product:a*b,ratio:a/b*100}[operation];
      stat(t('النتيجة','Result'),format(total)+' '+unit,'total');
    };
    const symbol={sum:'+',product:'×',ratio:'÷ × 100',difference:'−'}[operation];
    note.textContent=operation==='ratio'?columns[0]+' ÷ '+columns[1]+' × 100':columns[0]+' '+symbol+' '+columns[1];
    fields.forEach(x=>x.oninput=calculate);calculate();return;
  }
  const ledger=app==='ledger',tasks=app==='tasks';
  const inputs=columns.map((name,i)=>field(name,ledger&&i===1));
  const kind=node('select');
  if(ledger){
    const label=node('label',t('النوع','Type'));kind.setAttribute('aria-label',label.textContent);label.append(kind);controls.append(label);
    kind.add(new Option(t('إيراد','Income'),'in'));kind.add(new Option(t('مصروف','Expense'),'out'));
  }
  function commit(next,redraw=true){
    if(!commitPage(page,next)){
      note.textContent=t('راجع الحقول وحجم التطبيق. الحد ٢٠٠ صف في الصفحة.','Check the fields and app size. Maximum 200 rows per page.');return false;
    }
    rows=page.rows;note.textContent='';if(redraw)draw();return true;
  }
  let editing=-1;
  const submit=action(t('إضافة','Add'),add),cancel=action(t('إلغاء','Cancel'),reset);
  cancel.hidden=true;
  function reset(){
    editing=-1;submit.textContent=t('إضافة','Add');cancel.hidden=true;
    inputs.forEach(x=>x.value='');note.textContent='';draw();inputs[0].focus();
  }
  function edit(i){
    editing=i;submit.textContent=t('حفظ التعديل','Save edit');cancel.hidden=false;
    const row=rows[i];
    inputs.forEach((x,j)=>x.value=ledger&&j===1?(row[2]/100).toFixed(2):row[j]);
    if(ledger)kind.value=row[1];
    note.textContent='';draw();inputs[0].focus();
  }
  function add(){
    const values=inputs.map(f=>f.value.trim());
    const bad=values.indexOf('');
    if(bad>=0)return inputs[bad].focus();
    let row=values;
    if(ledger){
      const amount=decimal(values[1]);
      const [whole,fraction='']=amount.split('.');
      const cents=Number(whole)*100+Number(fraction.padEnd(2,'0'));
      if(!/^\d{1,10}(?:\.\d{1,2})?$/.test(amount)||cents<=0){
        note.textContent=t('اكتب مبلغًا موجبًا بمنزلتين عشريتين كحد أقصى.','Use a positive amount with up to two decimal places.');return inputs[1].focus();
      }
      row=[values[0],kind.value,cents];
    }else if(tasks)row=[values[0],editing>=0&&rows[editing][1]];
    const next=editing<0?[...rows,row]:rows.map((r,i)=>i===editing?row:r);
    if(commit(next,false)){find.value='';reset()}
  }
  controls.append(submit,cancel);
  controls.onkeydown=e=>{if(e.key==='Enter'&&inputs.includes(e.target)&&!e.isComposing)add()};
  const find=node('input');find.type='search';find.placeholder=t('فلترة السجل…','Filter rows…');
  find.setAttribute('aria-label',find.placeholder);find.oninput=draw;list.before(find);
  function draw(){
    list.replaceChildren();summary.replaceChildren();find.hidden=!rows.length;
    if(ledger){
      const money=n=>format(n/100)+' '+unit;
      const incoming=rows.reduce((n,[,kind,x])=>kind==='in'?n+x:n,0);
      const outgoing=rows.reduce((n,[,kind,x])=>kind==='out'?n+x:n,0);
      stat(t('الإيرادات','Income'),money(incoming));stat(t('المصاريف','Expenses'),money(outgoing));
      stat(t('صافي الربح','Net profit'),money(incoming-outgoing),incoming>=outgoing?'total':'loss');
    }else if(tasks){
      const done=rows.filter(r=>r[1]).length;
      stat(t('المتبقي','Remaining'),rows.length-done);stat(t('المكتمل','Completed'),done,'total');
      const bar=node('progress');bar.max=rows.length||1;bar.value=done;
      bar.setAttribute('aria-label',t('نسبة الإنجاز','Progress'));list.append(bar);
    }else stat(t('كل السجلات','Total rows'),rows.length,'total');
    if(!rows.length){list.append(node('p',t('أضف أول صف للبدء.','Add a row to get started.')));return}
    let count=0;
    for(const [i,row] of rows.entries()){
      if(!row.join(' ').toLowerCase().includes(find.value.trim().toLowerCase()))continue;
      count++;const item=node('article');
      if(tasks){
        const label=node('label'),check=node('input');check.type='checkbox';check.checked=row[1];
        check.onchange=()=>commit(rows.map((r,j)=>i===j?[r[0],!r[1]]:r));
        label.append(check,node(check.checked?'s':'span',row[0]));item.append(label);
      }else if(ledger)item.append(node('bdi',row[0]),node('bdi',(row[1]==='in'?'+':'−')+format(row[2]/100)+' '+unit));
      else row.forEach((v,i)=>{const box=node('div');box.append(node('small',columns[i]),node('bdi',v));item.append(box)});
      const change=action('✎',()=>edit(i));
      change.setAttribute('aria-label',t('تعديل ','Edit ')+row[0]);
      const remove=action('×',()=>commit(rows.filter((_,j)=>i!==j)));
      change.disabled=remove.disabled=editing!==-1;
      if(editing===i)item.className='editing';
      item.append(change);
      remove.setAttribute('aria-label',t('حذف ','Delete ')+row[0]);item.append(remove);list.append(item);
    }
    if(!count)list.append(node('p',t('لا توجد نتائج','No matches')));
  }
  draw();
}

const styles=`
*{box-sizing:border-box}body{--base:#f4f8f6;--fg:#1e3330;--accent:#056751;--surface:#fff;--line:#bfd5cd;
  padding:clamp(12px,3vw,30px);margin:0 auto;max-width:1120px;background:var(--base);color:var(--fg);font:16px/1.55 system-ui,sans-serif;overflow-wrap:anywhere}
.sunset{--base:#fff6eb;--accent:#a33511;--fg:#4b271e;--line:#e7cbb3}.night{--base:#12172a;--accent:#4648a1;--fg:#f3f1ff;--line:#535579;--surface:#252d48;color-scheme:dark}
small{display:block;font-weight:700;font-size:.75rem;letter-spacing:.04em}h1{font-size:clamp(1.2rem,4vw,2rem);margin:.25em 0 .65em}
section,.stats,article{display:flex;flex-wrap:wrap;align-items:end;gap:.6rem}section{margin:1.2em 0}
section label,article div{flex:1 1 130px;min-width:0}label{display:block;font-weight:600;font-size:.9em}
input:not([type=checkbox]),select,button{display:block;border:1px solid var(--line);border-radius:10px;background:var(--surface);color:inherit;padding:.65em;font:inherit;width:100%;min-width:0}
button{cursor:pointer;overflow-wrap:anywhere;background:var(--accent);color:white;border-color:transparent;width:auto;min-width:44px;font-weight:700}
.stats>div{background:var(--surface);padding:.8em;border-radius:14px;flex:1 1 124px;align-self:stretch}
.stats bdi{display:block;font-weight:750;font-size:1.18em}.stats .total,.stats .loss{background:var(--accent);color:white}.stats .loss{background:#933550}
article{align-items:center;border-bottom:1px solid var(--line);padding:.65em 0}article bdi,article label{flex:1 1 88px;display:block}
article.editing{background:var(--surface);border-inline-start:4px solid var(--accent);padding-inline:.5rem}
button[disabled]{opacity:.5;cursor:default}
button[hidden],input[type=search][hidden]{display:none}
article button{background:transparent;color:inherit;border-color:var(--line);padding:.4em;font-size:1.2em}
progress{width:100%;accent-color:var(--accent)}input[type=checkbox]{width:1.2em;height:1.2em;margin-inline-end:.8em}
details{margin-bottom:1rem}summary{cursor:pointer;font-weight:600}
.overview{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(185px,100%),1fr));gap:.55rem;margin-top:.6rem}
.overview>div{background:var(--surface);border:1px solid var(--line);padding:.7rem;border-radius:12px}
.overview small{margin-bottom:.25rem}
nav{display:flex;gap:.4rem;flex-wrap:wrap;margin:0 0 1.25rem;padding-block-end:1rem;border-bottom:1px solid var(--line)}
nav button{font-size:.93em;padding:.55em .9em;max-width:100%;min-height:44px}
nav button:not([aria-current]){background:var(--surface);border-color:var(--line);color:inherit}
nav button[aria-current]{box-shadow:inset 0 -4px 0 #ffffff52}
button:focus-visible{outline:3px solid currentColor;outline-offset:3px;outline-color:var(--fg)}
p:empty{display:none}
`;
// Project builds are standalone. Only the packaged, offline copy may write
// rows locally. The live opaque frame never gets storage or a storage key.
function runInstalled(key){
  const original=readApp(document.getElementById('data').textContent);
  const warn=()=>{
    if(document.getElementById('storage-warning'))return;
    const message=document.createElement('p');
    message.id='storage-warning';message.setAttribute('role','alert');
    message.textContent=original.language==='ar'?'تعذّر استخدام التخزين المحلي. قد تضيع التغييرات عند إغلاق التطبيق.':'Local storage unavailable. Changes may be lost on close.';
    document.body.prepend(message);
  };
  let spec=original,failed=false;
  try{
    const stored=localStorage.getItem(key);
    if(stored)spec=readApp(adoptRows(original,stored));
  }catch{failed=true}
  runApp(spec,value=>{
    try{localStorage.setItem(key,JSON.stringify(value))}
    catch{warn()}
  },readApp);
  if(failed)warn();
}

export function appHTML(body,nonce,storageKey){
  if(storageKey!==undefined&&(nonce||!/^app[a-f0-9]{8,64}$/.test(storageKey)))throw Error('app');
  // The nonce for online previews is random and never comes from a saved file.
  // Downloads carry their own inert JSON data, with HTML delimiters escaped.
  const data=nonce?'':JSON.stringify(readApp(body)).replaceAll('<','\\u003c').replaceAll('>','\\u003e').replaceAll('&','\\u0026');
  const source=nonce?`addEventListener('message',e=>{
    if(e.source!==parent||e.data!=='init'||e.ports.length!==1)return;
    const port=e.ports[0];
    port.onmessage=message=>{
      port.onmessage=null;
      const {body,page}=typeof message.data==='string'?{body:message.data}:message.data;
      runApp(readApp(body),spec=>port.postMessage(JSON.stringify(spec)),readApp,page);
    };
    port.postMessage('ready');
  },{once:true});`:storageKey?`${appPages}\n${appBook}\n${adoptRows}\n${runInstalled}\nrunInstalled('${storageKey}');`:"runApp(readApp(JSON.stringify(JSON.parse(document.getElementById('data').textContent))),()=>{},readApp);";
  const key=nonce||crypto.randomUUID().replaceAll('-','');
  const token=' nonce="'+key+'"';
  const policy=nonce?'':`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${key}'; style-src 'nonce-${key}'; form-action 'none'; base-uri 'none'">`;
  return `<!doctype html><html><head><meta charset="utf-8">${policy}<meta name="viewport" content="width=device-width,initial-scale=1"><title>Lord Studio</title><style${token}>${styles}</style></head><body>
<script type="application/json" id="data">${data}</script><script${token}>'use strict';
${readApp}
${runApp}
${runPage}
${source}
</script></body></html>`;
}

// Re-validate each changed row against its original page. The preview
// is never allowed to change a label, an operation or the page order.
export function adoptRows(spec,value){
  const data=appPages(readApp(value)),pages=appPages(spec);
  if(data.length!==pages.length)throw Error('app');
  const next=appBook(spec,pages.map((page,i)=>({...page,rows:data[i].rows})));
  return JSON.stringify(readApp(JSON.stringify(next)));
}

export function previewApp(body,update,page=0){
  const spec=readApp(body),frame=document.createElement('iframe');
  frame.setAttribute('sandbox','allow-scripts');frame.referrerPolicy='no-referrer';
  frame.title=spec.title;frame.className='studio-app';frame.src='/api/studio-app';
  frame.addEventListener('load',()=>{
    if(!frame.isConnected)return;
    const {port1,port2}=new MessageChannel();
    let ready=false;
    port1.onmessage=event=>{
      if(!frame.isConnected){port1.close();return}
      if(!ready){
        if(event.data!=='ready'){port1.close();return}
        ready=true;port1.postMessage({body,page});
        if(!update)port1.close();
        return;
      }
      try{
        update(adoptRows(spec,event.data));
      }catch{}
    };
    frame.contentWindow.postMessage('init','*',[port2]);
  },{once:true});
  return frame;
}
