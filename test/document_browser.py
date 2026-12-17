"""Parse owned fixtures with the production, same-origin parsers in a real browser."""
import base64, subprocess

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
    image = page.screenshot(type='jpeg',quality=60)
    parsed = parse(page,'jpg',image)
    assert parsed['images'][0].startswith('data:image/jpeg;base64,/9j/')

def parse(page,fmt,contents):
    return page.evaluate("""async ([suffix, bytes]) => {
      const {documentFile}=await import('/documents.js');
      return documentFile(new File([Uint8Array.from(atob(bytes),s=>s.charCodeAt(0))], 'owned.'+suffix),true);
    }""",[fmt,base64.b64encode(contents).decode('ascii')])
