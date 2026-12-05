"""
Browser check of merchant self sign-up and Paytm verification, using tests/stub_supabase.js
(nothing goes online). Run from the project folder: python tests/e2e_signup.py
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
        ctx = await b.new_context(viewport={'width': 420, 'height': 1000})
        m = await ctx.new_page(); await wire(m)
        await m.goto(BASE + 'index.html'); await m.evaluate('localStorage.clear(); sessionStorage.clear()'); await m.reload()
        await m.click('.splash'); await m.click('[data-lang="en"]')
        await m.click('[data-act="regStart"]')
        check(await m.locator('h1', has_text='Register your shop').count() == 1, 'registration form opens')

        async def fill(k, v): await m.fill('.own-f[data-k="%s"]' % k, v)
        await fill('email', 'raju@example.org'); await fill('password', 'short')
        await m.click('[data-act="regSave"]')
        check('8 characters' in (await m.locator('[role=alert]').inner_text()), 'short password refused')
        await fill('password', 'Raju@2026x'); await fill('owner', 'Raju Yadav'); await fill('area', 'Thane'); await fill('name', 'Raju Kirana')
        await fill('years', '5'); await fill('need', '40000')
        for i in range(9, 12):
            await m.fill('.own-month[data-i="%d"]' % i, '90000')
        await m.click('[data-act="regSave"]')
        check('6 months' in (await m.locator('[role=alert]').inner_text()), 'too little history refused')
        for i in range(12):
            await m.fill('.own-month[data-i="%d"]' % i, str(110000 + 2000 * (i % 3)))
        await m.click('[data-act="regSave"]')
        await m.wait_for_selector('text=Awaiting Paytm verification')
        check(await m.locator('text=Raju Kirana').count() >= 1, 'new shop loaded after registering')
        await m.click('[data-act="toConsent"]'); await m.click('[data-act="agree"]'); await m.click('[data-to="score"]')
        await m.click('[data-to="offers"]')
        await m.locator('[data-act="kfs"]').first.click()
        check(await m.locator('text=once Paytm verifies your shop').count() == 1, 'pending shop cannot apply')
        check(await m.locator('[data-act="apply"]').count() == 0, 'no apply button while pending')

        # Lender cannot see it; Paytm verifies
        bo = await ctx.new_page(); await wire(bo)
        await bo.set_viewport_size({'width': 1366, 'height': 900})
        await bo.goto(BASE + 'backoffice.html')
        await bo.click('[data-act="pickUser"][data-u="meera"]'); await bo.fill('#pw', 'Demo@2026'); await bo.click('[data-act="sbSignin"]')
        await bo.click('a.nav[href="#shops"]')
        check(await bo.locator('text=Raju Kirana').count() == 1, 'Meera sees the new shop')
        await bo.click('[data-act="review"]'); await bo.click('[data-act="rejectShop"]')
        check(await bo.locator('text=A rejection needs a reason').count() == 1, 'rejection without a reason refused')
        await bo.click('[data-act="verifyShop"]')
        await bo.wait_for_selector('.pill.green >> text=Verified')
        check(True, 'Meera verifies the shop')

        # Merchant can now apply
        await m.reload(); await m.wait_for_timeout(500)
        await m.click('.splash'); await m.click('[data-lang="en"]')
        await m.wait_for_selector('text=Verified by Paytm')
        check(True, 'merchant sees "Verified by Paytm"')
        await m.click('[data-act="toConsent"]'); await m.click('[data-act="agree"]'); await m.click('[data-to="score"]'); await m.click('[data-to="offers"]')
        await m.locator('[data-act="kfs"]').first.click()
        await m.check('[data-act="understood"]'); await m.click('[data-act="apply"]')
        await m.wait_for_selector('text=Application sent')
        check(True, 'verified shop applies')
        await m.wait_for_timeout(300)
        check(await m.locator('[role="alert"]').count() == 0, 'no database error shown')

        # The lender sees the self-declared warning
        lender = await m.evaluate("JSON.parse(localStorage.getItem('stub_supabase_db')).applications.slice(-1)[0].lender_id")
        who = {'arvesh': 'rahul', 'tarani': 'anjali', 'navyug': 'suresh', 'tejora': 'farah', 'mitavya': 'vikram'}[lender]
        lp = await ctx.new_page(); await wire(lp); await lp.set_viewport_size({'width': 1366, 'height': 900})
        await lp.goto(BASE + 'backoffice.html')
        await lp.click('[data-act="pickUser"][data-u="%s"]' % who); await lp.fill('#pw', 'Demo@2026'); await lp.click('[data-act="sbSignin"]')
        await lp.locator('tr', has_text='Raju').locator('[data-act="pick"]').click()
        check(await lp.locator('text=Self-registered shop.').count() == 1, 'lender is told the sales are self-declared')

        # A shop with only 3 months on Paytm registers with bank deposits for the months before
        ctx2 = await b.new_context(viewport={'width': 420, 'height': 1000})
        t = await ctx2.new_page(); await wire(t)
        await t.goto(BASE + 'index.html'); await t.click('.splash'); await t.click('[data-lang="en"]'); await t.click('[data-act="regStart"]')
        for k, v in [('email', 'asha@example.org'), ('password', 'Asha@2026x'), ('owner', 'Asha'), ('name', 'Asha Stores')]:
            await t.fill('.own-f[data-k="%s"]' % k, v)
        for i in range(9, 12): await t.fill('.own-month[data-i="%d"]' % i, '60000')
        await t.click('[data-act="regSave"]')
        check('6 months in total' in (await t.locator('[role=alert]').inner_text()), 'three Paytm months alone are not enough')
        await t.click('[data-act="bankOpen"]')
        for i in range(3, 9): await t.fill('.own-bank[data-i="%d"]' % i, '55000')
        await t.click('[data-act="regSave"]')
        await t.wait_for_selector('text=Awaiting Paytm verification')
        await t.click('[data-act="toConsent"]'); await t.click('[data-act="agree"]')
        check(await t.locator('[data-act="bankYes"]').count() == 1, 'thin shop is offered the bank-data consent, like Mousumi')
        await t.click('[data-act="bankYes"]'); await t.click('[data-to="score"]')
        check(await t.locator('text=includes bank data').count() >= 1, 'thin shop is scored with its bank deposits')
        await ctx2.close()

        await b.close()
    if errors: print('PAGE ERRORS:', errors)
    print('\n%d failed' % (len(fails) + len(errors))); sys.exit(1 if fails or errors else 0)
asyncio.run(main())
