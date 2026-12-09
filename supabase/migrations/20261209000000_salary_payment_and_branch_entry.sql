begin;

create table if not exists public.employee_salary_payments (
  id uuid primary key,
  employee_id uuid not null references public.user_profiles(id),
  branch_id uuid not null references public.branches(id),
  period_start date not null,
  period_end date not null check(period_end>=period_start),
  report_net numeric not null,
  extra_deduction numeric not null check(extra_deduction>=0),
  deduction_reason text,
  bonus numeric not null check(bonus>=0),
  bonus_reason text,
  amount numeric not null check(amount>=0),
  account text not null check(account in ('cash','bank')),
  paid_by uuid not null references public.user_profiles(id),
  paid_at timestamptz not null default now()
);
alter table public.employee_salary_payments enable row level security;
revoke all on public.employee_salary_payments from public,anon,authenticated;
grant select on public.employee_salary_payments to authenticated;
drop policy if exists payroll_payments_read on public.employee_salary_payments;
create policy payroll_payments_read on public.employee_salary_payments for select to authenticated
using(public.can_manage_employee_payroll());
create index if not exists employee_salary_payments_period
on public.employee_salary_payments(employee_id,period_start,period_end);

create or replace function public.guard_salary_ledger()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if current_user = 'authenticated' and
     ((tg_op <> 'INSERT' and old.source_type='employee_salary')
       or (tg_op <> 'DELETE' and new.source_type='employee_salary')) then
    raise exception 'قيد المرتب ينشأ من كشف المرتب فقط';
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;
drop trigger if exists guard_salary_ledger on public.financial_transactions;
create trigger guard_salary_ledger before insert or update or delete on public.financial_transactions
for each row execute function public.guard_salary_ledger();

create or replace function public.pay_employee_salary(
  p_id uuid,p_employee uuid,p_from date,p_to date,p_account text,p_expected_net numeric,
  p_deduction numeric,p_deduction_reason text,p_bonus numeric,p_bonus_reason text
)
returns public.employee_salary_payments
language plpgsql security definer set search_path = ''
as $$
declare
  v_payment public.employee_salary_payments;
  v_branch public.branches;
  v_net numeric;
  v_amount numeric;
  v_balance numeric;
  v_deduction_reason text:=nullif(btrim(p_deduction_reason),'');
  v_bonus_reason text:=nullif(btrim(p_bonus_reason),'');
begin
  if not public.can_manage_employee_payroll() then raise exception 'لا توجد صلاحية لدفع المرتب'; end if;
  if p_id is null or p_employee is null or p_from is null or p_to is null or p_from>p_to
    or p_to>(now() at time zone 'Africa/Tripoli')::date
    or p_account is null or p_account not in ('cash','bank')
    or p_expected_net is null or p_deduction is null or p_bonus is null
    or p_deduction::text in ('NaN','Infinity','-Infinity') or p_bonus::text in ('NaN','Infinity','-Infinity')
    or p_deduction<0 or p_bonus<0 or p_deduction<>round(p_deduction,2) or p_bonus<>round(p_bonus,2)
    or (p_deduction>0 and v_deduction_reason is null) or length(v_deduction_reason)>300 or length(v_bonus_reason)>300
  then raise exception 'راجع الفترة والحساب والمبالغ وسبب الخصم'; end if;

  perform pg_advisory_xact_lock(hashtextextended(p_id::text,52));
  perform pg_advisory_xact_lock(hashtextextended(p_employee::text,53));
  select * into v_payment from public.employee_salary_payments where id=p_id;
  if found then
    if (v_payment.employee_id,v_payment.period_start,v_payment.period_end,v_payment.account,v_payment.report_net,
        v_payment.extra_deduction,v_payment.deduction_reason,v_payment.bonus,v_payment.bonus_reason,v_payment.paid_by)
      is distinct from (p_employee,p_from,p_to,p_account,p_expected_net,p_deduction,v_deduction_reason,p_bonus,v_bonus_reason,auth.uid())
    then raise exception 'رقم الدفع مستخدم لعملية أخرى'; end if;
    return v_payment;
  end if;
  if exists(select 1 from public.employee_salary_payments where employee_id=p_employee and period_start<=p_to and period_end>=p_from)
  then raise exception 'الفترة تتداخل مع مرتب مدفوع مسبقًا. اختر فترة غير مدفوعة'; end if;

  select b.* into v_branch from public.branches b join public.user_profiles u on u.branch_id=b.id
  where u.id=p_employee and b.is_active for update of b;
  if not found then raise exception 'حدد محلًا نشطًا للموظف'; end if;
  v_net := (public.get_employee_period_payroll(p_employee,p_from,p_to)->>'net')::numeric;
  if v_net is null then raise exception 'أكمل بيانات المرتب والدوام قبل الدفع'; end if;
  if v_net is distinct from p_expected_net then raise exception 'كشف المرتب تغيّر. حدّث الكشف قبل الدفع'; end if;
  v_amount:=round(v_net-p_deduction+p_bonus,2);
  if v_amount<0 then raise exception 'صافي الدفع أقل من صفر'; end if;
  select coalesce(sum(case when direction='out' then -amount else amount end),0) into v_balance
  from public.financial_transactions where account=p_account
    and (branch_id=v_branch.id or (v_branch.code='MAIN' and branch_id is null));
  if v_amount>0 and v_amount>v_balance then raise exception 'رصيد الحساب غير كافٍ. المتاح % د.ل',v_balance; end if;

  insert into public.employee_salary_payments
    (id,employee_id,branch_id,period_start,period_end,report_net,extra_deduction,deduction_reason,bonus,bonus_reason,amount,account,paid_by)
    values(p_id,p_employee,v_branch.id,p_from,p_to,v_net,p_deduction,v_deduction_reason,p_bonus,v_bonus_reason,v_amount,p_account,auth.uid())
    returning * into v_payment;
  if v_amount>0 then
    insert into public.financial_transactions(branch_id,source_type,source_id,direction,account,amount,description,occurred_at)
    select v_branch.id,'employee_salary',p_id::text,'out',p_account,v_amount,
      concat('دفع مرتب ',coalesce(u.full_name,u.username,''),' · ',p_from,' إلى ',p_to),v_payment.paid_at
    from public.user_profiles u where u.id=p_employee;
  end if;
  return v_payment;
