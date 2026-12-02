begin;

alter table public.orders add column if not exists auto_allocate_reservation boolean not null default false;

create or replace function public.save_built_order(p_order jsonb, p_lines jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_item_id public.order_items.id%type;
  v_custom_id public.order_custom_items.id%type;
  v_detail_id public.branch_product_stock.product_detail_id%type;
  v_available public.branch_product_stock.stock%type;
  v_required public.branch_product_stock.stock%type;
  v_line jsonb;
  v_movement record;
begin
  if p_order->>'branch_id' is null then
    raise exception 'حدد فرع الطلب';
  end if;
  if jsonb_typeof(p_lines) is distinct from 'array' then
    raise exception 'بيانات بنود الطلب غير صحيحة';
  end if;
  if jsonb_array_length(p_lines) = 0 then
    raise exception 'يجب إضافة بند واحد على الأقل';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_lines) as l(value)
    cross join lateral jsonb_array_elements(l.value->'components') as c(value)
    where coalesce((c.value->>'quantity')::numeric, 0) <= 0
  ) then
    raise exception 'كمية مكون الطلب غير صحيحة';
  end if;

  p_order := p_order - 'auto_allocate_reservation';
  if coalesce((p_order->>'allow_stock_shortage')::boolean, false)
     and p_order->>'status' is distinct from 'reserved' then
    for v_movement in
      select (c.value->>'product_detail_id')::bigint as detail_id,
             sum((c.value->>'quantity')::numeric) as quantity
      from jsonb_array_elements(p_lines) as l(value)
      cross join lateral jsonb_array_elements(l.value->'components') as c(value)
      where c.value->>'product_detail_id' is not null
        and not coalesce((c.value->>'is_external')::boolean, false)
      group by 1 order by 1
    loop
      select s.stock into v_available
      from public.branch_product_stock s
      where s.branch_id = (p_order->>'branch_id')::uuid
        and s.product_detail_id = v_movement.detail_id
      for update;
      if coalesce(v_available, 0) < v_movement.quantity then
        p_order := p_order || '{"status":"reserved","inventory_allocated":false,"inventory_allocated_at":null,"auto_allocate_reservation":true}'::jsonb;
        exit;
      end if;
    end loop;
  end if;

  insert into public.orders (
    order_number, customer_name, customer_phone, recipient_phone, occasion, delivery_date,
    delivery_time, delivery_address, products_total, cost_total, profit, delivery_fee,
    discount, paid_amount, remaining_amount, payment_method, cash_amount, bank_amount,
    transfer_amount, balance_amount, deposit_method, deposit_amount, delivery_paid_cash,
    delivery_payment_method, delivery_status, delivery_driver_name, delivery_company_name,
    shop_income, delivery_cash_expense, total, notes, status, inventory_allocated,
    inventory_allocated_at, branch_id, auto_allocate_reservation
  )
  select
    r.order_number, r.customer_name, r.customer_phone, r.recipient_phone, r.occasion,
    r.delivery_date, r.delivery_time, r.delivery_address, r.products_total, r.cost_total,
    r.profit, r.delivery_fee, r.discount, r.paid_amount, r.remaining_amount,
    r.payment_method, r.cash_amount, r.bank_amount, r.transfer_amount, r.balance_amount,
    r.deposit_method, r.deposit_amount, r.delivery_paid_cash, r.delivery_payment_method,
    r.delivery_status, r.delivery_driver_name, r.delivery_company_name, r.shop_income,
    r.delivery_cash_expense, r.total, r.notes, r.status, r.inventory_allocated,
    r.inventory_allocated_at, r.branch_id, coalesce(r.auto_allocate_reservation,false)
  from jsonb_populate_record(null::public.orders, p_order) as r
  returning * into v_order;

  for v_line in select value from jsonb_array_elements(p_lines)
  loop
    insert into public.order_items (
      order_id, branch_id, item_name, item_type, size, quantity, unit_price, total_price,
      template_id, title, sell_price, cost_price, profit, notes, content_value,
      packaging_status
    )
    select
      v_order.id, v_order.branch_id, r.item_name, r.item_type, r.size, r.quantity,
      r.unit_price, r.total_price, r.template_id, r.title, r.sell_price, r.cost_price,
      r.profit, r.notes, r.content_value, r.packaging_status
    from jsonb_populate_record(null::public.order_items, v_line->'item') as r
    returning id into v_item_id;

    insert into public.order_custom_items (
      order_id, item_type, template_id, title, sell_price, cost_price, profit, notes
    )
    select
      v_order.id, r.item_type, r.template_id, r.title, r.sell_price, r.cost_price, r.profit,
      r.notes
    from jsonb_populate_record(null::public.order_custom_items, v_line->'custom_item') as r
    returning id into v_custom_id;

    insert into public.order_item_wrapping_options (
      order_item_id, product_detail_id, material_name, actual_quantity, confirmed_at,
      confirmed_by
    )
    select
      v_item_id, r.product_detail_id, r.material_name, r.actual_quantity, r.confirmed_at,
      r.confirmed_by
    from jsonb_populate_recordset(
      null::public.order_item_wrapping_options, coalesce(v_line->'wrapping', '[]'::jsonb)
    ) as r;

    insert into public.order_custom_item_components (
      custom_item_id, product_detail_id, component_name, section, quantity, unit_cost,
      unit_price, total_cost, total_price, is_external
    )
    select
      v_custom_id, r.product_detail_id, r.component_name, r.section, r.quantity,
      r.unit_cost, r.unit_price, r.total_cost, r.total_price, r.is_external
    from jsonb_populate_recordset(
      null::public.order_custom_item_components, coalesce(v_line->'components', '[]'::jsonb)
    ) as r;

    insert into public.order_item_external_contents (
      order_item_id, item_name, description, quantity, unit_cost, unit_sell_price,
      supplier_name, notes, payment_method
    )
    select
      v_item_id, r.item_name, r.description, r.quantity, r.unit_cost, r.unit_sell_price,
      r.supplier_name, r.notes, r.payment_method
    from jsonb_populate_recordset(
      null::public.order_item_external_contents, coalesce(v_line->'external_contents', '[]'::jsonb)
    ) as r;
  end loop;

  if v_order.status is distinct from 'reserved' then
    -- Lock stock in a consistent order before checking and deducting each quantity.
    for v_movement in
      select (c.value->>'product_detail_id')::bigint as detail_id,
             sum((c.value->>'quantity')::numeric) as quantity,
             min(c.value->>'component_name') as material_name
      from jsonb_array_elements(p_lines) as l(value)
      cross join lateral jsonb_array_elements(l.value->'components') as c(value)
      where c.value->>'product_detail_id' is not null
        and not coalesce((c.value->>'is_external')::boolean, false)
      group by 1
      order by 1
    loop
      v_detail_id := v_movement.detail_id;
      v_required := v_movement.quantity;
      select s.stock into v_available
        from public.branch_product_stock as s
        where s.branch_id = v_order.branch_id and s.product_detail_id = v_detail_id
        for update;
      if coalesce(v_available, 0) < v_required then
        raise exception 'مخزون الفرع غير كافٍ للمادة: % (المطلوب: %، المتوفر: %)',
          v_movement.material_name, v_required, coalesce(v_available, 0);
      end if;

      perform public.adjust_branch_stock(
        p_branch_id => v_order.branch_id,
        p_product_detail_id => v_detail_id,
        p_quantity_change => -v_required,
        p_movement_type => 'order_sale',
        p_reference_type => 'order',
        p_reference_id => v_order.id::text,
        p_notes => 'خصم مكونات الطلب ' || coalesce(v_order.order_number, v_order.id::text)
      );
    end loop;
  end if;

  return to_jsonb(v_order);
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

  if p_request_id is null or p_action is null or p_action not in ('receive','withdraw','withdraw_deficit') then
    raise exception 'بيانات حركة الكاش غير صحيحة';
  end if;

  select * into v_branch from public.branches
  where id = p_branch_id and is_active for update;
  if not found then raise exception 'الفرع غير متاح'; end if;

  select * into v_movement from public.branch_cash_movements where id = p_request_id;
  if found then
    if v_movement.branch_id <> p_branch_id or v_movement.action <> (case when p_action = 'withdraw_deficit' then 'withdraw' else p_action end) or v_movement.actor_id <> v_actor then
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
  if p_action in ('withdraw','withdraw_deficit') and (nullif(btrim(p_note), '') is null or length(p_note) > 300) then
    raise exception 'اكتب سبب السحب';
  end if;

  v_deficit := greatest(v_amount - greatest(v_balance, 0), 0);
  if p_action = 'withdraw_deficit' and v_deficit <= 0 then
    raise exception 'المبلغ متوفر بالكامل. استعمل سحب الكاش العادي.';
  end if;
  if p_action = 'withdraw' and v_deficit > 0 then
    raise exception 'المبلغ أكبر من رصيد الكاش. استعمل سحب بعجز.';
  end if;
  insert into public.branch_cash_movements
    (id, branch_id, action, amount, balance_before, balance_after, deficit, note, actor_id)
  values
    (p_request_id, p_branch_id, case when p_action = 'withdraw_deficit' then 'withdraw' else p_action end, v_amount, v_balance, v_balance - v_amount,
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

create table if not exists public.reservation_stock_holds (
  order_id bigint not null references public.orders(id) on delete cascade,
  product_detail_id bigint not null,
  quantity numeric not null check (quantity > 0),
  primary key (order_id, product_detail_id)
);
alter table public.reservation_stock_holds enable row level security;
revoke all on public.reservation_stock_holds from public, anon, authenticated;
grant select on public.reservation_stock_holds to authenticated;
drop policy if exists reservation_holds_read on public.reservation_stock_holds;
create policy reservation_holds_read on public.reservation_stock_holds for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id));

