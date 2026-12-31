# Studio and client links

See [Interactive apps and Transform](interactive-studio.md) for the isolated preview, editable data, downloadable HTML and output formats. Sharing a saved revision can include its rows. Review the entire snapshot first.

## From a brief to an editable result

Choose **Lord Studio → Create from a brief** when an agent route is available. A new request uses the existing agent queue, task reviews, account limits and OpenClaw workspace. It sends the brief and short formatting instructions. The editor contents and source chat are excluded. The optional estimate includes those instructions.

The agent returns text for reports and slide outlines. A valid fenced `slides` or `pptx` response opens as an editable deck through **Edit or share**. When formatting is incomplete, the full reply stays editable as text. Select PowerPoint and separate slides with a line of three hyphens. Each of up to 40 slides supports a title of up to 95 characters, 14 lines and 900 characters in total.

Extended agents can return CSV or a structured landing page. An entire Markdown table or fenced CSV in a chat reply can also open as a spreadsheet. Mixed prose remains intact in a document. Preview cells are literal text. XLSX export writes numeric cells or inline strings without evaluating formulas. The editor previews at most 60 rows and 20 columns and displays total dimensions on partial previews. The website editor offers language, palette and content fields for one to six sections. You can also edit the JSON source. Website previews use named themes and static text. Website ZIP downloads contain a static index page.

**Import from device** reads text locally from DOCX, text PDFs, Markdown, TXT or CSV. The existing extractor accepts up to 24,000 UTF-8 bytes of extracted text. Scanned pages need a separate vision workflow. Saving sends the draft name and body. Text extraction does not preserve the source layout or embedded objects.

**Edit my images & videos** reads the owner's seven-day media history on demand. Only the selected ready item loads into the editor. PNG crops, rotations, flips and still frames are local copies. Supported browsers can record a segment of the original video lasting 0.25 to 60 seconds at playback speed. Clip boundaries are approximate. Changing files or leaving Studio releases the active editor. No new generation is submitted when editing a copy.

## Business workspace reviews

Choose **Work tools → Business workspace** and enter a workspace. Use **Review status → For my review → Filter** to find current drafts you can review. Owners and reviewers see this option. The server checks the full workspace before paging and excludes drafts you wrote or restored, including your own original work restored by someone else. Members can also filter by pending review, requested changes or approval. A numbered comment shows the saved line in its original context.

When two editors save the same revision, the second editor keeps their local text. **Preview combined edits** compares both drafts with the common base in the browser. It can combine independent title and body edits or a single disjoint line range on each side. Competing titles, overlapping changes, uncertain repeated-line boundaries and oversized results need manual review. **Use combined draft** updates the local editor only. Editing the draft after preview requires a fresh review of the proposal. **Save to workspace** checks the revision again before publishing. You can still download the local text or use the manual merge path.

**Export approved revision** downloads JSON with the workspace name, saved title and text, revision, attribution, restoration information, reviewer, decision, numbered comment and timestamps in Unix milliseconds. Members can export only an unchanged approved head with an identifiable reviewer. The server rechecks access and the revision at download. A new save or restore requires a fresh decision. The checksum `contentSha256` covers the UTF-8 bytes of JavaScript `JSON.stringify([title, body])`. It detects content differences against a trusted copy. It cannot authenticate the reviewer or protect an edited file from forgery. Downloads contain team information and stay on the receiving device after revocation.

### مراجعة الفريق

من «حالة المراجعة» اختار «مطلوب مني مراجعتها» واضغط «تصفية». لو محرر تاني حفظ قبلك، اختار «معاينة دمج التعديلات» وراجع النص كامل. «استخدم المسودة المدمجة» ينقلها للمحرر عندك. النشر بيتم عند «حفظ للفريق». لو التعديلات متداخلة، قارن النسختين وادمج يدويًا. «تنزيل النسخة المعتمدة وسجل المراجعة» بيحفظ النص وأسماء المشاركين والتعليق وبصمة المحتوى في ملف JSON محلي. كل نسخة جديدة بتحتاج مراجعة جديدة.

## Sharing and revocation

- **Share the original result** requires an owned reply or completed job and an exact match to the reviewed result. Private draft edits and separately appended research references stay out of the original snapshot.
- **Share saved revision** requires an owned draft, its current revision, exact reviewed text and confirmation. Earlier links retain the reviewed content even after another save. Check the text for file names, references or personal details before sharing. They can be part of the content itself.
- Each capability grants read access to anyone with the link for 1, 24, 168 or 720 hours. Up to 60 active links are allowed across both types. Only the digest is retained alongside the snapshot and internal ownership fields.
- The anonymous route returns result text and expiry, plus a format for saved drafts. It never returns the owner's name, account ID, conversation, attached file or draft title as additional fields. The reader uses inert text and DOM elements. Large tables can appear as complete source text.
- Revoking blocks new reads immediately. Deleting a draft cascades to all its revision links. Original-result links remain independent. A visible viewer rechecks every 45 seconds and clears on expiry, visibility loss or a failed refresh. Previously copied content cannot be recalled.

## Checks

Run `node --test test/collaboration.test.mjs test/studio-sharing.test.mjs test/lord-workspace.test.mjs test/workspace.test.mjs test/media-editor.test.mjs`. Run `python test/local_apps_browser.py` for the two-account workspace journey. The local Chromium journeys in `test/chat_browser.py` and `test/agent_browser.py` use isolated fixture services. Check separately that an actual provider follows the requested format before claiming production generation quality.
