begin;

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
  if p_payroll_month > date_trunc('month',now() at time zone 'Africa/Tripoli')::date then
    raise exception 'ما ينفعش تخصم المسحوب من مرتب شهر ما بداش';
  end if;
  if not exists (select 1 from public.user_profiles where id = p_employee and is_active and branch_id = p_branch) then
    raise exception 'اختر موظفًا نشطًا من نفس المحل';
  end if;
  insert into public.employee_withdrawals(id,user_id,branch_id,amount,payment_method,reason,status,approved_by,approved_at,payroll_month)
  values(p_request,p_employee,p_branch,p_amount,p_method,reason_text,'approved',auth.uid(),now(),p_payroll_month);
  return p_request;
end;
$$;

create table if not exists public.payroll_friday_rules (
  effective_from date primary key,
  mode text not null check(mode in ('off','weekly','alternate')),
  first_working_friday date,
  start_time time,
  end_time time,
  check (
    (mode='off' and first_working_friday is null and start_time is null and end_time is null)
    or (mode in ('weekly','alternate') and start_time is not null and end_time is not null and end_time>start_time
      and ((mode='weekly' and first_working_friday is null)
        or (mode='alternate' and first_working_friday is not null and extract(dow from first_working_friday)=5)))
  )
);
alter table public.payroll_friday_rules enable row level security;
revoke all on public.payroll_friday_rules from public,anon,authenticated;
grant select on public.payroll_friday_rules to authenticated;
drop policy if exists payroll_friday_rules_read on public.payroll_friday_rules;
create policy payroll_friday_rules_read on public.payroll_friday_rules for select to authenticated
using (public.can_manage_employee_payroll());

create or replace function public.save_payroll_friday_rule(
  p_from date,p_mode text,p_first date,p_start time,p_end time
)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.can_manage_employee_payroll() then raise exception 'لا توجد صلاحية لإدارة الدوام'; end if;
  if p_from is null or p_from < (now() at time zone 'Africa/Tripoli')::date then
    raise exception 'اختار تاريخ تفعيل من اليوم أو بعده';
  end if;
  if p_mode is null or p_mode not in ('off','weekly','alternate') or
    (p_mode <> 'off' and (p_start is null or p_end is null or p_end<=p_start)) or
    (p_mode='alternate' and (p_first is null or extract(dow from p_first)<>5 or p_first<p_from or p_first>p_from+13)) then
    raise exception 'راجع ساعات الجمعة وأول جمعة عمل خلال أول أسبوعين من التفعيل';
  end if;
  insert into public.payroll_friday_rules values(p_from,p_mode,
    case when p_mode='alternate' then p_first end,
    case when p_mode<>'off' then p_start end,case when p_mode<>'off' then p_end end)
  on conflict(effective_from) do nothing;
  if not found then raise exception 'توجد قاعدة جمعة بهذا التاريخ. اختر تاريخ تفعيل جديد'; end if;
end;
$$;
revoke all on function public.save_payroll_friday_rule(date,text,date,time,time) from public,anon;
grant execute on function public.save_payroll_friday_rule(date,text,date,time,time) to authenticated;

create or replace function public.payroll_friday_enabled(p_day date)
returns boolean language sql stable set search_path = ''
as $$
  select extract(dow from p_day)=5 and exists (
    select 1 from public.payroll_friday_rules where effective_from<=p_day
  )
$$;

create or replace function public.payroll_friday_shift(p_day date)
returns table(start_time time,end_time time)
language sql stable set search_path = ''
as $$
  select r.start_time,r.end_time
  from (select * from public.payroll_friday_rules where effective_from<=p_day order by effective_from desc limit 1) r
  where extract(dow from p_day)=5 and
    (r.mode='weekly' or (r.mode='alternate' and p_day>=r.first_working_friday and mod(p_day-r.first_working_friday,14)=0))
$$;
create or replace function public.payroll_employee_shift(p_employee uuid,p_branch uuid,p_day date)
returns table(start_time time,end_time time)
language sql stable set search_path = ''
as $$
  with version as (
    select shifts from public.employee_payroll_schedules
    where user_id=p_employee and effective_from<=p_day order by effective_from desc limit 1
  )
  select f.start_time,f.end_time from public.payroll_friday_shift(p_day) f
  union all
  select t.start_time,t.end_time from version v
  cross join lateral jsonb_to_recordset(v.shifts) t(weekday integer,start_time time,end_time time)
  where t.weekday=extract(dow from p_day) and not public.payroll_friday_enabled(p_day)
  union all
  select s.start_time,s.end_time from public.employee_schedules s
  where s.user_id=p_employee and s.branch_id=p_branch and s.is_working_day
    and s.weekday=extract(dow from p_day) and s.end_time>s.start_time
    and not exists(select 1 from version) and not public.payroll_friday_enabled(p_day)