create or replace function public.allocate_reservation_stock(p_order_id bigint)
returns jsonb
language plpgsql set search_path = ''
as $$
declare
  booking public.orders%rowtype;
  line record;
  v_stock numeric;
  v_take numeric;
  v_waiting boolean := false;
begin
  select * into booking from public.orders where id = p_order_id for update;
  if not found or booking.status <> 'reserved' or not booking.auto_allocate_reservation or booking.inventory_allocated then
    return jsonb_build_object('success', false, 'message', 'الحجز لم يعد بانتظار المخزون');
  end if;

  for line in
    select c.product_detail_id, sum(c.quantity) - coalesce(max(h.quantity),0) as outstanding
    from public.order_custom_items i
    join public.order_custom_item_components c on c.custom_item_id = i.id
    left join public.reservation_stock_holds h on h.order_id = i.order_id and h.product_detail_id = c.product_detail_id
    where i.order_id = p_order_id and not coalesce(c.is_external,false) and c.product_detail_id is not null
    group by c.product_detail_id
    order by c.product_detail_id
  loop
    if line.outstanding <= 0 then continue; end if;
    select stock into v_stock from public.branch_product_stock
      where branch_id = booking.branch_id and product_detail_id = line.product_detail_id for update;
    v_take := least(greatest(coalesce(v_stock,0),0), line.outstanding);
    if v_take > 0 then
      update public.branch_product_stock set stock = stock - v_take, updated_at = now()
        where branch_id = booking.branch_id and product_detail_id = line.product_detail_id;
      insert into public.reservation_stock_holds as h (order_id, product_detail_id, quantity)
        values (p_order_id, line.product_detail_id, v_take)
        on conflict (order_id, product_detail_id) do update set quantity = h.quantity + excluded.quantity;
    end if;
    if v_take < line.outstanding then v_waiting := true; end if;
  end loop;

  if v_waiting then
    return jsonb_build_object('success',false,'message','خُصم المتوفر والحجز ما زال فيه نواقص');
  end if;

  delete from public.reservation_stock_holds where order_id = p_order_id;
  update public.orders set inventory_allocated = true, inventory_allocated_at = now(),
    status = case when exists (
      select 1 from public.order_items where order_id = p_order_id and coalesce(packaging_status,'pending') <> 'completed'
    ) then 'packaging' else 'ready' end
    where id = p_order_id;
  return jsonb_build_object('success',true,'message','تم تخصيص كل المخزون');
