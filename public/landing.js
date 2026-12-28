export const translations = {
  ar: {
    description: 'Lord AI وكيل ذكاء اصطناعي يحوّل ملاحظاتك إلى خطط، ويكتب المسودات ويقارن القوائم في مساحة عمل خاصة.',
    skip: 'تخطَّ للمحتوى', showPassword: 'إظهار كلمة المرور',
    workspace: 'مساحة العمل', overview: 'نظرة عامة', social: 'المجتمع', plans: 'الباقات', theme: 'المظهر',
    security: 'أمان الحساب', switchLanguage: 'EN', blog: 'مدونة Lord AI',
    productType: 'مساحة عمل خاصة بالذكاء الاصطناعي', headline: 'سلّم المهمة', headlineEnd: 'لوكيلك الذكي.',
    lead: 'كلّف لورد بمهمة، وتابع فريقك وهو بيبحث ويقارن المصادر ويجهّز لك تقرير تقدر تعدّله وتشاركه.',
    profitDemo:'جرّب دفتر الأرباح',pageDemo:'افتح نموذج صفحة ويب',
    signup: 'إنشاء حساب', login: 'تسجيل الدخول', demoTitle: 'مثال من مساحة العمل',
    plan: 'تخطيط', write: 'كتابة', compare: 'مقارنة',
    previewScroll: 'شوف مثال', sampleMode: 'معاينة تفاعلية', yourRequest: '١ · الطلب', sampleResult: '٢ · النتيجة',
    howTitle: 'اختار طريقة الشغل', agentTitle: 'كلّف الـAgent بمهمة',
    agentBody: 'ابدأ بتكليف واضح. تابع حالة المهمة من «مهامي»، وافتح النتيجة وقت ما تحتاجها.',
    chatTitle: 'فكّر بصوت عالٍ في الشات', chatBody: 'ناقش فكرة، أرفق ملاحظاتك كملف نصي، أو حوّل ردًّا مفيدًا لمهمة من نفس المحادثة.',
    socialTitle: 'شارك في المجتمع', socialBody: 'انشر فكرة وناقشها مع الأعضاء، أو خُد منشور ملهم وابدأ منه مهمة خاصة.',
    socialLink: 'استكشف المجتمع', useExample: 'جرّب المهمة دي', examplePreview: 'دي معاينة للنتيجة. تقدر تعدّل المهمة وتشغّلها بعد الدخول.'
  },
  en: {
    description: 'Use Lord AI to turn notes into plans, draft emails and compare lists in your private workspace.',
    skip: 'Skip to content', showPassword: 'Show password',
    workspace: 'Workspace', overview: 'Overview', social: 'Social', plans: 'Plans', theme: 'Theme',
    security: 'Account security', switchLanguage: 'عربي', blog: 'Lord AI Blog',
    productType: 'Private AI workspace',
    headline: 'Put your Agent', headlineEnd: 'to work.',
    lead: 'Give Lord a task. Watch your team research, compare sources and build a report you can edit and share.',
    profitDemo:'Try a profit dashboard',pageDemo:'View a sample website',
    signup: 'Create account', login: 'Sign in', demoTitle: 'Workspace example',
    plan: 'Plan', write: 'Write', compare: 'Compare',
    previewScroll: 'See an example', sampleMode: 'Interactive preview', yourRequest: '1 · Request', sampleResult: '2 · Result',
    howTitle: 'How do you want to work?', agentTitle: 'Delegate a task',
    agentBody: 'Give the Agent a clear brief. Track the run in My tasks and open the result when you need it.',
    chatTitle: 'Think it through in Chat', chatBody: 'Explore an idea, attach your notes as a text file, or turn a useful reply into a task from the conversation.',
    socialTitle: 'Work with the community', socialBody: 'Exchange ideas with members, or use a public post as the starting point for a private task.',
    socialLink: 'Explore Social', useExample: 'Try this task', examplePreview:'Example result. Sign in to edit the task and run it yourself.'
  }
};
export const samples = {
  ar: {
    plan: ['«إطلاق النشرة يوم الخميس. ليلى بتكتب، وعمر بيراجع. رتّب لي الخطوات.»', 'خطة إطلاق النشرة', ['الثلاثاء · ليلى تكتب المسودة الأولى.', 'الأربعاء · عمر يراجع النص والروابط.', 'الخميس · اعتماد النسخة وإرسال النشرة.']],
    write: ['«اكتب إيميل قصير لعميل. موعد التسليم اتغيّر من الثلاثاء للخميس.»', 'مسودة الرسالة', ['أهلًا يا سامي،', 'موعد تسليم النسخة اتأجّل من الثلاثاء للخميس. هنبعتهالك فور ما تجهز.', 'شكرًا لتفهّمك، ومستني رأيك بعد المراجعة.']],
    compare: ['«القائمة القديمة فيها البحث والتصميم. الجديدة فيها التصميم والاختبار. إيه اللي اتغيّر؟»', 'الفروق بين القائمتين', ['اتضاف · الاختبار', 'اتشال · البحث', 'موجود في الاتنين · التصميم']]
  },
  en: {
    plan: ['“The newsletter goes out Thursday. Leila writes, Omar reviews. Lay out the steps.”', 'Newsletter launch plan', ['Tuesday · Leila writes the first draft.', 'Wednesday · Omar checks the copy and links.', 'Thursday · Approve and send the newsletter.']],
    write: ['“Write a short email to Sam. Our delivery date moved from Tuesday to Thursday.”', 'Email draft', ['Hi Sam,', 'We’ve moved delivery from Tuesday to Thursday. I’ll send the draft as soon as it’s ready.', 'Thanks for your flexibility. I look forward to your feedback.']],
    compare: ['“The old list has Research and Design. The new one has Design and Testing. What changed?”', 'List comparison', ['Added · Testing', 'Removed · Research', 'In both · Design']]
  }
};
export function welcome() {
  const main = document.querySelector('main');
  document.querySelector('.skip-link').onclick = () => main.focus();
  const password = document.getElementById('password');
  const reveal = document.getElementById('showPassword');
  function showPassword(on) {
    password.type = on ? 'text' : 'password';
    reveal.setAttribute('aria-pressed', String(on));
  }
  reveal.onclick = () => showPassword(password.type === 'password');
  window.addEventListener('popstate', () => showPassword(false));
  password.form.addEventListener('reset', () => showPassword(false));
  password.form.addEventListener('submit', () => showPassword(false));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) showPassword(false);
  });
  document.querySelectorAll('a[href="#login"],a[href="#signup"],#account,#authSwitch,#useExample')
    .forEach(el => el.addEventListener('click', () => showPassword(false)));
  const elements = document.querySelectorAll('[data-copy]');
  const labels = document.querySelectorAll('[data-label]');
  const buttons = [...document.querySelectorAll('[data-example]')];
  let language = document.documentElement.lang === 'ar' ? 'ar' : 'en', selected = 'plan';
  function sample() {
    const [prompt, title, rows] = samples[language][selected];
    document.getElementById('demoPrompt').textContent = prompt;
    document.getElementById('demoResultTitle').textContent = title;
    const list = document.getElementById('demoRows');
    list.dataset.kind = selected;
    list.replaceChildren(...rows.map(line => {
      const item = document.createElement('li');
      const split = line.indexOf(' · ');
      if (split === -1) item.textContent = line;
      else {
        const label = document.createElement('strong');
        label.className = 'demo-row-prefix';
        label.textContent = line.slice(0, split + 3);
        item.append(label, line.slice(split + 3));
      }
      return item;
    }));
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.example === selected));
  }
  function select(kind) {
    if(!buttons.some(button=>button.dataset.example===kind))return;
    selected=kind;sample();
  }
  for (const button of buttons) button.onclick = () => select(button.dataset.example);
  document.getElementById('previewScroll').onclick = () => {
    document.getElementById('workspaceExample').scrollIntoView({block: 'nearest'});
    buttons.find(button => button.dataset.example === selected)?.focus({preventScroll: true});
  };
  function render(locale) {
    language = locale === 'ar' ? 'ar' : 'en';
    const copy = translations[language];
    document.querySelector('meta[name="description"]').content = copy.description;
    for (const el of elements) el.textContent = copy[el.dataset.copy];
    for (const el of labels) el.setAttribute('aria-label', copy[el.dataset.label]);
    sample();
  }
  function example() {
    const [quotedPrompt,title] = samples[language][selected];
    const ar = language === 'ar';
    return {
      kind: selected, prompt: selected === 'compare' ? title : quotedPrompt.slice(1,-1),
      left: ar ? 'البحث\nالتصميم' : 'Research\nDesign',
      right: ar ? 'التصميم\nالاختبار' : 'Design\nTesting'
    };
  }
  return { render, example, select };
}