$$;
revoke all on function public.payroll_employee_shift(uuid,uuid,date) from public,anon,authenticated;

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
  where u.is_active and u.branch_id is not null
    and (e.hire_date is null or e.hire_date<=target_date)
    and exists(select 1 from public.payroll_employee_shift(u.id,u.branch_id,target_date))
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

create or replace function public.get_employee_period_payroll(p_employee uuid,p_from date,p_to date)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  salary_for_period numeric;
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
  if p_from is null or p_to is null or p_from > p_to or p_to-p_from > 365 then
    raise exception 'اختر فترة صحيحة بحد أقصى 366 يومًا';
  end if;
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
    select p_from + n as day
    from generate_series(0,p_to-p_from) n
  ), events as (
    select d.day,s.start_time,s.end_time,s.start_time is not null as is_working_day, a.status as absence_status,a.notes,
      ev.check_in, ev.check_out
    from dates d
    left join lateral public.payroll_employee_shift(p_employee,profile.branch_id,d.day) s on true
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
      case when e.day < details.hire_date then 'before_hire'
           when e.day > local_now::date then 'future'
           when e.absence_status in ('leave','holiday','excused') then e.absence_status
           when e.check_in is not null then 'present'
           when e.check_out is not null then 'incomplete'
           when e.absence_status='absent' and not (public.payroll_friday_enabled(e.day) and not coalesce(e.is_working_day,false)) then 'absent'
           when profile.is_active and e.is_working_day and e.end_time > e.start_time
             and e.day+e.end_time <= local_now then 'absent'
           when public.payroll_friday_enabled(e.day) and not coalesce(e.is_working_day,false) then 'off'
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

  select coalesce(jsonb_agg(jsonb_build_object('id',w.id,'at',w.created_at,'applied_day',applied.day,'amount',w.amount,'reason',w.reason,
      'method',w.payment_method,'recorder',coalesce(u.full_name,u.username)) order by w.created_at),'[]'), coalesce(sum(w.amount),0)
  into withdrawals,withdrawn from public.employee_withdrawals w
  left join public.user_profiles u on u.id=w.approved_by
  cross join lateral (select case when w.payroll_month is not null and
    date_trunc('month',w.created_at at time zone 'Africa/Tripoli')::date<>w.payroll_month then w.payroll_month
    else (w.created_at at time zone 'Africa/Tripoli')::date end as day) applied
  where coalesce(w.user_id,w.employee_id)=p_employee and w.status='approved'
    and applied.day between p_from and p_to;

  with months as (
    select m::date as first_day,(m+interval '1 month')::date as next_month
    from generate_series(date_trunc('month',p_from),date_trunc('month',p_to),interval '1 month') m
  ), counts as (
    select m.first_day,count(s.start_time) as days_in_month,
      count(s.start_time) filter(where m.first_day+n between p_from and p_to
        and (details.hire_date is null or m.first_day+n>=details.hire_date)) as days_in_period
    from months m
    cross join lateral generate_series(0,m.next_month-m.first_day-1) n
    left join lateral public.payroll_employee_shift(p_employee,profile.branch_id,m.first_day+n) s on true
    where details.hire_date is null or details.hire_date<m.next_month
    group by m.first_day
  )
  select case when bool_or(days_in_month=0) then null
    else round(details.monthly_salary * coalesce(sum(days_in_period::numeric / nullif(days_in_month,0)),0),2) end
  into salary_for_period from counts;

  return jsonb_build_object('days',days,'withdrawals',withdrawals,'shifts',current_shifts,'schedule_date',schedule_date,'deductions',deductions,
    'withdrawn',withdrawn,'salary',salary_for_period,'net',salary_for_period-deductions-withdrawn);
end;
$$;

revoke all on function public.get_employee_period_payroll(uuid,date,date) from public,anon;
grant execute on function public.get_employee_period_payroll(uuid,date,date) to authenticated;
notify pgrst,'reload schema';
commit;
