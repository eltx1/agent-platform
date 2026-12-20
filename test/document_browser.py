"""Parse owned fixtures with the production, same-origin parsers in a real browser."""
import base64, subprocess

def three_page_pdf(page):
    fixture = page.context.browser.new_page()
    try:
        fixture.set_content('<style>p+p {break-before:page}</style><p>ALPHA</p><p>BETA</p><p>GAMMA</p>')
        return fixture.pdf()
    finally:
        fixture.close()

def document_checks(page):
    for fmt, expr, expected in [
        ('docx', "asDocx('مرحبا Lord')", 'مرحبا Lord'),
        ('xlsx', "asXlsx([['Total','Amount'],['abc','12']])", 'Amount')]:
        contents = subprocess.check_output(['node','--input-type=module','-e',
            "import {asDocx,asXlsx} from './lib/agent-office.mjs'; process.stdout.write("+expr+")"])
        parsed = parse(page, fmt, contents)
        assert expected in parsed['content'] and parsed['name'].endswith('.txt'), parsed['name']
    page.evaluate("document.title='Check PDF'")
    pdf = page.pdf(page_ranges="1")
    parsed = parse(page, 'pdf', pdf)
    assert '[Page 1]' in parsed['content']
    book = three_page_pdf(page)
    full = parse(page, 'pdf', book)['content']
    assert all(marker in full for marker in ['[Page 1]', '[Page 2]', '[Page 3]', 'ALPHA', 'BETA', 'GAMMA'])
    selected = parse(page, 'pdf', book, '٢–٣')['content']
    assert all(marker in selected for marker in ['[Page 2]', '[Page 3]', 'BETA', 'GAMMA'])
    assert '[Page 1]' not in selected and 'ALPHA' not in selected
    image = page.screenshot(type='jpeg',quality=60)
    parsed = parse(page,'jpg',image)
    assert parsed['images'][0].startswith('data:image/jpeg;base64,/9j/')

def parse(page,fmt,contents,pages=''):
    return page.evaluate("""async ([suffix, bytes, scope]) => {
      const {documentFile}=await import('/documents.js');
      return documentFile(new File([Uint8Array.from(atob(bytes),s=>s.charCodeAt(0))], 'owned.'+suffix),true,scope);
    }""",[fmt,base64.b64encode(contents).decode('ascii'),pages])