end;
$$;
revoke all on function public.pay_employee_salary(uuid,uuid,date,date,text,numeric,numeric,text,numeric,text) from public,anon;
grant execute on function public.pay_employee_salary(uuid,uuid,date,date,text,numeric,numeric,text,numeric,text) to authenticated;

create or replace function public.get_management_branch_entry()
returns table(branch_id uuid,cash numeric,bank numeric,packing bigint,ready bigint,low_stock bigint)
language sql stable security definer set search_path = ''
as $$
  select b.id,
    coalesce(t.cash,0), coalesce(t.bank,0), o.packing,o.ready,s.low_stock
  from public.branches b
  join public.user_profiles u on u.id=auth.uid() and u.is_active
  cross join lateral (
    select sum(case when direction='out' then -amount else amount end) filter (where account='cash') as cash,
           sum(case when direction='out' then -amount else amount end) filter (where account='bank') as bank
    from public.financial_transactions t where t.branch_id=b.id or (b.code='MAIN' and t.branch_id is null)
  ) t
  cross join lateral (
    select count(*) filter(where status::text='packaging') as packing,
           count(*) filter(where status::text='ready') as ready
    from public.orders o where o.branch_id=b.id or (b.code='MAIN' and o.branch_id is null)
  ) o
  cross join lateral (
    select count(*) as low_stock from public.branch_product_stock s
    where s.branch_id=b.id and s.alert_limit>0 and s.stock<=s.alert_limit
  ) s
  where b.is_active and lower(u.role::text) in ('owner','admin','manager','accountant')
    and (lower(u.role::text) in ('owner','admin') or u.access_all_branches or u.branch_id=b.id)
$$;
revoke all on function public.get_management_branch_entry() from public,anon;
grant execute on function public.get_management_branch_entry() to authenticated;

create or replace function public.add_product_variant_for_branch(
  p_product bigint,p_branch uuid,p_name text,p_stock numeric,p_alert numeric,p_important boolean
)
returns bigint language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
  v_name text:=nullif(btrim(p_name),'');
begin
  if not exists(
    select 1 from public.user_profiles u where u.id=auth.uid() and u.is_active and
      (lower(u.role::text) in ('owner','admin') or (
        (u.access_all_branches or u.branch_id=p_branch) and coalesce(
          (select o.allowed from public.user_permission_overrides o join public.app_permissions p on p.id=o.permission_id
            where o.user_id=u.id and p.code='page.items'),
          exists(select 1 from public.role_permissions r join public.app_permissions p on p.id=r.permission_id
            where r.role_id=u.role_id and p.code='page.items'))))
  ) then raise exception 'لا توجد صلاحية لإضافة لون لهذا المحل'; end if;
  if v_name is null or length(v_name)>120 or p_stock is null or p_alert is null
    or p_stock::text in ('NaN','Infinity','-Infinity') or p_alert::text in ('NaN','Infinity','-Infinity')
    or p_stock<0 or p_alert<0 then raise exception 'راجع اسم اللون والكمية وحد التنبيه'; end if;
  if not exists(select 1 from public.branches where id=p_branch and is_active) then raise exception 'اختار محلًا نشطًا'; end if;
  perform id from public.products where id=p_product for update;
  if not found then raise exception 'المنتج غير موجود'; end if;

  select id into v_id from public.product_details where product_id=p_product and lower(btrim(name))=lower(v_name) order by id limit 1;
  if found then
    if exists(select 1 from public.branch_product_stock where branch_id=p_branch and product_detail_id=v_id)
    then raise exception 'اللون موجود في هذا المحل. عدّله من التفاصيل'; end if;
  else
    insert into public.product_details(product_id,name,stock,buy_price,sell_price,unit_sell_price,average_unit_cost,alert_limit,is_important)
      values(p_product,v_name,0,0,0,0,0,0,coalesce(p_important,false)) returning id into v_id;
  end if;
  insert into public.branch_product_stock(branch_id,product_detail_id,stock,alert_limit,average_unit_cost)
    values(p_branch,v_id,p_stock,p_alert,0);
  if p_stock>0 then
    insert into public.inventory_movements(product_detail_id,branch_id,movement_type,quantity,balance_after,
      unit_cost,unit_price,reference_table,notes,created_at)
    values(v_id,p_branch,'opening_balance',p_stock,p_stock,0,0,'product_details','رصيد افتتاحي عند إضافة اللون',now());
  end if;
  return v_id;
end;
$$;
revoke all on function public.add_product_variant_for_branch(bigint,uuid,text,numeric,numeric,boolean) from public,anon;
grant execute on function public.add_product_variant_for_branch(bigint,uuid,text,numeric,numeric,boolean) to authenticated;
notify pgrst,'reload schema';
commit;