end;
$$;
revoke all on function public.allocate_reservation_stock(bigint) from public, anon, authenticated;

create or replace function public.release_reservation_stock()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if new.status <> 'cancelled' then
      if (old.branch_id is distinct from new.branch_id or old.status is distinct from new.status)
        and exists (select 1 from public.reservation_stock_holds where order_id = old.id) then
        raise exception 'أكمل تخصيص الحجز أو ألغِه قبل تغيير الفرع أو الحالة';
      end if;
      return new;
    end if;
  end if;

  if old.status = 'reserved' and old.auto_allocate_reservation then
    insert into public.branch_product_stock as s
      (branch_id, product_detail_id, stock, average_unit_cost, updated_at)
    select old.branch_id, h.product_detail_id, h.quantity, 0, now()
    from public.reservation_stock_holds h where h.order_id = old.id
    order by h.product_detail_id
    on conflict (branch_id, product_detail_id)
    do update set stock = coalesce(s.stock,0) + excluded.stock, updated_at = now();
    delete from public.reservation_stock_holds where order_id = old.id;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.release_reservation_stock() from public, anon, authenticated;
drop trigger if exists release_reservation_stock on public.orders;
create trigger release_reservation_stock
  before update of status, branch_id or delete on public.orders
  for each row execute function public.release_reservation_stock();

