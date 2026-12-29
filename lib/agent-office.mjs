import {crc32, deflateRawSync} from 'node:zlib';

const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const excel = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

function reject(status=400) {
  const code=status===413?'too_large':'invalid';
  throw Object.assign(new Error(code),{status,code});
}
function xml(text) {
  return text.toWellFormed().replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/gu,'\ufffd')
    .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('\r','&#13;');
}
function rtl(text) {
  return /[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(text.match(/\p{L}/u)?.[0]??'');
}

// ZIP32 for a fixed set of small, server-named OOXML parts. All references stay internal.
function zip(parts) {
  const body=[],directory=[];
  let offset=0;
  for (const [path,source] of Object.entries(parts)) {
    const name=Buffer.from(path), data=Buffer.from(declaration+source);
    const compressed=deflateRawSync(data,{level:1});
    const local=Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20,4);
    local.writeUInt16LE(8,8);
    local.writeUInt16LE(0x21,12); // 1980-01-01
    local.writeUInt32LE(crc32(data),14);
    local.writeUInt32LE(compressed.length,18);
    local.writeUInt32LE(data.length,22);
    local.writeUInt16LE(name.length,26);
    body.push(local,name,compressed);
    const central=Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(20,4);
    local.copy(central,6,4);
    central.writeUInt32LE(offset,42);
    directory.push(central,name);
    offset+=local.length+name.length+compressed.length;
  }
  const index=Buffer.concat(directory);
  const end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(directory.length/2,8);
  end.writeUInt16LE(directory.length/2,10);
  end.writeUInt32LE(index.length,12);
  end.writeUInt32LE(offset,16);
  return Buffer.concat([...body,index,end]);
}
function relationships(entries) {
  return '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+
    entries.map(([type,path],i)=>`<Relationship Id="rId${i+1}" Type="${rel}/${type}" Target="${path}"/>`).join('')+
    '</Relationships>';
}
function contentTypes(family,parts) {
  return '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'+
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'+
    '<Default Extension="xml" ContentType="application/xml"/>'+
    Object.entries(parts).map(([path,type])=>
      `<Override PartName="/${path}" ContentType="application/vnd.openxmlformats-officedocument.${family}.${type}+xml"/>`).join('')+
    '</Types>';
}

