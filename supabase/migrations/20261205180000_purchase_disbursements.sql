begin;

create table if not exists public.purchase_disbursements (
  id uuid primary key,
  reference_no bigint generated always as identity unique,
  branch_id uuid not null references public.branches(id),
  supplier_id uuid references public.suppliers(id),
  buyer_id uuid not null references public.user_profiles(id),
  recipient text not null check (recipient in ('supplier','buyer')),
  reason text not null,
  created_at timestamptz not null default now(),
  check (recipient <> 'supplier' or supplier_id is not null)
);

create table if not exists public.purchase_disbursement_movements (
  id uuid primary key,
  disbursement_id uuid not null references public.purchase_disbursements(id),
  actor_id uuid not null references public.user_profiles(id),
  direction text not null check (direction in ('out','in')),
  account text not null check (account in ('cash','bank')),
  amount numeric not null check (amount > 0 and amount = round(amount,2)),
  payment_reference text unique,
  reason text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.purchase_disbursement_invoices (
  invoice_id uuid primary key references public.purchase_invoices(id),
  request_id uuid not null unique,
  disbursement_id uuid not null references public.purchase_disbursements(id),
  actor_id uuid not null references public.user_profiles(id),
  received_at timestamptz not null default now(),
  allocated numeric not null default 0 check (allocated >= 0)
);

alter table public.purchase_disbursements enable row level security;
alter table public.purchase_disbursement_movements enable row level security;
alter table public.purchase_disbursement_invoices enable row level security;
revoke all on public.purchase_disbursements, public.purchase_disbursement_movements, public.purchase_disbursement_invoices
from public, anon, authenticated;

create or replace function public.purchase_disbursement_access(p_branch uuid, p_buyer uuid, p_finance_only boolean)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.user_profiles u
    where u.id = auth.uid() and u.is_active
      and (u.branch_id = p_branch or u.access_all_branches or lower(u.role::text) in ('owner','admin'))
      and (lower(u.role::text) in ('owner','admin','accountant') or (not p_finance_only and u.id = p_buyer))
  );
$$;

create or replace function public.apply_purchase_disbursement_allocations(p_disbursement uuid)
returns void language sql security definer set search_path = '' as $$
  with available as (
    select coalesce(sum(case when direction='out' then amount else -amount end),0) as total
    from public.purchase_disbursement_movements where disbursement_id=p_disbursement
  ), due as (
    select l.invoice_id, i.grand_total,
      coalesce(sum(i.grand_total) over(order by l.received_at,l.invoice_id rows between unbounded preceding and 1 preceding),0) as prior
    from public.purchase_disbursement_invoices l
    join public.purchase_invoices i on i.id=l.invoice_id
    where l.disbursement_id=p_disbursement
  ), allocations as (
    update public.purchase_disbursement_invoices l
    set allocated=least(d.grand_total,greatest(a.total-d.prior,0))
    from due d cross join available a where l.invoice_id=d.invoice_id
    returning l.invoice_id,l.allocated
  )
  update public.purchase_invoices i set paid_amount=a.allocated
  from allocations a where i.id=a.invoice_id and i.paid_amount is distinct from a.allocated;
$$;

create or replace function public.sync_purchase_financial_transactions()
returns trigger language plpgsql security definer set search_path = '' as $$
declare r public.purchase_invoices%rowtype;
begin
  if tg_op='DELETE' then r:=old; else r:=new; end if;
  delete from public.financial_transactions where source_type='purchase_invoice' and source_id=r.id::text;
  if tg_op<>'DELETE' and coalesce(r.paid_amount,0)>0 and not exists(
    select 1 from public.purchase_disbursement_invoices where invoice_id=r.id
  ) then
    insert into public.financial_transactions(branch_id,source_type,source_id,direction,account,amount,description,occurred_at)
    values(r.branch_id,'purchase_invoice',r.id::text,'out',public.mood_account(r.payment_method),r.paid_amount,
      'فاتورة مشتريات '||coalesce(r.invoice_no,r.id::text),coalesce(r.created_at,now()));
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;