-- Show the outstanding catalog materials for orders still waiting for allocation.
create or replace function public.list_reservation_shortages(p_branch_id uuid default null)
returns table (
  order_id bigint, order_number text, customer_name text, delivery_date date,
  branch_id uuid, material_name text, required numeric, available numeric
)
language sql stable security invoker set search_path = ''
as $$
  with demand as (
    select o.id, o.order_number, o.customer_name, o.delivery_date, o.branch_id, o.auto_allocate_reservation,
           c.product_detail_id, max(c.component_name) as material_name, sum(c.quantity) as required
    from public.orders o
    join public.order_custom_items i on i.order_id = o.id
    join public.order_custom_item_components c on c.custom_item_id = i.id
    where o.status = 'reserved' and not coalesce(o.inventory_allocated,false)
      and (p_branch_id is null or o.branch_id = p_branch_id)
      and not coalesce(c.is_external, false) and c.product_detail_id is not null
    group by o.id, o.order_number, o.customer_name, o.delivery_date, o.branch_id, o.auto_allocate_reservation, c.product_detail_id
  )
  select d.id::bigint, d.order_number::text, d.customer_name::text, d.delivery_date::date, d.branch_id,
         d.material_name::text, (d.required - coalesce(h.quantity,0))::numeric, greatest(coalesce(s.stock,0),0)::numeric
  from demand d
  left join public.branch_product_stock s on s.branch_id = d.branch_id and s.product_detail_id = d.product_detail_id
  left join public.reservation_stock_holds h on h.order_id = d.id and h.product_detail_id = d.product_detail_id
  where d.required > coalesce(h.quantity,0) and (d.auto_allocate_reservation or d.required > greatest(coalesce(s.stock,0),0))
  order by d.delivery_date nulls last, d.id, d.material_name;
$$;

revoke all on function public.list_reservation_shortages(uuid) from public, anon;
grant execute on function public.list_reservation_shortages(uuid) to authenticated;

