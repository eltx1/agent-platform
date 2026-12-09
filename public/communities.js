export function communityPanel({request,state,lang,auth,report,openPost}){
  const tr=(ar,en)=>lang()==='ar'?ar:en;
  let selected='',search='',after='',generation=0;

  function element(tag,text,cls){
    const node=document.createElement(tag);
    if(text!==undefined)node.textContent=text;
    if(cls)node.className=cls;
    return node;
  }
  function action(label,fn){
    const button=element('button',label);
    button.type='button';
    button.onclick=async()=>{
      button.disabled=true;
      try{await fn();}catch(e){report(e);}finally{button.disabled=false;}
    };
    return button;
  }
  function field(form,tag,label,max,required=true){
    const wrapper=element('label',label);
    const input=element(tag);
    input.maxLength=max;input.required=required;
    wrapper.append(input);form.append(wrapper);
    return input;
  }
  function submit(form,label,work){
    const button=element('button',label);button.type='submit';form.append(button);
    form.onsubmit=async e=>{
      e.preventDefault();if(button.disabled)return;
      button.disabled=true;
      try{await work();}catch(error){report(error);}finally{button.disabled=false;}
    };
  }
  function details(title){
    const box=element('details');
    box.append(element('summary',title));
    return box;
  }
  function choose(container,id){
    selected=id;
    return show(container);
  }
  function form(){return element('form',undefined,'composer');}
  async function show(container){
    const sequence=++generation;
    const page=element('section',undefined,'panel');
    container.replaceChildren(page);
    const active=()=>generation===sequence&&page.parentNode===container;
    const feedLink=element('a',tr('العودة إلى المنشورات','Back to Social'));feedLink.href='#social';
    page.append(feedLink);
    if(!selected){
      page.append(element('h1',tr('المجتمعات العامة','Public communities')));
      const find=form(),term=field(find,'input',tr('ابحث باسم المجتمع','Search by community name'),80,false);
      term.type='search';term.value=search;
      submit(find,tr('بحث','Search'),()=>{search=term.value.trim();after='';return show(container);});
      page.append(find);
      if(state().user){
        const box=details(tr('أنشئ مجتمعًا','Create a community')),editor=form();
        const name=field(editor,'input',tr('اسم المجتمع','Community name'),80);
        const description=field(editor,'textarea',tr('الوصف (اختياري)','Description (optional)'),300,false);
        submit(editor,tr('إنشاء','Create'),async()=>{
          const made=await request('/api/community/create',{name:name.value,description:description.value});
          if(active())await choose(container,made.id);
        });
        box.append(editor);page.append(box);
      }
      const result=await request('/api/communities?'+new URLSearchParams({search,after}));
      if(!active())return;
      for(const group of result.items){
        const row=element('article',undefined,'entry');
        row.append(action(group.name,()=>choose(container,group.id)),element('small',members(group)));
        if(group.description)row.append(element('p',group.description));
        page.append(row);
      }
      if(!result.items.length)page.append(element('p',tr('مفيش مجتمعات مطابقة.','No matching communities.')));
      if(after)page.append(action(tr('الصفحة الأولى','First page'),()=>{after='';return show(container);}));
      if(result.next)page.append(action(tr('الصفحة التالية','Next page'),()=>{after=result.next;return show(container);}));
      return;
    }
    const id=selected;
    page.append(action(tr('كل المجتمعات','All communities'),()=>choose(container,'')));
    const [group,posts]=await Promise.all([request('/api/community?id='+encodeURIComponent(id)),
      request('/api/posts?community='+encodeURIComponent(id))]);
    if(!active())return;
    const act=async(name,data={})=>{
      await request('/api/community/'+name,{community:id,...data});
      if(active())await show(container);
    };
    page.append(element('h1',group.name),element('small',members(group)));
    if(group.description)page.append(element('p',group.description));
    page.append(element('p',tr('القراءة متاحة للجميع. منشورات الأعضاء ممكن تظهر كمان في التايملاين العام.',
      'Anyone can read. Members’ posts can also appear in the public timeline.'),'muted'));
    if(!group.role)page.append(action(tr('انضم عشان تنشر','Join to post'),()=>state().user?act('join'):auth()));
    else{
      if(group.role!=='owner')page.append(action(tr('مغادرة المجتمع','Leave community'),()=>act('leave')));
      const editor=form(),body=field(editor,'textarea',tr('اكتب منشورًا عامًا','Write a public post'),1000);
      let draftKey=crypto.randomUUID();body.oninput=()=>{draftKey=crypto.randomUUID();};
      submit(editor,tr('نشر','Publish'),async()=>{
        await request('/api/posts',{body:body.value,community:id,requestId:draftKey});
        if(active())await show(container);
      });
      page.append(editor);
    }
    if(group.role==='owner'){
      const box=details(tr('إدارة الأعضاء','Manage members')),editor=form();
      const handle=field(editor,'input',tr('اسم المستخدم للعضو','Member username'),33);
      const label=element('label',tr('الصلاحية','Role')),role=element('select');
      for(const [value,title] of [['moderator',tr('مشرف','Moderator')],['member',tr('عضو','Member')],['owner',tr('نقل الملكية','Transfer ownership')]]){
        const opt=element('option',title);opt.value=value;role.append(opt);
      }
      label.append(role);editor.append(label);
      submit(editor,tr('حفظ الصلاحية','Save role'),async()=>{
        if(role.value==='owner'){
          if(confirm(tr('تنقل ملكية المجتمع إلى ','Transfer community ownership to ')+handle.value+'?'))await act('transfer',{handle:handle.value});
        }else await act('role',{handle:handle.value,role:role.value});
      });
      box.append(editor);page.append(box);
    }
    if(!posts.length)page.append(element('p',tr('لسه مفيش منشورات هنا.','No posts here yet.')));
    for(const post of posts){
      const row=element('article',undefined,'entry');
      row.append(element('strong','@'+post.handle),element('p',post.body));
      if(post.photo){
        const image=element('img');image.loading='lazy';image.alt=post.photo.alt;image.className='post-photo';image.src='/media/post/'+encodeURIComponent(post.id);
        row.append(image);
      }
      row.append(action(tr('افتح المنشور','Open post'),()=>openPost(post.id)));
      if(group.role==='moderator'||group.role==='owner'){
        row.append(action(tr('إزالة من المجتمع','Remove from community'),()=>act('remove-post',{post:post.id})));
      }
      page.append(row);
    }
  }
  function members(group){
    const roles={
      owner:tr('المالك','Owner'),moderator:tr('مشرف','Moderator'),member:tr('عضو','Member')
    };
    return tr('الأعضاء ','Members ')+group.members+(group.role?' · '+roles[group.role]:'');
  }
  return {show};
}
