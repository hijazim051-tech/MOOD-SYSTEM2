begin;

create table if not exists public.branch_cash_movements (
  id uuid primary key,
  branch_id uuid not null references public.branches(id),
  action text not null check (action in ('receive','withdraw')),
  amount numeric not null check (amount > 0),
  balance_before numeric not null,
  balance_after numeric not null,
  deficit numeric not null check (deficit >= 0),
  note text not null,
  actor_id uuid not null,
  occurred_at timestamptz not null default now()
);

alter table public.branch_cash_movements enable row level security;
revoke all on public.branch_cash_movements from public, anon, authenticated;

create or replace function public.get_cash_collection_summary()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.user_profiles
    where id = auth.uid() and is_active and (
      lower(role::text) in ('owner','admin')
      or (lower(role::text) = 'accountant' and access_all_branches)
    )
  ) then raise exception 'لا توجد صلاحية لإدارة كاش الفروع' using errcode = '42501'; end if;

  return jsonb_build_object(
    'branches', coalesce((
      select jsonb_agg(jsonb_build_object('id', branch.id, 'name', branch.name, 'cash', cash.balance)
        order by branch.name)
      from public.branches as branch
      cross join lateral (
        select coalesce(sum(case when t.direction = 'out' then -t.amount else t.amount end), 0) as balance
        from public.financial_transactions as t
        where t.account = 'cash' and (
          t.branch_id = branch.id or (branch.code = 'MAIN' and t.branch_id is null)
        )
      ) as cash
      where branch.is_active
    ), '[]'::jsonb),
    'received', coalesce((select sum(amount) from public.branch_cash_movements where action = 'receive'), 0),
    'history', coalesce((
      select jsonb_agg(to_jsonb(history) order by history.occurred_at desc, history.id desc)
      from (
        select m.id, b.name as branch_name, m.action, m.amount, m.balance_before,
          m.balance_after, m.deficit, m.note, m.occurred_at
        from public.branch_cash_movements as m
        join public.branches as b on b.id = m.branch_id
        order by m.occurred_at desc, m.id desc
        limit 20
      ) as history
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.record_branch_cash_movement(
  p_request_id uuid, p_branch_id uuid, p_action text, p_amount numeric, p_note text
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_branch public.branches%rowtype;
  v_movement public.branch_cash_movements%rowtype;
  v_amount numeric;
  v_balance numeric;
  v_deficit numeric;
begin
  if not exists (
    select 1 from public.user_profiles
    where id = v_actor and is_active and (
      lower(role::text) in ('owner','admin')
      or (lower(role::text) = 'accountant' and access_all_branches)
    )
  ) then raise exception 'لا توجد صلاحية لإدارة كاش الفروع' using errcode = '42501'; end if;

  if p_request_id is null or p_action is null or p_action not in ('receive','withdraw') then
    raise exception 'بيانات حركة الكاش غير صحيحة';
  end if;

  select * into v_branch from public.branches
  where id = p_branch_id and is_active for update;
  if not found then raise exception 'الفرع غير متاح'; end if;

  select * into v_movement from public.branch_cash_movements where id = p_request_id;
  if found then
    if v_movement.branch_id <> p_branch_id or v_movement.action <> p_action or v_movement.actor_id <> v_actor then
      raise exception 'رقم الحركة مستخدم مسبقًا';
    end if;
    return to_jsonb(v_movement);
  end if;

  select coalesce(sum(case when direction = 'out' then -amount else amount end), 0) into v_balance
  from public.financial_transactions
  where account = 'cash'
    and (branch_id = p_branch_id or (v_branch.code = 'MAIN' and branch_id is null));

  if p_amount is null or p_amount::text in ('NaN','Infinity','-Infinity')
    or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    raise exception 'اكتب مبلغًا صحيحًا من خانتين عشريتين بحد أقصى';
  end if;
  v_amount := p_amount;

  if p_action = 'receive' and (v_balance <= 0 or v_amount <> v_balance) then
    raise exception 'رصيد الكاش تغيّر أو ما فيش مبلغ موجب للاستلام. حدّث الصفحة وحاول من جديد.';
  end if;
  if p_action = 'withdraw' and (nullif(btrim(p_note), '') is null or length(p_note) > 300) then
    raise exception 'اكتب سبب السحب';
  end if;

  v_deficit := greatest(v_amount - greatest(v_balance, 0), 0);
  insert into public.branch_cash_movements
    (id, branch_id, action, amount, balance_before, balance_after, deficit, note, actor_id)
  values
    (p_request_id, p_branch_id, p_action, v_amount, v_balance, v_balance - v_amount,
     v_deficit, case when p_action = 'receive' then 'استلام كاش الإدارة' else btrim(p_note) end, v_actor)
  returning * into v_movement;

  insert into public.financial_transactions
    (branch_id, source_type, source_id, direction, account, amount, description, occurred_at)
  values (p_branch_id, 'branch_cash_movement', p_request_id::text, 'out', 'cash', v_amount,
    case when p_action = 'receive' then 'استلام كاش الإدارة'
      when v_deficit > 0 then 'سحب بعجز — ' || v_movement.note
      else 'سحب — ' || v_movement.note
    end, v_movement.occurred_at);

  return to_jsonb(v_movement);
end;
$$;

revoke all on function public.get_cash_collection_summary() from public, anon;
revoke all on function public.record_branch_cash_movement(uuid, uuid, text, numeric, text) from public, anon;
grant execute on function public.get_cash_collection_summary() to authenticated;
grant execute on function public.record_branch_cash_movement(uuid, uuid, text, numeric, text) to authenticated;
notify pgrst, 'reload schema';
commit;
