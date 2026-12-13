// Arabic is rendered in the initial document. Keep the same content when switching back.
const translations = {
  headline: 'Put your Agent', headlineEnd: 'to work.',
  lead: 'Turn meeting notes into a plan, draft a client email, or spot what changed between two lists. Find each result in your private workspace.',
  signup: 'Create account', login: 'Sign in', demoTitle: 'Workspace example',
  plan: 'Plan', write: 'Write', compare: 'Compare',
  previewScroll: 'See an example', sampleMode: 'Interactive preview', yourRequest: '1 · Request', sampleResult: '2 · Result',
  howTitle: 'How do you want to work?', agentTitle: 'Delegate a task',
  agentBody: 'Give the Agent a clear brief. Track the run in My tasks and open the result when you need it.',
  chatTitle: 'Think it through in Chat', chatBody: 'Explore an idea, attach your notes as a text file, or turn a useful reply into a task from the conversation.',
  socialTitle: 'Work with the community', socialBody: 'Exchange ideas with members, or use a public post as the starting point for a private task.',
  socialLink: 'Explore Social', useExample: 'Try this task', examplePreview:'Example result. Sign in to edit the task and run it yourself.'
};
const samples = {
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
  const elements = [...document.querySelectorAll('[data-copy]')].map(el => [el, el.textContent]);
  const buttons = [...document.querySelectorAll('[data-example]')];
  let language = 'ar', selected = 'plan';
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
    language = locale;
    for (const [el, arabic] of elements) el.textContent = language === 'ar' ? arabic : translations[el.dataset.copy];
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
