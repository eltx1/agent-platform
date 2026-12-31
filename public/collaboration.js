import {saveFile} from './app-lab.js';
import {replaceInDraft,revisionSpan} from './studio-preview.js';

// A proposal is local and advisory. A successful save must still name the
// head it was merged against. Never infer an ordering for competing inserts.
export function mergeRevisions(base,local,latest){
  const choose=(a,b,c)=>b===a?c:c===a||b===c?b:null;
  const title=choose(base.title,local.title,latest.title);
  if(title===null)return {reason:'title'};
  let body=choose(base.body,local.body,latest.body);
  if(body===null){
    const source=base.body.split('\n');
    const edits=[local,latest].map(draft=>{
      const {line,earlier,current}=revisionSpan(base.body,draft.body);
      const start=line-1,end=start+earlier.length;
      // A repeated line can give insertions and deletions several equally
      // valid anchors. Leave these for the editor to resolve explicitly.
      const ambiguous=earlier.length!==current.length&&start>0&&
        source[start-1]===(current.length?current.at(-1):source[end-1]);
      return {start,end,current,ambiguous};
    }).sort((a,b)=>a.start-b.start);
    const [a,b]=edits;
    if(a.ambiguous||b.ambiguous||a.end>b.start||a.start===b.start)return {reason:'overlap'};
    body=source.slice(0,a.start).concat(a.current,source.slice(a.end,b.start),b.current,source.slice(b.end)).join('\n');
  }
  if(body.length>64000||!body.trim()||!title.trim())return {reason:'size'};
  return {title,body};
}

