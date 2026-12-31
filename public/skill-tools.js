import {readCsv} from './agent-csv.js';

// CSV never leaves this tab. Only fixed metric keys and numeric aggregates
// can enter the editable brief. No column name, filename or cell is copied.
const dataset={
  'ad-yield':['requests','matched','impressions','revenue'],
  campaign:['impressions','clicks','conversions','spend','revenue'],
  publisher:['revenue','adjustments','publisher'],
  metrics:['visits','leads','orders'],
  quality:[]
};
const aliases={
  requests:['ad requests','total ad requests','total ad exchange requests','طلبات الإعلانات'],
  matched:['matched requests','total matched requests','الطلبات المطابقة'],
  impressions:['total impressions','مرات الظهور'],
  revenue:['gross','gross revenue','total revenue','الإيرادات','الإيراد'],
  spend:['cost','الإنفاق'],clicks:['النقرات'],conversions:['التحويلات'],
  adjustments:['deductions','الخصومات'],publisher:['publisher share','publisher amount','حصة الناشر'],
  visits:['sessions','الزيارات'],leads:['العملاء المحتملون'],orders:['الطلبات']
};
const unit=1000000n;
const invalid=()=>{throw Error('Invalid CSV metrics')};
function amount(text,isMoney){
  const v=text.trim().replace(/[٠-٩۰-۹]/g,c=>String(c.charCodeAt(0)&15)).replace('٫','.');
  if(!/^\d{1,16}(?:\.\d{1,6})?$/.test(v)||!isMoney&&v.includes('.'))invalid();
  const [integer,fraction='']=v.split('.');
  return BigInt(integer)*unit+BigInt(fraction.padEnd(6,'0'));
}
function decimal(x,places=6){
  const scale=10n**BigInt(places);
  return String(x/scale)+'.'+String(x%scale).padStart(places,'0');
}
function ratio(n,d,multiplier=1n){
  return d===0n?null:decimal((n*multiplier*10000n+d/2n)/d,4);
}
const normalize=x=>x.toLowerCase().trim().replace(/[ _-]+/g,' ');
// For a saved monthly comparison, reduce each report to the approved
// columns on the device. Preserve the decimal strings for exact server
// arithmetic and keep unrelated cells and original filenames off the wire.
export function comparisonFiles(inputs,{key,amount}){
  if(inputs.length!==2||!key||!amount||key===amount)invalid();
  const currencies=new Set(),encoder=new TextEncoder();
  const quote=value=>/[",\r\n]/u.test(value)?'"'+value.replaceAll('"','""')+'"':value;
  const files=inputs.map((input,index)=>{
    if(typeof input!=='string'||input.length>524288||input.includes('\0'))invalid();
    const rows=readCsv(input),headers=rows[0].map(v=>v.trim());
    if(rows.length>10001||headers.length>100||new Set(headers.map(v=>v.toLowerCase())).size!==headers.length)invalid();
    const a=headers.indexOf(key),b=headers.indexOf(amount);
    if(a<0||b<0)invalid();
    const labels=headers.map((v,i)=>['currency','currency code','العملة'].includes(normalize(v))?i:-1).filter(i=>i>=0);
    if(labels.length>1)invalid();
    if(labels.length){
      for(let i=1;i<rows.length;i++){
        const unit=normalize(rows[i][labels[0]]);
        if(!unit)invalid();
        currencies.add(unit);
      }
    }
    const content=rows.map(row=>quote(row[a])+','+quote(row[b])).join('\n');
    if(encoder.encode(content).length>24000)throw Error('document_long');
    return {name:index?'new.csv':'baseline.csv',content};
  });
  if(currencies.size>1)throw Error('mixed_currencies');
  return files;
}

export function skillData(csv,slug){
  if(!Object.hasOwn(dataset,slug)||typeof csv!=='string'||csv.length>524288||csv.includes('\0'))invalid();
  const table=readCsv(csv),keys=table.shift().map(normalize);
  if(table.length>10000||keys.length>100||new Set(keys).size!==keys.length)invalid();
  const summary={rows:table.length};
  if(slug==='quality'){
    const unique=new Set();
    let blanks=0,incomplete=0;
    for(const row of table){
      unique.add(JSON.stringify(row));
      const count=row.filter(v=>!v.trim()).length;
      if(count)incomplete++;
      blanks+=count;
    }
    return {...summary,columns:keys.length,blankCells:blanks,rowsWithBlanks:incomplete,exactRepeatRows:table.length-unique.size};
  }
  const currency=keys.map((k,i)=>['currency','currency code','العملة'].includes(k)?i:-1).filter(i=>i>=0);
  if(currency.length>1||currency.length===1&&(!table[0][currency[0]].trim()||new Set(table.map(r=>normalize(r[currency[0]]))).size!==1))invalid();
  const positions=dataset[slug].map(k=>{
    const indices=keys.map((v,i)=>v===k||aliases[k].includes(v)?i:-1).filter(i=>i>=0);
    if(indices.length!==1)invalid();
    return indices[0];
  });
  const totals=positions.map(()=>0n);
  for(const row of table){
    const values=positions.map((i,j)=>amount(row[i],['spend','revenue','adjustments','publisher'].includes(dataset[slug][j])));
    if(slug==='publisher'&&values[1]+values[2]>values[0])invalid();
    values.forEach((v,i)=>totals[i]+=v);
  }
  const measure=n=>decimal(n).replace(/0+$/,'').replace(/\.$/,'');
  totals.forEach((v,i)=>{summary[dataset[slug][i]]=measure(v)});
  const [a,b,c,d,e]=totals;
  if(slug==='ad-yield')return {...summary,matchPercent:ratio(b,a,100n),impressionsPerRequestPercent:ratio(c,a,100n),eCPM:ratio(d,c,1000n)};
  if(slug==='campaign')return {...summary,clickThroughPercent:ratio(b,a,100n),costPerClick:ratio(d,b),costPerConversion:ratio(d,c),returnOnAdSpend:ratio(e,d)};
  if(slug==='publisher')return {...summary,net:measure(a-b),company:measure(a-b-c),publisherPercentOfNet:ratio(c,a-b,100n)};
  return {...summary,visitToLeadPercent:ratio(b,a,100n),leadToOrderPercent:ratio(c,b,100n),visitToOrderPercent:ratio(c,a,100n)};
}

const metrics={
  rows:['الصفوف','Rows'],columns:['الأعمدة','Columns'],blankCells:['خلايا فارغة','Empty cells'],
  rowsWithBlanks:['صفوف بقيم ناقصة','Incomplete rows'],exactRepeatRows:['صفوف مكررة','Duplicate rows'],
  requests:['طلبات الإعلانات','Ad requests'],matched:['الطلبات المطابقة','Matched requests'],impressions:['مرات الظهور','Impressions'],
  revenue:['الإيراد','Revenue'],matchPercent:['نسبة المطابقة','Match rate'],impressionsPerRequestPercent:['الظهور ÷ الطلبات','Impressions / requests'],
  eCPM:['العائد لكل ألف ظهور','eCPM'],clicks:['النقرات','Clicks'],conversions:['التحويلات','Conversions'],spend:['الإنفاق','Spend'],
  clickThroughPercent:['نسبة النقر','Click-through rate'],costPerClick:['تكلفة النقرة','Cost per click'],
  costPerConversion:['تكلفة التحويل','Cost per conversion'],returnOnAdSpend:['عائد الإنفاق الإعلاني','Return on ad spend'],
  adjustments:['الخصومات','Deductions'],publisher:['حصة الناشر','Publisher amount'],net:['الصافي','Net'],company:['حصة الشركة','Company amount'],
  publisherPercentOfNet:['نسبة الناشر من الصافي','Publisher share of net'],visits:['الزيارات','Visits'],leads:['العملاء المحتملون','Leads'],
  orders:['الطلبات','Orders'],visitToLeadPercent:['عملاء محتملون ÷ زيارات','Leads / visits'],
  leadToOrderPercent:['طلبات ÷ عملاء محتملين','Orders / leads'],visitToOrderPercent:['طلبات ÷ زيارات','Orders / visits']
};
function metricTable(summary,add,t){
  const table=add('table');
  for(const [key,value] of Object.entries(summary)){
    const line=add('tr'),title=add('th',t(...metrics[key]));
    title.scope='row';
    const cell=add('td',value==null?t('غير معرّف','Undefined'):value+(key.includes('Percent')?'%':key==='returnOnAdSpend'?'×':''));
    cell.dir='auto';line.append(title,cell);table.append(line);
  }
  return table;
}

export function csvTools({panel,items,add,field,button,row,tr:t,current,run,access}){
  const entries=items.filter(x=>x.publisher==='Lord AI'&&x.en&&Object.hasOwn(dataset,x.slug));
  if(!entries.length)return;
  const area=add('details','','work-source'),box=add('div','','suite-panel');
  area.append(add('summary',t('تحليل CSV على جهازك','Analyze CSV on this device')),box);panel.append(area);
  box.append(add('small',t('يظل الملف على جهازك. راجع الإجماليات قبل إرسالها وحدها إلى لورد. استخدم عملة واحدة وأرقامًا موجبة أو صفرًا، بلا فواصل آلاف. الحد ٥١٢ كيلوبايت و١٠ آلاف صف.','Your file stays on this device. Review totals before sending only these figures to Lord. Use one currency, nonnegative numbers and no thousands separators. Limit 512 KiB and 10,000 rows.')));
  const choice=field(box,t('نوع التحليل','Analysis'),entries[0].id,entries.map(x=>[x.id,t(x.ar,x.en)]));
  const columns=add('small');box.append(columns);
  const file=field(box,t('اختر ملف CSV بترميز UTF-8','Choose a UTF-8 CSV'),'','file');
  file.accept='.csv,text/csv';
  const output=add('div','','lord-preview csv-summary'),controls=row();
  output.setAttribute('role','status');box.append(output,controls);
  let rev=0;
  async function refresh(){
    const pass=++rev,item=entries.find(x=>x.id===choice.value),input=file.files?.[0];
    if(!item)return;
    const fields=dataset[item.slug];
    columns.textContent=fields.length?t('الأعمدة المطلوبة','Required columns')+' · '+fields.join(', ')+
      (item.slug==='publisher'?t(' · حصة الناشر مبلغ بعد الخصومات',' · Publisher is the amount after deductions'):''):
      t('أي جدول بعناوين فريدة وعمودين على الأقل.','Any table with distinct headers and at least two columns.');
    controls.replaceChildren();output.textContent='';
    if(!input)return;
    try{
      if(input.size>524288)invalid();
      const csv=new TextDecoder('utf-8',{fatal:true}).decode(await input.arrayBuffer());
      if(!current()||pass!==rev)return;
      const summary=skillData(csv,item.slug);
      output.replaceChildren(metricTable(summary,add,t));
      if(access.executeSkills)controls.append(button(t('اشرح الإجماليات مع لورد','Explain totals with Lord'),async()=>{
        if(!current()||pass!==rev)return;
        const title=t('فسّر هذه الإجماليات فقط. القيم الفارغة نسب غير معرّفة. لا تفترض العملة أو التواريخ أو تفاصيل الصفوف.',
          'Interpret only these totals. Null means an undefined ratio. Never infer currency, dates or row details.')+'\n'+JSON.stringify(summary);
        await run(item,title);
      },'primary'));
    }catch{
      if(current()&&pass===rev)output.textContent=t('راجع ترميز الملف وعناوين الأعمدة والأرقام والعملة وحدود الحجم.','Check encoding, headers, numbers, currency and file size.');
    }
  }
  choice.onchange=file.onchange=refresh;refresh();
}

// Substitution is deliberately non-recursive. Values are plain text and
// never evaluated. Repeated labels share one input without saving its value.
const parameter=/\{\{([\p{L}\p{N}][\p{L}\p{N} _-]{0,39})\}\}/gu;
export const templateFields=body=>[...new Set([...body.matchAll(parameter)].map(x=>x[1]))];
export function renderTemplate(body,values){
  if(templateFields(body).length>10)throw Error('fields');
  const result=body.replace(parameter,(_,label)=>{
    const value=values.get(label);
    if(typeof value!=='string'||!value.trim())throw Error('missing');
    return value.trim();
  }).trim();
  if(!result||result.length>1500)throw Error('length');
  return result;
}

export function templateInputs({editor,body,hint,add,field,tr:t,guide}){
  hint.textContent=t('استخدم {{المشروع}} أو {{المدة}} لإضافة ما يصل إلى ١٠ حقول. تُحفظ التعليمات فقط دون قيم الحقول أو مرفقات المهمة السابقة.','Use {{project}} or {{period}} for up to ten fields. Saved instructions exclude filled values and original attachments.');
  const variables=add('div','','suite-panel'),check=add('pre','','lord-preview');
  editor.append(variables,check);
  if(guide)editor.append(add('small',guide.unavailable?
    t('المهارة الأصلية لم تعد متاحة. لا يمكن إعادة تشغيل القالب.','Original skill unavailable. This template cannot run.'):
    t('المهارة الأصلية','Original skill')+' · '+guide.slug));
  let inputs=new Map();
  function values(){return new Map([...inputs].map(([k,v])=>[k,v.value]))}
  function update(){
    check.hidden=!inputs.size;
    try{
      const title=renderTemplate(body.value,values());
      check.textContent=title;
      return title;
    }catch{
      check.textContent=t('أكمل الحقول. الحد ١٠ حقول و١٥٠٠ حرف للطلب النهائي.','Fill each field. Maximum 10 fields and 1,500 characters after substitution.');
    }
  }
  function fields(){
    const saved=values();variables.replaceChildren();inputs=new Map();
    for(const label of templateFields(body.value).slice(0,10)){
      const input=field(variables,label,saved.get(label)||'','text',1500);
      input.oninput=e=>{e.stopPropagation();update()};
      inputs.set(label,input);
    }
    update();
  }
  body.oninput=fields;fields();
  const resolve=()=>{
    const title=update();
    if(!title)(Array.from(inputs.values()).find(i=>!i.value.trim())||body).focus();
    return title;
  };
  resolve.argumentsForRun=()=>[...values().values()];
  return resolve;
}

// File extraction uses the same local readers as Studio. The filename is
// never part of the model request. An upload is not a send instruction.
export function skillSource({panel,add,field,button,tr:t,current,documentFile,changed}){
  const group=add('details','','studio-import'),notice=add('small'),review=add('div','','suite-panel');
  group.append(add('summary',t('إضافة نص ملف للمهارة','Use a document with a skill')),
    add('small',t('استخرج حتى ٢٤ ألف بايت من PDF نصي أو Word أو Excel أو CSV أو نص عادي. راجع المقتطف وفعّل الإرسال أدناه. سيُحفظ النص المرسل مع المهمة.','Extract up to 24,000 bytes of text from a text PDF, Word, Excel, CSV or plain text. Review and opt in below. Sent text is saved with the task.')));
  const input=field(group,t('ملف للمهارة','Skill document'),'','file');
  input.accept='.pdf,.docx,.xlsx,.csv,.md,.txt';
  const state=add('small');state.setAttribute('role','status');
  const excerpt=field(review,t('راجع وعدّل النص قبل الإرسال','Review and edit the extract'),'','area',24000);
  excerpt.dir='auto';
  const label=add('label','','work-choice'),consent=add('input');
  consent.type='checkbox';label.append(consent,add('span',t('ضمّ النص الحالي عند تشغيل البطاقة','Include this text when running a card')));
  let rev=0;
  function update(){
    state.textContent=consent.checked?t('سيُرسل المقتطف مع طلب البطاقة.','The extract will be sent with the card request.'):'';
    changed();
  }
  function clear(){
    ++rev;notice.textContent='';excerpt.value='';consent.checked=false;input.value='';review.hidden=true;update();
  }
  review.append(label,button(t('إزالة النص','Clear extract'),clear));
  review.hidden=true;
  group.append(notice,review);panel.append(group,state);
  input.onchange=async()=>{
    const file=input.files?.[0];clear();
    const pass=rev;
    if(!file)return;
    notice.textContent=t('جارٍ الاستخراج…','Reading…');
    try{
      const {content}=await documentFile(file);
      if(!current()||pass!==rev)return;
      excerpt.value=content;review.hidden=false;notice.textContent='';
    }catch{
      if(current()&&pass===rev)notice.textContent=t('تعذرت قراءة الملف. راجع النوع والحجم.','Cannot read this file. Check format and size.');
    }
  };
  excerpt.oninput=()=>{consent.checked=false;update()};
  consent.onchange=()=>{
    if(consent.checked&&(!excerpt.value.trim()||new TextEncoder().encode(excerpt.value).length>24000)){
      consent.checked=false;notice.textContent=t('أدخل نصًا بين ١ و٢٤ ألف بايت.','Enter between 1 and 24,000 bytes of text.');
    }else notice.textContent='';
    update();
  };
  return (resetConsent=false)=>{
    if(resetConsent){consent.checked=false;update()}
    return consent.checked?excerpt.value:'';
  };
}

// Examples are authored locally. Never interpolate a registry description,
// file, or publisher string into the editable brief.
const examples={
  campaign:['خطة توزيع الميزانية وتجربتان','Budget split and two tests',
    'معي ٦٠٠٠ جنيه لتسويق دورة تصوير للمبتدئين خلال أسبوعين. وزّع الميزانية بين البحث والفيديو واقترح طريقة لقياس التسجيلات.',
    'Split EGP 6,000 between search and video for a two-week beginner photography course campaign. Suggest two tests and a way to measure enrolments.'],
  'ad-yield':['معدلات المطابقة والظهور والعائد','Match rate, fill and ad revenue',
    'قارن موضعين إعلانيين. الأول ١٠٠٠ طلب و٨٠٠ مطابقة و٦٠٠ ظهور و١٢ جنيهًا. الثاني ٢٠٠٠ طلب و١٥٠٠ مطابقة و١٢٠٠ ظهور و١٨ جنيهًا. احسب eCPM لكل منهما.',
    'Compare two placements. A had 1,000 requests, 800 matches, 600 impressions and $12 revenue. B had 2,000, 1,500, 1,200 and $18. Calculate each eCPM.'],
  publisher:['تسوية الإيرادات والخصومات والحصص','Reconcile revenue, deductions and shares',
    'في يونيو حقق ناشر ١٠ آلاف جنيه وخصومات ٥٠٠ جنيه. حصته ٦٠٪ من الصافي وسجّل الدفتر ٥٦٠٠ جنيه. احسب الفرق وحصة المنصة.',
    'June revenue was $10,000, with $500 in deductions. A publisher gets 60% of net revenue. The ledger shows $5,600. Reconcile the difference and platform share.'],
  reels:['نص بالمشاهد والتوقيت وافتتاحيتان','Timed scenes and two opening lines',
    'اكتب ريلز مصري مدته ٢٥ ثانية عن تصوير المنتجات بضوء الشباك، بافتتاحيتين مختلفتين ومشهد ختامي يدعو لتجربة الفكرة.',
    'Write a 25-second reel about photographing products in window light. Give two hooks, captions and a final shot inviting viewers to try it.'],
  positioning:['مقارنة العرض والسعر والميزة','Compare offers, prices and positioning',
    'خدمتنا تنظم المهام لفريق من ٥ مقابل ٢٠ دولارًا شهريًا مع تدريب، والمنافس يقدم نفس العدد مقابل ١٥ بلا تدريب. اقترح ثلاث تجارب لعرض الميزة.',
    'Our team planner costs $20 a month for five seats with training. A competitor offers five seats at $15 without training. Propose three positioning tests.'],
  launch:['مهام الإطلاق ومعايير القرار','Launch checklist and decision criteria',
    'سيطلق فريق من مطور ومسوق تطبيق حجوزات لعيادتين خلال ١٠ أيام. ضع جدول الإطلاق وأسباب تأجيله وقياسات الأسبوع الأول.',
    'A developer and a marketer have ten days to launch a booking app at two clinics. Plan the rollout, go/no-go checks and week-one measures.'],
  ux:['مشاكل الرحلة واقتراحات لتحسين الواجهة','Friction points and revised interface copy',
    'على الهاتف يطلب المتجر تسجيل الدخول بعد إضافة منتج، ثم تعود السلة فارغة عند الرجوع. رتب مشاكل الرحلة واقترح رسالة بديلة واختبارًا لكل مشكلة.',
    'On mobile a shop requires sign-in after adding a product. Going back empties the cart. Rank friction points and suggest new copy and checks.'],
  brief:['ملخص بالخيارات والمخاطر والتوصية','Options, risks and recommendation',
    'نحتاج قرارًا بشأن التوصيل. أسطول داخلي يكلف ٤٠ ألف جنيه شهريًا، والمورد يطلب ٥٠ جنيهًا للطلب. نتوقع ٧٠٠ طلب. لخّص الخيارات وما ينقص القرار.',
    'In-house delivery costs $4,000 per month. A vendor charges $5 per order. We expect 700 orders. Prepare a decision brief and identify missing information.'],
  meeting:['جدول القرارات والمسؤوليات والمواعيد','Decisions, owners and deadlines',
    'استخرج المتابعات من المحضر. اتفقنا على تجربة في فرعين. سترسل سلمى العرض يوم الأحد، وطلبنا تقريرًا أسبوعيًا دون تحديد المسؤول. الميزانية قيد النقاش.',
    'Extract actions from these notes. Pilot agreed for two stores. Salma will send the proposal on Sunday. Weekly reports requested, no owner set. Budget still open.'],
  claims:['تفكيك الادعاءات وتقييم الأدلة','Claims and supporting evidence',
    'راجع عبارة «كل العملاء يفضلون الإصدار الجديد». في استطلاع اختياري أجاب ٢٠ من أصل ٢٠٠ عميل، وفضّله ١٦ منهم. ما الاستنتاج المدعوم؟',
    'Review the claim “all customers prefer the new version”. An optional poll got 20 replies from 200 customers. Sixteen preferred it. What does the evidence support?'],
  translate:['ترجمة عربية مع الحفاظ على المتغيرات','Localized Arabic with placeholders preserved',
    'عرّب هذه الرسالة بالمصرية مع الحفاظ على المتغير والنسبة. Hi {name}, save 15% on your next order. اشرح اختيارك للمصطلحات.',
    'Localize “Hi {name}, save 15% on your next order” into Egyptian Arabic. Keep the placeholder and discount intact and explain your terminology.'],
  metrics:['مقارنة مؤشرات الأداء بين فترتين','Period comparisons and conversion rates',
    'الأسبوع الأول سجل ١٠٠٠ زيارة و١٠٠ طلب، والثاني ١٥٠٠ زيارة و١٢٠ طلبًا. قارن نسبة التحويل وفرق النقاط المئوية والتغير النسبي.',
    'Week one had 1,000 visits and 100 orders. Week two had 1,500 visits and 120 orders. Compare conversion rates, percentage-point and relative changes.'],
  quality:['رصد التكرار والقيم الناقصة','Find duplicates and missing values',
    'راجِع جدول رقم الطلب والمبلغ والعملة وحدد المشكلات دون تعديل القيم. الصفوف (١، ٥٠، جنيه)، (١، ٥٠، جنيه)، (٢، فارغ، دولار)، (٣، ٢٥، جنيه).',
    'Check these order ID, amount and currency rows for problems. Preserve original values. Rows (1, 50, EGP), (1, 50, EGP), (2, blank, USD), (3, 25, EGP).'],
  'break-even':['المبيعات اللازمة لتغطية المصاريف','Sales volume needed to cover expenses',
    'إيجار المحل ١٢٠٠٠ جنيه شهريًا، تكلفة القطعة ٤٠ وسعر بيعها ١٠٠ جنيه. احسب نقطة التعادل والأرباح عند بيع ١٥٠ و٢٠٠ و٣٠٠ قطعة.',
    'Rent is $1,200 per month. Each item costs $4 and sells for $10. Calculate break-even volume and profit at 150, 200 and 300 units sold.'],
  'code-review':['ملاحظات مرتبة وإصلاح واختبارات','Prioritized findings, fix and tests',
    'راجع دالة JavaScript هذه. المطلوب إعادة صفر للقائمة الفارغة وحساب المتوسط لباقي القوائم الرقمية. const avg = xs => xs.reduce((s,x)=>s+x)/xs.length',
    'Review this JavaScript function. It should return zero for empty lists and the mean for other numeric lists. const avg = xs => xs.reduce((s,x)=>s+x)/xs.length'],
  'test-plan':['حالات قبول وشروط نجاح قابلة للفحص','Acceptance cases with pass criteria',
    'صمم اختبارات قبول لنموذج حجز آخر مقعد. غطّ طلبين متزامنين، انقطاع الشبكة، إعادة المحاولة، ومحاولة مستخدم بلا صلاحية.',
    'Design acceptance tests for reserving the last seat. Cover simultaneous requests, offline retries, duplicates and users without permission.'],
  'api-spec':['موارد وصلاحيات ونماذج طلبات','Resources, permissions and sample requests',
    'صمم API لمكتبة تسمح للأعضاء بالاستعارة والموظفين بتسجيل الإرجاع. اشرح منع تكرار الاستعارة مع مثال لطلب ناجح وخطأ.',
    'Design a library API where members borrow books and staff record returns. Show how to avoid duplicate loans, with success and error examples.'],
  incident:['تسلسل العطل وخطة استعادة الخدمة','Timeline and recovery checks',
    'نشرنا تحديثًا ٩ صباحًا، ارتفعت الأخطاء من ١٪ إلى ٨٪ في ٩ و٥ دقائق، وعادت إلى ١٪ بعد التراجع في ٩ و٢٠ دقيقة. حلل العطل وافصل الدليل عن الافتراض.',
    'A release shipped at 09:00. Errors rose from 1% to 8% at 09:05, then fell to 1% after rollback at 09:20. Build an incident timeline and separate facts from assumptions.']
};
const pinnedExamples={
  'decision-matrix':['مقارنة موزونة للخيارات','Weighted comparison',
    'قارن الموردين بأوزان للسعر ٦٠٪ والجودة ٤٠٪. درجات الأول ٨ و٦ والثاني ٥ و٩ من عشرة.',
    'Compare vendors with price weighted 60% and quality 40%. Scores out of ten are 8 and 6 for A, 5 and 9 for B.'],
  'prd-template':['أهداف المنتج ومعايير القبول','Product goals and acceptance criteria',
    'اكتب متطلبات ميزة تتيح لمدير الفريق توزيع المهام بين ٥ زملاء مع مواعيد تسليم وتنبيهات.',
    'Specify a feature for assigning work across five teammates with deadlines and reminders.'],
  'root-cause-analysis':['أسباب محتملة وخطة تحقق','Possible causes and checks',
    'تتأخر طلبات المساء في فرع واحد رغم ثبات عدد الطلبات. اقترح أسبابًا محتملة وأسئلة لاختبارها.',
    'Evening orders are delayed at one branch despite steady order volume. Give possible causes and ways to test each.'],
  'markdown-table-generator':['جدول Markdown جاهز للنسخ','A reusable Markdown table',
    'نسّق رقم الطلب والحالة والإجمالي في جدول Markdown. طلب ١ تم شحنه بمبلغ ١٠٠ وطلب ٢ قيد الإعداد بمبلغ ١٥٠.',
    'Build a Markdown table of ID, status and total. Order 1 shipped for $100. Order 2 is pending for $150.'],
  'release-notes':['ملخص تغييرات موجّه للمستخدم','User-facing changelog',
    'اكتب ملاحظات الإصدار ١.٢. أضفنا الوضع الداكن وأصلحنا تكرار الرسائل عند انقطاع الاتصال.',
    'Draft user-facing notes for version 1.2. We added dark mode and fixed duplicate messages on reconnect.'],
  'professional-email-writer':['مسودة رسالة للمراجعة','Business email draft',
    'اكتب مسودة ودية تطلب من المورد تأكيد تسليم ٣٠ قطعة يوم الخميس. لا ترسل شيئًا.',
    'Draft a friendly email asking a supplier to confirm Thursday delivery of 30 items. Do not send it.']
};
const generic=['دليل نصي معتمد للمراجعة','Reviewed text guide',
  'اشرح كيف أستخدم هذا الدليل على مثال افتراضي. حدّد المدخلات المطلوبة والمخرجات المتوقعة دون بيانات شخصية أو أدوات.',
  'Show how to apply this guide to a fictional example. Describe the inputs and expected output without personal data or tools.'];
export function skillExample(item){
  const source=item.publisher==='Lord AI'&&item.en?examples:item.pinned?pinnedExamples:null;
  return source&&Object.hasOwn(source,item.slug)?source[item.slug]:generic;
}
export function skillSearch(value){
  return value.normalize('NFKD').toLowerCase().replace(/[\p{M}ـ]/gu,'').replace(/ى/g,'ي')
    .replace(/[٠-٩۰-۹]/g,c=>String(c.charCodeAt(0)&15)).replace(/[-_\s]+/g,' ').trim();
}

function skillRating({x,add,button,field,row,t,call,changed}){
  const box=add('details','','skill-rating'),summary=add('summary'),note=add('small'),controls=row();
  note.setAttribute('role','status');
  const vote=field(controls,t('تقييمك من ٥','Your rating out of 5'),'',
    [['',t('اختَر','Choose')],...[1,2,3,4,5].map(n=>[String(n),n+'  '+'★'.repeat(n)])]);
  async function update(stars){
    if(vote.disabled)return;
    if(stars===0){vote.focus();return}
    vote.disabled=save.disabled=remove.disabled=true;
    note.textContent=t('جارٍ الحفظ…','Saving…');
    try{
      const {rating}=await call({action:'rate',id:x.id,sha:x.sha,stars});
      x.rating=rating;
      refresh();
      note.textContent=stars?t('تم حفظ تقييمك.','Rating saved.'):t('تم حذف تقييمك.','Rating removed.');
      changed();
    }catch(error){
      note.textContent=error.message==='stale'?t('تغيّر الإصدار. حدّث المكتبة.','Release changed. Refresh the library.'):
        t('تعذر حفظ التقييم. راجع صلاحيتك وحاول مجددًا.','Could not save your rating. Check your access and try again.');
    }finally{vote.disabled=save.disabled=remove.disabled=false}
  }
  const save=button(t('احفظ التقييم','Save rating'),()=>update(Number(vote.value)));
  const remove=button(t('احذف تقييمي','Remove rating'),()=>update(null));
  controls.append(save,remove);
  box.append(summary,add('small',x.personal?t('تقييم نسختك خاص بك.','Only you can see this rating.'):
    t('يظهر للأعضاء المتوسط وعدد التقييمات فقط.','Other members see only the average and count.')),controls,note);
  function refresh(){
    const {count=0,average,mine}=x.rating||{};
    const score=count?'★ '+t(average.toLocaleString('ar-EG',{minimumFractionDigits:1,maximumFractionDigits:1})+' من ٥',average.toFixed(1)+' / 5')+
      (x.personal?'':' · '+t('عدد التقييمات '+count.toLocaleString('ar-EG'),'Ratings '+count)):t('بدون تقييم','No ratings yet');
    summary.textContent=score+' · '+(mine?t('تقييمك '+mine.toLocaleString('ar-EG'),'Your rating '+mine):t('قيّم المهارة','Rate'));
    vote.value=mine?String(mine):'';
    remove.hidden=!mine;
  }
  refresh();
  return box;
}

// Rank only the currently visible catalog. Use local labels and authored
// examples, never uploaded text, skill instructions or remote descriptions.
export function suggestGuides(brief,items,labels){
  const ignore=new Set(['the','with','and','for','this','that','from','please','write','show','make',
    'عايز','عاوز','اكتب','اعمل','ممكن','علي','بين','احسب','عندي','محتاج','اعرض','طلب']);
  const words=value=>new Set(skillSearch(value).split(/[^\p{L}\p{N}]+/u)
    .map(x=>x.replace(/^و?ال(?=.{3})/u,'')).filter(x=>x.length>=3&&!ignore.has(x)&&/\p{L}/u.test(x)));
  const tokens=words(brief);
  if(!tokens.size)return [];
  const seen=new Set();
  return items.map(item=>{
    const names=words(labels(item).join(' ')),example=words(skillExample(item).slice(0,2).join(' '));
    let weight=0;
    for(const word of tokens)weight+=names.has(word)?3:example.has(word)?1:0;
    return {item,weight};
  }).filter(row=>row.weight>=2).sort((a,b)=>b.weight-a.weight)
    .filter(({item})=>{
      const key=item.sha||item.id;
      if(seen.has(key))return false;
      seen.add(key);return true;
    }).slice(0,3).map(row=>row.item);
}

export function skillMarketplace({panel,items,add,field,button,row,t,current,run,call,access,guideLabels,text,extract,budget}){
  const filters=add('div','','skill-filters'),count=add('small'),grid=add('div','','lord-grid skill-grid');
  count.setAttribute('role','status');
  const query=field(filters,t('تصفية المهارات','Filter skills'),'','search',100);
  query.placeholder=t('ابحث بالاسم أو الناشر أو المثال','Search names, publishers or examples');
  const categories={all:t('كل المهارات','All skills'),research:t('البحث','Research'),data:t('البيانات','Data'),
    coding:t('البرمجة','Programming'),marketing:t('التسويق','Marketing'),
    shared:t('مهارات ClawHub المشتركة','Shared ClawHub guides'),personal:t('نسخي الخاصة','My private copies')};
  const area=field(filters,t('نوع المهارة','Skill category'),'all',Object.entries(categories));
  const order=field(filters,t('ترتيب المهارات','Sort skills'),'default',[
    ['default',t('الافتراضي','Default')],['top',t('الأعلى تقييمًا','Top rated')],
    ['count',t('الأكثر تقييمًا','Most ratings')],['name',t('أبجديًا','Alphabetical')]]);
  const personal=field(filters,t('حسب تقييمي','My ratings'),'all',[
    ['all',t('كل التقييمات','Any rating')],['favorites',t('قيّمتها ٤ أو ٥ نجوم','Rated 4 or 5 by me')],
    ['mine',t('قيّمتها سابقًا','Already rated')],['new',t('لم أقيّمها بعد','Not rated by me')]]);
  panel.append(filters,count,grid);
  const picked=row();
  picked.classList.add('skill-picked');
  const suggestions=add('div','','suite-row');
  suggestions.setAttribute('aria-live','polite');
  const propose=button(t('اقترح مهارة لطلبي','Suggest a skill for my brief'),()=>{
    if(!current()||!text.value.trim())return text.focus();
    suggestions.replaceChildren();
    const matches=suggestGuides(text.value,items,guideLabels);
    if(!matches.length){
      suggestions.append(add('small',t('مفيش تطابق واضح. جرّب تصفية المهارات.','No clear match. Try the catalog filters.')));
      return;
    }
    suggestions.append(add('small',t('ترشيح من العناوين والأمثلة على جهازك. الاختيار يحافظ على نصك ويُلغي إذن المرفق.',
      'Matched locally from titles and examples. Picking a skill keeps your brief and clears file consent.')));
    for(const item of matches){
      const name=t(...guideLabels(item));
      const label=name+' · '+(item.en?'Lord AI':'@'+item.publisher)+' · '+item.version;
      suggestions.append(button(label,()=>{
        if(!current())return;
        suggestions.replaceChildren();
        choose(item,label,text.value);
      }));
    }
  });
  text.parentElement.after(picked);
  if(access.executeSkills)picked.before(row(propose),suggestions);
  text.addEventListener('input',()=>suggestions.replaceChildren());
  function choose(x,name,example){
    if(!current())return;
    if(text.value.trim()&&text.value!==example&&!confirm(t('استبدال طلبك الحالي بهذا المثال؟','Replace your current brief with this example?')))return;
    // An opt-in for a previous brief must never carry over to an example.
    extract(true);
    text.value=example;text.dispatchEvent(new Event('input'));
    const estimate=budget.querySelector('select');
    if(estimate){estimate.value=x.id;estimate.dispatchEvent(new Event('change'))}
    picked.replaceChildren(add('strong',name),add('small',t('راجع النص قبل التشغيل. سيُخصم من رصيد الإيجنت.','Review before running. Uses your agent balance.')),
      button(t('تشغيل المهارة المختارة','Run selected skill'),()=>start(x),'primary'),
      button(t('العودة للبطاقة','Back to card'),()=>{
        query.value='';area.value=personal.value='all';render();cards.get(x.id).querySelector('summary').focus();
      }));
    text.focus();
    text.scrollIntoView({block:'center'});
  }
  function start(x){
    if(!current())return;
    const title=text.value.trim();
    if(!title)return text.focus();
    return run(x,title,extract());
  }
  const cards=new Map(),search=new Map();
  const category=x=>x.personal?'personal':x.en?x.role:'shared';
  for(const x of items){
    const labels=guideLabels(x),name=t(...labels),[ar,en,exampleAr,exampleEn]=skillExample(x),example=t(exampleAr,exampleEn);
    const card=add('article','','work-source lord-card'),info=add('pre','','lord-preview');
    info.hidden=true;info.dir='auto';
    card.setAttribute('aria-label',name);
    const source=(x.en?'Lord AI':'ClawHub · @'+x.publisher+'/'+x.slug)+' · '+x.version;
    const meta=add('small','','skill-meta');meta.append(add('bdi',source));
    const details=add('details','','skill-example');
    details.append(add('summary',t('مثال وصلاحيات','Example & permissions')),add('p',example));
    if(access.executeSkills)details.append(button(t('استخدم المثال','Use example'),()=>choose(x,name,example)));
    details.append(add('small',t('نص فقط. يقرأ الطلب والمقتطف الذي توافق عليه، دون صلاحيات للتطبيقات أو تشغيل برامج.',
      'Text only. Reads your brief and any extract you opt into. No app access or software execution.')),
      add('small','SHA-256 · '+x.sha));
    const controls=row(button(t('التعليمات','Instructions'),async()=>{
      if(!info.hidden){info.hidden=true;return}
      const r=await call({action:'guide',id:x.id});
      if(current()&&r.sha===x.sha){info.textContent=r.body;info.hidden=false}
    }));
    if(access.executeSkills)controls.append(button(t('تشغيل','Run'),()=>start(x),'primary'));
    card.append(add('small',categories[category(x)],'skill-topic'),add('strong',name),add('span',t(ar,en)),meta,
      skillRating({x,add,button,field,row,t,call,changed:()=>{if(personal.value!=='all'||['top','count'].includes(order.value))render()}}),
      details,controls,info);
    cards.set(x.id,card);
    search.set(x.id,skillSearch([...labels,x.slug,x.publisher,x.role,categories[category(x)],ar,en,exampleAr,exampleEn].join(' ')));
  }
  function render(){
    const terms=skillSearch(query.value).split(' ');
    const visible=items.filter(x=>{
      const mine=x.rating?.mine||0;
      if(personal.value==='favorites'&&mine<4||personal.value==='mine'&&!mine||personal.value==='new'&&mine)return false;
      return (area.value==='all'||area.value===category(x))&&terms.every(term=>search.get(x.id).includes(term));
    });
    const total=new Set(visible.map(x=>x.sha)).size;
    count.textContent=(access.executeSkills?t('أدلة مختلفة للتشغيل عبر OpenClaw','Distinct guides to run with OpenClaw'):t('أدلة مختلفة للقراءة','Distinct guides to read'))+' · '+total+
      (visible.length===total?'':t(' · تشمل القائمة نسخًا لها صلاحيات منفصلة',' · Copies have separate permissions'));
    if(order.value==='name')visible.sort((a,b)=>t(...guideLabels(a)).localeCompare(t(...guideLabels(b)),t('ar','en')));
    if(order.value==='top'||order.value==='count')visible.sort((a,b)=>{
      const stars=(b.rating?.average??0)-(a.rating?.average??0),votes=(b.rating?.count??0)-(a.rating?.count??0);
      return order.value==='top'?stars||votes:votes||stars;
    });
    grid.replaceChildren(...visible.map(x=>cards.get(x.id)));
    if(!total)grid.append(add('p',t('جرّب تغيير النوع أو عبارة البحث.','Try another category or search term.')),
      button(t('إلغاء التصفية','Clear filters'),()=>{query.value='';area.value=personal.value='all';render();query.focus()}));
  }
  area.onchange=order.onchange=personal.onchange=query.oninput=render;render();
}
