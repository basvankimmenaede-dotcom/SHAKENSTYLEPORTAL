-- Additive purchase-office upgrade; retain approved rows, PDFs and legacy category constraints.
begin;
create table if not exists public.invoice_cost_categories (
 code text primary key check(code ~ '^[a-z0-9_-]{1,60}$'),
 label text not null check(length(btrim(label)) between 2 and 100),
 parent_code text references public.invoice_cost_categories(code) on delete restrict,
 legacy_code text not null check(legacy_code in ('algemeen','werkplaats','magazijn','voorraad','transport','marketing','abonnementen','projectkosten','overig')),
 active boolean not null default true,
 sort_order integer not null default 100
);
insert into public.invoice_cost_categories(code,label,legacy_code,sort_order) values
 ('personeel','Personeel','projectkosten',10),('voorraad','Voorraad','voorraad',20),
 ('materialen','Materialen','voorraad',30),('productie','Productie','werkplaats',40),
 ('externe_inhuur','Externe inhuur','projectkosten',50),('transport','Transport','transport',60),
 ('magazijn','Magazijn','magazijn',70),('bedrijfskosten','Bedrijfskosten','algemeen',80),
 ('marketing','Marketing','marketing',90),('overig','Overig','overig',100),
 ('algemeen','Algemene kosten (bestaand)','algemeen',110),('werkplaats','Werkplaats (bestaand)','werkplaats',120),
 ('abonnementen','Abonnementen (bestaand)','abonnementen',130),('projectkosten','Projectkosten (bestaand)','projectkosten',140)
 on conflict(code) do nothing;
insert into public.invoice_cost_categories(code,label,parent_code,legacy_code) values
 ('bartenders','Bartenders','personeel','projectkosten'),('personeel_magazijn','Magazijn','personeel','magazijn'),('logistiek','Logistiek','personeel','transport'),('op_afbouw','Op- en afbouw','personeel','projectkosten'),
 ('alcohol','Alcohol','voorraad','voorraad'),('mixers','Mixers','voorraad','voorraad'),('fruit','Fruit','voorraad','voorraad'),('ijs','IJs','voorraad','voorraad'),('ingredienten','Ingrediënten','voorraad','voorraad'),
 ('glaswerk','Glaswerk','materialen','voorraad'),('disposables','Disposables','materialen','voorraad'),('barbenodigdheden','Barbenodigdheden','materialen','voorraad'),
 ('hout','Hout','productie','werkplaats'),('metaal','Metaal','productie','werkplaats'),('printwerk','Printwerk','productie','werkplaats'),('branding','Branding','productie','werkplaats'),
 ('materiaalhuur','Materiaalhuur','externe_inhuur','projectkosten'),('dienstverlening','Externe dienstverlening','externe_inhuur','projectkosten'),
 ('brandstof','Brandstof','transport','transport'),('parkeren','Parkeren','transport','transport'),('voertuighuur','Voertuighuur','transport','transport'),('transporteurs','Transporteurs','transport','transport'),
 ('opslag','Opslag','magazijn','magazijn'),('inventaris','Inventaris','magazijn','magazijn'),('onderhoud','Onderhoud','magazijn','magazijn'),
 ('verzekeringen','Verzekeringen','bedrijfskosten','algemeen'),('software','Software','bedrijfskosten','abonnementen'),('kantoor','Kantoor','bedrijfskosten','algemeen'),
 ('fotografie','Fotografie','marketing','marketing'),('promotie','Promotie','marketing','marketing')
 on conflict(code) do nothing;
