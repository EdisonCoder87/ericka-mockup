-- ============================================================================
-- Ericka Portal — migration 25: "Dr Ben" demo logins for Grace's client demos
--
--   Two client-owner logins, PIN 1234 (demo accounts are exempt from the
--   forced PIN change):
--     Dr Ben (Dental)   → Dr Ben's Dental Clinic   · 2 VAs
--     Dr Ben (Medical)  → Dr Ben's Medical Clinic  · 2 VAs
--
--   Each clinic shows: the VAs, their training and progress (one fully
--   certified, one part way with a practical awaiting sign-off), readable
--   timesheets for this week and the last two, a roster, and four weeks of
--   results so the period picker and trend arrows work.
--
--   Login: portal.ericka.com.au/01_welcome.html?demo=1 (demo mode lists only
--   demo accounts, never real staff or clients).
--
--   ⚠️ RE-RUN BEFORE A DEMO. Timesheets and results are dated relative to
--      today, so "this week" goes stale after Sunday:
--        SUPABASE_PAT=... node run_migrations.js migration_25_dr_ben_demo.sql
--
--   Demo rows are is_demo = true: hidden from managers' boards, approvals,
--   staff counts and the Xero / payout export.
-- Re-runnable: wipes and rebuilds only the Dr Ben demo rows.
-- ============================================================================

-- 1. Clear previous Dr Ben demo data (FK cascades clear shifts/progress/prod) -
delete from users   where id::text like 'b0be0000-%';
delete from clients where id::text like 'b0be0000-%';

-- 2. Clients -----------------------------------------------------------------
insert into clients (id, name, vertical) values
 ('b0be0000-0000-0000-0000-000000000001','Dr Ben''s Dental Clinic','dental'),
 ('b0be0000-0000-0000-0000-000000000002','Dr Ben''s Medical Clinic','medical');

-- 3. People ------------------------------------------------------------------
--    Billable = the published rate card: $15 full time, $16 part time.
insert into users (id, name, pin, role, client_id, vertical, billable_rate, pay_rate,
                   site, rostered_hours, is_demo, active) values
 ('b0be0000-0000-0000-0001-000000000001','Dr Ben (Dental)','1234','client_admin',
  'b0be0000-0000-0000-0000-000000000001','dental',0,0,null,0,true,true),
 ('b0be0000-0000-0000-0001-000000000002','Dr Ben (Medical)','1234','client_admin',
  'b0be0000-0000-0000-0000-000000000002','medical',0,0,null,0,true,true),
 -- Dental team
 ('b0be0000-0000-0000-0002-000000000001','Bea Navarro','1234','va',
  'b0be0000-0000-0000-0000-000000000001','dental',15,0,'Main clinic',37.5,true,true),
 ('b0be0000-0000-0000-0002-000000000002','Carlo Mendez','1234','va',
  'b0be0000-0000-0000-0000-000000000001','dental',16,0,'Main clinic',30,true,true),
 -- Medical team
 ('b0be0000-0000-0000-0003-000000000001','Liza Torres','1234','va',
  'b0be0000-0000-0000-0000-000000000002','medical',15,0,'Main clinic',37.5,true,true),
 ('b0be0000-0000-0000-0003-000000000002','Paolo Garcia','1234','va',
  'b0be0000-0000-0000-0000-000000000002','medical',16,0,'Main clinic',25,true,true);

-- 4. Roster (weekday 0 = Monday) ---------------------------------------------
insert into roster_shifts (va_id, weekday, start_time, end_time)
select r.va::uuid, d, r.st::time, r.en::time
  from (values
    ('b0be0000-0000-0000-0002-000000000001','08:30','16:00', array[0,1,2,3,4]),
    ('b0be0000-0000-0000-0002-000000000002','09:00','16:30', array[0,1,3,4]),
    ('b0be0000-0000-0000-0003-000000000001','08:00','15:30', array[0,1,2,3,4]),
    ('b0be0000-0000-0000-0003-000000000002','12:00','17:00', array[0,1,2,3,4])
  ) as r(va, st, en, days)
  cross join lateral unnest(r.days) as d;

