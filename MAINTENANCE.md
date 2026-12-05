# Maintenance guide: Merchant Credit Copilot

How to run, change, test and look after the prototype. Written for someone who adapts code rather than writing it from scratch: every task below names the exact file and the exact steps.

> Academic prototype, synthetic data. Not affiliated with Paytm. See `README.md` for what the product does and `SECURITY.md` for the security rules.

---

## 1. How the project is organised

| Folder / file | What it is | Edit by hand? |
|---|---|---|
| `index.html` | The merchant app page | Rarely |
| `backoffice.html` | The lender and Paytm back office page | Rarely |
| `css/app.css` | All colours, fonts and layout | Yes |
| `js/engine.js` | **The credit engine**: scorecard, bands, limits, affordability, offers, loan maths | Yes, carefully (section 4) |
| `js/app.js` | The merchant app screens and what each button does | Yes |
| `js/backoffice.js` | The back office screens (lender queue, Paytm pages) | Yes |
| `js/i18n.js` | **Every merchant-facing text** in English, Hindi, Marathi and Bengali | Yes (section 5) |
| `js/store.js` | Saving and reading data (Supabase or the browser) | Rarely |
| `js/metrics.js` | Numbers for Meera's monitoring, fairness and revenue pages | Rarely |
| `js/config.js` | Supabase project URL and **publishable** key | Only to connect / disconnect |
| `js/data.js` | Demo merchants, lenders and seed data | **No**: generated (section 6) |
| `js/vendor/` | The Supabase library and its licence | No |
| `supabase/schema.sql` | Database tables, security rules, checks | Yes, carefully (section 7) |
| `supabase/seed.sql` | Demo data for the database | **No**: generated |
| `supabase/SETUP.md` | Step-by-step Supabase setup | Yes |
| `data/` | Synthetic data and the lender list (`lenders.json`) | `lenders.json` only |
| `data/sheets/` | Old Google Sheets export, kept for reference (no longer used) | No |
| `tools/` | Scripts that generate the data | Rarely |
| `tests/` | All tests (section 8) | When rules change |

**One rule to remember:** files marked "generated" are rebuilt by `node tools/build_data.js`. Change the inputs (`data/lenders.json`, `js/engine.js`), then rebuild; never edit the generated files directly.

---

## 2. Tools you need

| Tool | Needed for | Get it |
|---|---|---|
| A browser | Using the site | – |
| Node.js 18 or newer | Rebuilding data, running tests | nodejs.org (LTS) |
| Python 3 + Playwright | Browser walk-through tests (optional) | `pip install playwright` then `playwright install chromium` |
| PostgreSQL 15+ | Database security tests (optional) | postgresql.org |

Check Node with `node -v` in a terminal opened in the project folder.

---

## 3. Running the site

- **Live:** https://bhavna98.github.io/merchant-credit-copilot/ (back office: `/backoffice.html`). GitHub Pages republishes automatically about a minute after every commit; watch the **Actions** tab for a green tick.
- **On your computer:** double-click `index.html`. It runs against the shared database if `js/config.js` has the Supabase settings.
- **Offline demo:** empty both values in `js/config.js`:
  ```js
  window.MCC_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };
  ```
  Data then stays in the browser, demo accounts are one click, and self-registration is hidden. To reset offline data: back office → Compliance → **Reset demo data**.

The banner at the top of every page says which mode is active.

---

## 4. Common changes

