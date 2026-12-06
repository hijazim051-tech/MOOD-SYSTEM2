begin;

alter table public.branch_cash_movements
  add column if not exists shift_date date,
  add column if not exists shift_period text,
  drop constraint if exists branch_cash_movements_amount_check;
alter table public.branch_cash_movements
  add constraint branch_cash_movements_amount_check
    check (amount > 0 or (amount = 0 and shift_period is not null)),
  drop constraint if exists branch_cash_movements_shift_check;
alter table public.branch_cash_movements
  add constraint branch_cash_movements_shift_check check (
    (shift_date is null and shift_period is null) or
    (shift_date is not null and shift_period is not null and shift_period in ('morning','evening') and action = 'receive')
  );

create unique index if not exists branch_cash_movements_shift_unique
  on public.branch_cash_movements (branch_id, shift_date, shift_period) where shift_date is not null;

create or replace function public.get_shift_cash_closings(p_date date)
returns table (branch_id uuid, shift_period text, amount numeric, balance_before numeric,
               balance_after numeric, deficit numeric, note text, occurred_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.user_profiles where id = auth.uid() and is_active
      and (lower(role::text) in ('owner','admin') or (lower(role::text) = 'accountant' and access_all_branches))
  ) then raise exception 'لا توجد صلاحية لإدارة كاش الفروع' using errcode = '42501'; end if;

  return query
    select m.branch_id, m.shift_period, m.amount, m.balance_before, m.balance_after, m.deficit, m.note, m.occurred_at
    from public.branch_cash_movements m
    where m.shift_date = p_date;
end;
$$;

create or replace function public.record_shift_cash_closing(
  p_request_id uuid, p_branch_id uuid, p_date date, p_shift text,
  p_expected numeric, p_taken numeric, p_kept numeric, p_note text
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  shop public.branches%rowtype;
  movement public.branch_cash_movements%rowtype;
  balance numeric;
  cash_counted numeric;
  difference numeric;
begin
  if not exists (
    select 1 from public.user_profiles where id = actor and is_active
      and (lower(role::text) in ('owner','admin') or (lower(role::text) = 'accountant' and access_all_branches))
  ) then raise exception 'لا توجد صلاحية لإدارة كاش الفروع' using errcode = '42501'; end if;

  if p_request_id is null or p_date is null or p_shift is null or p_shift not in ('morning','evening') then
    raise exception 'بيانات الوردية غير صحيحة';
  end if;
  if p_expected is null or p_expected::text in ('NaN','Infinity','-Infinity')
    or p_taken is null or p_taken::text in ('NaN','Infinity','-Infinity')
    or p_kept is null or p_kept::text in ('NaN','Infinity','-Infinity')
    or p_taken < 0 or p_kept < 0 or p_taken <> round(p_taken, 2) or p_kept <> round(p_kept, 2)
    or length(coalesce(p_note, '')) > 300 then
    raise exception 'اكتب مبلغًا صحيحًا من خانتين عشريتين بحد أقصى';
  end if;

  -- Treasury withdrawals acquire the same branch row lock.
  select * into shop from public.branches where id = p_branch_id and is_active for update;
  if not found then raise exception 'المحل غير متاح'; end if;

  select * into movement from public.branch_cash_movements where id = p_request_id;
  if found then
    if movement.actor_id <> actor or movement.branch_id <> p_branch_id
      or movement.shift_date is distinct from p_date or movement.shift_period is distinct from p_shift
      or movement.amount <> p_taken or movement.balance_before <> p_expected
      or movement.balance_after <> p_kept + least(p_expected, 0)
      or movement.note is distinct from btrim(coalesce(p_note, '')) then
      raise exception 'رقم الحركة مستخدم مسبقًا';
    end if;
    return to_jsonb(movement);
  end if;

  if p_date <> (current_timestamp at time zone 'Africa/Tripoli')::date then
    raise exception 'تسجيل السحب متاح لتاريخ اليوم بتوقيت ليبيا';
  end if;
  if exists (
    select 1 from public.branch_cash_movements
    where branch_id = p_branch_id and shift_date = p_date and shift_period = p_shift
  ) then raise exception 'تم إقفال هذه الوردية لهذا المحل'; end if;

  select coalesce(sum(case when t.direction = 'out' then -t.amount else t.amount end), 0)
  into balance from public.financial_transactions t
  where t.account = 'cash' and (t.branch_id = p_branch_id or (shop.code = 'MAIN' and t.branch_id is null));
  if balance <> p_expected then
    raise exception 'رصيد المحل تغيّر. حدّث الرصيد وراجع المبلغ قبل التأكيد.';
  end if;

  cash_counted := p_taken + p_kept;
  difference := cash_counted - greatest(balance, 0);
  insert into public.branch_cash_movements
    (id, branch_id, action, amount, balance_before, balance_after, deficit, note, actor_id, shift_date, shift_period)
  values
    (p_request_id, p_branch_id, 'receive', p_taken, balance, p_kept + least(balance, 0),
     greatest(-difference, 0), btrim(coalesce(p_note, '')), actor, p_date, p_shift)
  returning * into movement;

  if p_taken > 0 then
    insert into public.financial_transactions
      (branch_id, source_type, source_id, direction, account, amount, description, occurred_at)
    values (p_branch_id, 'branch_cash_movement', p_request_id::text, 'out', 'cash', p_taken,
      'استلام كاش الإدارة عند إقفال الوردية', movement.occurred_at);
  end if;
  if difference <> 0 then
    insert into public.financial_transactions
      (branch_id, source_type, source_id, direction, account, amount, description, occurred_at)
    values (p_branch_id, 'shift_cash_variance', p_request_id::text,
      case when difference < 0 then 'out' else 'in' end, 'cash', abs(difference),
      case when difference < 0 then 'عجز كاش عند إقفال الوردية' else 'زيادة كاش عند إقفال الوردية' end,
      movement.occurred_at);
  end if;

  return to_jsonb(movement);
end;
$$;

revoke all on function public.get_shift_cash_closings(date),
  public.record_shift_cash_closing(uuid, uuid, date, text, numeric, numeric, numeric, text) from public, anon;
grant execute on function public.get_shift_cash_closings(date),
  public.record_shift_cash_closing(uuid, uuid, date, text, numeric, numeric, numeric, text) to authenticated;

commit;