-- 5. Timesheets: two full past weeks + this week so far, Melbourne time -------
--    Small daily variation so it reads like a real clock, not a template.
--    Past weeks approved; this week approved except the latest day (pending).
with wk as (
  select (date_trunc('week', (now() at time zone 'Australia/Melbourne'))
          at time zone 'Australia/Melbourne') as mon
),
plan (va, day, start_h, hours) as (values
  -- Bea: full time, Mon–Fri 8:30
  ('b0be0000-0000-0000-0002-000000000001',0, 8.50, 7.50),
  ('b0be0000-0000-0000-0002-000000000001',1, 8.45, 7.60),
  ('b0be0000-0000-0000-0002-000000000001',2, 8.50, 7.50),
  ('b0be0000-0000-0000-0002-000000000001',3, 8.55, 7.40),
  ('b0be0000-0000-0000-0002-000000000001',4, 8.50, 7.50),
  -- Carlo: part time, Mon/Tue/Thu/Fri 9:00
  ('b0be0000-0000-0000-0002-000000000002',0, 9.00, 7.50),
  ('b0be0000-0000-0000-0002-000000000002',1, 9.05, 7.40),
  ('b0be0000-0000-0000-0002-000000000002',3, 9.00, 7.50),
  ('b0be0000-0000-0000-0002-000000000002',4, 8.95, 7.60),
  -- Liza: full time, Mon–Fri 8:00
  ('b0be0000-0000-0000-0003-000000000001',0, 8.00, 7.50),
  ('b0be0000-0000-0000-0003-000000000001',1, 7.95, 7.55),
  ('b0be0000-0000-0000-0003-000000000001',2, 8.00, 7.50),
  ('b0be0000-0000-0000-0003-000000000001',3, 8.05, 7.45),
  ('b0be0000-0000-0000-0003-000000000001',4, 8.00, 7.50),
  -- Paolo: part time, afternoons 12:00
  ('b0be0000-0000-0000-0003-000000000002',0,12.00, 5.00),
  ('b0be0000-0000-0000-0003-000000000002',1,12.00, 5.00),
  ('b0be0000-0000-0000-0003-000000000002',2,11.95, 5.05),
  ('b0be0000-0000-0000-0003-000000000002',3,12.00, 5.00),
  ('b0be0000-0000-0000-0003-000000000002',4,12.05, 4.95)
),
shifts as (
  select p.va::uuid as va_id, w.n as wks_ago, p.day,
         wk.mon - (w.n * 7 || ' days')::interval + (p.day || ' days')::interval
           + make_interval(mins => round(p.start_h * 60)::int) as cin,
         wk.mon - (w.n * 7 || ' days')::interval + (p.day || ' days')::interval
           + make_interval(mins => round((p.start_h + p.hours) * 60)::int) as cout
    from plan p cross join wk cross join (values (0),(1),(2)) as w(n)
)
insert into timesheets (va_id, client_id, clock_in, clock_out, status)
select s.va_id, u.client_id, s.cin, s.cout,
       case when s.wks_ago > 0 then 'approved'
            -- this week: the most recent finished day is still awaiting approval
            when s.cout > now() - interval '1 day' then 'pending'
            else 'approved' end
  from shifts s join users u on u.id = s.va_id
 where s.cout < now();

-- One VA per clinic on the phones right now, but only if it is clinic hours in
-- Melbourne (a "live" shift at 10pm would look wrong). Replaces any finished
-- shift seeded for today so there is no overlap.
delete from timesheets t
 using users u
 where t.va_id = u.id and u.id in ('b0be0000-0000-0000-0002-000000000001',
                                   'b0be0000-0000-0000-0003-000000000001')
   and (t.clock_in at time zone 'Australia/Melbourne')::date
       = (now() at time zone 'Australia/Melbourne')::date
   and extract(hour from now() at time zone 'Australia/Melbourne') between 9 and 16
   and extract(isodow from now() at time zone 'Australia/Melbourne') <= 5;

