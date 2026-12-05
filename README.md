# Merchant Credit Copilot

**An academic prototype: small shops on Paytm for Business get fair, explained loan offers from regulated lenders, based on their sales history.**

Course project for *Fintech and the Platform Economy*, MBA (Trimester V), SBM-NMIMS · FT26 Group A04.
Prototype designed and built by **Bhavna98**.

> **Disclaimer:** This is an academic prototype built for coursework. It is **not affiliated with, endorsed by or connected to PayTM** or any lender. All shops, people, lenders and figures are **synthetic**. Nothing here is a credit decision or financial advice.

**Live demo:** https://bhavna98.github.io/merchant-credit-copilot/
**Lender and Paytm back office:** https://bhavna98.github.io/merchant-credit-copilot/backoffice.html

## The problem

Many kirana stores, pharmacies and wholesalers have years of trading but no credit history, so banks can't judge them. Their digital payment records can.

## What the prototype does

**Merchant app** (phone-first, in English, Hindi, Marathi and Bengali):
- Signs in with a Paytm for Business account. The shop details are pre-filled.
- Asks for clear consent before sharing any data, and the consent can be withdrawn later.
- Turns 12 months of sales into a cash-flow score (bands A to D) and explains what helped and what held it back.
- Keeps three checks separate: business stability, repayment capacity and credit history.
- Shows offers from every matching lender, sorted by full yearly cost (APR). Nothing is pre-selected.
- Keeps repayments affordable. Repayments already being paid are counted, and businesses with uneven sales get a weak-week check.
- Shows an illustrative Key Fact Statement and a 3-day cooling-off period.
- For shops with a short Paytm history, adds bank statements through an Account Aggregator (simulated).
- *Try your own shop*: enter your own figures and see how the same rules score them.
- *Register my shop*: a new merchant creates a sign-in and registers a shop. It stays **awaiting Paytm verification** until the Paytm admin verifies it (simulated KYC), and only then can it apply to lenders. A shop with under 6 months on Paytm adds bank deposits for the months before (Account Aggregator, simulated). Lenders are told that its sales were self-declared.

**Back office:**
- Lender staff see only their own applications. They can ask for documents, approve (also a lower amount) or reject with a reason.
- A Paytm admin sees monitoring, compliance and revenue pages, read-only, and verifies or rejects newly registered shops. Paytm can never change a lender's decision.

## Demo sign-in

| Who | Email | Password |
|---|---|---|
| Merchants | `sunita@example.com`, `imran@`, `mousumi@`, `dinesh@`, `prakash@`, `kavita@` (all `@example.com`) | `Demo@2026` |
| Lender staff | `rahul.arvesh@`, `anjali.tarani@`, `suresh.navyug@`, `farah.tejora@`, `vikram.mitavya@` | `Demo@2026` |
| Paytm admin | `meera.paytm@example.com` | `Demo@2026` |

These are fake demo accounts. The demo data is reset regularly.

## How it is built

- Plain HTML, CSS and JavaScript, hosted on GitHub Pages. Nothing to install.
- **Supabase** (PostgreSQL) stores the shared data. Row Level Security and database rules decide who can see and change what, so a merchant can't approve their own loan and a lender can't see another lender's applications.
- The credit engine (`js/engine.js`) is a transparent scorecard, not a black box.
- If no database is set up, the site runs as an offline demo in the browser.

| Folder | Contents |
|---|---|
| `index.html`, `backoffice.html` | The two apps |
| `js/` | Credit engine, screens, translations, data store |
| `supabase/` | Database tables, security rules, demo data, setup guide |
| `tests/` | Automatic tests (engine, security rules, browser walk-throughs, live database check) |
| `data/`, `tools/` | Synthetic data and the script that generates it |

To run the tests: `npm test`. To check the live database: `node tests/live_check.js`. See `supabase/SETUP.md` and `SECURITY.md` for more.

## Limits

- The scoring rules and affordability shares are illustrative pilot assumptions, calibrated on synthetic data.
- Credit bureau checks, real Account Aggregator links and disbursal are simulated.
- The Hindi, Marathi and Bengali texts are awaiting review by native speakers.

## Licence

© 2026 Bhavna98. All rights reserved. The code is public for viewing as part of an academic project; it may not be copied or reused without permission. See `LICENSE`.
