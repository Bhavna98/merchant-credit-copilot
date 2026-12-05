"""
End-to-end check in a real (headless) browser: merchant app and lender console together.
Optional; needs Python and Playwright:  pip install playwright && playwright install chromium
Run from the project folder:            python tests/e2e_workflow.py
Forces offline mode (empty Supabase settings) whatever js/config.js contains.
"""
import asyncio, pathlib, sys
from playwright.async_api import async_playwright

BASE = pathlib.Path(__file__).resolve().parent.parent.as_uri() + '/'
fails, errors = [], []

def check(cond, msg):
    print(('PASS ' if cond else 'FAIL ') + msg)
    if not cond: fails.append(msg)

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={'width': 420, 'height': 900})
        # offline mode for this test: serve an empty config
        await ctx.route('**/js/config.js', lambda r: r.fulfill(body="window.MCC_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };", content_type='application/javascript'))
        m = await ctx.new_page()
        m.on('pageerror', lambda e: errors.append(str(e)))
        await m.goto(BASE + 'index.html'); await m.evaluate('localStorage.clear()'); await m.reload()

        # Merchant: sign in as Kavita, apply to Arvesh
        await m.click('.splash'); await m.click('[data-lang="en"]')
        check(await m.locator('text=Sign in with Paytm for Business').count() == 1, 'demo sign-in screen shown')
        await m.click('[data-act="login"][data-val="kavita"]')
        await m.click('[data-act="toConsent"]'); await m.click('[data-act="agree"]')
        await m.click('[data-to="score"]')
        check(await m.locator('text=Three separate checks').count() == 1, 'three-layer panel on score screen')
        await m.click('[data-to="offers"]')
        await m.locator('.card', has_text='Arvesh Finance').locator('[data-act="kfs"]').click()
        await m.check('[data-act="understood"]'); await m.click('[data-act="apply"]')
        check(await m.locator('text=Application sent').count() == 1, 'application submitted')

        # Lender: request documents
        lp = await ctx.new_page(); lp.on('pageerror', lambda e: errors.append(str(e)))
        await lp.set_viewport_size({'width': 1366, 'height': 900})
        await lp.goto(BASE + 'backoffice.html'); await lp.click('[data-u="rahul"]')
        first = lp.locator('.bo-table tbody tr').first
        check('Kavita' in await first.inner_text(), 'new application at the top of the lender queue')
        await first.locator('[data-act="pick"]').click()
        await lp.click('[data-act="mode"][data-v="reject"]'); await lp.click('[data-act="doReject"]')
        check(await lp.locator('text=A rejection must have one').count() == 1, 'rejection without a reason is refused')
        await lp.click('[data-act="mode"][data-v="docs"]'); await lp.locator('.docck').first.check(); await lp.click('[data-act="doDocs"]')
        check(await lp.locator('.bo-table tbody tr').first.locator('text=Documents requested').count() == 1, 'status: documents requested')

        # Merchant sees the request and sends documents
        await m.click('[data-to="myapps"]')
        check(await m.locator('text=Bank statements, last 6 months').count() >= 1, 'merchant sees the document request')
        await m.click('[data-act="docsSent"]')
        check(await m.locator('.pill', has_text='Documents sent').count() >= 1, 'merchant status: documents sent')

        # Lender approves a lower amount: too high refused, valid amount accepted
        await lp.reload(); await lp.locator('.bo-table tbody tr').first.locator('[data-act="pick"]').click()
        await lp.click('[data-act="mode"][data-v="lower"]')
        await lp.fill('#lowAmt', '90000'); await lp.click('[data-act="checkLower"]')
        check(await lp.locator('text=Above the amount applied for').count() == 1, 'lower approval above the application is refused')
        await lp.fill('#lowAmt', '45000'); await lp.click('[data-act="checkLower"]'); await lp.click('[data-act="doLower"]')
        check(await lp.locator('.pill', has_text='Approved (lower amount)').count() >= 1, 'approved a lower amount')
        check(await lp.locator('text=Decision history').count() == 1 and await lp.locator('text=shown to merchant').count() >= 3, 'decision history recorded')
        await lp.screenshot(path='/tmp/shots/m3_lender.png', full_page=True)

        # Merchant sees the decision
        await m.reload(); await m.click('.splash'); await m.click('[data-lang="en"]'); await m.click('[data-act="login"][data-val="kavita"]'); await m.click('[data-to="myapps"]')
        check(await m.locator('text=Approved a lower amount: ₹45,000').count() == 1, 'merchant sees the lower approval')
        await m.screenshot(path='/tmp/shots/m3_myapps.png', full_page=True)

        # Rejection with reason reaches the merchant (Prakash)
        await lp.locator('tr', has_text='Prakash').locator('[data-act="pick"]').click()
        await lp.click('[data-act="mode"][data-v="reject"]'); await lp.select_option('#rejReason', index=3); await lp.click('[data-act="doReject"]')
        check(await lp.locator('tr', has_text='Prakash').locator('.pill', has_text='Rejected').count() == 1, 'rejected with a reason')

        # Withdraw consent (Dinesh) withdraws his open application
        await m.click('[data-act="signout"]'); await m.click('[data-act="login"][data-val="dinesh"]'); await m.click('[data-to="myapps"]')
        await m.click('[data-act="withdraw"]')
        check(await m.locator('.pill', has_text='Withdrawn by you').count() == 1, 'consent withdrawal withdraws the open application')
        await lp.reload()
        check(await lp.locator('tr', has_text='Dinesh').locator('.pill', has_text='Withdrawn by merchant').count() == 1, 'lender queue shows the withdrawal')

        # Sunita applies to Tarani Bank; only Tarani's officer sees it
        await m.click('[data-act="signout"]'); await m.click('[data-act="login"][data-val="sunita"]')
        await m.click('[data-act="toConsent"]'); await m.click('[data-act="agree"]'); await m.click('[data-to="score"]'); await m.click('[data-to="offers"]')
        await m.locator('.card', has_text='Tarani Bank').locator('[data-act="kfs"]').click(); await m.check('[data-act="understood"]'); await m.click('[data-act="apply"]')
        await lp.reload()
        check(await lp.locator('tr', has_text='Sunita').count() == 0, 'Arvesh officer does not see an application to Tarani')
        await lp.click('[data-act="signout"]'); await lp.click('[data-u="anjali"]')
        rows = await lp.locator('.bo-table tbody tr').all_inner_texts()
        check(len(rows) == 2 and all('Sunita' in r for r in rows), 'Tarani officer sees only Tarani applications (seeded + new)')
        await lp.click('[data-act="mode"][data-v="full"]'); await lp.click('[data-act="doFull"]')
        check(await lp.locator('.pill', has_text='Approved').count() >= 1, 'Tarani approves the full amount')

        # Paytm monitoring reflects decisions across lenders
        await lp.click('[data-act="signout"]'); await lp.click('[data-u="meera"]')
        check('#monitor' in lp.url, 'Paytm admin lands on monitoring')
        tile = lp.locator('.card', has_text='Approved').filter(has_text='at a lower amount')
        check((await tile.locator('b').inner_text()) == '4', 'monitoring counts 4 approvals (2 seeded + Kavita lower + Sunita full)')
        check(await lp.locator('tr', has_text='Tarani Bank').locator('td').nth(3).inner_text() == '2', 'Tarani row shows 2 approvals')
        resp = await lp.locator('.card', has_text='Average lender response').locator('b').inner_text()
        check(resp.endswith(' h') and float(resp.split()[0]) > 1, 'average response time is realistic (' + resp + ')')
        check(await lp.locator('[data-act="mode"]').count() == 0 and await lp.locator('[data-act="doFull"]').count() == 0, 'no decision buttons on monitoring')
        await lp.screenshot(path='/tmp/shots/m4_monitor.png', full_page=True)

        # Admin (Meera) cannot reach the lender queue
        await lp.goto(BASE + 'backoffice.html#queue'); await lp.wait_for_timeout(200)
        check('#monitor' in lp.url, 'Paytm admin is kept out of the lender queue')
        await b.close()
    check(not errors, 'no script errors' + ('' if not errors else ': ' + '; '.join(errors)))
    print(f'\n{len(fails)} failed')
    sys.exit(1 if fails else 0)

asyncio.run(main())