const wordStyles=`<w:styles xmlns:w="${word}">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/>
    <w:pPr><w:spacing w:after="140" w:line="320" w:lineRule="auto"/></w:pPr>
    <w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Arial"/><w:color w:val="262426"/>
      <w:sz w:val="23"/><w:szCs w:val="26"/><w:lang w:val="en-US" w:bidi="ar-EG"/></w:rPr>
  </w:style>
  ${[42,32,27].map((size,i)=>`<w:style w:type="paragraph" w:styleId="Heading${i+1}">
    <w:name w:val="heading ${i+1}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>
    <w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="${i}"/></w:pPr>
    <w:rPr><w:b/><w:bCs/><w:color w:val="${i===1?'A13714':'19191D'}"/><w:sz w:val="${size}"/><w:szCs w:val="${size+2}"/></w:rPr>
  </w:style>`).join('')}
  <w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/>
    <w:pPr><w:shd w:fill="F5F2ED"/><w:spacing w:after="0"/></w:pPr>
    <w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="20"/></w:rPr>
  </w:style>
  ${['Cell','TableHeading'].map((id,i)=>`<w:style w:type="paragraph" w:styleId="${id}">
    <w:name w:val="Lord ${id}"/><w:basedOn w:val="Normal"/>
    <w:pPr>${i?'<w:keepNext/>':''}<w:spacing w:before="40" w:after="40" w:line="265" w:lineRule="auto"/></w:pPr>
    <w:rPr>${i?'<w:b/><w:bCs/><w:color w:val="FFFFFF"/>':''}<w:sz w:val="20"/><w:szCs w:val="22"/></w:rPr>
  </w:style>`).join('')}
</w:styles>`;
const bulletNumbering=`<w:numbering xmlns:w="${word}">
  <w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0">
    <w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/>
    <w:pPr><w:ind w:left="540" w:hanging="300"/></w:pPr><w:rPr><w:rFonts w:ascii="Arial"/><w:color w:val="A13714"/></w:rPr>
  </w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
</w:numbering>`;
function paragraph(line,code,cellStyle) {
  const block=!code&&!cellStyle;
  const heading=block && line.match(/^(#{1,6})[ \t]+(?=\S)/);
  const bullet=block && /^[ \t]*[-*+•][ \t]+(?=\S)/.test(line);
  const ordered=block && /^[ \t]*[0-9٠-٩]{1,5}[.)][ \t]+/.test(line);
  const style=cellStyle||(code?'Code':heading?'Heading'+Math.min(3,heading[1].length):'Normal');
  const text=heading?line.slice(heading[0].length):bullet?line.replace(/^[ \t]*[-*+•][ \t]+/,''):line;
  const right=!code && rtl(text);
  const props=`<w:pStyle w:val="${style}"/>`+
    (bullet?'<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>':'')+
    (right?'<w:bidi/>':'')+
    (bullet||ordered?'<w:ind w:left="540" w:hanging="300"/>':'');
  // Let bidi choose the start edge. Forcing "right" can reverse RTL alignment in Writer.
  const pieces=code?[text]:text.split(/(\*\*[^*]+\*\*|\x60[^\x60]+\x60)/);
  const runs=pieces.map((piece,i)=>{
    if(!piece)return '';
    const marker=i%2?(piece[0]==='*'?2:1):0;
    const style=marker===2?'<w:rPr><w:b/><w:bCs/></w:rPr>':marker===1?
      '<w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:color w:val="262426"/><w:shd w:fill="F5F2ED"/></w:rPr>':'';
    const value=xml(marker?piece.slice(marker,-marker):piece).replaceAll('\t','</w:t><w:tab/><w:t xml:space="preserve">');
    return `<w:r>${style}<w:t xml:space="preserve">${value}</w:t></w:r>`;
  }).join('');
  return `<w:p><w:pPr>${props}</w:pPr>${runs}</w:p>`;
}
// Consume each group once. A partial table, a quoted pipe or a code
// sample must remain readable and must never discard adjacent paragraphs.
function wordTable(lines,room){
  if(lines.length<3||lines.length>301||lines.some(s=>!s.endsWith('|')||s.includes('\\|')||s.split(/\x60/).some((part,i)=>i%2&&part.includes('|'))))return;
  const rows=lines.map(s=>s.slice(1,-1).split('|').map(v=>v.trim()));
  const n=rows[0].length;
  if(n<2||n>20||n*(rows.length-1)>room||rows[0].some(v=>!v)||
    rows.some(row=>row.length!==n)||!rows[1].every(v=>/^:?-{3,}:?$/.test(v)))return;
  rows.splice(1,1);
  const reverse=rtl(rows[0].join(' '));
  const width=Math.floor(9346/n);
  const borders=['top','left','bottom','right','insideH','insideV'].map(k=>
    `<w:${k} w:val="single" w:sz="4" w:color="D3E3E0"/>`).join('');
  const props='<w:tblPr>'+(reverse?'<w:bidiVisual/>':'')+
    '<w:tblW w:w="5000" w:type="pct"/><w:tblBorders>'+borders+'</w:tblBorders>'+
    '<w:tblLayout w:type="autofit"/></w:tblPr>';
  const grid='<w:tblGrid>'+(`<w:gridCol w:w="${width}"/>`).repeat(n)+'</w:tblGrid>';
  const body=rows.map((row,i)=>{
    const shade=!i?'135D55':i%2?'FFFFFF':'EFF6F4';
    const cells=row.map(value=>`<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/><w:shd w:fill="${shade}"/><w:vAlign w:val="center"/></w:tcPr>`+
      paragraph(value,false,i?'Cell':'TableHeading')+'</w:tc>').join('');
    return '<w:tr>'+(i?'':'<w:trPr><w:tblHeader/></w:trPr>')+cells+'</w:tr>';
  }).join('');
  return {count:rows.length*n,xml:'<w:tbl>'+props+grid+body+'</w:tbl>'};
}
export function asDocx(text) {
  if(typeof text!=='string')reject();
  if(text.length>64000)reject(413);
  if(!text.trim())reject();
  const paragraphs=[];
  let code=false,room=6000;
  const lines=text.split(/\r\n?|\n/);
  for(let i=0;i<lines.length;){
    const line=lines[i++];
    if(/^\s*\x60{3}[\w.+-]*\s*$/.test(line)){code=!code;continue;}
    if(!code&&line.trimStart().startsWith('|')){
      const start=i-1;
      while(i<lines.length&&lines[i].trimStart().startsWith('|'))i++;
      const group=lines.slice(start,i);
      const table=wordTable(group.map(s=>s.trim()),room);
      if(table){
        room-=table.count;
        if(paragraphs.at(-1)?.endsWith('</w:tbl>'))paragraphs.push('<w:p/>');
        paragraphs.push(table.xml);
      }
      else for(const raw of group)paragraphs.push(paragraph(raw,false));
      continue;
    }
    if(code||line.trim())paragraphs.push(paragraph(line,code));
  }
  if(!paragraphs.length)paragraphs.push(paragraph(text,true));
  if(paragraphs.at(-1).endsWith('</w:tbl>'))paragraphs.push('<w:p/>');
  return zip({
    '[Content_Types].xml':contentTypes('wordprocessingml',{'word/document.xml':'document.main','word/styles.xml':'styles','word/numbering.xml':'numbering'}),
    '_rels/.rels':relationships([['officeDocument','word/document.xml']]),
    'word/_rels/document.xml.rels':relationships([['styles','styles.xml'],['numbering','numbering.xml']]),
    'word/styles.xml':wordStyles,
    'word/numbering.xml':bulletNumbering,
    'word/document.xml':`<w:document xmlns:w="${word}"><w:body>${paragraphs.join('')}<w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1280" w:right="1280" w:bottom="1280" w:left="1280" w:header="650" w:footer="650" w:gutter="0"/>
    </w:sectPr></w:body></w:document>`
  });
}

const sheetStyles=`<styleSheet xmlns="${excel}">
  <fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>
  <fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF963710"/><bgColor indexed="64"/></patternFill></fill></fills>
  <borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>
    <border><left/><right/><top/><bottom style="thin"><color rgb="FFE5DED4"/></bottom><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="4">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFill="1" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    ${[2,0].map(id=>`<xf numFmtId="${id}" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="right" indent="1" vertical="center"/></xf>`).join('')}
  </cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
function columnName(n) {
  let name='';
  for(;n>0;n=Math.floor((n-1)/26))name=String.fromCharCode(65+(n-1)%26)+name;
  return name;
}
function cell(address,text,header) {
  // Only literal decimal numbers that fit Excel's precision. Keep padded IDs as text.
  if(!header && /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(text) && text.replace(/[-.]/g,'').length<=15){
    const style=/\.\d{2}$/.test(text)?2:3;
    return `<c r="${address}" s="${style}"><v>${text}</v></c>`;
  }
  // Inline strings never contain formula nodes, hyperlinks or external references.
  const value=xml(text).replace(/_(?=x[0-9a-f]{4}_)/gi,'_x005F_');
  return `<c r="${address}" s="${header?1:0}" t="inlineStr"><is><t xml:space="preserve">${value}</t></is></c>`;
}
export function asXlsx(rows) {
  if(!Array.isArray(rows)||rows.length<2||!Array.isArray(rows[0])||!rows[0].length)reject();
  const columns=rows[0].length;
  if(columns>16384||columns*rows.length>64000)reject(413);
  let total=0;
  const widths=Array(columns).fill(14);
  const names=widths.map((_,i)=>columnName(i+1));
  const data=[];
  for(let i=0;i<rows.length;i++){
    const row=rows[i];
    if(!Array.isArray(row)||row.length!==columns)reject();
    const cells=[];
    for(let j=0;j<columns;j++){
      const text=row[j];
      if(typeof text!=='string')reject();
      total+=text.length;
      if(text.length>32767||total>128000)reject(413);
      if(!i&&!text.trim())reject();
      widths[j]=Math.max(widths[j],Math.min(54,text.length+(i?4:7)));
      cells.push(cell(names[j]+(i+1),text,!i));
    }
    data.push(`<row r="${i+1}"${i?'':' ht="30" customHeight="1"'}>${cells.join('')}</row>`);
  }
  const bounds='A1:'+names.at(-1)+rows.length;
  const cols=widths.map((width,i)=>`<col min="${i+1}" max="${i+1}" width="${width}" customWidth="1"/>`).join('');
  return zip({
    '[Content_Types].xml':contentTypes('spreadsheetml',{'xl/workbook.xml':'sheet.main','xl/styles.xml':'styles','xl/worksheets/sheet1.xml':'worksheet'}),
    '_rels/.rels':relationships([['officeDocument','xl/workbook.xml']]),
    'xl/workbook.xml':`<workbook xmlns="${excel}" xmlns:r="${rel}"><sheets><sheet name="Lord AI" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels':relationships([['worksheet','worksheets/sheet1.xml'],['styles','styles.xml']]),
    'xl/styles.xml':sheetStyles,
    'xl/worksheets/sheet1.xml':`<worksheet xmlns="${excel}"><dimension ref="${bounds}"/>
      <sheetViews><sheetView workbookViewId="0" rightToLeft="${rtl(rows[0].join(' '))?1:0}"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
      <sheetFormatPr defaultRowHeight="21"/><cols>${cols}</cols><sheetData>${data.join('')}</sheetData><autoFilter ref="${bounds}"/></worksheet>`
  });
}

