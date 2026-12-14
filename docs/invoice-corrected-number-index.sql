-- Preserve all rejected invoices and the unique document path. Only an unforwarded,
-- rejected invoice without a second approval may be followed by a corrected version.
-- Apply atomically after testing the new application. No data rows are altered.
begin;
create unique index if not exists crew_invoices_unique_crew_number_active
 on public.crew_invoices (crew_member_id, lower(btrim(invoice_number)))
 where crew_member_id is not null and (status is distinct from 'rejected' or forwarded_at is not null or forward_attempted_at is not null or approved_second_by is not null);
create unique index if not exists crew_invoices_unique_supplier_number_active
 on public.crew_invoices (supplier_id, lower(btrim(invoice_number)))
 where supplier_id is not null and (status is distinct from 'rejected' or forwarded_at is not null or forward_attempted_at is not null or approved_second_by is not null);
drop index if exists public.crew_invoices_unique_crew_number;
drop index if exists public.crew_invoices_unique_supplier_number;
commit;