create or replace function public.allocate_order_inventory(p_order_id bigint)
returns jsonb language plpgsql security definer set search_path=public as $$
declare o record; c record; available numeric; missing text:=''; has_packaging boolean:=false;
begin
 select id,order_number,branch_id,status,auto_allocate_reservation,coalesce(inventory_allocated,false) inventory_allocated into o from public.orders where id=p_order_id for update;
 if not found then return jsonb_build_object('success',false,'message','الطلب غير موجود'); end if;
 if not exists (
   select 1 from public.user_profiles p where p.id = auth.uid() and p.is_active and
     (p.branch_id = o.branch_id or p.access_all_branches or lower(p.role::text) in ('owner','admin'))
 ) then raise exception 'لا توجد صلاحية لهذا الفرع' using errcode = '42501'; end if;

 if o.inventory_allocated then return jsonb_build_object('success',true,'message','المخزون مخصص مسبقًا'); end if;
 if o.status <> 'reserved' then return jsonb_build_object('success',false,'message','الحجز غير متاح للتخصيص'); end if;
 if o.auto_allocate_reservation then return public.allocate_reservation_stock(p_order_id); end if;
 for c in select occ.product_detail_id,max(occ.component_name) component_name,sum(coalesce(occ.quantity,0)) qty
          from public.order_custom_item_components occ join public.order_custom_items oi on oi.id=occ.custom_item_id
          where oi.order_id=p_order_id and coalesce(occ.is_external,false)=false and occ.product_detail_id is not null group by occ.product_detail_id loop
   select coalesce(stock,0) into available from public.branch_product_stock where branch_id=o.branch_id and product_detail_id=c.product_detail_id for update;
   available:=coalesce(available,0);
   if available<c.qty then missing:=missing||case when missing='' then '' else E'\n' end||coalesce(c.component_name,'مادة')||': المطلوب '||c.qty||' / المتوفر '||available; end if;
 end loop;
 if missing<>'' then return jsonb_build_object('success',false,'message','المخزون غير كافٍ:'||E'\n'||missing); end if;
 for c in select occ.product_detail_id,max(occ.component_name) component_name,sum(coalesce(occ.quantity,0)) qty
          from public.order_custom_item_components occ join public.order_custom_items oi on oi.id=occ.custom_item_id
          where oi.order_id=p_order_id and coalesce(occ.is_external,false)=false and occ.product_detail_id is not null group by occ.product_detail_id loop
   update public.branch_product_stock set stock=stock-c.qty,updated_at=now() where branch_id=o.branch_id and product_detail_id=c.product_detail_id;
 end loop;
 select exists(select 1 from public.order_items where order_id=p_order_id and coalesce(packaging_status,'pending')<>'completed') into has_packaging;
 update public.orders set inventory_allocated=true,inventory_allocated_at=now(),status=case when has_packaging then 'packaging' else 'ready' end where id=p_order_id;
 return jsonb_build_object('success',true,'message','تم تخصيص المخزون');
end $$;
revoke all on function public.allocate_order_inventory(bigint) from public, anon;
grant execute on function public.allocate_order_inventory(bigint) to authenticated;

-- Keep the private worker ordered by booking date. Cron retries when stock changes.
create or replace function public.allocate_waiting_reservations()
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  waiting record;
begin
  if not pg_try_advisory_xact_lock(2026120222) then return; end if;

  for waiting in
    select o.id
    from public.orders o
    where o.status = 'reserved' and o.auto_allocate_reservation and not coalesce(o.inventory_allocated,false)
      and o.branch_id is not null
      and exists (select 1 from public.order_custom_items i where i.order_id = o.id)
    order by o.delivery_date nulls last, o.id
  loop
    begin
      if exists (
        select 1 from public.orders where id = waiting.id and status = 'reserved'
          and not coalesce(inventory_allocated,false) for update
      ) then
        perform public.allocate_reservation_stock(waiting.id::bigint);
      end if;
    exception when others then
      raise warning 'Allocation of waiting order % failed (SQLSTATE %)', waiting.id, sqlstate;
    end;
  end loop;
end;
$$;

revoke all on function public.allocate_waiting_reservations() from public, anon, authenticated;

create extension if not exists pg_cron;
select cron.schedule('mood-allocate-waiting-reservations', '* * * * *',
  'select public.allocate_waiting_reservations()');

notify pgrst, 'reload schema';
commit;
