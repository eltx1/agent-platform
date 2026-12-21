# مسارات العمل في لورد

من «أدوات العمل» اختر «مسارات العمل». تظهر النتائج والمرحلة الحالية في هذا التبويب حتى بعد الخروج والعودة. لكل مرحلة مهمة عادية في «مهامي» مع إيصالها وخيارات التصدير المتاحة.

- **كتابة مستند** تبدأ بمخطط، ثم مسودة، ثم التحرير النهائي.
- **حملة تسويق** تحدد الجمهور والهدف ثم المواد والتجربة ثم مراجعة الحملة، من غير نشر أو إنفاق.
- **خطة إصدار برمجي** تحدد النطاق ثم خطة التنفيذ ثم خطوات التسليم والتراجع، من غير تشغيل أوامر أو نشر.
- **اتخاذ قرار** يبدأ بتحديد المعايير ثم مقارنة البدائل ثم صياغة التوصية.

أدخل هدفك والمعلومات المتاحة. يبدأ طلبك المرحلة الأولى فقط. كل مرحلة مستقلة تستهلك من حصة الحساب. بعد اكتمال المرحلة راجع الناتج، ثم وافق لتمريره إلى المرحلة التالية أو أنهِ المسار. لا يوجد تشغيل مجدول أو نشر خارجي. قد يتطلب طلب حساس موافقةً إضافية في «الموافقات».

قبل الموافقة، يمكنك إضافة توجيه اختياري من ٣٤٠ حرفًا للمرحلة التالية، مثل «وازن بين البديلين على أساس تكلفة شهر واحد». يحفظ لورد التوجيه مع الموافقة ويعرضه تحت نتيجة المرحلة السابقة. يظل النص السابق كاملًا. عند تعذّر حجز الرصيد للمرحلة الجديدة، تظل نقطة الاستئناف متاحة وتُلغى الموافقة والتوجيه معًا. أعد إدخال التوجيه بعد تحديث الصفحة إن لزم.

إنهاء المسار يمنع إنشاء مراحل جديدة فيه ويترك المهمة الحالية ونتائجها دون تغيير. لإيقاف مهمة جارية، افتحها من «مهامي» واستخدم زر الإيقاف عندما يكون متاحًا. إذا توقفت لنقص الرصيد، تابع من نفس المهمة بعد تجديد الرصيد. لا تعيد الصفحة إرسال مهمة تلقائيًا.

## Runtime and scope

The web service uses the [official Lobster SDK](https://github.com/openclaw/lobster/tree/85307ff538c0052f989f50c1c94f2ea7f199971a/src/sdk) at 2026.10.1, the exact runtime dependency of the [OpenClaw 2026.12.17 Lobster plugin](https://github.com/openclaw/openclaw/blob/v2026.12.17/extensions/lobster/package.json). This is an SDK integration. The gateway does not receive a generic shell tool. [Lobster's safety notes](https://docs.openclaw.ai/tools/lobster) explain why a model-accessible shell runner is a separate trust decision.

Only the fixed text templates in `lib/workflows.mjs` can issue job descriptors. The approval primitive stops each pipeline twice. Resume accepts the server's saved continuation with a decision. The SDK has no model credentials. A stage is queued via the same restricted text-analysis route as other metered jobs, with browser access denied by the existing agent policy. The agent worker routes execution to the owner's OpenClaw runtime. The previous completed result is selected from the owner's work records, filtered and passed as untrusted context.

`POST /api/workflows` supports list, get, start, approve and cancel. The last two require the revision of the displayed result. The browser never receives the SDK continuation or supplies pipeline text, job identifiers, credentials or replacement output. A duplicate start with the same request UUID returns the same workflow. A concurrent or stale decision cannot advance the cursor twice. Approval, cursor update, stage creation and quota admission share a transaction. Admission failure preserves the unconsumed checkpoint. A paused or uncertain job does not progress the pipeline.

New stages require the plan's resume permission, a live isolated owner, extended task protocol and a compatible task service. Already saved stages stay accessible to their owner. No global Lobster plugin install or gateway allowlist change is needed.

Only `approve` accepts an optional `note`. It augments the next job's instructions, passes through the same sensitive-action review as the original brief and stays bound to the approving step in SQLite. The history list omits notes. The selected workflow shows them to its owner. The review decision and insert use the same transaction. The existing two approval checkpoints and server-owned SDK token are unchanged.

## Verification

Run `node --test test/lobster.test.mjs`. The test uses the real Lobster SDK, SQLite tables and worker with a synthetic broker. It verifies two gates, restart, access changes, prior results, quota refusal, duplicate decisions, feedback, owner isolation and revocation. To exercise both languages in Chromium, run `python3 test/lobster_browser.py` with Playwright and CHROME_BIN pointing to Chromium. This browser test uses the app with fixture workflow, Python and ACP responses.

To reproduce the dependency, check out openclaw/lobster commit `85307ff538c0052f989f50c1c94f2ea7f199971a` separately and run `node tools/vendor-lobster.mjs /path/to/checkout` with Node 24.24.0. The build verifies each source digest and includes its MIT license. Only approval orchestration is enabled. Command registries, file-backed state, schema validators, arbitrary structured input, shell execution and network adapters are excluded. The complete generated module is private server code.