create or replace function public.guard_disbursement_invoice()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_allocated numeric;
begin
  if tg_op='INSERT' then
    if exists (select 1 from public.purchase_disbursements d where d.buyer_id=auth.uid() and d.branch_id=new.branch_id)
       and not public.purchase_disbursement_access(new.branch_id,null,true)
       and current_setting('mood.receiving_linked_invoice',true) is distinct from 'yes' then
      raise exception 'ربط حركة صرف سابقة وتأكيد الاستلام مطلوبان';
    end if;
    return new;
  end if;
  select allocated into v_allocated from public.purchase_disbursement_invoices where invoice_id=old.id;
  if found then
    if tg_op='DELETE' then raise exception 'الفاتورة مرتبطة بحركة صرف'; end if;
    if (to_jsonb(new)-array['paid_amount','remaining_amount','updated_at']) is distinct from
       (to_jsonb(old)-array['paid_amount','remaining_amount','updated_at'])
       or new.paid_amount is distinct from v_allocated
       or new.remaining_amount is distinct from greatest(new.grand_total-v_allocated,0) then
      raise exception 'راجع تسوية الصرف لتعديل هذه الفاتورة';
    end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;

drop trigger if exists trg_z_guard_disbursement_invoice on public.purchase_invoices;
create trigger trg_z_guard_disbursement_invoice before insert or update or delete on public.purchase_invoices
for each row execute function public.guard_disbursement_invoice();

create or replace function public.guard_standalone_supplier_payment()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  is_main boolean;
  legacy_due numeric;
  legacy_payments numeric;
begin
  select code='MAIN' into is_main from public.branches where id=new.branch_id;
  if not exists (
    select 1 from public.purchase_invoices i
    join public.purchase_disbursement_invoices l on l.invoice_id=i.id
    where i.supplier_id=new.supplier_id and i.branch_id=new.branch_id
  ) then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended(new.supplier_id::text || ':' || new.branch_id::text,4));
  select coalesce(sum(i.remaining_amount),0) into legacy_due
  from public.purchase_invoices i
  where i.supplier_id=new.supplier_id
    and (i.branch_id=new.branch_id or (is_main and i.branch_id is null))
    and not exists(select 1 from public.purchase_disbursement_invoices l where l.invoice_id=i.id);
  select coalesce(sum(p.amount),0) into legacy_payments from public.supplier_payments p
  where p.supplier_id=new.supplier_id and p.id is distinct from new.id
    and (p.branch_id=new.branch_id or (is_main and p.branch_id is null));
  if new.amount>greatest(legacy_due-legacy_payments,0) then
    raise exception 'جزء من الرصيد مرتبط بصرف مشتريات. سدّد هذا الجزء من صفحة التسويات';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_standalone_supplier_payment on public.supplier_payments;
create trigger trg_guard_standalone_supplier_payment
before insert or update of amount,supplier_id,branch_id on public.supplier_payments
for each row execute function public.guard_standalone_supplier_payment();

