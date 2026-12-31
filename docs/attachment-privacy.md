# Attachment privacy in Chat and Agent

**خصوصية المرفقات** اختيار مشترك للشات والإيجنت في التبويب الحالي. فعّله قبل اختيار ملف، واكتب طلبك، ثم اضغط إرسال أو حفظ مسودة. راجع الطلب والنص، وأضف أي أسماء أو عبارات محتاج تخفيها، كل عبارة في سطر. اختَر **تنقيح النص من جديد** ثم وافق على النسخة المعروضة. أي تعديل يلغي الموافقة. لو المطلوب يفضل كله على الجهاز، استخدم أداة التنقيح أو مطابقة الفواتير المحلية في تطبيقات لورد.

## What leaves the device

* The switch defaults to off and resets on account change or reload. It covers new attachments in the Chat and Agent composers, including their draft paths. It does not cover bare messages, posts, browser actions, voice, media tools, existing account data or other clients. Other traffic such as authentication and account refresh can continue.
* With the switch on, the browser parses the selected file locally. Neither stage submits the original file, its real filename, image pixels or custom masking terms. PDF.js and its worker may load from this same site. Office and plain text readers run locally. A private selection cannot silently become an ordinary upload when the switch is turned off.
* The dialog includes the instructions and the proposed text copy. It masks emails, common phone-like numbers, common credential fields, the original filename and any extra case-insensitive literal phrases. Check every field manually. Names, dates and unusual identifiers can be missed. Short phrases can hide parts of other words. This feature cannot guarantee anonymity.
* Any edit or additional detected secret cancels approval. Editing the original request, replacing a file, changing the active account, hiding the page during review or cancelling closes the review without sending the copy. A later attempt starts again from the local source.
* A final explicit approval authorizes one submission of the visible text with generic filenames and the normal task settings and account metadata. Chat may use existing thread context. Agent may use a selected message or previous task, but including a saved chat attachment is disabled in private mode. Approved content can be stored in the account and used by the configured inference provider when run. Save draft also transfers the reviewed copy to the platform.

## Limits

* Supported local text paths include TXT, Markdown, CSV, DOCX, XLSX and text-layer PDFs. The ordinary file and text limits apply. If a selected PDF page lacks text, narrow the range in Chat or paste text extracted on your device. JPG, PNG and WebP also require manually supplied text. There is no bundled optical character recognition model. The private path never falls back to server vision.
* When reconciling two CSVs, select the join key and amount. Only amounts and shared per-review aliases are offered for submission. The same trimmed, case-sensitive identifier gets the same alias across both files. All other columns are omitted. The result uses aliases. Amounts and their ordering can still reveal information. If an amount requires masking or is unsuitable, use local reconciliation in Lord Apps. A single attached CSV uses the editable text workflow.
* Local drafts use in-memory references and block accidental JSON serialization. Refreshing the page discards the switch and selections. Extensions, OS keyboards and device access remain outside this feature's control.

## Verification

Run `node --test test/private-attachments.test.mjs test/document-files.test.mjs test/local-apps.test.mjs`. The optional `python3 test/private_attachments_browser.py` needs Playwright and Chromium. Set `CHROME_BIN` to an installed Chromium executable if required. It uses a temporary account and database, blocks off-host browser requests and captures attempted submissions locally without invoking a provider. It checks cancellations, stale consent, edits, draft paths, CSV aliases, PDF page selection, scans, manual text entry, and speech controls without microphone use.
