import {readApp,previewApp,appBook,appPages,newPage} from './interactive-app.js';
import {appInstruction,targetOptions} from './studio-targets.js';
import {readCsv} from './agent-csv.js';

// Model output stays data. Only a private, validated app can request the
// isolated runtime. Public snapshots always use the inert renderer.
const node=(tag,value,cls)=>{
  const el=document.createElement(tag);
  if(cls)el.className=cls;
  if(value!==undefined){el.textContent=value;el.dir='auto'}
  return el;
};
const invalid=()=>{throw Error('format')};
const check=(value,max)=>{
  if(typeof value!=='string'||!value.trim()||value.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(value))invalid();
};
function site(value){
  const trimmed=value.trim();
  const source=trimmed.match(/^\x60{3}(?:json)?[ \t]*\r?\n([\s\S]+?)\r?\n\x60{3}$/i)?.[1]??trimmed;
  const spec=JSON.parse(source);
  if(Object.keys(spec).some(k=>!['language','theme','brand','title','summary','button','sections'].includes(k)))invalid();
  if(!['ar','en'].includes(spec.language)||!['clay','citrus','ink'].includes(spec.theme)||
     !Array.isArray(spec.sections)||!spec.sections.length||spec.sections.length>6)invalid();
  check(spec.brand,70);check(spec.title,120);check(spec.summary,500);check(spec.button,40);
  for(const section of spec.sections){
    if(Object.keys(section).some(k=>!['title','body'].includes(k)))invalid();
    check(section.title,100);check(section.body,800);
  }
  return spec;
}
function slides(value){
  const pages=value.trim().split(/\r?\n---[ \t]*\r?\n/).map(s=>s.trim().split(/\r?\n/));
  if(pages.length>40||pages.some(s=>!s[0]?.trim()||s[0].length>95||s.join('').length>900||s.length>14))invalid();
  return pages;
}
function sheet(value){
  const rows=readCsv(value),columns=rows[0].length;
  if(columns>16384||columns*rows.length>64000||rows.some(row=>row.some(cell=>cell.length>32767)))invalid();
  return rows;
}
// Convert emphasis only in a recognized Markdown table. Preserve code spans,
// escaped markers, power operators, padded identifiers and all literal CSV data.
function tableText(value){
  if(!value.includes('**')||value.includes('\\*'))return value;
  return value.replace(/\x60[^\x60]*\x60|(?<![\p{L}\p{N}_*])\*\*(?!\s)([^*\x60]+?)(?<!\s)\*\*(?![\p{L}\p{N}_*])/gu,
    (match,strong)=>strong??match);
}
function markdownTable(value){
  const lines=value.trim().split(/\r?\n/);
  if(lines.length<3||lines.length>301||!lines.every(s=>/^\|.+\|$/.test(s.trim()))||value.includes('\\|'))return;
  const rows=lines.map(s=>s.trim().slice(1,-1).split('|').map(x=>x.trim()));
  const width=rows[0].length;
  if(width<2||width>20||rows.some(r=>r.length!==width)||rows[0].some(x=>!x)||!rows[1].every(x=>/^:?-{3,}:?$/.test(x)))return;
  rows.splice(1,1);
  return rows.map(row=>row.map(tableText));
}
// Only recognize a complete, unambiguous artifact. Never strip the surrounding
// prose or silently cut a partial table out of a longer answer.
export function studioDraft(value,format){
  if(format==='csv')return {category:'xlsx',body:value};
  if(format==='site')return {category:'site',body:value};
  const original={category:'docx',body:value};
  if(!value||value.length>64000)return original;
  try{
    const csv=value.trim().match(/^\x60{3}csv[ \t]*\r?\n([\s\S]+?)\r?\n\x60{3}$/i);
    if(csv&&!/^\s*\x60{3}/m.test(csv[1])){sheet(csv[1]);return {category:'xlsx',body:csv[1]}}
    if(value.trim().startsWith('"')&&value.includes('","')){
      const rows=sheet(value);
      const quoted=rows.map(row=>row.map(c=>'"'+c.replaceAll('"','""')+'"').join(',')).join('\r\n');
      if(quoted.replaceAll('\r\n','\n')===value.trim().replaceAll('\r\n','\n'))return {category:'xlsx',body:value};
    }
    const rows=markdownTable(value);
    if(rows){
      const body=rows.map(row=>row.map(c=>'"'+c.replaceAll('"','""')+'"').join(',')).join('\n');
      if(body.length<=64000)return {category:'xlsx',body};
    }
    const candidate=value.trim().match(/^\x60{3}(?:lord-app|json)[ \t]*\r?\n([\s\S]+?)\r?\n\x60{3}$/i)?.[1]??value.trim();
    if(candidate.startsWith('{')){
      try{
        const spec=readApp(candidate);
        // Models sometimes name the two inputs after the totals. Type already
        // selects income/expense. Keep saved labels and custom wording intact.
        for(const page of [spec,...(spec.pages||[])])if(page.app==='ledger'&&format!=='app'){
          const labels=page.columns.map(v=>v.normalize('NFKD').replace(/[\p{M}ـ]/gu,'').trim());
          const total=/^(?:(?:ال)?(?:ارباح|ربح|خصوم|مصروفات|مصاريف|ايراد(?:ات)?|دخل|نفقات|مصروف|تكاليف|مبيعات)|income|revenues?|profits?|expenses?|costs?|sales)$/iu;
          if(labels.every(v=>total.test(v))||labels[0]===labels[1])
            page.columns=spec.language==='ar'?['البيان','المبلغ']:['Description','Amount'];
        }
        return {category:'app',body:JSON.stringify(spec)};
      }catch{}
    }
    if(/^(?:\{|\x60{3}json)/i.test(value.trim())){site(value);return {category:'site',body:value}}
    const deck=value.trim().match(/^\x60{3}(?:slides|pptx)[ \t]*\r?\n([\s\S]+?)\r?\n\x60{3}$/i);
    if(deck&&!/^\s*\x60{3}/m.test(deck[1])){
      slides(deck[1]);return {category:'pptx',body:deck[1]};
    }
  }catch{}
  return original;
}
function table(rows,t,full){
  const wrap=node('div',undefined,'studio-grid'),grid=node('table');
  wrap.tabIndex=0;wrap.append(grid);
  grid.dir=/\p{Script=Arabic}/u.test(rows[0].join(' '))?'rtl':'ltr';
  const head=grid.createTHead(),body=grid.createTBody();
  const n=full?rows.length:Math.min(60,rows.length),m=full?rows[0].length:Math.min(20,rows[0].length);
  if(n*m>6000||m>100)invalid();
  for(let i=0;i<n;i++){
    const tr=(i?body:head).insertRow();
    for(const x of rows[i].slice(0,m)){
      const cell=node(i?'td':'th',x);
      if(!i)cell.scope='col';
      tr.append(cell);
    }
  }
  if(n<rows.length||m<rows[0].length)wrap.prepend(node('small',t('المعاينة جزئية. إجمالي الصفوف والأعمدة ','Partial preview. Total rows and columns ')+rows.length+' × '+rows[0].length));
  return wrap;
}
function report(value,t,full){
  const rows=markdownTable(value);
  if(rows)return table(rows,t,full);
  const lines=value.split(/\r?\n/);
  if(lines.length>900||!lines.some(x=>/^#{1,4} +\S|^[-*•] +\S/.test(x))||value.includes('\x60\x60\x60'))return document.createTextNode(value);
  const block=node('div',undefined,'studio-report');
  let bullets;
  for(const line of lines){
    const match=/^(#{1,4}|[-*•]) +(.+)$/.exec(line);
    if(match&&!match[1].startsWith('#')){
      if(!bullets){bullets=node('ul');block.append(bullets)}
      bullets.append(node('li',match[2]));continue;
    }
    bullets=null;
    if(match)block.append(node(match[1].length===1?'h2':'h3',match[2]));
    else if(line.trim())block.append(node('p',line));
  }
  return block;
}
export function previewNode(value,category,t,full=false){
  if(!value.trim())return document.createTextNode('');
  // Public snapshots stay inert, including when opened by a signed-in owner.
  if(category==='app')return full?document.createTextNode(value):previewApp(value);
  if(category==='xlsx')return table(sheet(value),t,full);
  if(category==='pptx'){
    const fragment=document.createDocumentFragment(),pages=slides(value);
    for(const [i,[title,...lines]] of pages.entries()){
      const page=node('section',undefined,'lord-slide');
      page.append(node('small','Lord AI · '+(i+1)+' / '+pages.length),node('h3',title),node('p',lines.join('\n')));
      fragment.append(page);
    }
    return fragment;
  }
  if(category==='site'){
    const a=site(value),page=node('section',undefined,'studio-site studio-'+a.theme);
    page.dir=a.language==='ar'?'rtl':'ltr';page.lang=a.language;
    page.append(node('strong',a.brand),node('h2',a.title),node('p',a.summary),node('span',a.button));
    for(const s of a.sections)page.append(node('h3',s.title),node('p',s.body));
    return page;
  }
  return category==='txt'?document.createTextNode(value):report(value,t,full);
}
export function inlinePreview(value,ar){
  if(!value||value.length>64000||!/(?:^|\n)(?:"|\||#{1,4} |\x60{3}(?:csv|slides|pptx|json|lord-app)|\{)/i.test(value))return;
  const t=(a,b)=>ar?a:b,{category,body}=studioDraft(value);
  if(category==='docx'&&!/^#{1,4} +\S/m.test(body))return;
  const details=node('details',undefined,'studio-inline');
  details.append(node('summary',t('معاينة داخل المحادثة','Preview in chat')+' · '+({docx:'Word',xlsx:'Excel',pptx:'PowerPoint',site:'Website',app:ar?'تطبيق':'App'})[category]));
  details.ontoggle=()=>{
    if(!details.open||details.childElementCount>1)return;
    const box=node('div',undefined,'lord-preview');
    try{box.append(previewNode(body,category,t))}
    catch{box.textContent=t('راجع التنسيق في الاستوديو.','Check the format in Studio.')}
    details.append(box);
  };
  return details;
}


// Reuse the normal agent admission path. The current file, chat history and
// project notes are never attached to a new Studio brief.
export function studioBrief(category,value,t,target='auto',preset='auto'){
  if(typeof value!=='string'||value.length>1500)invalid();
  const instructions={
    app:category==='app'?appInstruction(value,target,preset):'',
    docx:t('اكتب مستندًا جاهزًا للتحرير بعناوين Markdown وفقرات موجزة.','Write an editable document with Markdown headings and concise paragraphs.'),
    xlsx:t('أنشئ جدولًا بعناوين أعمدة واضحة وصفوف بيانات.','Create a table with explicit column headings and data rows.'),
    pptx:t('أنشئ عرضًا من ١ إلى ٤٠ شريحة. ابدأ الرد بسطر ```slides وأنهِه بسطر ```. افصل الشرائح بسطر --- . أول سطر عنوان حتى ٩٥ حرفًا. حد كل شريحة ١٤ سطرًا و٩٠٠ حرف.','Return 1 to 40 slides. Start the response with a line containing ```slides and end with a line containing ```. Separate slides using --- on its own line. Start each slide with a title of at most 95 characters. Maximum 14 lines and 900 characters per slide.'),
    site:t('أنشئ صفحة هبوط تعريفية واحدة.','Create one informational landing page.'),
    txt:t('اكتب النص النهائي فقط.','Write only the final plain text.')
  };
  if(!Object.hasOwn(instructions,category))invalid();
  return {format:category==='site'?'site':category==='xlsx'?'csv':'txt',title:value.trim()+'\n\n'+instructions[category]};
}

// Keep one source of truth for preview, revision checks and ZIP generation.
// The form rewrites the editor only after the user changes a field.
export function siteFields({body,category,add,button,field,row,t}){
  const panel=add('div','','suite-panel studio-fields');
  const visual=button(t('تحرير حقول الصفحة','Edit page fields'),()=>sync());
  body.parentNode.before(panel,visual);
  function sync(start=0){
    panel.replaceChildren();delete body.dataset.previewPage;
    panel.hidden=true;body.parentNode.hidden=false;visual.hidden=category.value!=='site';
    if(!['site','app'].includes(category.value))return;
    const app=category.value==='app';
    visual.textContent=app?t('تعديل التصميم','Edit design'):t('تحرير حقول الصفحة','Edit page fields');visual.hidden=false;
    let model;
    try{model=app?readApp(body.value):site(body.value)}catch{return}
    panel.hidden=false;body.parentNode.hidden=true;visual.hidden=true;
    const toggle=button(t('تحرير JSON','Edit JSON'),()=>{
      if(body.parentNode.hidden){
        body.parentNode.hidden=false;panel.hidden=true;visual.hidden=false;
        body.focus();
      }
    });
    const pages=app?appPages(model):[];
    let index=Number.isInteger(start)&&start>=0&&start<pages.length?start:0;
    if(index)body.dataset.previewPage=String(index);
    // Row edits arrive separately over the preview's own channel. Pull them
    // before changing the order so they move with their original page.
    function syncRows(){
      const saved=appPages(JSON.parse(body.value));
      pages.forEach((page,i)=>page.rows=saved[i].rows);
    }
    function changed(structure=false){
      if(app&&!structure)syncRows();
      if(app)body.dataset.previewPage=String(index);
      body.value=JSON.stringify(app?appBook(model,pages):model,null,app?0:2);
      body.dispatchEvent(new Event('input',{bubbles:true}));
    }
    function bind(parent,label,item,key,type,max){
      const control=field(parent,label,item[key],type,max);
      control.dir='auto';
      control.oninput=()=>{item[key]=control.value;changed()};
      return control;
    }
    const settings=row(),sections=add('div','','suite-panel');
    panel.append(settings);
    if(app){
      const platform=field(settings,t('منصة التصدير','Export platform'),model.target||'web',targetOptions(t).slice(1));
      platform.onchange=()=>{model.target=platform.value;changed()};
      bind(settings,t('ألوان التطبيق','App colors'),model,'theme',[['mint',t('نعناعي','Mint')],['sunset',t('غروب','Sunset')],['night',t('ليلي','Night')]]);
      bind(settings,t('لغة التطبيق','App language'),model,'language',[['ar','العربية'],['en','English']]);
      bind(panel,t('عنوان التطبيق','App heading'),model,'title','text',100);
      panel.append(sections,toggle);
      function renderPage(){
        sections.replaceChildren();
        const page=pages[index];
        function structure(fn){
          syncRows();fn();changed(true);renderPage();
        }
        if(pages.length>1){
          const select=field(sections,t('الصفحة الحالية','Current page'),String(index),
            pages.map((p,i)=>[String(i),(i+1)+' · '+p.title]));
          select.onchange=()=>{
            index=Number(select.value);body.dataset.previewPage=String(index);
            renderPage();body.dispatchEvent(new Event('previewpage'));
          };
          const title=bind(sections,t('اسم الصفحة','Page name'),page,'title','text',100);
          title.addEventListener('input',()=>select.options[index].textContent=(index+1)+' · '+title.value);
          const actions=row();
          function move(delta){
            structure(()=>{
              pages.splice(index,1);index+=delta;pages.splice(index,0,page);
            });
          }
          if(index>0)actions.append(button(t('تقديم الصفحة','Move earlier'),()=>move(-1)));
          if(index<pages.length-1)actions.append(button(t('تأخير الصفحة','Move later'),()=>move(1)));
          actions.append(button(t('حذف الصفحة','Remove page'),()=>{
            if(!confirm(t('حذف الصفحة وكل صفوفها من المسودة؟','Remove this page and all of its rows from the draft?')))return;
            structure(()=>{
              pages.splice(index,1);index=Math.min(index,pages.length-1);
            });
          }));
          sections.append(actions);
        }
        page.columns.forEach((_,i)=>bind(sections,t('اسم الحقل ','Field label ')+(i+1),page.columns,i,'text',36));
        if(page.unit)bind(sections,t('وحدة العرض','Display unit'),page,'unit','text',12);
        if(page.operation)bind(sections,t('العملية','Operation'),page,'operation',[
          ['sum',t('جمع','Addition')],['difference',t('طرح','Subtraction')],['product',t('ضرب','Multiplication')],['ratio',t('نسبة مئوية','Percentage')]]);
        if(pages.length<6){
          const create=row(),type=field(create,t('نوع الصفحة الجديدة','New page type'),'tasks',[
            ['tasks',t('مهام','Tasks')],['ledger',t('أرباح ومصاريف','Profit dashboard')],
            ['customers',t('العملاء','Customers')],['inventory',t('المخزون','Inventory')],
            ['register',t('سجل','Register')],['calculator',t('حاسبة','Calculator')]]);
          create.append(button(t('إضافة صفحة','Add page'),()=>structure(()=>{
            if(pages.length===1)pages[0].title=model.title;
            pages.push(newPage(type.value,model.language));index=pages.length-1;
          })));
          sections.append(create);
        }
      }
      renderPage();return;
    }
    bind(settings,t('ألوان الموقع','Page colors'),model,'theme',[['ink',t('كحلي','Ink')],['citrus',t('أخضر','Citrus')],['clay',t('طيني','Clay')]]);
    bind(settings,t('لغة الموقع','Page language'),model,'language',[['ar','العربية'],['en','English']]);
    bind(panel,t('العلامة التجارية','Brand'),model,'brand','text',70);
    bind(panel,t('عنوان الصفحة','Page heading'),model,'title','text',120);
    bind(panel,t('نبذة','Summary'),model,'summary','area',500);
    bind(panel,t('نص زر الانتقال','Button label'),model,'button','text',40);
    panel.append(sections,toggle);
    function renderSections(){
      sections.replaceChildren();
      for(const [index,item] of model.sections.entries()){
        const group=add('div','','suite-panel work-source');
        const title=bind(group,t('عنوان القسم ','Section heading ')+(index+1),item,'title','text',100);
        bind(group,t('محتوى القسم ','Section text ')+(index+1),item,'body','area',800);
        if(model.sections.length>1)group.append(button(t('حذف القسم ','Remove section ')+(index+1),()=>{
          if(!confirm(t('حذف هذا القسم من المسودة؟','Remove this section from the draft?')))return;
          model.sections.splice(index,1);changed();renderSections();
        }));
        sections.append(group);
        if(!item.title)title.focus();
      }
      if(model.sections.length<6)sections.append(button(t('إضافة قسم','Add section'),()=>{
        model.sections.push({title:'',body:''});changed();renderSections();
      }));
    }
    renderSections();
  }
  return sync;
}


// Bound comparison work to the input sizes. Show the changed range, including
// intervening unchanged lines, instead of a quadratic diff on a large CSV.
export function revisionSpan(earlier,current){
  const a=earlier.split(/\r?\n/),b=current.split(/\r?\n/);
  let start=0,endA=a.length,endB=b.length;
  while(start<endA&&start<endB&&a[start]===b[start])start++;
  if(start===endA&&start===endB)return null;
  while(endA>start&&endB>start&&a[endA-1]===b[endB-1]){endA--;endB--}
  return {line:start+1,earlier:a.slice(start,endA),current:b.slice(start,endB)};
}

// Bound the replacement before allocating it. Both strings are literal,
// including dollar signs, brackets and any user-authored Markdown.
export function replaceInDraft(input,match,replacement,limit=64000){
  if(!match)return {count:0};
  let count=0,at=0;
  while((at=input.indexOf(match,at))!==-1){count++;at+=match.length}
  if(!count)return {count};
  if(input.length+(replacement.length-match.length)*count>limit)return {count,tooLong:true};
  return {count,value:input.replaceAll(match,()=>replacement)};
}
