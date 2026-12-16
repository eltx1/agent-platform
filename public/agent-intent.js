// The composer and the server use the same hints. Only inspect the task,
// never contents of a file, a prior result or a chat message.
function wordsOf(prompt) {
  return prompt.slice(0, 2000).normalize('NFKC').toLowerCase()
    .replace(/[\u064b-\u065f\u0670ـ'’]/gu, '')
    .replace(/[أإآٱ]/gu, 'ا').replace(/ة/gu, 'ه').replace(/ى/gu, 'ي')
    .replace(/https?:\/\/[^\s]+/gu, ' url ')
    .replace(/(?:^| )[ء-ي\w-]+\.(csv|xlsx?|txt|html)(?=\s|$)/gu, ' filename $1')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ');
}

const site = /^(?:website|site|homepage|webpage|html|موقعا?|ويبسايت|سايت)$/u;
const page = /^(?:web page|web site|landing page|home page|صفحه (?:ويب|هبوط|تعريفيه|رئيسيه|الكترونيه|تسويقيه|ترويجيه|انترنت|html)|ويب سايت|لاندي?ن[جغ] بيد?ج)$/u;
const sheet = /^(?:csv|xlsx?|excel|spreadsheet|table|جدولا?|جداول|اكسيل|اكسل|شيت)$/u;
const text = /^(?:txt|text|markdown|prose|docx|word|document|نصا?|نصي|مستند|وورد|ماركداون)$/u;
const create = /^(?:create|build|design|generate|make|write|produce|prepare|want|need|give|return|export|save|deliver|provide|send|draft|و?(?:مطلوب|بناء|تصميم|انشاء|اعداد|ابني?|اعمل|صمم|انشئ|انشي|انشا|استخرج|جهز|تعمل|تصمم|تنشئ|تجهز|تبني|اكتب|هات|طلع|قدم|سلم|سلمني|ابعت|اديني|عايزك?|عاوزك?|اريد|محتاج|اعطني|صدر)(?:لي|ي|يلي|ها|ه|لنا)?)$/u;
const convert = /^(?:convert|turn|transform|و?(?:حول|حولي|تحويل|غير|بدل)(?:لي|ها|ه|هم)?)$/u;
const about = /^(?:why|tutorial|guide|plan|ideas?|copy|content|tips|explain|instructions|report|overview|summary|help|script|code|about|خطوات|خطه|محتوي|افكار|شرح|اشرح|اشرحلي|عن|معني|دليل|تقرير|ملخص)$/u;
const source = /^(?:from|using|filename|attached|existing|this|that|input|source|read|review|audit|parse|analyze|analyse|summarize|inspect|compare|من|حسب|المرفق|الملحق|داخل|باستخدام|اقرا|احلل|حلل|راجع|لخص|قارن|تحليل|مراجعه|وصف|تقييم|نقد)$/u;
const negative = /^(?:no|not|dont|without|avoid|never|لا|مش|بلاش|بدون|ماتعملش|متعملش|متصممش|ماتصممش|عايزش|عاوزش)$/u;
const output = /(?:^| )(as|into|in|to|output|بصيغه|بشكل|صيغه|شكل|في|الي|ك|كملف|بملف|الناتج|النتيجه)(?: (?:a|an|plain|single|new|clean|downloadable|file|filename|ملف|صوره|هيئه|صيغه|شكل|واحد|جديد)){0,3}$/u;
const inChat = /(?:^| )(?:no files?|without files?|in (?:the )?chat|(?:بدون|بلاش|من غير|مش) (?:ملفات|ملف$)|(?:في|داخل) (?:الشات|المحادثه|الرد)|هنا (?:فقط|بس))(?: |$)/u;

function target(word, next) {
  if (site.test(word) || page.test(word + ' ' + next)) return 'site';
  if (sheet.test(word)) return 'csv';
  if (text.test(word)) return 'txt';
}

// Explicit overrides are passed through even on an older broker so that the
// existing capability check can reject an unsupported selection visibly.
export function resolveAgentFormat(prompt, requested = 'auto', extended = true, previousFormat = 'txt') {
  if (requested !== 'auto') {
    if (!['txt', 'csv', 'site'].includes(requested)) throw new RangeError('invalid');
    return requested;
  }
  if (!extended || typeof prompt !== 'string') return 'txt';

  const words = wordsOf(prompt);
  if (inChat.test(words.join(' '))) return 'txt';
  let choice, start = 0;
  for (let i = 0; i < words.length; i++) {
    const next = words[i+1];
    const direct = target(words[i], next);
    const [, prefix, stem] = direct ? [] : words[i].match(/^و?([كبل]?)(?:ال)?(.+)$/u) || [];
    const format = direct || target(stem, next);
    if (!format) continue;
    const before = words.slice(Math.max(start, i - 10), i);
    start = i + 1;
    const qualifiers = before.join(' ');
    if (before.slice(-5).some(w => negative.test(w)) || qualifiers.endsWith('من غير')) {
      if (format === choice) choice = 'txt';
      continue;
    }
    if (/^(?:المرفق|الملحق|ده|دا|دي|هذا|الحالي|المرفوع|الموجود|التالي|بتاعي)$/u.test(next)) continue;
    if (/^(?:ideas?|copy|content|tutorial|strategy|analysis|plan|tips|code|snippets?|examples?|vs|versus|performance|review|audit)$/u.test(next)) continue;

    if (format === 'csv' && /^(?:markdown|نصي|ماركداون)$/u.test(next)) continue;
    if (before.some(w => /^(?:how|كيف|ازاي|طريقه)$/u.test(w))) continue;

    // Explicit output instructions such as "as CSV" outrank the first direct
    // deliverable. A page that contains a table should still produce a page.
    const converted = (prefix === 'ل' || before.at(-1) === 'لملف') &&
      words.slice(Math.max(0, i - 10), i).some(w => convert.test(w));
    const relation = output.exec(qualifiers)?.[1];
    if (relation === 'في' || relation === 'in') {
      if (choice === 'site' && /^(?:table|جدول)$/u.test(words[i])) continue;
      if (/(?:^| )(?:اللي|التي|الموجوده?|التغييرات|stored|found|contained|changes) (?:في|in)(?: |$)/u.test(qualifiers)) continue;
    }
    if (prefix === 'ك' || prefix === 'ب' || converted || relation || qualifiers === 'format') {
      choice = format;
    } else if (!choice && prefix !== 'ل' && !before.some(w => about.test(w))) {
      const cue = before.reverse().find(w => create.test(w) || source.test(w) || convert.test(w));
      if (!i || (i === 1 && qualifiers === 'ملف') || create.test(cue)) choice = format;
    }
  }
  if (choice) return choice;
  // Preserve the kind of artifact for a revision, but allow an explanatory
  // follow-up about that result to return a normal document.
  if (['csv','site'].includes(previousFormat) &&
      words.some(w=>/^(?:edit|update|change|replace|remove|add|revise|sort|filter|redo|redesign|adjust|reorder|و?(?:عدل|ضيف|اضف|زود|غير|بدل|حدث|شيل|احذف|رتب|صحح|كمل|خلي|لون|صغر|كبر|ظبط)(?:ه|ها|هم|لي)?)$/u.test(w)) &&
      !words.some(w=>about.test(w)||/^(?:summarize|لخص|اكتب|اكتبلي|write|explain|translate|ترجم|ازاي|كيف|how)$/u.test(w))) return previousFormat;
  return 'txt';
}
