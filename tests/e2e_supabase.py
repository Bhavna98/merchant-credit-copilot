"""
Browser check of the Supabase screens, using tests/stub_supabase.js instead of a real project
(the page's Supabase client and config are swapped in by the test; nothing goes online).
Optional; needs Python and Playwright. Run from the project folder: python tests/e2e_supabase.py
"""
import asyncio, pathlib, sys
from playwright.async_api import async_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
BASE = ROOT.as_uri() + '/'
STUB = (ROOT / 'tests' / 'stub_supabase.js').read_text()
CONFIG = "window.MCC_CONFIG = { supabaseUrl: 'https://stub.supabase.co', supabaseAnonKey: 'stub-anon' };"
fails, errors = [], []

def check(cond, msg):
    print(('PASS ' if cond else 'FAIL ') + msg)
    if not cond: fails.append(msg)

async def wire(page):
    page.on('pageerror', lambda e: errors.append(str(e)))
    await page.route('**/js/vendor/supabase-*.js', lambda r: r.fulfill(body=STUB, content_type='application/javascript'))
    await page.route('**/js/config.js', lambda r: r.fulfill(body=CONFIG, content_type='application/javascript'))

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={'width': 420, 'height': 900})
        m = await ctx.new_page(); await wire(m)
        await m.goto(BASE + 'index.html'); await m.evaluate('localStorage.clear(); sessionStorage.clear()'); await m.reload()
        await m.click('.splash'); await m.click('[data-lang="en"]')
        check(await m.locator('text=Demo accounts stored in Supabase').count() == 1, 'merchant sign-in asks for a password in Supabase mode')
        await m.click('[data-act="pick"][data-val="imran@example.com"]')
        await m.fill('#pw', 'wrong'); await m.click('[data-act="sbLogin"]')
        await m.wait_for_selector('text=Sign-in failed')
        check(True, 'wrong password is refused')
        await m.fill('#pw', 'Demo@2026'); await m.click('[data-act="sbLogin"]')
        await m.wait_for_selector('text=Is this your shop?')
        check(await m.locator('text=Imran Medical').count() >= 1, 'profile loaded from the database')
        await m.click('[data-act="toConsent"]'); await m.click('[data-act="agree"]'); await m.click('[data-to="score"]')
        check(await m.locator('.big', has_text='67').count() == 1, 'engine scores Imran 67 from database sales')
        await m.click('[data-to="offers"]')
        await m.locator('.card', has_text='Arvesh Finance').locator('[data-act="kfs"]').click(); await m.check('[data-act="understood"]'); await m.click('[data-act="apply"]')
        await m.wait_for_timeout(300)
        check(await m.locator('text=Application sent').count() == 1, 'application sent')
        check(await m.locator('text=Could not save').count() == 0, 'no save errors')

        lp = await ctx.new_page(); await wire(lp); await lp.set_viewport_size({'width': 1366, 'height': 900})
        await lp.goto(BASE + 'backoffice.html')
        await lp.click('[data-act="pickUser"][data-u="rahul"]'); await lp.fill('#pw', 'Demo@2026'); await lp.click('[data-act="sbSignin"]')
        await lp.wait_for_selector('text=application queue')
        rows = await lp.locator('.bo-table tbody tr').all_inner_texts()
        check(len(rows) == 5 and 'Imran' in rows[0], 'Rahul sees the new application (top) plus his 4 seeded ones')
        await lp.locator('.bo-table tbody tr').first.locator('[data-act="pick"]').click()
        await lp.click('[data-act="mode"][data-v="full"]'); await lp.click('[data-act="doFull"]'); await lp.wait_for_timeout(300)
        check(await lp.locator('.bo-table tbody tr').first.locator('.pill', has_text='Approved').count() == 1, 'Rahul approves')

        await m.click('[data-to="myapps"]'); await m.wait_for_timeout(400)
        check(await m.locator('text=Approved ₹50,000').count() >= 1, 'Imran sees the approval from another tab via the database')

        await lp.click('[data-act="signout"]'); await lp.click('[data-act="pickUser"][data-u="anjali"]'); await lp.fill('#pw', 'Demo@2026'); await lp.click('[data-act="sbSignin"]')
        await lp.wait_for_selector('text=application queue')
        rows = await lp.locator('.bo-table tbody tr').all_inner_texts()
        check(len(rows) == 1 and 'Sunita' in rows[0], 'Tarani officer sees only Tarani applications')

        await lp.click('[data-act="signout"]'); await lp.click('[data-act="pickUser"][data-u="meera"]'); await lp.fill('#pw', 'Demo@2026'); await lp.click('[data-act="sbSignin"]')
        await lp.wait_for_selector('text=Monitoring: applications across all lenders')
        tile = lp.locator('.card', has_text='Approved').filter(has_text='at a lower amount')
        check((await tile.locator('b').inner_text()) == '3', 'monitoring: 3 approvals (2 seeded + Imran)')
        check(await lp.locator('text=Women-led').count() >= 1, 'women-led totals available to admin only')
        await b.close()
    check(not errors, 'no script errors' + ('' if not errors else ': ' + '; '.join(errors)))
    print(f'\n{len(fails)} failed'); sys.exit(1 if fails else 0)

asyncio.run(main())
