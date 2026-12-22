-- Allow an attachment to be rejected without a payable invoice or a supplier/project link.
alter table public.invoice_attachment_reviews
 drop constraint invoice_attachment_reviews_classification_check,
 add constraint invoice_attachment_reviews_classification_check
 check (classification in ('receipt','evidence','ignored','rejected'));
