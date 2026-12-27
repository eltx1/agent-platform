# Studio and client links

See [Interactive apps and Transform](interactive-studio.md) for the isolated preview, editable data, downloadable HTML and output formats. Sharing a saved revision can include its rows. Review the entire snapshot first.

## From a brief to an editable result

Choose **Lord Studio → Create from a brief** when an agent route is available. A new request uses the existing agent queue, task reviews, account limits and OpenClaw workspace. It sends the brief and short formatting instructions. The editor contents and source chat are excluded. The optional estimate includes those instructions.

The agent returns text for reports and slide outlines. A valid fenced `slides` or `pptx` response opens as an editable deck through **Edit or share**. When formatting is incomplete, the full reply stays editable as text. Select PowerPoint and separate slides with a line of three hyphens. Each of up to 40 slides supports a title of up to 95 characters, 14 lines and 900 characters in total.

Extended agents can return CSV or a structured landing page. An entire Markdown table or fenced CSV in a chat reply can also open as a spreadsheet. Mixed prose remains intact in a document. Preview cells are literal text. XLSX export writes numeric cells or inline strings without evaluating formulas. The editor previews at most 60 rows and 20 columns and displays total dimensions on partial previews. The website editor offers language, palette and content fields for one to six sections. You can also edit the JSON source. Website previews use named themes and static text. Website ZIP downloads contain a static index page.

**Import from device** reads text locally from DOCX, text PDFs, Markdown, TXT or CSV. The existing extractor accepts up to 24,000 UTF-8 bytes of extracted text. Scanned pages need a separate vision workflow. Saving sends the draft name and body. Text extraction does not preserve the source layout or embedded objects.

**Edit my images & videos** reads the owner's seven-day media history on demand. Only the selected ready item loads into the editor. PNG crops, rotations, flips and still frames are local copies. Supported browsers can record a segment of the original video lasting 0.25 to 60 seconds at playback speed. Clip boundaries are approximate. Changing files or leaving Studio releases the active editor. No new generation is submitted when editing a copy.

## Sharing and revocation

- **Share the original result** requires an owned reply or completed job and an exact match to the reviewed result. Private draft edits and separately appended research references stay out of the original snapshot.
- **Share saved revision** requires an owned draft, its current revision, exact reviewed text and confirmation. Earlier links retain the reviewed content even after another save. Check the text for file names, references or personal details before sharing. They can be part of the content itself.
- Each capability grants read access to anyone with the link for 1, 24, 168 or 720 hours. Up to 60 active links are allowed across both types. Only the digest is retained alongside the snapshot and internal ownership fields.
- The anonymous route returns result text and expiry, plus a format for saved drafts. It never returns the owner's name, account ID, conversation, attached file or draft title as additional fields. The reader uses inert text and DOM elements. Large tables can appear as complete source text.
- Revoking blocks new reads immediately. Deleting a draft cascades to all its revision links. Original-result links remain independent. A visible viewer rechecks every 45 seconds and clears on expiry, visibility loss or a failed refresh. Previously copied content cannot be recalled.

## Checks

Run `node --test test/studio-sharing.test.mjs test/lord-workspace.test.mjs test/workspace.test.mjs test/media-editor.test.mjs`. The local Chromium journeys in `test/chat_browser.py` and `test/agent_browser.py` use isolated fixture services. Check separately that an actual provider follows the requested format before claiming production generation quality.
