-- Security tests for supabase/schema.sql, run against a local Postgres that imitates Supabase auth
-- (see tests/run_supabase_tests.sh). Each block signs in as one person and checks what they can do.
-- Any failed check stops the run with an error message.
\set ON_ERROR_STOP 1

-- Create the 12 demo sign-in users (in Supabase you do this in Authentication -> Users).
insert into auth.users (email) select email from public.demo_accounts;
do $$ begin
  assert (select count(*) from public.profiles) = 12, 'all 12 users linked to demo accounts';
end $$;

create function pg_temp.sign_in(e text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', (select id::text from auth.users where email = e), false);
end $$;

-- ---------- Merchant: Kavita ----------
select pg_temp.sign_in('kavita@example.com');
set role authenticated;
do $$ begin
  assert (select count(*) from public.merchants) = 1, 'merchant sees only her own profile';
  assert (select count(*) from public.applications) = 1, 'merchant sees only her own applications';
  assert (select count(*) from public.weekly_sales where merchant_id <> 'kavita') = 0, 'no other merchant sales';
  assert (select count(*) from public.merchant_declarations) = 1, 'own declaration only';
  assert (select count(*) from public.audit_log) = 0, 'merchant cannot read the audit log';
  assert (select count(*) from public.lenders) = 5, 'lenders visible';
end $$;
-- applies with a consent
insert into public.consents (id, merchant_id, data, purpose, language) values ('CNS-T1', 'kavita', 'test', 'Loan assessment', 'English');
insert into public.applications (id, merchant_id, lender_id, lender, amount, requested, mode, each_amount, repayment, apr, consent_id, snapshot)
  values ('APP-T1', 'kavita', 'tejora', 'Tejora Finance', 50000, 50000, 'daily', 287, 'Rs 287 a day', 30.4, 'CNS-T1', '{"score":62,"band":"B","room":{"daily":321,"weekly":2244}}');
-- tampered applications are refused by the database
do $$
declare bad text[] := array[
  -- repayment not matching the lender's terms
  $q$insert into public.applications (id, merchant_id, lender_id, lender, amount, mode, each_amount, repayment, apr, consent_id, snapshot) values ('APP-X1','kavita','arvesh','Arvesh Finance',55000,'daily',100,'x',24.1,'CNS-T1','{"band":"B","room":{"daily":321,"weekly":2244}}')$q$,
  -- band too low for the lender (Tarani lends to band A only)
  $q$insert into public.applications (id, merchant_id, lender_id, lender, amount, mode, each_amount, repayment, apr, consent_id, snapshot) values ('APP-X2','kavita','tarani','Tarani Bank',40000,'daily',119,'x',18.1,'CNS-T1','{"band":"B","room":{"daily":321,"weekly":2244}}')$q$,
  -- above the lender's maximum (Tejora lends up to Rs 50,000)
  $q$insert into public.applications (id, merchant_id, lender_id, lender, amount, mode, each_amount, repayment, apr, consent_id, snapshot) values ('APP-X3','kavita','tejora','Tejora Finance',60000,'daily',344,'x',30.4,'CNS-T1','{"band":"B","room":{"daily":999,"weekly":9999}}')$q$,
  -- repayment over the room recorded in the assessment
  $q$insert into public.applications (id, merchant_id, lender_id, lender, amount, mode, each_amount, repayment, apr, consent_id, snapshot) values ('APP-X4','kavita','arvesh','Arvesh Finance',55000,'daily',216,'x',24.1,'CNS-T1','{"band":"B","room":{"daily":150,"weekly":1050}}')$q$,
  -- weekly repayment from a lender that only offers daily
  $q$insert into public.applications (id, merchant_id, lender_id, lender, amount, mode, each_amount, repayment, apr, consent_id, snapshot) values ('APP-X5','kavita','tejora','Tejora Finance',50000,'weekly',2000,'x',30.4,'CNS-T1','{"band":"B","room":{"daily":999,"weekly":9999}}')$q$
]; q text;
begin
  foreach q in array bad loop
    begin
      execute q;
      raise exception 'FAIL: tampered application accepted: %', left(q, 160);
    exception when raise_exception then
      if sqlerrm like 'FAIL%' then raise; end if;
    end;
  end loop;
end $$;
-- the audit log and history record the real signed-in person, whatever the browser sends
insert into public.audit_log (actor, event, detail) values ('rahul', 'Pretending to be Rahul', 'x');
insert into public.application_events (application_id, title, by_user, by_name, to_merchant) values ('APP-T1', 'Documents sent', 'rahul', 'Rahul Mehta, Arvesh Finance', false);
-- cannot apply as someone else
do $$ begin
  begin
    insert into public.applications (id, merchant_id, lender_id, lender, amount, mode, each_amount, repayment, apr, consent_id, snapshot)
      values ('APP-BAD', 'sunita', 'tarani', 'Tarani Bank', 40000, 'daily', 119, 'x', 18.1, 'CNS-T1', '{}');
    raise exception 'FAIL: merchant applied for another merchant';
  exception
    when insufficient_privilege then null;            -- refused by the access rules
    when raise_exception then if sqlerrm like 'FAIL%' then raise; end if;   -- or by the application checks first
  end;
end $$;
-- cannot approve herself
do $$ begin
  begin
    update public.applications set status = 'Approved', approved_amount = 50000 where id = 'APP-T1';
    raise exception 'FAIL: merchant approved her own application';
  exception when raise_exception then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;
end $$;
-- cannot change the amount applied for
do $$ begin
  begin
    update public.applications set amount = 999999 where id = 'APP-T1';
    raise exception 'FAIL: merchant changed the amount';
  exception when insufficient_privilege then null; end;
end $$;
-- a merchant can withdraw her own open application
update public.applications set status = 'Withdrawn by merchant' where id = 'APP-T1';
do $$ begin assert (select status from public.applications where id = 'APP-T1') = 'Withdrawn by merchant', 'merchant withdrew'; end $$;
reset role;
do $$ begin
  assert (select actor from public.audit_log where event = 'Pretending to be Rahul') = 'kavita', 'audit actor set by the database';
  assert (select by_user || '|' || by_name from public.application_events where application_id = 'APP-T1') = 'kavita|Kavita Desai', 'history author set by the database';
  assert (select to_merchant from public.application_events where application_id = 'APP-T1'), 'merchant entries always visible to the merchant';
end $$;

-- ---------- Lender: Rahul (Arvesh) ----------
select pg_temp.sign_in('rahul.arvesh@example.com');
set role authenticated;
do $$ begin
  assert (select count(*) from public.applications) = 4, 'Arvesh sees only its 4 applications';
  assert (select count(*) from public.applications where lender_id <> 'arvesh') = 0, 'no other lender''s applications';
  assert (select count(*) from public.merchants) = 4, 'only merchants who applied to Arvesh';
  assert (select count(*) from public.merchant_declarations) = 0, 'lender cannot read women-led status';
  assert (select count(*) from public.weekly_sales) = 0, 'lender cannot read raw sales (uses the snapshot)';
  assert (select count(*) from public.audit_log) = 0, 'lender cannot read the audit log';
end $$;
-- rejection needs a reason
do $$ begin
  begin
    update public.applications set status = 'Rejected' where id = 'APP-1002';
    raise exception 'FAIL: rejected without a reason';
  exception when raise_exception then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;
end $$;
update public.applications set status = 'Rejected', reject_reason = 'Credit bureau findings' where id = 'APP-1002';
-- approve a lower amount; more than applied is refused
do $$ begin
  begin
    update public.applications set status = 'Approved (lower amount)', approved_amount = 90000 where id = 'APP-1004';
    raise exception 'FAIL: approved above the application';
  exception when raise_exception then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;
end $$;
update public.applications set status = 'Approved (lower amount)', approved_amount = 45000, approved_each = 1 where id = 'APP-1004';
do $$ begin
  assert (select decided_at is not null from public.applications where id = 'APP-1004'), 'decision time recorded';
  assert (select approved_each from public.applications where id = 'APP-1004') = 177, 'approved repayment worked out by the database (browser sent 1)';
  assert (select decided_by from public.applications where id = 'APP-1004') = 'Rahul Mehta', 'decider set by the database';
end $$;
-- cannot touch another lender's application (row not visible, so nothing updates)
update public.applications set status = 'Rejected', reject_reason = 'x' where id = 'APP-1005';
-- closed applications cannot be reopened
do $$ begin
  begin
    update public.applications set status = 'Submitted' where id = 'APP-1004';
    raise exception 'FAIL: reopened a decided application';
  exception when raise_exception then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;
end $$;
insert into public.application_events (application_id, title, text, by_user, to_merchant) values ('APP-1004', 'Remark', 'internal', 'rahul', false);
reset role;
do $$ begin
  assert (select status from public.applications where id = 'APP-1005') = 'Approved', 'Tarani application untouched by Arvesh';
end $$;

-- ---------- Merchant sees the decision but not internal remarks ----------
select pg_temp.sign_in('kavita@example.com');
set role authenticated;
do $$ begin
  assert (select status from public.applications where id = 'APP-1004') = 'Approved (lower amount)', 'merchant sees the decision';
  assert (select count(*) from public.application_events where application_id = 'APP-1004' and title = 'Remark') = 0, 'internal remark hidden';
end $$;
-- withdraws a consent; may cancel the approved loan in cooling-off
update public.consents set withdrawn_at = now() where id = 'CNS-T1';
update public.applications set status = 'Cancelled in cooling-off' where id = 'APP-1004';
reset role;

-- ---------- Admin: Meera ----------
select pg_temp.sign_in('meera.paytm@example.com');
set role authenticated;
do $$ begin
  assert (select count(*) from public.applications) = 7, 'admin sees all applications (6 seeded + 1 test)';
  assert (select count(*) from public.merchant_declarations) = 6, 'admin sees declarations for fairness totals';
  assert (select count(*) from public.audit_log) > 0, 'admin reads the audit log';
end $$;
-- admin cannot override: no update policy, so nothing changes
update public.applications set status = 'Approved', approved_amount = 70000 where id = 'APP-1002';
reset role;
do $$ begin
  assert (select status from public.applications where id = 'APP-1002') = 'Rejected', 'admin could not override the lender';
end $$;

-- ---------- Not signed in ----------
select set_config('request.jwt.claim.sub', '', false);
set role anon;
do $$ begin
  begin
    perform count(*) from public.applications;
    raise exception 'FAIL: anonymous visitor read applications';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

select 'ALL SECURITY CHECKS PASSED' as result;
