-- MOOD: purchases of artificial flowers, ribbon (nastro), and packaging consumables.
-- Independent invoice; never changes product_details, branch_product_stock or usage_price_tiers.
-- Uses the existing purchase invoice financial trigger; no duplicate expenses ledger entry.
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
  IF NOT EXISTS (SELECT 1 FROM public.user_profiles WHERE user_id=auth.uid() AND branch_id=p_branch_id) THEN
    RAISE EXCEPTION 'لا تملك صلاحية الشراء لهذا الفرع';
  END IF;
  IF p_branch_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.branches WHERE id=p_branch_id) THEN
    RAISE EXCEPTION 'الفرع غير صحيح';
  END IF;
  IF p_supplier_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.suppliers WHERE id=p_supplier_id AND branch_id=p_branch_id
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
