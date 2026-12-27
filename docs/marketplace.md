# مكتبة المهارات | Skills Marketplace

من «أدوات العمل» اختر **Lord Skills**. تضم المكتبة ١٨ دليلًا من لورد وما اعتمده المسؤول من إصدارات ClawHub المشتركة أو المثبتة لحسابك. يظهر الكتالوج وفق صلاحية المهارات في الباقة. تظل [المهارات المضمّنة في OpenClaw ومراجعة ClawHub](skills-acp.ar.md) مستقلة عن تقييمات المكتبة.

## تجربة دليل

1. ابحث باسم الدليل أو ناشره أو بكلمات من مثاله بالعربية أو الإنجليزية. تتم التصفية محليًا وتقبل اختلاف التشكيل والأرقام العربية. اختر البحث أو التسويق أو البرمجة أو البيانات أو النسخ الخاصة والمشتركة. رتّب أبجديًا أو بالأعلى تقييمًا أو بالأكثر تقييمًا.
2. افتح «مثال وصلاحيات» لمعرفة ما يقرأه الدليل وبصمة نسخته. راجع النص الكامل من «التعليمات». تعرض الأدلة الثمانية عشر وستة إصدارات مثبتة البصمة أمثلة خاصة بكل دليل. تحصل بقية الإصدارات المعتمدة على مثال تعريفي عام. جميع الأمثلة مكتوبة محليًا.
3. مثلًا، ابحث عن «مصاريف التعادل» واختر «استخدم المثال». ستجد مسودة لحساب ربح محل عند مستويات مبيعات مختلفة. راجع الأرقام، وأعد تحديد أي مقتطف تريد إرساله، ثم اختر «تشغيل المهارة المختارة». يطلب لورد تأكيد استبدال مسودة مكتوبة، ويلغي الموافقة السابقة على إرسال المرفق عند تغيير المثال. يحتفظ بالنص المستخرج لتراجعه.
4. اختيار المثال يحدّد الدليل في تقدير التكلفة أيضًا. التشغيل وحده يتطلب صلاحية التنفيذ ويخضع للرصيد والموافقات. الأدلة نصية ولا تمنح صلاحيات ربط التطبيقات أو تشغيل البرامج.

## التقييمات

افتح سطر التقييم في البطاقة، واختر درجة من ١ إلى ٥ واحفظها. يمكنك تعديلها أو حذفها. تعرض البطاقة غير المقيّمة «بدون تقييم». المتوسط الحسابي يُعرض بمنزلة عشرية واحدة. يعتمد الفرز على المتوسط قبل التقريب ثم على عدد المقيّمين عند التعادل. يظل الخيار الافتراضي ثابتًا ولا يخصّص ترتيبًا مدفوعًا.

يظهر للأعضاء متوسط التقييمات وعددها. يرى كل عضو صوته وحده. يستطيع من يملك صلاحية القراءة تقييم الدليل دون تشغيل مدفوع، لذلك تمثل الدرجة رأي العضو في الدليل. تقييم النسخة الخاصة مرئي لمالكها فقط، ويُحذف عند إزالتها أو سحب إذنها. سحب النشر المشترك يخفي البطاقة ويمنع التصويت. إعادة نشر الإصدار المطابق بنفس المعرّف تُعيد تقييماته. تغيير هوية الإصدار أو البصمة يفصل التقييمات. حذف الحساب يزيل أصواته.

## Implementation and checks

The authenticated `POST /api/skill-library` endpoint accepts the existing `catalog` action. Each visible item carries `rating` with `count`, `average` and `mine`. Empty averages and missing votes are `null`. Use the `rate` action with the exact `id`, `sha` and integer `stars` from 1 to 5. Send `stars: null` to remove your vote. No prompt, attachment or account identifier belongs in the vote request.

SQLite creates `skill_ratings` on startup. The primary key binds the guide, content digest and authenticated owner. The server checks current access and file integrity inside the write transaction. The existing per-member library limits apply. Public aggregates use the visible grant IDs only. The private installation and admin-shared grant for the same file have independent scores. Grant IDs, content and preview text never control permission checks in the client.

Run from the project root with Node 24. The browser test needs Python Playwright, a Chromium executable and a loopback connection. It starts a temporary database and tests mobile search, ratings across language changes, example replacement and attachment consent.

```sh
node --test test/skill*.test.mjs
CHROME_BIN=/usr/bin/chromium python3 test/skill_marketplace_browser.py
```

## مراحل مستقبلية

نشر المطورين المباشر والمدفوعات غير مفعّلين. قبل فتح باب النشر، يُراجع كل إصدار وفق مصدره وترخيصه وبصمته وسجلّ صلاحياته، ويخضع للفحص الآلي والمراجعة البشرية واختبار العزل. تحتاج أي زيادة في الصلاحيات إلى مراجعة وموافقة جديدة. تشمل خطة الإتاحة آلية بلاغات وسحب الإصدار. تُبحث الأسعار وعائد المطور والاسترداد بعد اختبار الحماية وشفافية التقييمات. راجع [آلية نشر ومراجعة ClawHub](https://docs.openclaw.ai/clawhub/how-it-works) عند تقييم الإصدارات الخارجية.
