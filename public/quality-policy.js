// Keep the form, units and server validation in sync with the admin snapshot.
const labels={
  rejections:['أعطال متتالية','Consecutive incidents'],
  windowMinutes:['نافذة الأعطال بالدقائق','Incident window in minutes'],
  cooldownMinutes:['الإيقاف التلقائي بالدقائق','Automatic hold in minutes'],
  minSamples:['أقل عدد عينات للتوجيه','Minimum routing samples'],
  scoreFloor:['حد جودة التنفيذ ٪','Execution quality floor %'],
  penaltyLimit:['أقصى خصم نقاط','Maximum ranking penalty'],
  singleLimit:['أقصى خصم لحساب واحد','Single account penalty cap'],
  lookbackMinutes:['فترة مراجعة الطلبات بالدقائق','Submission history in minutes'],
  bucketMinutes:['طول الشريحة بالدقائق','Bucket size in minutes'],
  submissions:['الطلبات في الشريحة','Submissions per bucket'],
  duplicates:['العناوين المتطابقة في الشريحة','Identical titles per bucket'],
  callWindowMinutes:['نافذة الاستدعاءات بالدقائق','Call window in minutes'],
  calls:['عدد الاستدعاءات','Call count'],
  holdMinutes:['الإيقاف اليدوي بالدقائق','Manual hold in minutes'],
  windowHours:['فترة قياس الذروة بالساعات','Peak measurement in hours'],
  perJobMiB:['ذاكرة لكل مهمة بالميبيبايت','Memory per job in MiB'],
  headroomMiB:['ذاكرة احتياطية بالميبيبايت','Reserved headroom in MiB']
};
export function policyEditor({group,body,el,t,info,save}){
  const values=info.settings[group],limits=info.limits[group];
  const details=el('details'),form=el('form',null,'suite-row'),inputs={};
  details.append(el('summary',t('ضبط الإعدادات','Adjust settings')),form);
  body.append(details);
  for(const [key,value] of Object.entries(values)){
    const {min,max}=limits[key],label=el('label',t(...labels[key])),input=el('input');
    Object.assign(input,{name:key,type:'number',min,max,step:1,value,required:true});
    label.append(input,el('small',min+' – '+max));
    form.append(label);
    inputs[key]=input;
  }
  const apply=el('button',t('حفظ الإعدادات','Save settings'));
  const reset=el('button',t('استعادة الافتراضي','Reset section'));
  apply.type='submit';
  reset.type='button';
  reset.disabled=Object.entries(values).every(([key,value])=>value===limits[key].initial);
  form.append(apply,reset);
  function validate(){
    if(group==='abuse'){
      inputs.bucketMinutes.setCustomValidity(inputs.bucketMinutes.valueAsNumber>inputs.lookbackMinutes.valueAsNumber?
        t('طول الشريحة يتجاوز فترة المراجعة.','Bucket size exceeds the history window.'):'');
    }
    apply.disabled=!Object.entries(inputs).some(([key,input])=>input.valueAsNumber!==values[key]);
  }
  form.oninput=validate;
  validate();
  form.onsubmit=e=>{
    e.preventDefault();
    validate();
    if(apply.disabled||!form.reportValidity())return;
    const changes={};
    for(const [key,input] of Object.entries(inputs))if(input.valueAsNumber!==values[key])changes[key]=input.valueAsNumber;
    save({action:'policy',group,changes},t('حفظ التعديلات لهذا القسم؟','Save changes for this section?'));
  };
  reset.onclick=()=>save({action:'policy',group,changes:null},
    t('استعادة القيم الافتراضية لهذا القسم؟','Restore defaults for this section?'));
}
