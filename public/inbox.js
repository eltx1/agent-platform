export function privateInbox({request,state,tr,lang,el,button,group,linkField,report}){
  const drafts=new Map();
  let stopView=()=>{};
  function mount(container,handle,open){
    stopView();
    let active=true,timer,working=false,rerun=false,oldest='',newest='',acknowledged='';
    const me=state().user.handle;
    const rows=new Map();
    const current=()=>active && container.isConnected && state().user?.handle===me;
    const title=el('h2',handle?'@'+handle:tr('محادثاتك','Your conversations'));
    const status=el('p','','muted');status.setAttribute('role','status');
    const contacts=group('dm-contacts'),transcript=group('dm-transcript');
    const older=button(tr('تحميل رسائل أقدم','Load older messages'),loadOlder);
    older.hidden=true;
    function endpoint(params){return '/api/inbox/history?'+new URLSearchParams({peer:handle,...params});}
    function show(message){
      const mine=message.handle===me;
      const stamp=el('time',new Date(message.created).toLocaleString(lang()),'meta');
      stamp.dateTime=new Date(message.created).toISOString();
      const box=group('bubble'+(mine?' mine':''),el('small','@'+message.handle),el('p',message.body),stamp);
      let receipt;
      if(mine){receipt=el('small','','meta');box.append(receipt);showReceipt(receipt,message.seen);}
      rows.set(message.id,{message,receipt});
      return box;
    }
    function showReceipt(label,seen){label.textContent=seen?tr('مقروءة','Read'):tr('تم الإرسال','Sent');}
    function applyReceipt(id){
      const marker=rows.get(id);
      if(!marker)return;
      // Map insertion order changes when an older page is prepended. The DOM stays chronological.
      for(const bubble of transcript.children){
        const entry=rows.get(bubble.dataset.message);
        if(entry?.receipt)showReceipt(entry.receipt,true);
        if(entry===marker)break;
      }
    }
    function add(messages,prepend){
      const batch=document.createDocumentFragment();
      for(const message of messages){
        if(rows.has(message.id))continue;
        const bubble=show(message);bubble.dataset.message=message.id;batch.append(bubble);
      }
      if(prepend)transcript.prepend(batch);else transcript.append(batch);
      oldest=transcript.firstElementChild?.dataset.message||'';
      newest=transcript.lastElementChild?.dataset.message||'';
    }
    function unavailable(error){
      if(!current())return;
      if(error.message==='not_found'||error.message==='login'){
        stopView();rows.clear();drafts.delete(handle);
        container.replaceChildren(el('p',tr('المحادثة غير متاحة.','Conversation unavailable.'),'empty'),button(tr('كل المحادثات','All conversations'),()=>open('')));
      }else status.textContent=tr('تعذّر التحديث. هنحاول تاني.','Refresh failed. Retrying.');
    }
    async function loadOlder(){
      if(!oldest)return;
      try{
        const page=await request(endpoint({before:oldest}));
        if(!current())return;
        add(page.messages,true);older.hidden=!page.more;
      }catch(e){unavailable(e);}
    }
    async function refresh(){
      if(!current()||document.hidden)return;
      if(working){rerun=true;return;}
      clearTimeout(timer);working=true;
      try{
        if(handle){
          const first=!newest;
          const page=await request(endpoint(first?{}:{after:newest}));
          if(!current())return;
          add(page.messages,false);applyReceipt(page.readThrough);
          if(first)older.hidden=!page.more;
          if(!first&&page.more)rerun=true;
          status.textContent=rows.size?'':tr('ابدأ المحادثة برسالة.','Start the conversation with a message.');
          if(!document.hidden){
            const incoming=[...transcript.children].reverse().find(node=>rows.get(node.dataset.message).message.handle!==me);
            const id=incoming?.dataset.message;
            if(id && id!==acknowledged){await request('/api/inbox/read',{handle,through:id});acknowledged=id;}
          }
        }else{
          const inbox=await request('/api/inbox');
          if(!current())return;
          const cards=inbox.map(c=>{
            const item=button('@'+c.handle,()=>open(c.handle));item.className='dm-contact';
            const preview=(c.incoming?'':tr('أنت: ','You: '))+c.preview;
            item.append(el('p',preview));
            if(c.unread)item.append(el('strong',c.unread+tr(' غير مقروءة',' unread')));
            return item;
          });
          contacts.replaceChildren(...cards);
          status.textContent=inbox.length?'':tr('لسه مفيش محادثات. افتح محادثة باسم المستخدم.','No conversations yet. Enter a username to start one.');
        }
      }catch(e){unavailable(e);}
      finally{
        working=false;
        if(current()&&!document.hidden)timer=setTimeout(refresh,rerun?0:10000);
        rerun=false;
      }
    }
    function visibility(){clearTimeout(timer);if(!document.hidden)refresh();}
    document.addEventListener('visibilitychange',visibility);
    stopView=()=>{
      active=false;clearTimeout(timer);document.removeEventListener('visibilitychange',visibility);
      if(container.contains(title))container.replaceChildren();
    };
    container.replaceChildren(title);
    if(handle){
      const draft=drafts.get(handle)||{body:'',key:''};
      drafts.set(handle,draft);
      const field=el('textarea');field.maxLength=2000;field.value=draft.body;
      field.oninput=()=>{draft.body=field.value;draft.key='';};
      const send=button(tr('إرسال خاص','Send privately'),async()=>{
        const body=field.value.trim();if(!body){field.focus();return;}
        const key=draft.key||crypto.randomUUID();draft.key=key;
        try{
          await request('/api/message',{handle,body,request:key});
          if(draft.key===key){draft.body='';draft.key='';field.value='';}
          if(current())await refresh();
        }catch(e){if(e.message==='not_found'||e.message==='login')unavailable(e);else if(current())report(e);}
      },'primary');
      container.append(button(tr('كل المحادثات','All conversations'),()=>open('')),older,transcript,status,linkField(tr('رسالة خاصة','Private message'),field),send);
    }else{
      const field=el('input');field.maxLength=33;field.dir='ltr';field.autocomplete='off';
      const start=()=>{const handle=field.value.trim().replace(/^@/,'').toLowerCase();if(handle)return open(handle);field.focus();};
      field.onkeydown=e=>{if(e.key==='Enter')start();};
      container.append(group('filterbar',linkField(tr('اسم المستلم','Recipient username'),field),button(tr('فتح','Open'),start)),contacts,status);
    }
    return refresh();
  }
  return {mount,stop(){stopView();},reset(){stopView();drafts.clear();}};
}