alter table public.invoice_cost_categories enable row level security;
revoke all on public.invoice_cost_categories from public,anon,authenticated;
grant select,insert,update on public.invoice_cost_categories to service_role;
alter table public.invoice_suppliers add column if not exists aliases text[] not null default '{}';
alter table public.invoice_suppliers add column if not exists address text;
alter table public.invoice_suppliers add column if not exists postal_code text;
alter table public.invoice_suppliers add column if not exists city text;
alter table public.invoice_suppliers add column if not exists country text;
alter table public.invoice_suppliers add column if not exists invoice_email text;
alter table public.invoice_suppliers add column if not exists exact_reference text;
alter table public.invoice_suppliers add column if not exists notes text;
alter table public.invoice_suppliers add column if not exists default_category_code text references public.invoice_cost_categories(code);
alter table public.invoice_suppliers add column if not exists verified_iban text;
-- Unique legal IDs, normalized; check existing data before creating indexes.
create unique index if not exists invoice_supplier_kvk_normalized_uq on public.invoice_suppliers (regexp_replace(upper(kvk_number),'[^A-Z0-9]','','g')) where nullif(regexp_replace(upper(kvk_number),'[^A-Z0-9]','','g'),'') is not null;
create unique index if not exists invoice_supplier_vat_normalized_uq on public.invoice_suppliers (regexp_replace(upper(vat_number),'[^A-Z0-9]','','g')) where nullif(regexp_replace(upper(vat_number),'[^A-Z0-9]','','g'),'') is not null;
create table if not exists public.invoice_supplier_audit (
 id uuid primary key default gen_random_uuid(),supplier_id uuid not null references public.invoice_suppliers(id) on delete restrict,
 actor_id uuid references auth.users(id) on delete set null,action text not null,changed_fields text[] not null default '{}',
 created_at timestamptz not null default now()
);
alter table public.invoice_supplier_audit enable row level security;
revoke all on public.invoice_supplier_audit from public,anon,authenticated;
grant select,insert on public.invoice_supplier_audit to service_role;
alter table public.crew_invoices add column if not exists category_code text references public.invoice_cost_categories(code);
alter table public.crew_invoices add column if not exists document_kind text not null default 'invoice' check(document_kind in ('invoice','receipt'));
alter table public.crew_invoices add column if not exists net_amount numeric;
alter table public.crew_invoices add column if not exists vat_amount numeric;
alter table public.crew_invoices add column if not exists amounts_source text;
alter table public.crew_invoices add column if not exists project_scope text check(project_scope in ('project','general','pending'));
create table if not exists public.invoice_project_links (
 invoice_id uuid not null references public.crew_invoices(id) on delete cascade,
 rentman_project_id bigint not null references public.crew_invoice_project_catalog(rentman_project_id) on delete restrict,
 project_number text not null, primary key(invoice_id,rentman_project_id)
);
alter table public.invoice_project_links enable row level security;
revoke all on public.invoice_project_links from public,anon,authenticated;
grant select,insert,update,delete on public.invoice_project_links to service_role;
create index if not exists invoice_project_links_project_idx on public.invoice_project_links(rentman_project_id,invoice_id);
create index if not exists crew_invoices_archive_category_idx on public.crew_invoices(category_code,status,invoice_date);
insert into public.invoice_project_links(invoice_id,rentman_project_id,project_number)
 select i.id,c.rentman_project_id,c.project_number from public.crew_invoices i cross join lateral unnest(i.project_numbers) n(number)
 join public.crew_invoice_project_catalog c on c.project_number=n.number on conflict do nothing;
-- Old writes remain compatible while new routes explicitly verify every project.
create or replace function public.sync_invoice_project_links() returns trigger language plpgsql security invoker set search_path = '' as $$
begin
 if tg_op='UPDATE' and new.project_numbers is not distinct from old.project_numbers then return new; end if;
 if exists(select 1 from unnest(new.project_numbers) n(number) where not exists(select 1 from public.crew_invoice_project_catalog c where c.project_number=n.number)) then
  raise exception 'Onbekend Rentman-projectnummer' using errcode='23514';
 end if;
 delete from public.invoice_project_links where invoice_id=new.id;
 insert into public.invoice_project_links(invoice_id,rentman_project_id,project_number)
 select new.id,c.rentman_project_id,c.project_number from public.crew_invoice_project_catalog c where c.project_number=any(new.project_numbers);
 return new;
end $$;
revoke all on function public.sync_invoice_project_links() from public,anon,authenticated;
grant execute on function public.sync_invoice_project_links() to service_role;
drop trigger if exists sync_invoice_project_links on public.crew_invoices;
create trigger sync_invoice_project_links after insert or update of project_numbers on public.crew_invoices for each row execute function public.sync_invoice_project_links();
-- Existing categories and amounts are not rewritten. Read legacy fields as fallback.
notify pgrst,'reload schema';
commit;
