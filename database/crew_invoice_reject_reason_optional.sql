-- SHAKENSTYLE crew invoices: rejecting an invoice no longer requires a reason.
-- Correction request statuses still need a clear explanation for the bartender.
-- This is intentionally backward compatible with existing invoice rows.
begin;
alter table public.crew_invoices
 drop constraint if exists crew_invoice_reason_check;
alter table public.crew_invoices
 add constraint crew_invoice_reason_check
 check (
  status not in ('correction_sending', 'correction_needed')
  or (correction_reason is not null and length(btrim(correction_reason)) >= 8)
 );
commit;
