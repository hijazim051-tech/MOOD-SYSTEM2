begin;

create or replace function public.can_record_employee_withdrawal(p_branch uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.user_profiles u
    where u.id = auth.uid() and u.is_active and (
      lower(u.role::text) in ('owner','admin') or (
        lower(u.role::text) in ('manager','accountant')
        and (u.access_all_branches or u.branch_id = p_branch)
        and coalesce(
          (select o.allowed from public.user_permission_overrides o
            join public.app_permissions p on p.id = o.permission_id
            where o.user_id = u.id and p.code = 'page.withdrawals'),
          exists(select 1 from public.role_permissions r
            join public.app_permissions p on p.id = r.permission_id
            where r.role_id = u.role_id and p.code = 'page.withdrawals')
        )
      )
    )
  );
$$;

revoke all on function public.can_record_employee_withdrawal(uuid) from public, anon;
grant execute on function public.can_record_employee_withdrawal(uuid) to authenticated;
revoke insert, update, delete on public.employee_withdrawals from public, anon, authenticated;
drop policy if exists "authenticated withdrawals" on public.employee_withdrawals;
drop policy if exists managed_withdrawals_read on public.employee_withdrawals;
create policy managed_withdrawals_read on public.employee_withdrawals for select to authenticated
using (public.can_record_employee_withdrawal(branch_id));

create or replace function public.get_withdrawal_employees(p_branch uuid)
returns table(id uuid, name text) language plpgsql stable security definer set search_path = ''
as $$
begin
  if p_branch is null or not public.can_record_employee_withdrawal(p_branch) then
    raise exception 'لا تملك صلاحية تسجيل مسحوبات لهذا المحل';
  end if;
  return query select u.id, coalesce(nullif(u.full_name,''),u.username,'موظف')::text
  from public.user_profiles u where u.is_active and u.branch_id = p_branch
  order by 2;
end;
$$;

alter table public.employee_withdrawals add column if not exists payroll_month date;
alter table public.employee_withdrawals drop constraint if exists employee_withdrawals_payroll_month_check;
alter table public.employee_withdrawals add constraint employee_withdrawals_payroll_month_check
  check (extract(day from payroll_month)=1);

create or replace function public.record_employee_withdrawal(
  p_request uuid, p_branch uuid, p_employee uuid, p_amount numeric, p_method text, p_reason text, p_payroll_month date
)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  existing public.employee_withdrawals%rowtype;
  reason_text text := nullif(btrim(p_reason),'');
begin
  if p_branch is null or not public.can_record_employee_withdrawal(p_branch) then
    raise exception 'لا تملك صلاحية تسجيل مسحوبات لهذا المحل';
  end if;
  if p_request is null or p_amount is null or p_amount::text in ('NaN','Infinity','-Infinity')
    or p_amount <= 0 or p_amount >= 10000000000 or p_amount <> round(p_amount,2)
    or p_payroll_month is null or extract(day from p_payroll_month) <> 1
    or p_method is null or p_method not in ('cash','bank') or length(reason_text) > 500 then
    raise exception 'راجع المبلغ وطريقة الدفع والسبب';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request::text,19));
  select * into existing from public.employee_withdrawals where id = p_request;
  if found then
    if (existing.user_id,existing.branch_id,existing.amount,existing.payment_method,existing.reason,existing.approved_by,existing.payroll_month)
      is distinct from (p_employee,p_branch,p_amount,p_method,reason_text,auth.uid(),p_payroll_month) then
      raise exception 'رقم المسحوب مستخدم لعملية أخرى';
    end if;
    return p_request;
  end if;
  if not exists (select 1 from public.user_profiles where id = p_employee and is_active and branch_id = p_branch) then
    raise exception 'اختر موظفًا نشطًا من نفس المحل';
  end if;
  insert into public.employee_withdrawals(id,user_id,branch_id,amount,payment_method,reason,status,approved_by,approved_at,payroll_month)
  values(p_request,p_employee,p_branch,p_amount,p_method,reason_text,'approved',auth.uid(),now(),p_payroll_month);
  return p_request;
end;
$$;
revoke all on function public.get_withdrawal_employees(uuid), public.record_employee_withdrawal(uuid,uuid,uuid,numeric,text,text,date) from public, anon;
grant execute on function public.get_withdrawal_employees(uuid), public.record_employee_withdrawal(uuid,uuid,uuid,numeric,text,text,date) to authenticated;

