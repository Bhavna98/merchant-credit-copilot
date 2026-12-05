-- =====================================================================
-- Merchant Credit Copilot: Supabase database (academic prototype, synthetic data)
-- Run this FIRST in Supabase: Dashboard -> SQL Editor -> New query -> paste -> Run.
-- Then run seed.sql. Safe to re-run: it drops and recreates the app's own tables.
--
-- Who can see what (Row Level Security):
--   merchant : own profile, own sales, own consents, own applications, merchant-visible history
--   lender   : only applications sent to that lender (with the assessment snapshot), and their history
--   admin    : read-only view of everything for monitoring; cannot change any lender decision.
--              The admin (Paytm) verifies or rejects shops that registered themselves.
-- New merchants can register themselves (register_merchant). Their shop is "pending" until Paytm
-- verifies it, and the database refuses applications from shops that are not verified.
-- Women-led status lives in its own table (merchant_declarations) that lenders cannot read,
-- and the credit engine never uses it.
-- =====================================================================

drop table if exists public.application_events, public.applications, public.consents,
  public.weekly_sales, public.merchant_declarations, public.merchants, public.lenders,
  public.audit_log, public.profiles, public.demo_accounts cascade;
drop function if exists public.my_role(), public.my_merchant(), public.my_lender(),
  public.link_demo_account(), public.guard_application_update(), public.lender_can_see_merchant(text),
  public.my_actor(), public.stamp_actor(), public.stamp_event_author(), public.repayment(integer, numeric, integer, text),
  public.check_new_application(), public.register_merchant(jsonb), public.review_merchant(text, text, text) cascade;

-- ---------- People ----------
-- Demo accounts: which sign-in email is which person. When you add a user with one of these
-- emails in Authentication -> Users, a trigger links it automatically.
create table public.demo_accounts (
  email text primary key,
  role text not null check (role in ('merchant', 'lender', 'admin')),
  merchant_id text, lender_id text, display_name text not null
);

create table public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  role text not null check (role in ('merchant', 'lender', 'admin')),
  merchant_id text, lender_id text, display_name text not null
);

-- ---------- Reference data ----------
create table public.lenders (
  id text primary key, name text not null, kind text not null, min_band text not null,
  min_amount integer not null, max_amount integer not null, rate_pct numeric not null,
  fee_pct numeric not null, months integer not null, modes text[] not null, grievance text not null
);

create table public.merchants (
  id text primary key, owner text not null, shop text not null, segment text not null
    check (segment in ('kirana', 'pharmacy', 'wholesale')),
  area text, paytm_since text, years integer, need integer, purpose text, language text,
  existing_loan jsonb, registration text, bureau text,
  -- Shops that registered themselves start as 'pending' until Paytm verifies them. Demo shops are 'verified'.
  status text not null default 'verified' check (status in ('pending', 'verified', 'rejected')),
  self_registered boolean not null default false,       -- sales were typed in by the merchant (self-declared)
  created_at timestamptz not null default now(), reviewed_at timestamptz, reviewed_by text, review_note text
);

-- Optional, self-declared. Kept apart from everything the credit engine reads.
create table public.merchant_declarations (
  merchant_id text primary key references public.merchants (id) on delete cascade,
  women_led boolean
);

-- Weekly sales ("transactions"): Paytm weeks, plus bank weeks for thin files (Account Aggregator, simulated).
create table public.weekly_sales (
  merchant_id text not null references public.merchants (id) on delete cascade,
  week_start date not null, source text not null check (source in ('paytm', 'bank')),
  sales integer not null, zero_days integer not null default 0, payers integer,
  primary key (merchant_id, week_start, source)
);

-- ---------- Activity ----------
create table public.consents (
  id text primary key, merchant_id text not null references public.merchants (id),
  data text not null, purpose text not null, language text,
  given_at timestamptz not null default now(), valid_until date, withdrawn_at timestamptz
);

