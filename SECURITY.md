# Security notes: Merchant Credit Copilot (academic prototype)

Synthetic data only. Not connected to Paytm, banks, Account Aggregators, credit bureaus or real lenders.

## Roles and access

| Role | Signs in as | Can read | Can change |
|---|---|---|---|
| Merchant | sunita@…, imran@… (6 accounts) | Own profile, sales, consents, applications; history entries meant for them | Give or withdraw own consent; apply; send documents; withdraw or cancel own application |
| Lender | rahul.arvesh@… and one per lender (5) | Only applications sent to that lender, with the assessment snapshot and history | Request documents; approve the same or a lower amount; reject with a reason; add remarks |
| Paytm admin | meera.paytm@… | Everything, read-only: monitoring, consent log, audit trail, women-led totals | Verify or reject self-registered shops (a rejection needs a reason). Nothing about applications: Paytm cannot override a lender |
| New merchant | Any email, via "Register my shop" | Own shop, sales, consents and applications only | Register one shop (starts *pending*); apply only once Paytm has verified it |
| Not signed in | – | Nothing | Nothing |

Enforced by the database (Row Level Security and triggers in `supabase/schema.sql`), not only by the website. Tested in `tests/supabase_rls_test.sql`.

## What the database itself guarantees

- Each person sees only their rows (see table above). Lenders cannot read raw sales or women-led status.
- **Who did it is recorded by the database**, from the signed-in account: the audit log's actor, the author of each history entry, and who made each decision. A tampered browser cannot write in someone else's name.
- **New applications are re-checked**: a real lender, the merchant's band allowed by that lender, within its minimum and maximum, its repayment rhythm, the repayment recomputed from the lender's own terms (same formula as the engine), and that it fits the repayment room in the assessment. A valid, unwithdrawn consent is required.
- **Decisions follow the rules**: only from open statuses; rejections need a reason; approvals cannot exceed the amount applied for; the approved repayment is computed by the database; closed applications cannot be reopened; the amount, lender, merchant and assessment cannot be edited after applying.
- **Self-registered shops start as pending.** The database refuses any application from a shop Paytm has not verified, so junk sign-ups never reach a lender's queue. Registration is checked by the database (`register_merchant`): one shop per sign-in, at least 26 weeks in total (Paytm sales, plus bank deposits only for shops with under 26 weeks on Paytm), values within limits, at most 50 shops waiting at once. Only the admin can verify or reject (`review_merchant`), and each decision is written to the audit log. Lenders see a warning on applications whose sales were self-declared.
- Women-led status is in a separate table, never used for scoring, and readable only by the merchant and the admin.

## Keys

- `js/config.js` holds the Supabase **project URL and publishable (anon) key**. These are designed to be public; access is controlled by the rules above.
- The **service_role / secret key and the database password must never be in this project**. `tests/secrets.test.js` fails if a secret key, a service_role key or a connection string with a password appears in any file.

## Known limitations (acceptable for a demo, not for real use)

1. **Shared demo password.** All 12 accounts use `Demo@2026`, written in the setup guide. Anyone with the guide and the site can sign in as any demo person and change demo data. Before any real use: unique passwords or single sign-on, and multi-factor sign-in for staff.
2. **The credit score is calculated in the browser.** The database re-checks the lender terms and the repayment, but it trusts the score and repayment room recorded in the assessment snapshot. Someone who edits the page's code could send an inflated room. A real system would run the engine on the server (for example a Supabase Edge Function reading `weekly_sales`) and store the assessment itself.
3. **"Try your own shop"** stays on the device and cannot be sent to lenders.
4. **Document upload is simulated**: no files are stored.
5. **Self-declared sales.** A self-registered shop types in its own sales; in the real product they would come from Paytm's settlement records. Verification (KYC) is simulated: Meera clicks Verify. While sign-ups are on, anyone with the link can create pending shops; they cannot reach lenders, and sign-ups can be switched off in Supabase at any time.
6. **Offline mode** (no Supabase settings) keeps data in one browser's storage. It is a demo backup, not a security boundary. The banner says which mode is active.
6. **Free Supabase projects pause** after a week without use; restore it from the dashboard before presenting.