export async function teamPanel({root,field,button,add,row,request,current,tr:t}){
  const panel=()=>add('div','','suite-panel team-panel'),body=panel(),feedback=add('p','','team-feedback');
  feedback.setAttribute('role','status');
  root.append(body,feedback);
  const roles={viewer:t('قارئ','Viewer'),editor:t('محرر','Editor'),reviewer:t('مراجع','Reviewer'),owner:t('مالك','Owner')};
  const choices=Object.entries(roles).filter(([id])=>id!=='owner');
  const state=d=>d==='approved'?t('مُعتمد','Approved'):d==='changes'?t('طُلب تعديل','Changes requested'):t('بانتظار المراجعة','Pending review');
  const note=msg=>add('small',msg),head=msg=>add('h3',msg);
  const details=msg=>{const el=add('details','','work-source');el.append(add('summary',msg));return el};
  const report=message=>{feedback.textContent=message;feedback.scrollIntoView({block:'nearest'})};
  const errors={
    already_invited:t('الحساب عضو أو عنده دعوة بالفعل.','Already a member or invited.'),
    invite:t('اكتب معرّف حساب آخر في لورد.','Enter the handle of another Lord account.'),
    workspace_limit:t('وصلت لحد المساحات في الباقة.','Workspace limit reached.'),
    seat_limit:t('اكتمل عدد الأعضاء بما فيهم الدعوات المعلّقة.','No seats left, including pending invitations.'),
    storage_limit:t('مساحة التخزين ممتلئة. نزّل التعديلات قبل المغادرة.','Storage full. Download your edits before leaving.'),
    unchanged:t('مفيش تعديل جديد للحفظ.','No new changes to save.'),
    conflict:t('حصل تغيير. حدّث القائمة وراجع النسخة الأخيرة.','Something changed. Refresh and review the latest version.'),
    forbidden:t('راجع صلاحيتك في المساحة.','Check your workspace permissions.'),
    not_found:t('العنصر غير متاح. نزّل أي تعديلات غير محفوظة.','No longer available. Download unsaved edits.'),
    approval_required:t('النسخة الحالية محتاجة اعتماد من مراجع معروف.','The current revision needs approval by an identified reviewer.'),
    invalid:t('راجع الحقول المطلوبة ورقم السطر.','Check required fields and line number.')
  };
  const api=async(action,data={},url='/api/collaboration')=>{
    if(!current())throw Error('stale');
    const result=await request(url,{action,...data});
    if(!current())throw Error('stale');
    return result;
  };
  const task=(label,fn,cls)=>button(label,async()=>{
    if(!current()||body.inert)return;
    body.inert=true;feedback.textContent='';
    try{await fn()}
    catch(e){
      if(!current())return;
      if(Object.hasOwn(errors,e.message))report(errors[e.message]);
      else throw e;
    }finally{body.inert=false}
  },cls);
  const show=(...nodes)=>{
    body.replaceChildren(...nodes);
    body.closest('dialog')?.scrollTo(0,0);
  };
  const quota=({bytes,policy})=>note(t('التخزين في مساحاتك ','Storage in your workspaces ')+Math.ceil(bytes/1024)+' / '+policy.teamStorageKB+' KiB');
  const pager=(list,offset,go)=>{
    const nav=row();
    if(offset)nav.append(task(t('السابقة','Previous'),()=>go(Math.max(0,offset-list.pageSize))));
    if(list.more)nav.append(task(t('التالية','Next'),()=>go(offset+list.items.length)));
    return nav;
  };
  const back=()=>task(t('كل المساحات','All workspaces'),home);
  async function home(){
    const result=await api('list');
    show(row(head(t('مساحات الشركات','Business workspace')),task(t('تحديث','Refresh'),home)),quota(result));
    for(const {id,owner,name,role} of result.invitations){
      body.append(row(add('strong',name+' · @'+owner+' · '+roles[role]),
        task(t('قبول الدعوة','Accept invitation'),async()=>spaceView((await api('accept',{invitation:id,role})).space),'primary'),
        task(t('رفض','Decline'),async()=>{await api('decline',{invitation:id});await home()})));
    }
    for(const {id,owner,name,role} of result.spaces){
      body.append(row(task(name,()=>spaceView(id)),note('@'+owner+' · '+roles[role])));
    }
    const controls=row(),name=field(controls,t('اسم المساحة الجديدة','New workspace name'),'','text',100);
    const owned=result.spaces.filter(s=>s.role==='owner').length;
    if(owned<result.policy.workspaces){
      controls.append(task(t('إنشاء مساحة','Create workspace'),async()=>spaceView((await api('create',{name:name.value})).space),'primary'));
      body.append(controls);
    }
    body.append(note(t('المساحات المملوكة لك ','Your workspaces ')+owned+' / '+result.policy.workspaces),
      note(t('الأعضاء بيشوفوا مستندات المساحة وإصداراتها. ملفاتك ومحادثاتك الخاصة بتفضل خاصة.','Members can see workspace documents and versions. Your private files and chats stay private.')));
  }
  let filter='all';
  async function spaceView(space,offset=0,view='all'){
    const s=await api('workspace',{space,offset,filter:view}),refresh=()=>spaceView(space,offset,view);
    filter=view;
    const admin=s.role==='owner',write=admin||s.role==='editor';
    const change=async(action,props)=>{await api(action,{space,...props});await refresh()};
    show(row(back(),head(s.name),task(t('تحديث','Refresh'),refresh)),note('@'+s.owner+' · '+roles[s.role]));
    const members=details(t('الأعضاء والدعوات','Members & invitations')+' · '+(s.members.length+1)+(admin?' / '+s.policy.teamSeats:''));
    if(admin){
      const invite=row(),handle=field(invite,t('معرّف لورد','Lord handle'),'','text',100),role=field(invite,t('الدور','Role'),'viewer',choices);
      invite.append(task(t('دعوة','Invite'),()=>change('invite',{handle:handle.value,role:role.value})));
      members.append(note(t('المحرر يكتب ويسترجع، المراجع يعتمد أو يطلب تعديلات، والقارئ يطّلع فقط.','Editors write and restore. Reviewers approve or request changes. Viewers have read access.')),invite,quota(s));
    }
    members.append(row(add('strong','@'+s.owner),note(roles.owner)));
    for(const m of s.members){
      const line=row(add('strong','@'+m.handle),note(m.accepted?roles[m.role]:t('دعوة معلقة','Invited')));
      if(admin){
        const role=field(line,t('الدور الجديد','New role'),m.role,choices);
        line.append(task(t('تغيير','Change'),()=>change('role',{member:m.id,role:role.value})),
          task(t('سحب الوصول','Revoke'),async()=>{
            if(confirm(t('سحب الوصول من ','Revoke access for ')+'@'+m.handle+'?'))await change('revoke',{member:m.id});
          }));
      }
      members.append(line);
    }
    body.append(members);
    const docs=row(head(t('المستندات','Documents')));
    if(write)docs.append(task(t('مستند جديد','New document'),()=>editor(space,s.name),'primary'));
    const filters=[['all',t('كل المستندات','All documents')],['pending',state(null)],['changes',state('changes')],['approved',state('approved')]];
    if(admin||s.role==='reviewer')filters.splice(1,0,['mine',t('مطلوب مني مراجعتها','For my review')]);
    else if(view==='mine')return spaceView(space);
    const menu=field(docs,t('حالة المراجعة','Review status'),view,filters);
    docs.append(task(t('تصفية','Filter'),()=>spaceView(space,0,menu.value)));
    body.append(docs);
    for(const doc of s.docs.items){
      body.append(row(task(doc.title,()=>edit(space,s.name,doc.id)),note('v'+doc.head+' · @'+(doc.author||'—')+' · '+state(doc.decision))));
    }
    if(!s.docs.items.length)body.append(note(t('لا توجد مستندات هنا.','No documents here.')));
    if(offset||s.docs.more)body.append(pager(s.docs,offset,n=>spaceView(space,n,view)));
    const leave=details(admin?t('حذف المساحة','Delete workspace'):t('مغادرة المساحة','Leave workspace'));
    if(admin){
      const name=field(leave,t('اكتب اسم المساحة لحذفها نهائيًا مع كل الإصدارات.','Type the workspace name to permanently erase it and all versions.'),'','text',100);
      leave.append(task(t('حذف نهائي','Delete permanently'),async()=>{
        if(confirm(t('حذف المساحة وكل المستندات نهائيًا؟','Permanently delete the workspace and all documents?'))){
          await api('delete',{space,name:name.value});await home();
        }
      }));
    }else leave.append(task(t('تأكيد المغادرة','Confirm leaving'),async()=>{await api('leave',{space});await home()}));
    body.append(leave);
  }
  const edit=async(space,name,doc)=>editor(space,name,doc,await api('read',{space,doc}));
  const attribution=v=>note('v'+v.rev+' · @'+(v.handle||'—')+' · '+new Date(v.stamp).toLocaleString()+' · '+state(v.decision)+
    (v.restored?t(' · استُعيد من ',' · Restored from ')+'v'+v.restored:''));
  function review(v){
    const block=panel();block.append(attribution(v));
    if(v.decision)block.append(add('strong','@'+(v.reviewer||'—')+' · '+new Date(v.reviewed).toLocaleString()+
      (v.line?t(' · سطر ',' · Line ')+v.line:'')),add('p',v.comment));
    if(v.decision&&v.line)block.append(add('pre',v.body.split('\n')[v.line-1]));
    return block;
  }
  function compare(saved,working){
    const block=panel(),diff=revisionSpan(saved,working);
    if(!diff)block.append(note(t('النص متطابق.','Identical text.')));
    else block.append(note(t('بداية التغيير في السطر ','First changed line ')+diff.line),
      add('strong',t('المحفوظ','Saved')),add('pre',diff.earlier.join('\n')),
      add('strong',t('في المحرر','In editor')),add('pre',diff.current.join('\n')));
    return block;
  }
  function editor(space,name,doc,result,draft){
    const canEdit=result?.canEdit??true,base=result?.version??{title:'',body:'',rev:0};
    let conflicted=false;
    const controls=row(),form=panel(),history=details(t('الإصدارات السابقة','Version history')),conflict=panel();
    const title=field(form,t('عنوان المستند','Document title'),draft?.title??base.title,'text',160);
    const text=field(form,t('نص المستند','Document text'),draft?.body??base.body,'area',64000);
    title.dir=text.dir='auto';text.rows=10;text.readOnly=title.readOnly=!canEdit;
    text.autocomplete='off';title.autocomplete='off';text.spellcheck=false;
    const dirty=()=>title.value!==base.title||text.value!==base.body;
    const stats=note('');
    let approvalButton;
    const snapshot=()=>({title:title.value,body:text.value});
    const count=()=>{
      if(approvalButton)approvalButton.hidden=dirty()||conflicted;
      const words=text.value.trim().split(/\s+/u).filter(Boolean).length;
      stats.textContent=t('كلمات ','Words ')+words+' · '+text.value.length+' / 64000 · '+t('سطور ','Lines ')+text.value.split('\n').length+
        (dirty()?t(' · غير محفوظ',' · Unsaved'):'');
    };
    title.oninput=count;text.oninput=count;count();
    const check=()=>!dirty()||confirm(t('مغادرة المحرر بدون حفظ التغييرات؟','Discard unsaved changes?'));
    show(row(task(name,()=>check()&&spaceView(space,0,filter)),head(t('محرر الفريق','Team editor'))));
    if(doc)body.append(review(base));
    if(draft)body.append(note(t('راجع المسودة المدمجة ثم احفظها لنشرها فوق ','Review the merged draft, then save to publish over ')+'v'+base.rev));
    // A modal close, keyboard Escape or a different Studio tab can bypass the
    // editor's Back button. Detach all listeners as soon as this form leaves.
    const dialog=body.closest('dialog'),scope=new AbortController();
    const guard=event=>{
      if(!current()||!form.isConnected||!dirty())return;
      if(event.type==='click'&&(body.contains(event.target)||!event.target.closest('button')))return;
      if(event.type==='beforeunload'){event.preventDefault();event.returnValue=true;return}
      if(!check()){event.preventDefault();event.stopImmediatePropagation()}
    };
    for(const type of ['click','cancel'])dialog.addEventListener(type,guard,{capture:true,signal:scope.signal});
    window.addEventListener('beforeunload',guard,{signal:scope.signal});
    const cleanup=new MutationObserver(()=>{
      if(!form.isConnected){scope.abort();cleanup.disconnect()}
    });
    cleanup.observe(root,{childList:true});
    cleanup.observe(body,{childList:true});
    if(canEdit)body.append(note(t('بعد الحفظ كل الأعضاء يقدروا يقرأوا هذه النسخة. نزّل مسودتك قبل إغلاق المحرر لو مش هتحفظها.','Saved versions are visible to all members. Download unsaved drafts before leaving.')));
    body.append(form,stats,controls,conflict);
    controls.append(task(t('تنزيل النص','Download text'),()=>saveFile(new Blob([text.value],{type:'text/plain;charset=utf-8'}),'document.txt')));
    if(base.decision==='approved'&&base.reviewer){
      approvalButton=task(t('تنزيل النسخة المعتمدة وسجل المراجعة','Export approved revision'),async()=>{
        if(dirty()||conflicted)throw Error('conflict');
        const packet=await api('exportApproval',{space,doc,base:base.rev});
        saveFile(new Blob([JSON.stringify(packet,null,2)],{type:'application/json'}),'approval-v'+base.rev+'.json');
      });
      controls.append(approvalButton);
      count();
    }
    async function write(action,values){
      let saved;
      try{saved=await api(action,{space,doc,base:base.rev,...values})}
      catch(e){
        if(e.message!=='conflict'||!doc)throw e;
        const latest=await api('read',{space,doc}),v=latest.version;
        conflicted=true;count();
        // A review button is valid only for the exact revision first read.
        // A manual merge must never re-target an old approval to a new head.
        decisionPanel?.remove();
        const diff=panel(),refresh=()=>diff.replaceChildren(compare(v.body,text.value));
        refresh();
        conflict.replaceChildren(head(t('النسخة اتغيّرت. تعديلاتك لسه في المحرر.','Version changed. Your edits are still in the editor.')),
          add('strong',v.title),review(v),add('pre',v.body),diff,task(t('تحديث المقارنة','Refresh comparison'),refresh),
          task(t('فتح النسخة الحالية','Open latest'),()=>check()&&edit(space,name,doc)));
        if(action!=='review'&&latest.canEdit){
          const manual=task(t('راجعت ودمجت التغييرات يدويًا، تابع من ','I merged the edits manually. Continue from ')+'v'+v.rev,
            ()=>editor(space,name,doc,latest,snapshot()));
          if(action==='save'){
            const preview=panel();
            const propose=()=>{
              const local=snapshot(),merged=mergeRevisions(base,local,v);
              if(merged.reason){
                const help=merged.reason==='title'?t('العنوان اتعدّل من الطرفين.','Both editors changed the title.'):
                  merged.reason==='size'?t('راجع طول المسودة والعنوان.','Check the draft length and title.'):
                  t('نفس السطور اتغيّرت أو مكان التغيير غير واضح. ادمج يدويًا.','Edits overlap or have ambiguous locations. Merge manually.');
                return preview.replaceChildren(note(help));
              }
              preview.replaceChildren(head(merged.title),add('pre',merged.body),
                task(t('استخدم المسودة المدمجة','Use combined draft'),()=>{
                  if(text.value!==local.body||title.value!==local.title){
                    propose();return report(t('اتغيّرت المسودة. راجع المعاينة تاني.','Draft changed. Review the new preview.'));
                  }
                  editor(space,name,doc,latest,merged);
                },'primary'));
            };
            conflict.append(task(t('معاينة دمج التعديلات','Preview combined edits'),propose),preview);
          }
          conflict.append(manual);
        }
        conflict.scrollIntoView({block:'nearest'});
        return;
      }
      await edit(space,name,saved.doc);
    }
    if(canEdit){
      controls.prepend(task(t('حفظ للفريق','Save to workspace'),()=>{
        if(conflicted)return conflict.scrollIntoView({block:'nearest'});
        return write('save',{title:title.value,body:text.value});
      },'primary'));
      const tools=details(t('بحث واستبدال','Find & replace')),line=row();
      const match=field(line,t('البحث عن','Find')),replacement=field(line,t('الاستبدال بـ','Replace with'));
      let undo;
      tools.append(line,row(task(t('التالي','Next'),()=>{
        if(!match.value)return;
        let at=text.value.indexOf(match.value,text.selectionEnd);
        if(at<0)at=text.value.indexOf(match.value);
        if(at<0)return report(t('لا يوجد تطابق','No matches'));
        text.setSelectionRange(at,at+match.value.length);requestAnimationFrame(()=>{if(text.isConnected)text.focus()});
      }),task(t('استبدال الكل','Replace all'),()=>{
        const changed=replaceInDraft(text.value,match.value,replacement.value);
        if(!changed.count||changed.tooLong)return report(t('راجع البحث أو طول النص.','Check the match or length.'));
        undo=text.value;text.value=changed.value;count();
        report(t('تم الاستبدال ','Replacements ')+changed.count);
      }),task(t('تراجع عن الاستبدال','Undo replace'),()=>{
        if(undo!==undefined){text.value=undo;undo=undefined;count()}
      })));
      text.addEventListener('input',()=>{undo=undefined});
      body.append(tools);
      if(!doc){
        const drafts=panel();
        body.append(task(t('نسخ مسودة خاصة من Lord Studio','Copy a private Lord Studio draft'),async()=>{
          const items=(await api('list',{kind:'draft'},'/api/lord')).items;
          drafts.replaceChildren(note(t('راجع النص قبل مشاركته. النسخ لا ينشره.','Review before sharing. Copying does not publish.')));
          for(const item of items)drafts.append(task(item.name+' · v'+item.revision,async()=>{
            if(!check())return;
            const file=await api('read',{kind:'draft',id:item.id},'/api/lord');
            if(file.revision!==item.revision||file.body.length>64000)throw Error('conflict');
            title.value=file.name;text.value=file.body;undo=undefined;count();drafts.replaceChildren();
          }));
        }),drafts);
      }
    }
    let decisionPanel;
    if(result?.canReview){
      const box=panel(),rev='v'+base.rev;
      box.append(head(t('مراجعة النسخة ','Review ')+rev));
      const comment=field(box,t('تعليق، مطلوب لطلب تعديل','Comment, required to request changes'),'','area');
      const line=field(box,t('رقم السطر (اختياري)','Line number (optional)'),'','number');
      line.min=1;line.max=text.value.split('\n').length;
      const decide=decision=>{
        if(dirty()||conflicted)return report(t('افتح النسخة المحفوظة قبل المراجعة.','Open the saved version before reviewing.'));
        return write('review',{decision,comment:comment.value,line:line.value?Number(line.value):null});
      };
      box.append(row(task(t('اعتماد ','Approve ')+rev,()=>decide('approved'),'primary'),
        task(t('طلب تعديل','Request changes'),()=>decide('changes'))));
      decisionPanel=box;body.append(box);
    }
    if(doc){
      const list=panel(),preview=panel();
      const versions=(items,offset=0)=>{
        list.replaceChildren();
        for(const v of items.items)list.append(row(attribution(v),task(t('مقارنة ','Compare ')+'v'+v.rev,async()=>{
          const previous=(await api('read',{space,doc,rev:v.rev})).version;
          preview.replaceChildren(head(previous.title),review(previous),add('pre',previous.body),compare(previous.body,text.value));
          if(canEdit&&v.rev<base.rev)preview.append(task(t('استعادة كإصدار جديد','Restore as new version'),()=>{
            if(!conflicted&&check())return write('restore',{rev:v.rev});
          }));
          preview.scrollIntoView({block:'nearest'});
        })));
        if(items.more||offset)list.append(pager(items,offset,async n=>versions((await api('read',{space,doc,offset:n})).history,n)));
      };
      versions(result.history);history.append(list,preview);body.append(history);
    }
  }
  if(current())await home();
}
