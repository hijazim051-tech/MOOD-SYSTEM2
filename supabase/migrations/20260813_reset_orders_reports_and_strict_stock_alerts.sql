-- Normalize stock alerts. The historical one-off sales reset is intentionally omitted.

begin;

-- Stock alerts are optional. Null/negative values are normalized to 0.
update public.branch_product_stock
set alert_limit = 0
where alert_limit is null or alert_limit < 0;

update public.product_details
set alert_limit = 0
where alert_limit is null or alert_limit < 0;

notify pgrst, 'reload schema';
commit;
