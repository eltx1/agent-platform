# ربط التطبيقات | App connections

من **أدوات العمل ← الربط** اكتب اسم التطبيق. افتح البطاقة واقرأ حدودها. ظهور البطاقة يعني وجود مسار في البرنامج. «يحتاج إعداد» تعني أن إعداد الخادم غير مكتمل. «تفويض محفوظ» تعني أن للحساب تصريحًا سابقًا قد يحتاج التجديد. استخدم «اختبر الاتصال» أو «قراءة ومعاينة» للتحقق من الوصول الفعلي.

عند الربط بصفحة موافقة خارجية، راجع الحساب والصلاحيات ثم اكتب الرمز في الجلسة التي بدأت منها خلال عشر دقائق. لا تضع أي مفتاح أو رمز في محادثة أو في ملفات المساعد. إذا احتاج التطبيق رمز وصول، استخدم الحقل المحمي داخل بطاقته واختر أقل صلاحيات قراءة ممكنة. اختبر الربط قبل الاعتماد عليه.

## ماذا تقرأ كل بطاقة؟

| الأولوية | التطبيق | المتاح بعد الإعداد والموافقة |
| --- | --- | --- |
| ١ | Gmail | البحث، عنوان المرسل والموضوع، ومعاينة نص رسالة. حفظ مسودة يتطلب صلاحية إضافية ومراجعة |
| ١ | Google Drive | البحث في الملفات المدعومة وقراءة نص ملف. إنشاء ملف نصي بموافقة إضافية |
| ١ | GitHub | تصفح مستودع عام أو مستودعات التثبيت المختارة، ومعاينة ملف. تعديلات المستودع لها [مراجعة مستقلة](openclaw-work.ar.md) |
| ٢ | Google Sheets | البحث في الجداول وتصدير الورقة الأولى فقط كـ CSV باستخدام حساب Drive نفسه |
| ٢ | Google Docs | البحث في مستندات Drive وقراءة النص بدون التنسيق |
| ٢ | Google Calendar | العناوين وتوقيت البداية والنهاية والحالة في التقويم الأساسي خلال الأيام السبعة المقبلة |
| ٢ | OneDrive | الأسماء والأحجام وأوقات التعديل في المجلد الرئيسي |
| ٣ | Telegram | استيراد أمر موجه للبوت كمسودة مؤقتة بعد [اقتران شخصي](channel-pairing.md) |
| ٣ | Slack | استيراد مسودة في رسالة خاصة داخل مساحة الفريق المصرح بها |
| ٣ | Discord | أسماء الخوادم وأعداد الأعضاء التقريبية، بدون رسائل |
| ٣ | Notion | البحث في عناوين الصفحات الممنوحة للتكامل مع وقت التعديل |
| ٤ | WordPress | عناوين المنشورات وتواريخها على موقع مرتبط بـ WordPress.com |
| ٤ | Shopify | أسماء المنتجات وحالتها والمورّد وتاريخ التعديل |
| ٤ | WooCommerce | أسماء المنتجات والأسعار وحالة المخزون في متجر معتمد |
| ٥ | Google Analytics | مستخدمون نشطون وجلسات ومشاهدات يومية لموقع GA4 في آخر سبعة أيام مكتملة |
| ٥ | Google Ads | حملات آخر سبعة أيام، ظهور ونقرات وتكلفة بأجزاء المليون من عملة الحساب |
| ٥ | Meta Ads | أداء الحملات والإنفاق بالعملة الموضحة لسبعة أيام |
| ٥ | Ad Manager | قائمة الشبكات مع أكوادها وعملاتها ومناطقها الزمنية |

