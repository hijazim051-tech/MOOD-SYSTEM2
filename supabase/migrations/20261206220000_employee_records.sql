begin;

create table if not exists public.employee_records (
  user_id uuid primary key references public.user_profiles(id) on delete cascade,
  job_title text not null check (length(btrim(job_title)) between 1 and 120),
  monthly_salary numeric(10,2) not null check (monthly_salary >= 0),
  phone text not null default '' check (length(phone) <= 40),
  address text not null default '' check (length(address) <= 250),
  hire_date date,
  notes text not null default '' check (length(notes) <= 1000)
);

alter table public.employee_records enable row level security;
revoke all on public.employee_records from public, anon, authenticated;
grant select on public.employee_records to authenticated;
grant insert on public.employee_records to service_role;
drop policy if exists employee_records_admin_read on public.employee_records;
create policy employee_records_admin_read on public.employee_records for select to authenticated using (
  exists (
    select 1 from public.user_profiles
    where id = auth.uid() and is_active
      and (is_owner or lower(role::text) in ('owner', 'admin'))
  )
);

create or replace function public.save_new_employee_profile(p_profile jsonb, p_details jsonb)
returns void language plpgsql set search_path = ''
as $$
declare
  profile public.user_profiles := jsonb_populate_record(null::public.user_profiles, p_profile);
  details public.employee_records := jsonb_populate_record(null::public.employee_records, p_details);
begin
  insert into public.user_profiles (id, full_name, username, email, role, role_id, branch_id, is_active, is_owner)
  values (profile.id, profile.full_name, profile.username, profile.email, profile.role, profile.role_id,
          profile.branch_id, profile.is_active, profile.is_owner)
  on conflict (id) do update set
    full_name = excluded.full_name, username = excluded.username, email = excluded.email,
    role = excluded.role, role_id = excluded.role_id, branch_id = excluded.branch_id,
    is_active = excluded.is_active, is_owner = excluded.is_owner;

  insert into public.employee_records (user_id, job_title, monthly_salary, phone, address, hire_date, notes)
  values (profile.id, details.job_title, details.monthly_salary, details.phone, details.address,
          details.hire_date, details.notes);
end;
$$;

revoke all on function public.save_new_employee_profile(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.save_new_employee_profile(jsonb, jsonb) to service_role;

commit;