-- One row per application. "snapshot" keeps the assessment and the offer as they were when the
-- merchant applied (score, factors, repayment room), so later decisions can be reviewed.
create table public.applications (
  id text primary key, merchant_id text not null references public.merchants (id),
  lender_id text not null references public.lenders (id), lender text not null,
  amount integer not null check (amount > 0), requested integer, lowered boolean default false,
  mode text not null check (mode in ('daily', 'weekly')), each_amount integer not null,
  repayment text not null, apr numeric not null, total_cost integer,
  consent_id text references public.consents (id),
  status text not null default 'Submitted' check (status in ('Submitted', 'Documents requested', 'Documents sent',
    'Approved', 'Approved (lower amount)', 'Rejected', 'Cancelled in cooling-off', 'Withdrawn by merchant')),
  at timestamptz not null default now(),
  decided_at timestamptz, decided_by text, approved_amount integer, approved_each integer,
  reject_reason text, docs_requested text[],
  snapshot jsonb not null
);

-- Decision history for each application (documents requested, approvals, remarks...).
create table public.application_events (
  id bigint generated always as identity primary key,
  application_id text not null references public.applications (id) on delete cascade,
  at timestamptz not null default now(), title text not null, text text,
  by_user text, by_name text, to_merchant boolean not null default false
);

create table public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(), actor text not null, event text not null, detail text
);

create index on public.applications (lender_id);
create index on public.applications (merchant_id);
create index on public.application_events (application_id);

-- ---------- Helpers: who is signed in ----------
create function public.my_role() returns text language sql stable security definer set search_path = public as
  $$ select role from public.profiles where user_id = auth.uid() $$;
create function public.my_merchant() returns text language sql stable security definer set search_path = public as
  $$ select merchant_id from public.profiles where user_id = auth.uid() $$;
create function public.my_lender() returns text language sql stable security definer set search_path = public as
  $$ select lender_id from public.profiles where user_id = auth.uid() $$;
create function public.lender_can_see_merchant(m text) returns boolean language sql stable security definer set search_path = public as
  $$ select exists (select 1 from public.applications a where a.merchant_id = m and a.lender_id = public.my_lender()) $$;