create or replace function public.record_purchase_disbursement(p_request uuid, p_input jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  d public.purchase_disbursements%rowtype;
  v_id uuid := coalesce((p_input->>'disbursement_id')::uuid, p_request);
  v_branch uuid := (p_input->>'branch_id')::uuid;
  v_supplier uuid := nullif(p_input->>'supplier_id','')::uuid;
  v_buyer uuid := (p_input->>'buyer_id')::uuid;
  v_direction text := coalesce(p_input->>'direction','out');
  v_account text := p_input->>'account';
  v_amount numeric := (p_input->>'amount')::numeric;
  v_reference text := nullif(lower(btrim(p_input->>'payment_reference')), '');
  v_reason text := nullif(btrim(p_input->>'reason'), '');
  v_unused numeric;
  v_existing public.purchase_disbursement_movements%rowtype;
begin
  if p_request is null or v_direction not in ('in','out') or v_account is null or v_account not in ('cash','bank')
     or v_amount is null or v_amount::text in ('NaN','Infinity','-Infinity') or v_amount <= 0
     or v_amount <> round(v_amount,2) or v_reason is null or length(v_reason)>500
     or (v_account='bank' and v_reference is null) or length(v_reference)>160 then
    raise exception 'راجع المبلغ والحساب والسبب والمرجع المصرفي';
  end if;
  if not public.purchase_disbursement_access(v_branch, null, true) then
    raise exception 'صرف المشتريات متاح للإدارة المالية في الفرع' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request::text, 1));
  select * into v_existing from public.purchase_disbursement_movements where id=p_request;
  if found then
    if v_existing.disbursement_id<>v_id or v_existing.actor_id<>auth.uid() or v_existing.amount<>v_amount
       or v_existing.direction<>v_direction or v_existing.account<>v_account or v_existing.reason<>v_reason
       or v_existing.payment_reference is distinct from v_reference then
      raise exception 'رقم طلب الصرف مستخدم لعملية أخرى';
    end if;
    return v_id;
  end if;
  if not exists(select 1 from public.branches where id=v_branch and is_active) then
    raise exception 'اختر فرعًا نشطًا';
  end if;
  if p_input->>'disbursement_id' is null then
    if v_direction<>'out' or not exists(select 1 from public.user_profiles u where u.id=v_buyer and u.is_active
      and (u.branch_id=v_branch or u.access_all_branches or lower(u.role::text) in ('owner','admin'))) then
      raise exception 'اختر مسؤول مشتريات لديه وصول للفرع';
    end if;
    if v_supplier is not null and not exists (select 1 from public.suppliers s
      where s.id=v_supplier and s.is_active and (s.branch_id is null or s.branch_id=v_branch)) then
      raise exception 'المورد غير متاح في الفرع';
    end if;
    insert into public.purchase_disbursements(id,branch_id,supplier_id,buyer_id,recipient,reason)
    values(v_id,v_branch,v_supplier,v_buyer,p_input->>'recipient',v_reason);
  end if;
  select * into d from public.purchase_disbursements where id=v_id and branch_id=v_branch for update;
  if not found then raise exception 'حركة الصرف غير موجودة في الفرع'; end if;
  if v_direction='in' then
    select coalesce(sum(case when direction='out' then amount else -amount end),0)
      - coalesce((select sum(i.grand_total) from public.purchase_disbursement_invoices l
        join public.purchase_invoices i on i.id=l.invoice_id where l.disbursement_id=v_id),0)
    into v_unused from public.purchase_disbursement_movements where disbursement_id=v_id;
    if v_amount>v_unused then raise exception 'المرتجع أكبر من الرصيد غير المسوّى'; end if;
  end if;
  insert into public.purchase_disbursement_movements(id,disbursement_id,actor_id,direction,account,amount,payment_reference,reason)
  values(p_request,v_id,auth.uid(),v_direction,v_account,v_amount,v_reference,v_reason);
  insert into public.financial_transactions(branch_id,source_type,source_id,direction,account,amount,description,occurred_at)
  values(v_branch,'purchase_disbursement',p_request::text,v_direction,v_account,v_amount,v_reason,now());
  perform public.apply_purchase_disbursement_allocations(v_id);
  return v_id;
end;
$$;