### 4.1 Change a lender's terms (rate, fee, tenure, limits, repayment)
1. Edit `data/lenders.json`. Fields: `minBand`, `minAmount`, `maxAmount`, `ratePct`, `feePct`, `months`, `modes` (`["daily"]`, `["weekly"]` or both), `grievance`.
2. Run `node tools/build_data.js` (updates `js/data.js` and `supabase/seed.sql`).
3. Run `npm test`. Engine tests **will fail** where they check the old figures: that is expected. Update the numbers in `tests/engine.test.js` and `tests/live_check.js` (`EXPECT`) to the new ones, after checking they make sense.
4. Upload the changed files to GitHub, then re-run `supabase/seed.sql` in Supabase. (Lender terms in the database are also used by the database's own repayment check.)

### 4.2 Change a scoring rule or threshold
All rules are at the top of `js/engine.js`:
- `RULES`: thin-file weeks (26), affordability caps by shop type (12% / 15% / 8%), weak-week share (15%), uneven-sales threshold, limit cap (₹10 lakh), limit multiples by band, rounding step.
- `LEVEL`, `GROWTH`, `STABILITY`, `GAPS`: the points tables. Each row is `[upper limit, points]`.
- `band()`: the band cut-offs (75 / 60 / 45).

Then: `node tools/build_data.js`, `npm test`, update the expected figures in the tests, and update the README / Sprint 0 rules so documents match the code. If you change the minimum weeks (26), also change the number `26` in `register_merchant` in `supabase/schema.sql`.

### 4.3 Change or add text (any language)
See section 5.

### 4.4 Change colours or fonts
`css/app.css`. Colours are variables at the top (`--blue`, `--green`, `--amber`, `--red` …); change one there and it changes everywhere.

### 4.5 Add a demo merchant
Demo merchants are defined in the `DEMO` list in `tools/build_data.js`: each has its profile and a target score breakdown, and the script generates weekly sales that give exactly that breakdown. Add one there (copy an existing entry), add a sign-in account to the `DEMO_ACCOUNTS` list in the same file, run `node tools/build_data.js`, then follow `supabase/SETUP.md` step 3 to create the sign-in user in Supabase and re-run `seed.sql`. For a one-off demo it is simpler to use **Register my shop** in the app.

### 4.6 Reset the shared demo before a presentation
In Supabase → SQL Editor, run `supabase/seed.sql`. It deletes all applications, consents, registered shops' data and the audit log, and restores the six demo merchants. Sign-in accounts are kept. Self-registered sign-ins remain but have no shop; they can register again.

### 4.7 Turn self-registration on or off
Supabase → Authentication → Sign In / Providers → **Allow new users to sign up** (and keep **Confirm email** off for the demo). Off: nobody new can register; everything else keeps working.

---

## 5. Translations

All merchant-facing text lives in `js/i18n.js`, in four blocks: `T.en`, `T.hi`, `T.mr`, `T.bn`. Each line is `key: 'text'`.

- **Fix a translation:** find the key (search the English text in `T.en` to find its key), then change that key's text in the language block. Keep words in curly brackets such as `{amount}` exactly as they are: the app fills them in.
- **Add a new text:** add the same key to **all four** blocks, then use it in `js/app.js` as `t('yourKey')` or `t('yourKey', { amount: inr(500) })`.
- **Check:** `npm test` fails if any language is missing a key, has an extra key, or its `{…}` blanks differ from English. It also fails if English sentences are typed straight into `js/app.js`.
- Messages typed by lenders in the back office are not translated (they are shown as written with a translated note). The back office itself is English only.

The Hindi, Marathi and Bengali texts are drafts and must be checked by native speakers before real use, especially the consent notice and the Key Fact Statement.

---

## 6. Regenerating the data

```
node tools/build_data.js
```
Reads `data/merchants.csv`, `data/weekly_sales.csv` and `data/lenders.json`, runs the engine, and writes `js/data.js`, `supabase/seed.sql`, `supabase/demo_accounts.json`, `data/demo.json`, `data/seed.json`, `data/population.json` (fairness, eligibility, AUC) and `data/sheets/`. It uses a fixed seed, so the same inputs always give the same files.

To create a new set of 300 synthetic merchants (rarely needed): `python tools/generate_data.py`, then run `build_data.js`. This changes every merchant's figures, so the expected values in the tests must be updated.

---

## 7. Database (Supabase)

- **First-time setup:** follow `supabase/SETUP.md`.
- **After changing `schema.sql`:** run `schema.sql`, then `seed.sql`, in the SQL Editor. `schema.sql` rebuilds the app's tables, so the demo data must be re-seeded.
- **Keys:** `js/config.js` may only hold the project URL and the **publishable** key. Never put the secret / service-role key or the database password in any file; `tests/secrets.test.js` fails if one appears.
- **Free projects pause** after about a week unused. Open the Supabase dashboard a day before presenting and click **Restore** if needed.
- **Who can do what** is defined in `schema.sql` (Row Level Security policies, the checks on new applications, `guard_application_update`, `register_merchant`, `review_merchant`). Any change there must be followed by the database tests (section 8).

---

## 8. Tests

| Command | What it checks | Needs |
|---|---|---|
| `npm test` | Engine figures for the six merchants, lower offers, data store, metrics, no secrets in files, translations complete (35 tests) | Node |
| `node tests/live_check.js` (or `npm run live`) | The live Supabase project: each merchant's privacy, scores and offers; lenders and Meera; one full loan. Adds one test application: re-run `seed.sql` afterwards | Node, internet |
| `python tests/e2e_workflow.py` | Browser walk-through, offline mode | Python, Playwright |
| `python tests/e2e_supabase.py` | Browser walk-through with a stand-in database | Python, Playwright |
| `python tests/e2e_signup.py` | Registration, Paytm verification, thin-file registration, applying | Python, Playwright |
| `python tests/e2e_languages.py` | Every screen in Hindi, Marathi and Bengali, listing English words left on screen (names and places are expected) | Python, Playwright |
| `sh tests/run_supabase_tests.sh` | Database security rules on a local PostgreSQL (see the file's header) | PostgreSQL |

Run `npm test` after every change. Run the browser tests after changing screens, and the database tests after changing `schema.sql`.

---

## 9. Publishing changes (GitHub)

1. On GitHub, open the folder that holds the file (for example `js`), click **Add file → Upload files**, drag in the changed file and **Commit changes**. A file with the same name in the same folder is replaced.
2. Watch **Actions** for the green tick (about a minute).
3. Open the site in an Incognito / private tab: browsers may keep the old version for up to 10 minutes.

Tips: upload into the right folder (a file at the top level is not used by the site); if your computer saved a download as `app (1).js`, rename it before uploading. The `main` branch is protected: collaborators' changes arrive as pull requests that you approve.

---

## 10. Troubleshooting

| You see | Likely cause | Fix |
|---|---|---|
| Page shows only a "Show in phone frame" button | `css` / `js` folders missing on GitHub | Upload the folders (section 9) |
| Banner says "offline demo" on the live site | `js/config.js` empty or the Supabase library missing | Check `js/config.js` and that `js/vendor/supabase-2.119.2.js` is on GitHub |
| "Invalid login credentials" | Wrong password, or the user was not created in Supabase | Password is `Demo@2026`; check Authentication → Users |
| A demo merchant is asked to "Register your shop", or a lender sees nothing | `schema.sql` was run but `seed.sql` was not | Run `seed.sql` |
| "Could not save to the shared database …" | A database rule refused the action, or the project is paused | Read the message; restore the project if paused |
| Registration: "email confirmation is switched on" | Confirm email is on in Supabase | Turn it off (section 4.7) |
| Registration: "Signups not allowed" | Sign-ups are off | Turn them on (section 4.7) |
| A change does not appear | Browser cache, or the upload went to the wrong folder | Incognito tab; check the file's folder and the Actions tick |
| `node` is not recognised | Node.js not installed | Install the LTS from nodejs.org and reopen the terminal |
| Tests fail after a rule or lender change | Expected figures in the tests are old | Update them deliberately (section 4) |

---

## 11. Known limitations

Listed in `SECURITY.md` and the README: synthetic data and illustrative rules; KYC, Account Aggregator, credit bureau, documents and disbursal are simulated; the score is calculated in the browser (the database re-checks terms and repayment but trusts the assessment snapshot); shared demo password; self-declared sales for self-registered shops; translations awaiting native review; read-aloud deferred.