-- Link a new sign-in user to its demo account by email.
create function public.link_demo_account() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (user_id, email, role, merchant_id, lender_id, display_name)
  select new.id, d.email, d.role, d.merchant_id, d.lender_id, d.display_name
  from public.demo_accounts d where lower(d.email) = lower(new.email)
  on conflict (user_id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created_link on auth.users;
create trigger on_auth_user_created_link after insert on auth.users
  for each row execute function public.link_demo_account();

-- ---------- Who wrote it: filled in by the database, never trusted from the browser ----------
-- Short name used in the audit log: the merchant id, or the first part of the email (rahul, meera...).
create function public.my_actor() returns text language sql stable security definer set search_path = public as
  $$ select coalesce(merchant_id, split_part(split_part(email, '@', 1), '.', 1)) from public.profiles where user_id = auth.uid() $$;

create function public.stamp_actor() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null then          -- a signed-in website user (seed rows keep their values)
    new.actor := public.my_actor();
    new.at := now();
  end if;
  return new;
end $$;
create trigger stamp_actor before insert on public.audit_log for each row execute function public.stamp_actor();

create function public.stamp_event_author() returns trigger language plpgsql security definer set search_path = public as $$
declare p public.profiles;
begin
  if auth.uid() is null then return new; end if;
  select * into p from public.profiles where user_id = auth.uid();
  new.by_user := public.my_actor();
  new.by_name := p.display_name || case when p.role = 'lender' then ', ' || (select name from public.lenders where id = p.lender_id)
                                        when p.role = 'admin' then ', Paytm' else '' end;
  new.at := now();
  if p.role = 'merchant' then new.to_merchant := true; end if;   -- a merchant's own entries are always visible to them
  return new;
end $$;
create trigger stamp_event_author before insert on public.application_events for each row execute function public.stamp_event_author();

-- ---------- Repayment on a lender's own terms (same formula as js/engine.js) ----------
create function public.repayment(amount integer, rate_pct numeric, months integer, mode text) returns numeric
language sql immutable as $$
  select amount * i / (1 - power(1 + i, -n))
  from (select (rate_pct / 100.0 / ppy) as i, round(ppy * months / 12.0 - 0.000000001) as n
        from (select case when mode = 'weekly' then 52 else 365 end as ppy) x) y
$$;

-- ---------- Checks on a new application ----------
-- The credit engine runs in the browser, so the database re-checks what it can: the lender's
-- band, minimum, maximum and repayment rhythm, the repayment worked out again with the lender's
-- own terms, and that it fits the repayment room recorded in the assessment snapshot.
create function public.check_new_application() returns trigger language plpgsql security definer set search_path = public as $$
declare l public.lenders; expected numeric; room numeric; band_ok boolean;
begin
  if auth.uid() is null then return new; end if;   -- seed rows are checked by the engine tests instead
  select * into l from public.lenders where id = new.lender_id;
  if l.id is null then raise exception 'Unknown lender.'; end if;
  new.lender := l.name;
  if coalesce((select status from public.merchants where id = new.merchant_id), 'pending') <> 'verified' then
    raise exception 'This shop is awaiting Paytm verification, so it cannot apply yet.';
  end if;
  -- lenders are told when the sales were typed in by the merchant rather than taken from Paytm
  new.snapshot := jsonb_set(new.snapshot, '{selfDeclared}',
    to_jsonb(coalesce((select self_registered from public.merchants where id = new.merchant_id), false)));
  if new.amount < l.min_amount or new.amount > l.max_amount then
    raise exception 'Amount is outside % limits.', l.name;
  end if;
  if not (new.mode = any(l.modes)) then raise exception '% does not offer % repayment.', l.name, new.mode; end if;
  band_ok := position(coalesce(new.snapshot->>'band', 'D') in 'ABCD') <= position(l.min_band in 'ABCD');
  if not band_ok then raise exception '% lends to band % and above.', l.name, l.min_band; end if;
  if new.requested is not null and new.amount > new.requested then raise exception 'Amount is above the amount asked for.'; end if;
  expected := public.repayment(new.amount, l.rate_pct, l.months, new.mode);
  if abs(new.each_amount - expected) > 1 then
    raise exception 'Repayment does not match % terms (expected about %).', l.name, round(expected);
  end if;
  room := case when new.mode = 'weekly' then (new.snapshot->'room'->>'weekly')::numeric else (new.snapshot->'room'->>'daily')::numeric end;
  if room is null or expected > room + 1 then
    raise exception 'Repayment of % is over the merchant''s room of %.', round(expected), room;
  end if;
  new.at := now(); new.status := 'Submitted';
  return new;
end $$;
create trigger check_new_application before insert on public.applications for each row execute function public.check_new_application();

-- ---------- Rules for changing an application ----------
-- Merchants may only: send documents, withdraw an open application, cancel an approved one.
-- Lenders may only: request documents, approve (same or lower amount), reject with a reason.
-- Nobody may change the amount applied for, the merchant, the lender or the snapshot.
-- Admins have no update rights at all (no policy), so they cannot override a lender.
create function public.guard_application_update() returns trigger language plpgsql set search_path = public as $$
declare r text := public.my_role();
  open_states text[] := array['Submitted', 'Documents requested', 'Documents sent'];
begin
  if new.id <> old.id or new.merchant_id <> old.merchant_id or new.lender_id <> old.lender_id
     or new.amount <> old.amount or new.each_amount <> old.each_amount or new.apr <> old.apr
     or new.snapshot <> old.snapshot or new.at <> old.at or new.consent_id is distinct from old.consent_id then
    raise exception 'These fields cannot be changed after applying.';
  end if;
  if new.status = old.status then return new; end if;
  if r = 'merchant' then
    if not ((old.status = 'Documents requested' and new.status = 'Documents sent')
         or (old.status = any(open_states) and new.status = 'Withdrawn by merchant')
         or (old.status in ('Approved', 'Approved (lower amount)') and new.status = 'Cancelled in cooling-off')) then
      raise exception 'A merchant cannot move an application from % to %.', old.status, new.status;
    end if;
  elsif r = 'lender' then
    if not (old.status = any(open_states) and new.status in ('Documents requested', 'Approved', 'Approved (lower amount)', 'Rejected')) then
      raise exception 'A lender cannot move an application from % to %.', old.status, new.status;
    end if;
    if new.status = 'Rejected' and coalesce(trim(new.reject_reason), '') = '' then
      raise exception 'A rejection needs a reason.';
    end if;
    if new.status in ('Approved', 'Approved (lower amount)') then
      if new.approved_amount is null or new.approved_amount <= 0 or new.approved_amount > old.amount then
        raise exception 'Approved amount must be above zero and not above the amount applied for.';
      end if;
      if new.status = 'Approved' and new.approved_amount <> old.amount then
        raise exception 'Use "Approved (lower amount)" for a lower amount.';
      end if;
      -- the repayment shown to the merchant is worked out here, on the lender's own terms
      new.approved_each := round(public.repayment(new.approved_amount, (select rate_pct from public.lenders where id = old.lender_id),
                                                  (select months from public.lenders where id = old.lender_id), old.mode));
      new.decided_by := (select display_name from public.profiles where user_id = auth.uid());
      new.decided_at := coalesce(new.decided_at, now());
    end if;
    if new.status = 'Rejected' then new.decided_at := coalesce(new.decided_at, now()); new.decided_by := (select display_name from public.profiles where user_id = auth.uid()); end if;
    if new.status = 'Documents requested' then new.decided_by := (select display_name from public.profiles where user_id = auth.uid()); end if;
  end if;
  return new;
end $$;
create trigger guard_application_update before update on public.applications
  for each row execute function public.guard_application_update();

-- ---------- New merchants register themselves; Paytm verifies them ----------
-- Called by a signed-in user with no profile yet. Creates the shop (status 'pending'), its weekly sales
-- and the user's merchant profile, in one step. Everything is checked here, not in the browser.
create function public.register_merchant(p jsonb) returns text language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); mid text; w jsonb; n int; nb int; e text;
begin
  if uid is null then raise exception 'Sign in first.'; end if;
  if exists (select 1 from public.profiles where user_id = uid) then raise exception 'This account already has a profile.'; end if;
  if coalesce(trim(p->>'owner'), '') = '' or coalesce(trim(p->>'shop'), '') = '' then raise exception 'Enter your name and your shop name.'; end if;
  if length(p->>'owner') > 80 or length(p->>'shop') > 80 or length(coalesce(p->>'area', '')) > 80 or length(coalesce(p->>'purpose', '')) > 120 then
    raise exception 'A name or text is too long.';
  end if;
  if coalesce(p->>'segment', '') not in ('kirana', 'pharmacy', 'wholesale') then raise exception 'Choose a type of shop.'; end if;
  -- Paytm sales, plus (for shops with under 6 months on Paytm) bank deposits for the months before.
  n := jsonb_array_length(coalesce(p->'weeks', '[]'::jsonb));
  nb := jsonb_array_length(coalesce(p->'bank_weeks', '[]'::jsonb));
  if n < 1 or n > 104 or nb > 104 or n + nb < 26 then
    raise exception 'Enter at least 6 months in total (Paytm sales plus bank deposits).';
  end if;
  if n >= 26 and nb > 0 then raise exception 'Bank deposits are only for shops with under 6 months on Paytm.'; end if;
  if (select count(*) from public.merchants where self_registered and status = 'pending') >= 50 then
    raise exception 'Too many shops are waiting for verification. Try again later.';
  end if;
  select email into e from auth.users where id = uid;
  mid := 'shop-' || substr(md5(random()::text || clock_timestamp()::text), 1, 6);
  insert into public.merchants (id, owner, shop, segment, area, paytm_since, years, need, purpose, language,
                                existing_loan, registration, bureau, status, self_registered)
  values (mid, trim(p->>'owner'), trim(p->>'shop'), p->>'segment', nullif(trim(p->>'area'), ''), to_char(now(), 'FMMonth YYYY'),
          least(greatest(coalesce((p->>'years')::int, 0), 0), 80), least(greatest(coalesce((p->>'need')::int, 50000), 1000), 1000000),
          nullif(trim(p->>'purpose'), ''), p->>'language',
          case when coalesce((p->>'existing_monthly')::int, 0) > 0
               then jsonb_build_object('what', 'Declared loan', 'amount', 0, 'monthly', least((p->>'existing_monthly')::int, 1000000)) end,
          'Not yet', 'Not checked yet', 'pending', true);
  for w in select * from jsonb_array_elements(p->'weeks') loop
    insert into public.weekly_sales (merchant_id, week_start, source, sales, zero_days, payers)
    values (mid, (w->>'week')::date, 'paytm', least(greatest((w->>'sales')::numeric, 0), 10000000)::int,
            least(greatest(coalesce((w->>'zeroDays')::int, 0), 0), 7), nullif(w->>'payers', '')::int)
    on conflict do nothing;
  end loop;
  for w in select * from jsonb_array_elements(coalesce(p->'bank_weeks', '[]'::jsonb)) loop
    insert into public.weekly_sales (merchant_id, week_start, source, sales, zero_days, payers)
    values (mid, (w->>'week')::date, 'bank', least(greatest((w->>'sales')::numeric, 0), 10000000)::int,
            least(greatest(coalesce((w->>'zeroDays')::int, 0), 0), 7), null)
    on conflict do nothing;
  end loop;
  insert into public.profiles (user_id, email, role, merchant_id, display_name) values (uid, e, 'merchant', mid, trim(p->>'owner'));
  insert into public.audit_log (actor, event, detail) values (mid, 'New shop registered', trim(p->>'shop') || ', ' || n || ' weeks of self-declared sales' || case when nb > 0 then ' and ' || nb || ' weeks of bank deposits' else '' end);
  return mid;