create or replace function public.receive_purchase_disbursement_invoice(p_request uuid, p_disbursement uuid, p_invoice jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  d public.purchase_disbursements%rowtype;
  v_id uuid;
  v_supplier uuid := (p_invoice->>'supplier_id')::uuid;
  v_supplier_name text;
  v_invoice_no text := nullif(btrim(p_invoice->>'invoice_no'),'');
  v_items jsonb := p_invoice->'items';
  v_delivery numeric := coalesce((p_invoice->>'delivery_cost')::numeric,0);
  v_other numeric := coalesce((p_invoice->>'other_costs')::numeric,0);
  v_item jsonb;
  v_total numeric := v_delivery + v_other;
begin
  select * into d from public.purchase_disbursements where id=p_disbursement for update;
  if not found or not public.purchase_disbursement_access(d.branch_id,d.buyer_id,false) then
    raise exception 'حركة الصرف غير متاحة لحسابك' using errcode='42501';
  end if;
  if (p_invoice->>'branch_id')::uuid is distinct from d.branch_id then raise exception 'الفرع لا يطابق حركة الصرف'; end if;
  select invoice_id into v_id from public.purchase_disbursement_invoices
  where request_id=p_request and disbursement_id=d.id and actor_id=auth.uid();
  if found then return v_id; end if;
  if p_request is null or (p_invoice->>'received')::boolean is distinct from true then raise exception 'أكّد استلام البضاعة أولًا'; end if;
  if v_invoice_no is null or length(v_invoice_no)>160 then raise exception 'أدخل رقم فاتورة المورد'; end if;
  if d.supplier_id is not null and d.supplier_id is distinct from v_supplier then raise exception 'المورد لا يطابق حركة الصرف'; end if;
  select name into strict v_supplier_name from public.suppliers
  where id=v_supplier and is_active and (branch_id is null or branch_id=d.branch_id);
  perform pg_advisory_xact_lock(hashtextextended(v_supplier::text || ':' || lower(v_invoice_no), 2));
  if exists(select 1 from public.purchase_invoices i where i.supplier_id=v_supplier and lower(btrim(i.invoice_no))=lower(v_invoice_no)) then
    raise exception 'رقم الفاتورة مسجّل بالفعل لهذا المورد';
  end if;
  if jsonb_typeof(v_items) is distinct from 'array' then raise exception 'أضف بنود الفاتورة'; end if;
  if jsonb_array_length(v_items) not between 1 and 250 or v_delivery<0 or v_other<0
      or v_delivery::text in ('NaN','Infinity','-Infinity') or v_other::text in ('NaN','Infinity','-Infinity') then
    raise exception 'راجع البنود ومصاريف الفاتورة';
  end if;
  for v_item in select value from jsonb_array_elements(v_items) loop
    if v_item->>'itemKind' is distinct from 'product_detail'
        or not exists(select 1 from public.product_details where id=(v_item->>'productDetailId')::bigint)
        or coalesce((v_item->>'quantity')::numeric,0)<=0 or (v_item->>'unitPurchasePrice')::numeric is null
        or (v_item->>'unitPurchasePrice')::numeric<0
        or coalesce((v_item->>'unitSellPrice')::numeric,0)<0
        or (v_item->>'quantity')::numeric::text in ('NaN','Infinity','-Infinity')
        or (v_item->>'unitPurchasePrice')::numeric::text in ('NaN','Infinity','-Infinity')
        or (v_item->>'unitSellPrice')::numeric::text in ('NaN','Infinity','-Infinity') then
      raise exception 'راجع الأصناف والكميات والأسعار';
    end if;
    v_total := v_total + (v_item->>'quantity')::numeric * (v_item->>'unitPurchasePrice')::numeric;
  end loop;
  if v_total <= 0 or v_total <> round(v_total, 2) then
    raise exception 'إجمالي الفاتورة لازم يكون أكبر من صفر وبخانتين عشريتين بحد أقصى';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(d.branch_id::text, 3));
  perform set_config('mood.receiving_linked_invoice','yes',true);
  v_id := public.save_purchase_invoice(d.branch_id,v_supplier,v_supplier_name,v_invoice_no,
    (p_invoice->>'invoice_date')::date,'credit',v_delivery,v_other,0,'cash',p_invoice->>'notes',v_items);
  for v_item in select value from jsonb_array_elements(v_items) loop
    update public.product_details set buy_price=(v_item->>'unitPurchasePrice')::numeric,
      sell_price=coalesce((v_item->>'unitSellPrice')::numeric,sell_price),
      unit_sell_price=coalesce((v_item->>'unitSellPrice')::numeric,unit_sell_price)
    where id=(v_item->>'productDetailId')::bigint;
  end loop;
  insert into public.purchase_disbursement_invoices(invoice_id,request_id,disbursement_id,actor_id)
  values(v_id,p_request,d.id,auth.uid());
  perform set_config('mood.receiving_linked_invoice','no',true);
  perform public.apply_purchase_disbursement_allocations(d.id);
  return v_id;
end;
$$;

