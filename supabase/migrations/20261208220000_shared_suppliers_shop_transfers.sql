begin;

alter table public.suppliers add column if not exists branch_id uuid references public.branches(id);
alter table public.suppliers alter column branch_id drop not null, alter column branch_id drop default;
update public.suppliers set branch_id = null where branch_id is not null;

drop policy if exists shared_suppliers_read on public.suppliers;
create policy shared_suppliers_read on public.suppliers for select to authenticated
using (branch_id is null and public.current_profile_role() is not null);

drop policy if exists shared_suppliers_insert on public.suppliers;
create policy shared_suppliers_insert on public.suppliers for insert to authenticated
with check (branch_id is null and public.current_profile_role() is not null);

drop policy if exists shared_suppliers_update on public.suppliers;
create policy shared_suppliers_update on public.suppliers for update to authenticated
using (branch_id is null and public.current_profile_role() is not null)
with check (branch_id is null and public.current_profile_role() is not null);

CREATE OR REPLACE FUNCTION public.save_consumable_purchase_invoice(
  p_branch_id uuid, p_supplier_id uuid, p_supplier_name text,
  p_invoice_no text, p_invoice_date date, p_category text,
  p_description text, p_quantity numeric, p_unit_cost numeric,
  p_payment_method text, p_paid_amount numeric, p_notes text
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_id uuid;
  v_total numeric;
  v_paid numeric;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'يجب تسجيل الدخول'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.user_profiles WHERE id=auth.uid() AND is_active AND public.can_access_branch(p_branch_id)) THEN
    RAISE EXCEPTION 'لا تملك صلاحية الشراء لهذا الفرع';
  END IF;
  IF p_branch_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.branches WHERE id=p_branch_id) THEN
    RAISE EXCEPTION 'الفرع غير صحيح';
  END IF;
  IF p_supplier_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.suppliers WHERE id=p_supplier_id AND is_active AND (branch_id IS NULL OR branch_id=p_branch_id)
  ) THEN RAISE EXCEPTION 'المورد غير موجود في الفرع'; END IF;
  IF p_category NOT IN ('الورد الصناعي','النسترو','لوازم التغليف') THEN
    RAISE EXCEPTION 'فئة المواد غير صحيحة';
  END IF;
  IF nullif(btrim(p_description),'') IS NULL OR p_quantity IS NULL OR p_quantity<=0
     OR p_unit_cost IS NULL OR p_unit_cost<=0 THEN
    RAISE EXCEPTION 'الوصف والكمية وسعر الشراء مطلوبين';
  END IF;
  v_total := round(p_quantity*p_unit_cost, 2);
  v_paid := coalesce(p_paid_amount,0);
  IF v_paid<0 OR v_paid>v_total THEN RAISE EXCEPTION 'المبلغ المدفوع غير صحيح'; END IF;
  INSERT INTO public.purchase_invoices (
    branch_id,supplier_id,supplier_name_snapshot,invoice_no,invoice_date,purchase_mode,
    items_subtotal,delivery_cost,other_costs,grand_total,paid_amount,remaining_amount,payment_method,notes
  ) VALUES (
    p_branch_id,p_supplier_id,p_supplier_name,coalesce(p_invoice_no,''),coalesce(p_invoice_date,current_date),
    CASE WHEN v_paid=0 THEN 'credit' WHEN v_paid=v_total THEN 'cash' ELSE 'mixed' END,
    v_total,0,0,v_total,v_paid,v_total-v_paid,coalesce(p_payment_method,'cash'),coalesce(p_notes,'')
  ) RETURNING id INTO v_id;
  INSERT INTO public.purchase_invoice_items (
    purchase_invoice_id,item_kind,product_detail_id,item_name_snapshot,detail_name_snapshot,
    quantity,unit_purchase_price,allocated_delivery_cost,allocated_other_cost,effective_unit_cost,line_subtotal,notes
  ) VALUES (
    v_id,'consumable',NULL,p_category,btrim(p_description),
    p_quantity,p_unit_cost,0,0,p_unit_cost,v_total,coalesce(p_notes,'')
  );
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.save_consumable_purchase_invoice(uuid,uuid,text,text,date,text,text,numeric,numeric,text,numeric,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.save_consumable_purchase_invoice(uuid,uuid,text,text,date,text,text,numeric,numeric,text,numeric,text) TO authenticated;
NOTIFY pgrst, 'reload schema';

create table if not exists public.branch_money_transfers (
  id uuid primary key,
  from_branch_id uuid not null references public.branches(id),
  to_branch_id uuid not null references public.branches(id),
  account text not null check (account in ('cash','bank')),
  amount numeric not null check (amount > 0),
  note text not null default '',
  actor_id uuid not null,
  occurred_at timestamptz not null default now(),
  check (from_branch_id <> to_branch_id)
);

alter table public.branch_money_transfers enable row level security;
revoke all on public.branch_money_transfers from public, anon, authenticated;
grant select on public.branch_money_transfers to authenticated;
drop policy if exists branch_money_transfers_read on public.branch_money_transfers;
create policy branch_money_transfers_read on public.branch_money_transfers for select to authenticated
using (exists (
  select 1 from public.user_profiles where id = auth.uid() and is_active
    and lower(role::text) in ('owner','admin')
));

create or replace function public.transfer_branch_money(
  p_request_id uuid, p_from_branch uuid, p_to_branch uuid, p_account text,
  p_amount numeric, p_note text
)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_transfer public.branch_money_transfers%rowtype;
  v_branch_count integer;
  v_balance numeric;
  v_note text := coalesce(btrim(p_note), '');
begin
  if not exists (
    select 1 from public.user_profiles where id = v_actor and is_active
      and lower(role::text) in ('owner','admin')
  ) then raise exception 'لا توجد صلاحية لنقل أموال المحلات' using errcode = '42501'; end if;

  if p_request_id is null or p_from_branch is null or p_to_branch is null
    or p_from_branch = p_to_branch or p_account is null or p_account not in ('cash','bank')
    or p_amount is null or p_amount::text in ('NaN','Infinity','-Infinity')
    or p_amount <= 0 or p_amount <> round(p_amount, 2) or length(v_note) > 300 then
    raise exception 'راجع المحلين والحساب والمبلغ والملاحظة';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text, 8));
  select * into v_transfer from public.branch_money_transfers where id = p_request_id;
  if found then
    if (v_transfer.actor_id,v_transfer.from_branch_id,v_transfer.to_branch_id,
        v_transfer.account,v_transfer.amount,v_transfer.note)
       is distinct from (v_actor,p_from_branch,p_to_branch,p_account,p_amount,v_note) then
      raise exception 'رقم العملية مستخدم لحركة مختلفة';
    end if;
    return p_request_id;
  end if;

  perform id from public.branches
  where id in (p_from_branch,p_to_branch) and is_active order by id for update;
  get diagnostics v_branch_count = row_count;
  if v_branch_count <> 2 then raise exception 'أحد المحلين غير متاح'; end if;

  select coalesce(sum(case t.direction when 'out' then -t.amount else t.amount end), 0)
    into v_balance
  from public.financial_transactions t
  join public.branches b on b.id = p_from_branch
  where t.account = p_account
    and (t.branch_id = b.id or (b.code = 'MAIN' and t.branch_id is null));

  if p_amount > v_balance then raise exception 'رصيد المحل المرسل غير كافٍ. الرصيد: % د.ل', v_balance; end if;

  insert into public.branch_money_transfers
    (id,from_branch_id,to_branch_id,account,amount,note,actor_id)
  values (p_request_id,p_from_branch,p_to_branch,p_account,p_amount,v_note,v_actor)
  returning * into v_transfer;

  insert into public.financial_transactions
    (branch_id,source_type,source_id,direction,account,amount,description,occurred_at)
  values
    (p_from_branch,'branch_money_transfer',p_request_id::text,'out',p_account,p_amount,
      'نقل أموال إلى ' || (select name from public.branches where id = p_to_branch),v_transfer.occurred_at),
    (p_to_branch,'branch_money_transfer',p_request_id::text,'in',p_account,p_amount,
      'نقل أموال من ' || (select name from public.branches where id = p_from_branch),v_transfer.occurred_at);

  return p_request_id;
end;
$$;

revoke all on function public.transfer_branch_money(uuid,uuid,uuid,text,numeric,text) from public, anon;
grant execute on function public.transfer_branch_money(uuid,uuid,uuid,text,numeric,text) to authenticated;
notify pgrst, 'reload schema';
commit;
