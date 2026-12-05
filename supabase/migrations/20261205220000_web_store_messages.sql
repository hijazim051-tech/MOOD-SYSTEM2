begin;
alter table public.web_store_requests add column if not exists whatsapp_state text not null default '', add column if not exists whatsapp_error text not null default '', add column if not exists whatsapp_message text not null default '', add column if not exists whatsapp_at timestamptz;
alter table public.web_store_requests drop constraint if exists web_store_requests_status_check;
alter table public.web_store_requests add constraint web_store_requests_status_check check(status in ('بانتظار التأكيد','مرفوض','قيد التنسيق','طلب تعديل'));
commit;
