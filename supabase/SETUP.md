# Connecting the prototype to Supabase (about 20 minutes)

This makes the data shared between devices: a merchant applying on a phone appears in the lender's queue on a laptop, and each person signs in with their own demo account.

Everything here is **synthetic demo data**. The website still works without Supabase (offline mode, data stays in one browser).

> **Never share or paste your database password or the `service_role` / secret key** — not in the website, not in chat, not in GitHub. The only things the website needs are the **Project URL** and the **anon / publishable key**, which are designed to be public.

Supabase sometimes renames menu items. If a name below does not match exactly, look for the closest one.

---

## 1. Create the project

1. Open <https://supabase.com/dashboard> (you are already signed in with GitHub).
2. Click **New project**.
3. Fill in:
   - **Name:** `merchant-credit-copilot`
   - **Database password:** click *Generate a password* and save it in your password manager. You will not need it for the demo.
   - **Region:** **Mumbai** (South Asia, `ap-south-1`).
   - Under **Data access** (Security options):
     - **Enable Data API**: ticked (required: the website talks to the database through it).
     - **Grant API access to new tables automatically**: leave **unticked**. `schema.sql` grants exactly the access the website needs.
     - **Enable RLS on new tables automatically**: tick it (extra safety; `schema.sql` turns RLS on anyway).
4. Click **Create new project** and wait 1–2 minutes until the dashboard is ready.

## 2. Create the tables and security rules

1. In the left menu, open **SQL Editor**, then **New query**.
2. Open `supabase/schema.sql` from the project folder in a text editor, copy **all** of it, paste it into the query box and click **Run**.
   - Expected: *Success. No rows returned.* (Some "does not exist, skipping" notices are normal.)
3. Click **New query** again, paste **all** of `supabase/seed.sql` and click **Run**.
   - Expected: *Success*. This loads the six merchants, five lenders, 52 weeks of sales each and six demo applications. The demo applications are dated a day or two before the moment you run it.

## 3. Create the 12 demo sign-in accounts

1. Left menu: **Authentication → Users → Add user → Create new user**.
2. For each email below: enter the email, password **`Demo@2026`**, and tick **Auto Confirm User**. Then **Create user**.

| Email | Who |
|---|---|
| sunita@example.com | Sunita Patil (merchant) |
| imran@example.com | Imran Shaikh (merchant) |
| mousumi@example.com | Mousumi Das (merchant) |
| dinesh@example.com | Dinesh Jain (merchant) |
| prakash@example.com | Prakash Shetty (merchant) |
| kavita@example.com | Kavita Desai (merchant) |
| rahul.arvesh@example.com | Rahul Mehta, Arvesh Finance (lender) |
| anjali.tarani@example.com | Anjali Rao, Tarani Bank (lender) |
| suresh.navyug@example.com | Suresh Pillai, Navyug SFB (lender) |
| farah.tejora@example.com | Farah Khan, Tejora Finance (lender) |
| vikram.mitavya@example.com | Vikram Joshi, Mitavya Finance (lender) |
| meera.paytm@example.com | Meera Iyer, Paytm (admin, read-only) |

Each new user is linked to its role automatically by email.

3. Check it worked: **SQL Editor → New query**, run:

   ```sql
   select email, role, coalesce(merchant_id, lender_id) as who from public.profiles order by role, email;
   ```

   You should see **12 rows**. If some are missing, check the spelling of those emails, then run `supabase/seed.sql` again (it re-links existing users).

## 4. Connect the website

1. Left menu: **Project Settings → API** (or the **Connect** button at the top).
2. Copy:
   - **Project URL**, like `https://abcdefghijkl.supabase.co`
   - the **anon / public** key, or the **publishable** key (`sb_publishable_…`)
3. Either send both to Claude in the chat, or paste them yourself into `js/config.js`:

   ```js
   window.MCC_CONFIG = {
     supabaseUrl: 'https://abcdefghijkl.supabase.co',
     supabaseAnonKey: 'eyJ... or sb_publishable_...'
   };
   ```

4. Open `index.html`. After choosing a language you should see *"Demo accounts stored in Supabase"* and a password box. Sign in as Imran with `Demo@2026`.

## 5. Let new merchants register (self sign-up)

New shops can register from the merchant app ("Register my shop"). Paytm (Meera) then verifies them in the back office before they can apply. For this to work:

1. In Supabase, open **Authentication → Sign In / Providers** (in some versions **Authentication → Settings**).
2. Turn **on** "Allow new users to sign up".
3. Under **Email**, turn **off** "Confirm email". (The demo uses made-up emails, so confirmation mails could never arrive.)
4. Save.

A person who signs up gets **no access** until they register a shop, and a registered shop can only see its own data. It cannot apply to any lender until Paytm verifies it. To stop new sign-ups at any time (for example after the presentation), turn "Allow new users to sign up" off again.

## After an update to schema.sql

When a new version of `schema.sql` arrives, run **`schema.sql` and then `seed.sql`** again in the SQL Editor (same as step 2). The 12 sign-in accounts are kept and re-linked automatically; the demo data starts fresh.

## Before a presentation

- **Free Supabase projects pause after about a week without use.** A day before presenting, open the dashboard; if the project says *Paused*, click **Restore**.
- **To start the demo data fresh**, run `supabase/seed.sql` again. It keeps the 12 sign-in accounts.
- If the internet fails in class, empty the two values in `js/config.js` and reload: the offline demo runs from the browser.

## What the security rules do

| Person | Can see | Can change |
|---|---|---|
| Merchant | Own profile, sales, consents, applications, and messages meant for them | Give/withdraw own consent, apply, send documents, withdraw or cancel own application |
| Lender | Only applications sent to that lender, with the assessment snapshot | Request documents, approve (same or lower amount), reject with a reason, add remarks |
| Paytm admin | Everything, read-only, including the audit log and women-led totals | Verify or reject self-registered shops (with a reason). Nothing about applications: cannot override a lender |
| New merchant (self sign-up) | Own shop, sales, consents and applications only | Register one shop; apply only after Paytm verifies it |
| Not signed in | Nothing | Nothing |

Lenders cannot read raw sales or the women-led field. These rules are tested in `tests/supabase_rls_test.sql`.
