import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveAgentFormat} from '../public/agent-intent.js';

function check(expected, prompts) {
  for (const prompt of prompts) assert.equal(resolveAgentFormat(prompt), expected, prompt);
}

test('auto recognizes Arabic, Egyptian, English and mixed web page requests', () => {
  check('site', [
    'صَمِّمْ لي موقعًا تعريفيًا لمطعم', 'اعملي صفحة هبوط فيها جدول الأسعار',
    'عايزك تعمل ويب سايت لشركة شحن', 'صمملي لاندنج بيدج لكافيه',
    'ممكن تعملي landing page بالعربي؟', 'Create a one-page website with a pricing table',
    'Build me a landing page based on the attached sales.csv', 'Design a web page for the team',
    'صمم صفحة هبوط تعرض أسعار الاشتراك في جدول', 'تصميم موقع سياحي لمصر',
    'Build a website with all prices displayed in a table', 'حوّل محتوى ملف CSV لصفحة هبوط', 'Turn these notes into a homepage',
  ]);
});

test('auto recognizes output tables and exports including when the source is a website', () => {
  check('csv', [
    'رتب البيانات دي في جدول', 'قارن بين الموقعين في جدول', 'جهزلي ملف إكسل للتكاليف',
    'حوّل الموقع لجدول CSV', 'اعمل شيت مبيعات', 'عاوزك تجهزلي جدول بأسماء المشروعات',
    'حلل الملف وطلع النتيجة بصيغة CSV', 'Make CSV', 'Convert the website into a spreadsheet',
    'Return totals in a CSV file', 'Summarize the findings as a table', 'Export to summary.csv',
    'استخرج لي جدول المبيعات من النص', 'حوّل البيانات لملف CSV', 'ملف CSV',
    'Review the attached Excel file and build a comparison table',
  ]);
});

test('analysis, instructions and mentions of a source do not request a file', () => {
  check('txt', [
    'راجع الموقع ده', 'حلّل ملف CSV المرفق', 'اعمل ملخص للجدول', 'ازاي اعمل موقع؟',
    'اكتبلي محتوى صفحة هبوط', 'اعمل خطة لإنشاء موقع تعليمي', 'ما معنى CSV؟',
    'عايز احلل موقع الشركة', 'لخص البيانات الموجودة في ملف CSV', 'عايز مراجعة موقع',
    'Analyze input.csv', 'Write a short summary of orders.csv', 'Write a report on website traffic',
    'Create a short script to parse a CSV', 'Give me an overview of the website',
    'How do I create a website?', 'Give me ideas for a landing page', 'Explain how to format a CSV',
    'Review https://example.com/website/landing-page', 'Draft an email mentioning the attached CSV',
    'Write a brief', '', undefined,
  ]);
});

test('negative requests and inline tables stay text, explicit output wins over source', () => {
  check('txt', [
    'حول الجدول إلى نص عادي', 'رد في الشات في جدول', 'اعمل جدول بدون ملفات',
    'اعمل جدول نصي', 'اعمل جدول بدون ملف', 'اعمل جدول بس مش بصيغة CSV', 'مش عايز موقع، اكتب نص',
    'No CSV please', 'Don’t build a website', 'Give me a Markdown table',
    'Write a table in plain text', 'Create a table in chat', 'Make a table as TXT',
  ]);
  check('csv', ['Do not make a website, make a CSV', 'بلاش موقع، اعمل جدول']);
  check('site', ['صمم لي موقع مش جدول', 'Build a site, no CSV']);
});

test('the server can check explicit formats independently of auto detection or protocol', () => {
  for (const format of ['txt', 'csv', 'site']) {
    for (const extended of [false, true]) {
      assert.equal(resolveAgentFormat('Build a website', format, extended), format);
    }
  }
  assert.equal(resolveAgentFormat('صمم موقع', 'auto', false), 'txt');
  assert.equal(resolveAgentFormat('Make a CSV', 'auto', false), 'txt');
  assert.throws(() => resolveAgentFormat('Make a CSV', 'zip'), RangeError);
  assert.equal(resolveAgentFormat('x'.repeat(2000) + ' as CSV'), 'txt');
});

test('revisions keep the prior artifact while summaries and explicit changes switch appropriately',()=>{
  const follow=(text,format)=>resolveAgentFormat(text,'auto',true,format);
  assert.equal(follow('غيّر اللون للأزرق وبدّل العنوان','site'),'site');
  assert.equal(follow('Sort by revenue','csv'),'csv');
  assert.equal(follow('Explain how to edit it','site'),'txt');
  assert.equal(follow('لخص الأرقام دي','csv'),'txt');
  assert.equal(follow('Save as a Word document','csv'),'txt');
  assert.equal(follow('حولها إلى جدول','site'),'csv');
});
