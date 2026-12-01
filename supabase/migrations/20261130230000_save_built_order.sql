-- Save the order, printing/packaging rows and stock movements in one transaction.
begin;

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

  insert into public.orders (
    order_number, customer_name, customer_phone, recipient_phone, occasion, delivery_date,
    delivery_time, delivery_address, products_total, cost_total, profit, delivery_fee,
    discount, paid_amount, remaining_amount, payment_method, cash_amount, bank_amount,
    transfer_amount, balance_amount, deposit_method, deposit_amount, delivery_paid_cash,
    delivery_payment_method, delivery_status, delivery_driver_name, delivery_company_name,
    shop_income, delivery_cash_expense, total, notes, status, inventory_allocated,
    inventory_allocated_at, branch_id
  )
  select
    r.order_number, r.customer_name, r.customer_phone, r.recipient_phone, r.occasion,
    r.delivery_date, r.delivery_time, r.delivery_address, r.products_total, r.cost_total,
    r.profit, r.delivery_fee, r.discount, r.paid_amount, r.remaining_amount,
    r.payment_method, r.cash_amount, r.bank_amount, r.transfer_amount, r.balance_amount,
    r.deposit_method, r.deposit_amount, r.delivery_paid_cash, r.delivery_payment_method,
    r.delivery_status, r.delivery_driver_name, r.delivery_company_name, r.shop_income,
    r.delivery_cash_expense, r.total, r.notes, r.status, r.inventory_allocated,
    r.inventory_allocated_at, r.branch_id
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

revoke all on function public.save_built_order(jsonb, jsonb) from public;
grant execute on function public.save_built_order(jsonb, jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;