insert into timesheets (va_id, client_id, clock_in, clock_out, status)
select v.va::uuid, v.cl::uuid,
       greatest(now() - interval '6 hours',
                date_trunc('day', now() at time zone 'Australia/Melbourne')
                  at time zone 'Australia/Melbourne' + v.st::interval),
       null, 'pending'
  from (values
    ('b0be0000-0000-0000-0002-000000000001','b0be0000-0000-0000-0000-000000000001','08:31'),
    ('b0be0000-0000-0000-0003-000000000001','b0be0000-0000-0000-0000-000000000002','07:58')
  ) as v(va, cl, st)
 where extract(hour from now() at time zone 'Australia/Melbourne') between 9 and 16
   and extract(isodow from now() at time zone 'Australia/Melbourne') <= 5;

-- 6. Results: the last four completed weeks, improving over time -------------
with wk as (
  select (date_trunc('week', (now() at time zone 'Australia/Melbourne')))::date as this_mon
),
p (va, wks_ago, calls_inbound, calls_missed, scans, confirmation_calls,
   arrears_total, arrears_answered, arrears_collected,
   cpr_total, cpr_picked_up, cpr_booked, ha_due, ha_picked_up, ha_booked,
   recall_due, recall_contacted, recall_booked,
   fta_total, fta_contacted, fta_rebooked,
   otp_due, otp_contacted, otp_booked, new_patients) as (values
  -- Bea (dental, full time)
  ('b0be0000-0000-0000-0002-000000000001',4, 182, 19, 0,  96, 18, 10,  690.00, 0,0,0, 0,0,0,  80, 52, 31,  16, 11,  6,  44, 24,  8, 14),
  ('b0be0000-0000-0000-0002-000000000001',3, 191, 15, 0, 101, 19, 12,  820.00, 0,0,0, 0,0,0,  84, 58, 36,  15, 11,  7,  46, 27,  9, 16),
  ('b0be0000-0000-0000-0002-000000000001',2, 204, 11, 0, 109, 20, 13,  960.00, 0,0,0, 0,0,0,  90, 66, 42,  14, 11,  8,  50, 30, 11, 18),
  ('b0be0000-0000-0000-0002-000000000001',1, 212,  8, 0, 116, 21, 15, 1150.00, 0,0,0, 0,0,0,  94, 72, 47,  13, 11,  9,  53, 34, 13, 20),
  -- Carlo (dental, part time)
  ('b0be0000-0000-0000-0002-000000000002',4, 131, 16, 0,  70, 12,  6,  380.00, 0,0,0, 0,0,0,  58, 35, 20,  11,  7,  3,  32, 16,  5,  9),
  ('b0be0000-0000-0000-0002-000000000002',3, 138, 14, 0,  74, 13,  7,  440.00, 0,0,0, 0,0,0,  61, 39, 23,  10,  7,  4,  33, 18,  6, 10),
  ('b0be0000-0000-0000-0002-000000000002',2, 144, 11, 0,  79, 13,  8,  520.00, 0,0,0, 0,0,0,  64, 44, 27,  10,  8,  5,  35, 20,  7, 11),
  ('b0be0000-0000-0000-0002-000000000002',1, 150,  9, 0,  83, 14,  9,  610.00, 0,0,0, 0,0,0,  66, 47, 30,   9,  7,  5,  36, 22,  8, 12),
  -- Liza (medical, full time)
  ('b0be0000-0000-0000-0003-000000000001',4, 205, 22, 38, 108, 22, 12,  780.00, 44, 25, 16,  18, 10,  6,  0,0,0, 0,0,0, 0,0,0, 0),
  ('b0be0000-0000-0000-0003-000000000001',3, 213, 18, 41, 113, 23, 14,  900.00, 47, 29, 19,  19, 12,  8,  0,0,0, 0,0,0, 0,0,0, 0),
  ('b0be0000-0000-0000-0003-000000000001',2, 222, 14, 44, 119, 24, 16, 1060.00, 50, 33, 22,  21, 14,  9,  0,0,0, 0,0,0, 0,0,0, 0),
  ('b0be0000-0000-0000-0003-000000000001',1, 229, 10, 46, 124, 25, 17, 1240.00, 52, 36, 25,  22, 15, 11,  0,0,0, 0,0,0, 0,0,0, 0),
  -- Paolo (medical, part time)
  ('b0be0000-0000-0000-0003-000000000002',4, 118, 15, 21,  60, 11,  5,  310.00, 24, 13,  8,  10,  5,  3,  0,0,0, 0,0,0, 0,0,0, 0),
  ('b0be0000-0000-0000-0003-000000000002',3, 123, 13, 23,  63, 12,  6,  360.00, 26, 15,  9,  10,  6,  4,  0,0,0, 0,0,0, 0,0,0, 0),
  ('b0be0000-0000-0000-0003-000000000002',2, 127, 11, 24,  66, 12,  7,  420.00, 27, 17, 11,  11,  7,  4,  0,0,0, 0,0,0, 0,0,0, 0),
  ('b0be0000-0000-0000-0003-000000000002',1, 132,  9, 25,  69, 13,  8,  480.00, 28, 18, 12,  11,  7,  5,  0,0,0, 0,0,0, 0,0,0, 0)
)
insert into productivity (
  user_id, client_id, period_label, period_start,
  calls_inbound, calls_missed, scans, confirmation_calls,
  arrears_total, arrears_answered, arrears_collected,
  cpr_total, cpr_picked_up, cpr_booked, ha_due, ha_picked_up, ha_booked,
  recall_due, recall_contacted, recall_booked,
  fta_total, fta_contacted, fta_rebooked,
  otp_due, otp_contacted, otp_booked, new_patients, notes)
