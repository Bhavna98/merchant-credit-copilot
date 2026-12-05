"""
Walks every merchant screen in Hindi, Marathi and Bengali (offline mode) and lists any English words left on screen.
Names, lender names, ₹ amounts and a few technical words (APR, GST, Paytm, KFS, CSV...) are allowed.
Run: python tests/e2e_languages.py
"""
import asyncio, pathlib, re, sys
from playwright.async_api import async_playwright
BASE = pathlib.Path(__file__).resolve().parent.parent.as_uri() + '/'
ALLOW = set('''apr gst udyam paytm business kfs csv nbfc rbi emi readme supabase demo merchant credit copilot ft26 group a04 sbm nmims
sunita imran mousumi dinesh prakash kavita tarani arvesh navyug tejora mitavya finance bank capital nbfc band app id cid
general stores medical traders fresh mart dairy kirana pharmacy wholesale'''.split())
fails, errors = [], []

async def words(page):
    txt = await page.locator('#app').inner_text()
    return [w for w in re.findall(r'[A-Za-z]{3,}', txt) if w.lower() not in ALLOW]

async def run(b, lang, who):
    ctx = await b.new_context(viewport={'width': 420, 'height': 900})
    await ctx.route('**/js/config.js', lambda r: r.fulfill(body="window.MCC_CONFIG={supabaseUrl:'',supabaseAnonKey:''};", content_type='application/javascript'))
    m = await ctx.new_page(); m.on('pageerror', lambda e: errors.append(str(e)))
    await m.goto(BASE + 'index.html'); await m.evaluate('localStorage.clear()'); await m.reload()
    seen = {}
    async def grab(name):
        seen[name] = sorted(set(await words(m)))
    await m.click('.splash'); await m.click('[data-lang="%s"]' % lang); await grab('login')
    await m.click('[data-act="login"][data-val="%s"]' % who); await grab('shop')
    await m.click('[data-act="toConsent"]'); await grab('consent'); await m.click('[data-act="agree"]')
    if await m.locator('[data-act="bankYes"]').count(): await grab('bank'); await m.click('[data-act="bankYes"]')
    await grab('sales'); await m.click('[data-to="score"]'); await m.click('[data-act="why"]'); await grab('score')
    await m.click('[data-to="offers"]'); await grab('offers')
    await m.locator('[data-act="kfs"]').first.click(); await grab('kfs')
    await m.check('[data-act="understood"]'); await m.click('[data-act="apply"]'); await grab('applied')
    await m.click('[data-to="myapps"]'); await grab('myapps')
    await ctx.close()
    for k, v in seen.items():
        bad = [w for w in v if w not in ('Supabase',)]
        print(('PASS ' if not bad else 'FAIL ') + '%s %s %s' % (lang, who, k) + ('' if not bad else ': ' + ', '.join(bad)))
        if bad: fails.append((lang, who, k))

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        for lang in ['hi', 'mr', 'bn']:
            for who in ['imran', 'mousumi', 'dinesh']:
                await run(b, lang, who)
        await b.close()
    if errors: print('PAGE ERRORS:', errors)
    print('\n%d screen(s) with English left' % len(fails)); sys.exit(1 if fails or errors else 0)
asyncio.run(main())
