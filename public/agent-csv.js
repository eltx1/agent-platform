// Parse and reserialize rather than emitting arbitrary model text as CSV.
export function readCsv(text) {
  const rows=[];let row=[],cell='',quoted=false,closed=false;
  const addCell=()=>{row.push(cell);cell='';closed=false;};
  const addRow=()=>{addCell();rows.push(row);row=[];};
  text=text.trim();
  for(let i=0;i<text.length;i++){
    const ch=text[i];
    if(quoted){
      if(ch==='"'){if(text[i+1]==='"'){cell+='"';i++;}else{quoted=false;closed=true;}}
      else cell+=ch;
    }else if(ch===',')addCell();
    else if(ch==='\n'||ch==='\r'){if(ch==='\r'&&text[i+1]==='\n')i++;addRow();}
    else if(ch==='"'&&!cell&&!closed)quoted=true;
    else if(closed||ch==='"')throw Error('Invalid CSV');
    else cell+=ch;
  }
  if(quoted)throw Error('Invalid CSV');
  addRow();
  const width=rows[0].length;
  if(width<2||rows.length<2||rows.some(r=>r.length!==width)||rows[0].some(c=>!c.trim()))throw Error('Invalid CSV');
  return rows;
}