// Editable 16:9 slides. Internal relationships only, no HTML, embedded
// objects, user-provided XML, external images or links.
export function asPptx(text){
  const slides=text.trim().split(/\r?\n---[ \t]*\r?\n/).map(s=>s.trim().split(/\r?\n/));
  if(slides.length>40||slides.some(s=>!s[0]?.trim()||s[0].length>95||s.join('').length>900||s.length>14))reject();
  const types={'ppt/presentation.xml':'presentation.main','ppt/slideMasters/slideMaster1.xml':'slideMaster','ppt/slideLayouts/slideLayout1.xml':'slideLayout'};
  const p='xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="'+rel+'"';
  const tree=body=>'<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>'+body+'</p:spTree>';
  const files={
    '_rels/.rels':relationships([['officeDocument','ppt/presentation.xml']]),
    'ppt/presentation.xml':'<p:presentation '+p+'><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>'+
      slides.map((_,i)=>'<p:sldId id="'+(256+i)+'" r:id="rId'+(i+2)+'"/>').join('')+
      '</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>',
    'ppt/_rels/presentation.xml.rels':relationships([['slideMaster','slideMasters/slideMaster1.xml'],...slides.map((_,i)=>['slide','slides/slide'+(i+1)+'.xml'])]),
    'ppt/slideMasters/slideMaster1.xml':'<p:sldMaster '+p+'><p:cSld>'+tree('')+'</p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>',
    'ppt/slideMasters/_rels/slideMaster1.xml.rels':relationships([['slideLayout','../slideLayouts/slideLayout1.xml'],['theme','../theme/theme1.xml']]),
    'ppt/slideLayouts/slideLayout1.xml':'<p:sldLayout '+p+' type="blank"><p:cSld name="Blank">'+tree('')+'</p:cSld></p:sldLayout>',
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels':relationships([['slideMaster','../slideMasters/slideMaster1.xml']])
  };
  const ink='<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const colors=['19191D','FFFFFF','2B3647','F5F2ED','A13714','296456','37668D','E29A42','674789','CE5862','205CAE','654D99'];
  const faces=['major','minor'].map(f=>'<a:'+f+'Font><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface="Arial"/></a:'+f+'Font>').join('');
  files['ppt/theme/theme1.xml']='<a:theme '+p+' name="Lord"><a:themeElements><a:clrScheme name="Lord">'+
    'dk1 lt1 dk2 lt2 accent1 accent2 accent3 accent4 accent5 accent6 hlink folHlink'.split(' ').map((k,i)=>'<a:'+k+'><a:srgbClr val="'+colors[i]+'"/></a:'+k+'>').join('')+
    '</a:clrScheme><a:fontScheme name="Lord">'+faces+'</a:fontScheme><a:fmtScheme name="Lord"><a:fillStyleLst>'+ink.repeat(3)+'</a:fillStyleLst><a:lnStyleLst>'+('<a:ln w="9525">'+ink+'</a:ln>').repeat(3)+'</a:lnStyleLst><a:effectStyleLst>'+'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)+'</a:effectStyleLst><a:bgFillStyleLst>'+ink.repeat(3)+'</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>';
  slides.forEach(([heading,...body],i)=>{
    const shape=(id,y,h,size,color,lines)=>'<p:sp><p:nvSpPr><p:cNvPr id="'+id+'" name="Block '+id+'"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="770000" y="'+y+'"/><a:ext cx="10652000" cy="'+h+'"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr><a:normAutofit/></a:bodyPr><a:lstStyle/>'+
      lines.map(s=>'<a:p><a:pPr algn="'+(rtl(s)?'r':'l')+'" rtl="'+Number(rtl(s))+'"/><a:r><a:rPr sz="'+size+'" b="'+Number(id===3)+'"><a:solidFill><a:srgbClr val="'+color+'"/></a:solidFill><a:latin typeface="Calibri"/><a:cs typeface="Arial"/></a:rPr><a:t>'+xml(s)+'</a:t></a:r></a:p>').join('')+'</p:txBody></p:sp>';
    const path='slide'+(i+1)+'.xml';
    types['ppt/slides/'+path]='slide';
    files['ppt/slides/'+path]='<p:sld '+p+'><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="F9F7F2"/></a:solidFill></p:bgPr></p:bg>'+
      tree(shape(2,340000,420000,1400,'A13714',['LORD AI     /     '+(i+1)+'   —   '+slides.length])+
      shape(3,1000000,1350000,heading.length>55?2800:3600,'19191D',[heading])+
      (body.length?shape(4,2450000,3990000,body.join('').length>450||body.length>8?1550:2100,'2B3647',body):''))+'</p:cSld></p:sld>';
    files['ppt/slides/_rels/'+path+'.rels']=relationships([['slideLayout','../slideLayouts/slideLayout1.xml']]);
  });
  files['[Content_Types].xml']=contentTypes('presentationml',types).replace('</Types>','<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/></Types>');
  return zip(files);
}