end $$;

-- Paytm (admin) verifies or rejects a self-registered shop. Rejection needs a reason.
create function public.review_merchant(p_id text, p_decision text, p_note text) returns void language plpgsql security definer set search_path = public as $$
declare m public.merchants;
begin
  if public.my_role() is distinct from 'admin' then raise exception 'Only Paytm can verify shops.'; end if;
  select * into m from public.merchants where id = p_id;
  if m.id is null or not m.self_registered then raise exception 'Unknown self-registered shop.'; end if;
  if m.status <> 'pending' then raise exception 'This shop has already been reviewed.'; end if;
  if p_decision not in ('verified', 'rejected') then raise exception 'Choose verify or reject.'; end if;
  if p_decision = 'rejected' and coalesce(trim(p_note), '') = '' then raise exception 'A rejection needs a reason.'; end if;
  update public.merchants set status = p_decision, reviewed_at = now(), review_note = nullif(trim(p_note), ''),
    reviewed_by = (select display_name from public.profiles where user_id = auth.uid()) where id = p_id;
  insert into public.audit_log (actor, event, detail)
  values (public.my_actor(), case when p_decision = 'verified' then 'Shop verified' else 'Shop rejected' end,
          m.shop || ' (' || p_id || ')' || coalesce(': ' || nullif(trim(p_note), ''), ''));