مراجعة البيانات مستقلة عن تشغيل مهمة. عند اختيار «إرفاق وتشغيل» يُحفظ النص المرئي مع المهمة ويخضع للرصيد وقواعد المراجعة. لا ترسل بيانات الربط للنموذج. افصل الحساب محليًا واسحب الإذن لدى المزوّد عند الحاجة. فصل Drive يؤثر في Sheets وDocs معًا. المسودات التي حفظتها لدى الخدمة ونسخ البيانات التي سبق إرسالها للمهام تبقى حتى تحذفها من مكانها. لا يرسل لورد بريدًا أو رسائل جماعية، ولا يغير إعلانات أو ميزانيات أو منتجات عبر هذه البطاقات.

## Operator configuration

Set a canonical HTTPS origin and a stable, private `LORD_CONNECTION_KEY` with at least 32 characters in the web service environment. Back up the key separately from SQLite. Changing the key without migration prevents decryption of saved grants. Never put service secrets in logs, Git, prompts or screenshots.

- Follow the [existing Google and GitHub setup](openclaw-work.ar.md). The Drive and Gmail callback URLs remain the same. Enable only the requested APIs and consent scopes in your provider console. Google sign-in is independent. Calendar, Analytics, Google Ads and Ad Manager use the registered Drive callback with separate single-use state, scope validation and separate encrypted grants. The callback cannot change a Drive grant while completing a Calendar request. Sheets and Docs share the existing Drive read grant through [Drive export](https://developers.google.com/workspace/drive/api/guides/ref-export-formats).
- Enable [Calendar events](https://developers.google.com/workspace/calendar/api/v3/reference/events/list) with `calendar.events.readonly`, [GA4 reporting](https://developers.google.com/analytics/devguides/reporting/data/v1/rest/v1beta/properties/runReport) with `analytics.readonly`, and [Ad Manager networks](https://developers.google.com/ad-manager/api/reference/rest/v1/networks/list) with `admanager.readonly`. Each scope is prefixed with `https://www.googleapis.com/auth/`.
- [Google Ads search](https://developers.google.com/google-ads/api/rest/common/search) uses v26, the broader `adwords` scope and `LORD_GOOGLE_ADS_DEVELOPER_TOKEN`. Use a read-only account. The server submits a fixed report query only. Enter ten digits for the customer ID and, for delegated access, the manager ID.
- For [Microsoft Graph](https://learn.microsoft.com/en-us/graph/api/driveitem-list-children?view=graph-rest-1.0) configure `LORD_MICROSOFT_ID` and `LORD_MICROSOFT_SECRET` with a web redirect to `/api/sources/callback/onedrive` on the canonical origin. The common endpoint requests delegated `Files.Read` and `offline_access`. For [Discord OAuth](https://docs.discord.com/developers/topics/oauth2) configure `LORD_DISCORD_ID`, `LORD_DISCORD_SECRET`, `/api/sources/callback/discord` and the `guilds` scope. Use an application under your control. Never use a Discord user token.
- Configure [Telegram and Slack webhooks](channel-pairing.md) separately. A five-minute pairing challenge is distinct from OAuth. Existing owner, session, message age and consent checks apply.
- Member-provided scoped credentials are checked before storage for [Notion search](https://developers.notion.com/reference/post-search), [WordPress.com posts](https://developer.wordpress.com/docs/api/1.1/get/sites/%24site/posts/), [Shopify products](https://shopify.dev/docs/api/admin-graphql/latest/queries/products), [WooCommerce products](https://developer.woocommerce.com/docs/apis/rest-api/v3/) and [Meta insights](https://developers.facebook.com/docs/marketing-api/insights/). Use a Notion integration limited to chosen pages, WordPress.com site access, Shopify `read_products`, a read-only WooCommerce REST key pair or Meta `ads_read` with a numeric account ID. A successful read does not attest to the absence of other permissions. Replace expired tokens by disconnecting and authorizing again.
- Shopify accepts the store's exact `*.myshopify.com` hostname. WooCommerce accepts only exact operator-vetted, public HTTPS store hosts in the comma-separated `LORD_WOO_SITES` list. Keep it empty until the operator has confirmed each host and its egress route. Remove hosts that change ownership. Do not list internal hosts. WordPress requests go through the fixed public API host. These are not arbitrary URL readers.

## Data flow and acceptance

`GET /api/studio` reports readiness and local grants, without secrets. The plan permission for additional apps is `connections`. Google Docs and Sheets follow `drive`. Gmail, GitHub and direct messages retain existing gates. Removing read access still permits disconnection. OAuth exchanges use a verifier, single-use state and a one-time receipt bound to the original owner and session. Access and refresh tokens in the database are encrypted with authenticated owner and provider binding.

`POST /api/work-tools` uses `connect`, `confirm`, `authorize`, `snapshot` and `disconnect` for the additional providers, with a fixed subset per connector. Requests reject redirects and limit upstream bodies to two million bytes within 14 seconds per request. New structured previews are limited to 25 rows, 500 characters per field and 23,000 UTF-8 bytes. Pagination is never followed automatically. A successful empty report has no run ticket. A new preview replaces the previous one for that owner. A ten-minute preview ticket is valid only for the originating session. Running a snapshot passes the reviewed copy to the platform role. A disconnect invalidates unsubmitted previews and pending validation.

Run `node --test test/work-tools.test.mjs test/app-connections.test.mjs test/app-adapters.test.mjs` and `python test/app_connections_browser.py`. The local browser test creates a temporary HTTPS server and intercepts provider calls with synthetic data. For live acceptance use a designated account and test resources. Record the provider, authorized scope, empty or populated response, time and disconnect result, without recording contents or tokens. A successful fixture never certifies provider configuration.

## القراءة المؤقتة من Google

عند غياب إعداد الربط المحفوظ، افتح بطاقة الخدمة في متصفح الويب، واضغط «ربط مؤقت مع Google». راجع الحساب والإذن المطلوب، واختر «قراءة ومعاينة». لورد يمسح الرمز من ذاكرة الصفحة عند إنهاء الجلسة أو إغلاق البطاقة أو مغادرة تبويب الربط أو مرور خمس دقائق على الأكثر. إنهاء هذه الجلسة لا يلغي موافقة التطبيق من حساب Google. يمكنك مراجعتها في [إعدادات حسابك](https://myaccount.google.com/connections). راجع أي نص تنقله لمسودة قبل تشغيل المهمة.

On HTTPS the temporary flow follows the configured login provider. A Firebase deployment uses [GoogleAuthProvider with one additional scope](https://firebase.google.com/docs/auth/web/google-signin) and the project’s registered Firebase handler. This can create a Firebase authentication identity on first use. The temporary Auth instance is in memory, signs out after extracting the provider credential, and cannot log the member into a different Lord workspace. The provider token is used only with the chosen API. The request adds one service scope to the normal sign-in profile. A direct web deployment uses the [Google browser token flow](https://developers.google.com/identity/oauth2/web/guides/use-token-model) and verifies the response scope. Register the exact JavaScript origin for direct access. Check the authorized domains and redirect URI for Firebase. For either mode check the audience, enabled APIs and consent screen scopes in the same project. A visible button does not prove consent or API activation. Set `LORD_GOOGLE_SESSION=0` to turn off this path. Embedded app browsers use the configured server flow. Plan gates still apply. [Temporary access](../public/google-session.js) requests one service read scope without incremental grants for Gmail, Drive (also Docs or Sheets), Calendar, GA4 or Ad Manager. It offers no Google Ads, background reads, message sending or file creation. Results are limited to 2 MB per response, 12,000 characters per preview and 1,400 per manually selected draft. No access token is posted to Lord or stored in a draft. Test with a dedicated account and a known sample before enabling external users. The isolated browser test in `test/temporary_google_browser.py` uses fixtures.

### إعادة طلب القراءة المؤقتة

تنتظر البطاقة اختيار الحساب وموافقة Google لخمس دقائق. إذا طالت المدة أو توقفت عن الاختبار، اضغط «إلغاء انتظار Google»، وأغلق نافذة جوجل القديمة قبل المحاولة مجددًا. أي موافقة متأخرة لن تعيد فتح جلسة القراءة في لورد. إلغاء الانتظار يخص لورد وحده. بعد نجاح الموافقة تبدأ مدة القراءة المنفصلة، وتبقى بحد أقصى خمس دقائق.

عند ظهور رسالة تعطيل الواجهة، يراجع المسؤول تفعيل Gmail API أو Google Drive API في المشروع المستخدم للموافقة. عند نقص الصلاحية راجع إذن القراءة للحساب المختار. إذا كان السبب غير محدد، تعرض البطاقة رسالة عامة دون عرض بيانات الرد أو أسماء الحسابات. اختبار `python test/temporary_google_browser.py` يحاكي انتهاء المهلة والإلغاء وتأخر الرد ونقص إعداد الخدمة وإعادة الربط باستخدام طريقتي الدخول. سجّل نجاح الخدمة على الإنتاج بعد ظهور نتيجة قراءة فعلية ولو كانت فارغة.


### التحقق من صلاحية القراءة وهوية التطبيق

في Gmail يطلب المتصفح [حقل عدد الرسائل فقط](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users/getProfile)، وفي Drive وDocs وSheets يطلب [نوع المورد فقط](https://developers.google.com/workspace/drive/api/reference/rest/v3/about/get). يتخلص من الاستجابة بعد التأكد منها. لا تبدأ قائمة الرسائل والملفات إلا بضغط المستخدم. إلغاء الانتظار أو غلق البطاقة يبطل نتيجة الفحص المتأخرة. لبقية خدمات Google تظل الحالة «تم اختيار الحساب» إلى أن تتلقى الخدمة طلب قراءة فعليًا.

في لوحة المسؤول افتح إعداد Gmail وDrive وراجع هوية التطبيق والجمهور والنطاقات مع المشروع المرتبط بعميل OAuth. طابق نطاقات القراءة المستخدمة مع شاشة الموافقة، وأكمل [مراجعة التطبيق](https://support.google.com/cloud/answer/7454865) و[متطلبات الصلاحيات المقيّدة](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification) وفق ما يعرضه المشروع قبل الإطلاق العام. اختيار Firebase لا يلغي ضرورة التحقق. لا تطلب صلاحيات إنشاء أو تعديل لإثبات القراءة. تستطيع مراجعة الربط وسحبه من حساب Google من داخل البطاقة.

إذا غاب إذن الخدمة، يظهر زر «مراجعة إذن القراءة مع Google». عند ضغطه يطلب لورد [اختيار الحساب وعرض الموافقة](https://developers.google.com/identity/oauth2/web/reference/js-reference#TokenClientConfig) لنفس نطاق القراءة فقط. لا يبدأ طلبًا آخر تلقائيًا. إلغاء النافذة أو إغلاق البطاقة ينهي المحاولة. لا تُعرض معاينة من ردّ متأخر أو نافذة قديمة. عند استخدام عميل الويب المباشر يقبل لورد بيانات الهوية الأساسية إلى جانب الإذن المحدد ويرفض الإذن الإضافي لخدمة أخرى أو للكتابة. لا يعيد Firebase قائمة الأذونات في هذا المسار، لذلك يختبر لورد الخدمة مباشرة. لا يختفي تحذير مراجعة التطبيق بمجرد إعادة الموافقة.

## Saved access history

The Connections cards show the request scope for known OAuth grants. GitHub App installations and provider-managed token permissions are labeled separately. Check the provider itself for the full effective scope. The history covers saved workspace connectors. It excludes temporary client-only access, public GitHub browsing, chat sign-in and messaging pairings.

The server stores connection, last successful authorized access and local disconnect timestamps per owner and provider. It records no resources, query text or token material in this history. Opening the directory and refreshing credentials do not count as successful use. An older installation may have no recorded link time. Disconnect clears the local grant and pending requests. Remote revocation is a separate step in the provider's own settings. Relinking starts a fresh history. A response arriving after disconnection cannot repopulate the old access state.