create or replace function public.list_purchase_disbursements(p_branch uuid default null)
returns table(
  id uuid, reference text, branch_id uuid, branch_name text, supplier_id uuid, supplier_name text,
  buyer_name text, recipient text, created_at timestamptz, spent numeric, returned numeric,
  invoice_total numeric, unsettled numeric, due numeric, status text, reason text
) language sql stable security definer set search_path = '' as $$
  select d.id,'PAY-'||lpad(d.reference_no::text,greatest(6,length(d.reference_no::text)),'0'),
    d.branch_id,b.name,d.supplier_id,coalesce(s.name,i.suppliers,''),coalesce(u.full_name,''),d.recipient,d.created_at,
    m.spent,m.returned,i.total,greatest(m.spent-m.returned-i.total,0),greatest(i.total-m.spent+m.returned,0),
    case when m.spent-m.returned=i.total then 'complete'
         when m.spent-m.returned<i.total then 'due' else 'pending' end,d.reason
  from public.purchase_disbursements d
  join public.branches b on b.id=d.branch_id
  join public.user_profiles u on u.id=d.buyer_id
  left join public.suppliers s on s.id=d.supplier_id
  cross join lateral (
    select coalesce(sum(amount) filter(where direction='out'),0) as spent,
      coalesce(sum(amount) filter(where direction='in'),0) as returned
    from public.purchase_disbursement_movements where disbursement_id=d.id
  ) m
  cross join lateral (
    select coalesce(sum(pi.grand_total),0) as total,
      string_agg(distinct pi.supplier_name_snapshot, '، ') as suppliers
    from public.purchase_disbursement_invoices l join public.purchase_invoices pi on pi.id=l.invoice_id
    where l.disbursement_id=d.id
  ) i
  where (p_branch is null or d.branch_id=p_branch)
    and public.purchase_disbursement_access(d.branch_id,d.buyer_id,false)
  order by d.reference_no desc;
$$;

create or replace function public.requires_purchase_disbursement(p_branch uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.purchase_disbursements d where d.buyer_id=auth.uid() and d.branch_id=p_branch
  ) and not public.purchase_disbursement_access(p_branch,null,true);
$$;

create or replace function public.purchase_disbursement_audit(p_disbursement uuid)
returns table(event_at timestamptz, actor text, event_name text, amount numeric, detail text)
language sql stable security definer set search_path = '' as $$
  with target as (
    select d.id from public.purchase_disbursements d where d.id=p_disbursement
      and public.purchase_disbursement_access(d.branch_id,d.buyer_id,false)
  )
  select m.created_at, coalesce(u.full_name,''), case when m.direction='in' then 'إرجاع' else 'صرف' end,
    m.amount, concat_ws(' · ', case when m.account='bank' then 'مصرف' else 'كاش' end,m.payment_reference,m.reason)
  from target d join public.purchase_disbursement_movements m on m.disbursement_id=d.id
    join public.user_profiles u on u.id=m.actor_id
  union all
  select l.received_at,coalesce(u.full_name,''),'استلام وربط فاتورة',i.grand_total,
    concat_ws(' · ',i.invoice_no,i.supplier_name_snapshot)
  from target d join public.purchase_disbursement_invoices l on l.disbursement_id=d.id
    join public.purchase_invoices i on i.id=l.invoice_id
    join public.user_profiles u on u.id=l.actor_id
  order by 1 desc;
$$;

revoke execute on function public.purchase_disbursement_access(uuid,uuid,boolean),
 public.apply_purchase_disbursement_allocations(uuid),
 public.record_purchase_disbursement(uuid,jsonb), public.receive_purchase_disbursement_invoice(uuid,uuid,jsonb),
 public.list_purchase_disbursements(uuid), public.requires_purchase_disbursement(uuid),
 public.purchase_disbursement_audit(uuid) from public, anon;
revoke execute on function public.apply_purchase_disbursement_allocations(uuid) from authenticated;
grant execute on function public.record_purchase_disbursement(uuid,jsonb),
 public.receive_purchase_disbursement_invoice(uuid,uuid,jsonb), public.list_purchase_disbursements(uuid),
 public.requires_purchase_disbursement(uuid), public.purchase_disbursement_audit(uuid) to authenticated;

notify pgrst,'reload schema';
commit;