end $$;
revoke all on function public.register_merchant(jsonb), public.review_merchant(text, text, text) from public, anon;
grant execute on function public.register_merchant(jsonb), public.review_merchant(text, text, text) to authenticated;

-- ---------- Row Level Security ----------
alter table public.demo_accounts enable row level security;          -- no policies: not readable from the website
alter table public.profiles enable row level security;
alter table public.lenders enable row level security;
alter table public.merchants enable row level security;
alter table public.merchant_declarations enable row level security;
alter table public.weekly_sales enable row level security;
alter table public.consents enable row level security;
alter table public.applications enable row level security;
alter table public.application_events enable row level security;
alter table public.audit_log enable row level security;

create policy "own profile; admin sees all" on public.profiles for select to authenticated
  using (user_id = auth.uid() or public.my_role() = 'admin');

create policy "lenders are public to signed-in users" on public.lenders for select to authenticated using (true);

create policy "merchant: own; lender: its applicants; admin: all" on public.merchants for select to authenticated
  using (id = public.my_merchant() or public.my_role() = 'admin'
         or (public.my_role() = 'lender' and public.lender_can_see_merchant(id)));

create policy "merchant: own; admin: all (never lenders)" on public.merchant_declarations for select to authenticated
  using (merchant_id = public.my_merchant() or public.my_role() = 'admin');