alter table public.expenses alter column category_id drop not null;
alter table public.expenses add column if not exists recorded_by uuid references auth.users(id) on delete set null;

create or replace function public.stamp_expense_recorder()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if current_user = 'authenticated' then
    new.recorded_by := auth.uid();
    select coalesce(nullif(u.full_name,''),nullif(u.username,''),auth.uid()::text) into new.employee_name
    from public.user_profiles u where u.id = auth.uid();
    new.employee_name := coalesce(new.employee_name,auth.uid()::text);
  end if;
  return new;
end;
$$;
drop trigger if exists stamp_expense_recorder on public.expenses;
create trigger stamp_expense_recorder before insert on public.expenses
for each row execute function public.stamp_expense_recorder();

create or replace function public.can_manage_employee_payroll()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists(select 1 from public.user_profiles where id = auth.uid() and is_active
    and lower(role::text) in ('owner','admin'));
$$;
revoke all on function public.can_manage_employee_payroll() from public,anon;
grant execute on function public.can_manage_employee_payroll() to authenticated;

create table if not exists public.employee_payroll_rules (
  effective_from date primary key,
  absence_amount numeric(10,2) not null check (absence_amount >= 0),
  late_tiers jsonb not null,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.employee_payroll_rules enable row level security;
revoke all on public.employee_payroll_rules from public,anon,authenticated;
grant select on public.employee_payroll_rules to authenticated;
drop policy if exists payroll_rules_read on public.employee_payroll_rules;
create policy payroll_rules_read on public.employee_payroll_rules for select to authenticated
using (public.can_manage_employee_payroll());

create or replace function public.save_employee_payroll_rules(p_from date,p_absence numeric,p_tiers jsonb)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.can_manage_employee_payroll() then raise exception 'لا توجد صلاحية لإدارة قواعد الخصم'; end if;
  if p_from is null or p_from < (now() at time zone 'Africa/Tripoli')::date or p_absence is null or p_absence::text in ('NaN','Infinity','-Infinity')
    or p_absence < 0 or p_absence >= 100000000 or p_absence <> round(p_absence,2)
    or jsonb_typeof(p_tiers) is distinct from 'array' then raise exception 'راجع تاريخ التفعيل وقيمة الغياب'; end if;
  if jsonb_array_length(p_tiers) > 20 or exists (
    select 1 from jsonb_to_recordset(p_tiers) t(minutes integer,amount numeric)
    where minutes is null or minutes not between 1 and 1440 or amount is null
      or amount::text in ('NaN','Infinity','-Infinity') or amount < 0 or amount >= 100000000 or amount <> round(amount,2)
  ) or (select count(distinct minutes) from jsonb_to_recordset(p_tiers) t(minutes integer)) <> jsonb_array_length(p_tiers)
  then raise exception 'اكتب حدًا مختلفًا بالدقائق لكل درجة تأخير ومبلغ خصم صحيح'; end if;
  insert into public.employee_payroll_rules(effective_from,absence_amount,late_tiers,updated_by)
  values (p_from,p_absence,p_tiers,auth.uid())
  on conflict (effective_from) do nothing;
  if not found then raise exception 'توجد قاعدة بهذا التاريخ. اختر تاريخ تفعيل جديد'; end if;
end;
$$;
revoke all on function public.save_employee_payroll_rules(date,numeric,jsonb) from public,anon;
grant execute on function public.save_employee_payroll_rules(date,numeric,jsonb) to authenticated;

create table if not exists public.employee_payroll_schedules (
  user_id uuid not null references public.user_profiles(id) on delete cascade,
  effective_from date not null,
  shifts jsonb not null,
  primary key(user_id,effective_from)
);
alter table public.employee_payroll_schedules enable row level security;
revoke all on public.employee_payroll_schedules from public,anon,authenticated;
grant select on public.employee_payroll_schedules to authenticated;
drop policy if exists managed_payroll_schedules on public.employee_payroll_schedules;
create policy managed_payroll_schedules on public.employee_payroll_schedules for select to authenticated
using (public.can_manage_employee_payroll());

create or replace function public.save_employee_payroll_schedule(p_employee uuid,p_from date,p_shifts jsonb)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.can_manage_employee_payroll() then raise exception 'لا توجد صلاحية لإدارة الدوام'; end if;
  if p_from is null or p_from < (now() at time zone 'Africa/Tripoli')::date
    or jsonb_typeof(p_shifts) is distinct from 'array' then raise exception 'راجع تاريخ التفعيل والدوام'; end if;
  if jsonb_array_length(p_shifts) > 7 or exists (
    select 1 from jsonb_to_recordset(p_shifts) t(weekday integer,start_time time,end_time time)
    where weekday is null or weekday not between 0 and 6 or start_time is null or end_time is null or end_time<=start_time
  ) or (select count(distinct weekday) from jsonb_to_recordset(p_shifts) t(weekday integer)) <> jsonb_array_length(p_shifts)
  then raise exception 'حدد توقيت بداية ونهاية صالح لكل يوم عمل'; end if;
  insert into public.employee_payroll_schedules(user_id,effective_from,shifts)
  values(p_employee,p_from,p_shifts) on conflict do nothing;
  if not found then raise exception 'يوجد جدول بهذا التاريخ. اختر تاريخ تفعيل جديد'; end if;
end;
$$;
revoke all on function public.save_employee_payroll_schedule(uuid,date,jsonb) from public,anon;
grant execute on function public.save_employee_payroll_schedule(uuid,date,jsonb) to authenticated;

create or replace function public.generate_employee_absences(target_date date default current_date - 1)
returns integer language plpgsql security definer set search_path = ''
as $$
declare inserted_count integer;
begin
  if target_date is null or target_date >= (now() at time zone 'Africa/Tripoli')::date then
    return 0;
  end if;
  insert into public.employee_absences(user_id,branch_id,absence_date,status)
  select u.id,u.branch_id,target_date,'absent'
  from public.user_profiles u
  left join public.employee_records e on e.user_id=u.id
  left join lateral (
    select shifts from public.employee_payroll_schedules
    where user_id=u.id and effective_from<=target_date order by effective_from desc limit 1
  ) version on true
  where u.is_active and u.branch_id is not null
    and (e.hire_date is null or e.hire_date<=target_date)
    and case when version.shifts is null then exists (
      select 1 from public.employee_schedules s
      where s.user_id=u.id and s.branch_id=u.branch_id and s.is_working_day
        and s.weekday=extract(dow from target_date)
    ) else exists (
      select 1 from jsonb_to_recordset(version.shifts) t(weekday integer)
      where t.weekday=extract(dow from target_date)
    ) end
    and not exists (
      select 1 from public.attendance_records t where t.user_id=u.id
        and t.validation_status in ('valid','manual')
        and t.created_at >= (target_date::timestamp at time zone 'Africa/Tripoli')
        and t.created_at < ((target_date+1)::timestamp at time zone 'Africa/Tripoli')
    )
  on conflict(user_id,branch_id,absence_date) do nothing;
  get diagnostics inserted_count = row_count;
  return inserted_count;
end;
$$;

create or replace function public.get_employee_monthly_payroll(p_employee uuid,p_month date)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  month_start date := date_trunc('month',p_month)::date;
  month_end date := (month_start + interval '1 month')::date;
  local_now timestamp := now() at time zone 'Africa/Tripoli';
  profile public.user_profiles%rowtype;
  details public.employee_records%rowtype;
  days jsonb;
  withdrawals jsonb;
  deductions numeric;
  withdrawn numeric;
  current_shifts jsonb;
  schedule_date date;
begin
  if not public.can_manage_employee_payroll() then raise exception 'لا توجد صلاحية لعرض المرتبات'; end if;
  if p_month is null then raise exception 'اختر الشهر'; end if;
  select * into profile from public.user_profiles where id=p_employee;
  if not found then raise exception 'الموظف غير موجود'; end if;
  select * into details from public.employee_records where user_id=p_employee;
  select shifts,effective_from into current_shifts,schedule_date
  from public.employee_payroll_schedules where user_id=p_employee and effective_from<=local_now::date
  order by effective_from desc limit 1;
  if current_shifts is null then
    select coalesce(jsonb_agg(jsonb_build_object('weekday',weekday,'start_time',start_time,'end_time',end_time)),'[]')
    into current_shifts from public.employee_schedules where user_id=p_employee and branch_id=profile.branch_id and is_working_day;
  end if;

  with dates as (
    select month_start + n as day
    from generate_series(0,month_end-month_start-1) n
    where month_start+n <= local_now::date and month_start+n >= coalesce(details.hire_date,month_start)
  ), events as (
    select d.day,s.start_time,s.end_time,s.is_working_day, a.status as absence_status,a.notes,
      ev.check_in, ev.check_out
    from dates d
    left join lateral (
      select shifts from public.employee_payroll_schedules
      where user_id=p_employee and effective_from<=d.day order by effective_from desc limit 1
    ) version on true
    left join lateral (
      select t.start_time,t.end_time,true as is_working_day
      from jsonb_to_recordset(version.shifts) t(weekday integer,start_time time,end_time time)
      where t.weekday=extract(dow from d.day)
      union all
      select old.start_time,old.end_time,old.is_working_day from public.employee_schedules old
      where version.shifts is null and old.user_id=p_employee and old.branch_id=profile.branch_id
        and old.weekday=extract(dow from d.day)
    ) s on true
    left join lateral (
      select x.status,x.notes from public.employee_absences x
      where x.user_id=p_employee and x.absence_date=d.day
      order by (x.branch_id=profile.branch_id) desc nulls last,x.created_at desc limit 1
    ) a on true
    left join lateral (
      select min(t.created_at) filter(where t.record_type='check_in') as check_in,
             max(t.created_at) filter(where t.record_type='check_out') as check_out
      from public.attendance_records t
      where t.user_id=p_employee and t.validation_status in ('valid','manual')
       and t.created_at >= (d.day::timestamp at time zone 'Africa/Tripoli')
       and t.created_at < ((d.day+1)::timestamp at time zone 'Africa/Tripoli')
    ) ev on true
  ), measured as (
    select e.*,
      case when e.absence_status in ('leave','holiday','excused') then e.absence_status
           when e.check_in is not null then 'present'
           when e.check_out is not null then 'incomplete'
           when e.absence_status='absent' or (profile.is_active and e.is_working_day and e.end_time > e.start_time
             and e.day+e.end_time <= local_now) then 'absent'
           else 'unrecorded' end as status,
      case when e.is_working_day and e.check_in is not null then greatest(0,
        floor(extract(epoch from ((e.check_in at time zone 'Africa/Tripoli')-(e.day+e.start_time)))/60)::integer)
        else 0 end as late_minutes
    from events e
  ), priced as (
    select m.day,m.check_in,m.check_out,m.start_time,m.end_time,m.status,m.notes,m.late_minutes,
      r.effective_from as rule_date, tier.minutes as tier_minutes,
      case when m.status='absent' then coalesce(r.absence_amount,0)
           when m.status='present' then coalesce(tier.amount,0) else 0 end as deduction
    from measured m
    left join lateral (select * from public.employee_payroll_rules where effective_from <= m.day
      order by effective_from desc limit 1) r on true
    left join lateral (select t.minutes,t.amount from jsonb_to_recordset(r.late_tiers) t(minutes integer,amount numeric)
      where t.minutes <= m.late_minutes order by t.minutes desc limit 1) tier on true
  )
  select coalesce(jsonb_agg(to_jsonb(priced) order by day),'[]'),coalesce(sum(deduction),0)
    into days,deductions from priced;

  select coalesce(jsonb_agg(jsonb_build_object('id',w.id,'at',w.created_at,'amount',w.amount,'reason',w.reason,
      'method',w.payment_method,'recorder',coalesce(u.full_name,u.username)) order by w.created_at),'[]'), coalesce(sum(w.amount),0)
  into withdrawals,withdrawn from public.employee_withdrawals w
  left join public.user_profiles u on u.id=w.approved_by
  where coalesce(w.user_id,w.employee_id)=p_employee and w.status='approved'
    and coalesce(w.payroll_month,date_trunc('month',w.created_at at time zone 'Africa/Tripoli')::date)=month_start;

  return jsonb_build_object('days',days,'withdrawals',withdrawals,'shifts',current_shifts,'schedule_date',schedule_date,'deductions',deductions,
    'withdrawn',withdrawn,'salary',details.monthly_salary,'net',details.monthly_salary-deductions-withdrawn);
end;
$$;

revoke all on function public.get_employee_monthly_payroll(uuid,date) from public,anon;
grant execute on function public.get_employee_monthly_payroll(uuid,date) to authenticated;
notify pgrst,'reload schema';
commit;