select p.va::uuid, u.client_id,
       'Week of ' || to_char(wk.this_mon - (p.wks_ago * 7), 'FMDD Mon YYYY'),
       wk.this_mon - (p.wks_ago * 7),
       p.calls_inbound, p.calls_missed, p.scans, p.confirmation_calls,
       p.arrears_total, p.arrears_answered, p.arrears_collected,
       p.cpr_total, p.cpr_picked_up, p.cpr_booked, p.ha_due, p.ha_picked_up, p.ha_booked,
       p.recall_due, p.recall_contacted, p.recall_booked,
       p.fta_total, p.fta_contacted, p.fta_rebooked,
       p.otp_due, p.otp_contacted, p.otp_booked, p.new_patients,
       'Demo data'
  from p join wk on true join users u on u.id = p.va::uuid
on conflict (user_id, period_start) do nothing;

-- 7. Training ----------------------------------------------------------------
--    Modules for the VA's vertical plus the shared ones (vertical 'all').
--    Bea + Liza: everything done, both AI tiers verified (fully certified).
--    Carlo + Paolo: onboarding done, training part way, AI Assisted modules
--    done with the practical submitted and awaiting sign-off.
insert into training_progress (user_id, module_id, score, completed_at,
                               evidence_url, verified_by, verified_at)
select u.id, m.id,
       85 + (abs(hashtext(u.id::text || m.id::text)) % 15),
       now() - ((40 - least(m.ord, 30)) || ' days')::interval,
       case when m.requires_evidence then 'https://example.com/demo/' || lower(split_part(u.name,' ',1)) || '-practical-' || m.ord end,
       case when m.requires_evidence then (select id from users where name = 'Shane' limit 1) end,
       case when m.requires_evidence then now() - interval '6 days' end
  from users u
  join training_modules m on m.vertical in (u.vertical, 'all')
 where u.id in ('b0be0000-0000-0000-0002-000000000001','b0be0000-0000-0000-0003-000000000001');

insert into training_progress (user_id, module_id, score, completed_at, evidence_url)
select u.id, m.id,
       78 + (abs(hashtext(u.id::text || m.id::text)) % 17),
       now() - ((25 - least(m.ord, 20)) || ' days')::interval,
       case when m.requires_evidence then 'https://example.com/demo/' || lower(split_part(u.name,' ',1)) || '-practical-' || m.ord end
  from users u
  join training_modules m on m.vertical in (u.vertical, 'all')
 where u.id in ('b0be0000-0000-0000-0002-000000000002','b0be0000-0000-0000-0003-000000000002')
   and (m.category = 'onboarding'
        or (m.category = 'training' and m.ord <= 5)
        or (m.category = 'ai' and m.tier = 'foundation'));