create policy "merchant: own sales; admin: all" on public.weekly_sales for select to authenticated
  using (merchant_id = public.my_merchant() or public.my_role() = 'admin');

create policy "consents: read" on public.consents for select to authenticated
  using (merchant_id = public.my_merchant() or public.my_role() = 'admin'
         or exists (select 1 from public.applications a where a.consent_id = consents.id and a.lender_id = public.my_lender()));
create policy "consents: merchant gives own" on public.consents for insert to authenticated
  with check (merchant_id = public.my_merchant() and withdrawn_at is null);
create policy "consents: merchant withdraws own" on public.consents for update to authenticated
  using (merchant_id = public.my_merchant()) with check (merchant_id = public.my_merchant());

create policy "applications: read" on public.applications for select to authenticated
  using (merchant_id = public.my_merchant() or lender_id = public.my_lender() or public.my_role() = 'admin');
create policy "applications: merchant applies" on public.applications for insert to authenticated
  with check (merchant_id = public.my_merchant() and status = 'Submitted' and decided_at is null and approved_amount is null
              and exists (select 1 from public.consents c where c.id = consent_id and c.merchant_id = public.my_merchant() and c.withdrawn_at is null));
create policy "applications: merchant updates own" on public.applications for update to authenticated
  using (merchant_id = public.my_merchant()) with check (merchant_id = public.my_merchant());
create policy "applications: lender decides own" on public.applications for update to authenticated
  using (lender_id = public.my_lender()) with check (lender_id = public.my_lender());

create policy "events: read" on public.application_events for select to authenticated
  using (public.my_role() = 'admin'
         or exists (select 1 from public.applications a where a.id = application_id and a.lender_id = public.my_lender())
         or (to_merchant and exists (select 1 from public.applications a where a.id = application_id and a.merchant_id = public.my_merchant())));
create policy "events: merchant or lender writes" on public.application_events for insert to authenticated
  with check (exists (select 1 from public.applications a where a.id = application_id and a.lender_id = public.my_lender())
              or (to_merchant and exists (select 1 from public.applications a where a.id = application_id and a.merchant_id = public.my_merchant())));

create policy "audit: admin reads" on public.audit_log for select to authenticated using (public.my_role() = 'admin');
create policy "audit: anyone signed in adds own entries" on public.audit_log for insert to authenticated with check (public.my_role() is not null);

-- Supabase gives anon and authenticated every right on new tables by default. Take those away,
-- then give back only what the website needs (the policies above then decide which rows).
revoke all on public.demo_accounts, public.profiles, public.lenders, public.merchants, public.merchant_declarations,
  public.weekly_sales, public.consents, public.applications, public.application_events, public.audit_log from anon, authenticated;
-- Table rights for the signed-in role (the policies above then decide which rows).
grant select on public.profiles, public.lenders, public.merchants, public.merchant_declarations, public.weekly_sales,
  public.consents, public.applications, public.application_events, public.audit_log to authenticated;
grant insert on public.consents, public.applications, public.application_events, public.audit_log to authenticated;
grant update (withdrawn_at) on public.consents to authenticated;
grant update (status, decided_at, decided_by, approved_amount, approved_each, reject_reason, docs_requested) on public.applications to authenticated;
revoke all on public.demo_accounts from anon, authenticated;
-- Needed when "Grant API access to new tables automatically" is off (recommended):
-- lets signed-in users add history and audit rows, whose ids come from sequences.
grant usage on schema public to authenticated;
grant usage on all sequences in schema public to authenticated;
