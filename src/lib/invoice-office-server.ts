import 'server-only';
import {createAdminClient} from '@/lib/supabase/admin';
import type {InvoiceCategory,InvoiceSupplier} from './invoice-suppliers';
export const SUPPLIER_FIELDS='id,company_name,contact_email,default_cost_category,default_category_code,active,aliases,vat_number,kvk_number,address,postal_code,city,country,invoice_email,exact_reference,notes,verified_iban,updated_at';
type DB=ReturnType<typeof createAdminClient>;
export async function officeSuppliers(db:DB):Promise<InvoiceSupplier[]>{
 const rows:InvoiceSupplier[]=[];
 for(let offset=0;;offset+=500){const {data,error}=await db.from('invoice_suppliers').select(SUPPLIER_FIELDS).order('id').range(offset,offset+499);if(error)throw Error('Leveranciers konden niet worden geladen.');rows.push(...(data||[]) as InvoiceSupplier[]);if((data||[]).length<500)break;if(offset>=20000)throw Error('Leverancierslijst te groot voor deze selectie.');}
 return rows.sort((a,b)=>a.company_name.localeCompare(b.company_name,'nl'));
}
export async function officeCategories(db:DB):Promise<InvoiceCategory[]>{
 const {data,error}=await db.from('invoice_cost_categories').select('code,label,parent_code,legacy_code,active,sort_order').order('sort_order').order('label').limit(1000);
 if(error||(data||[]).length===1000)throw Error('Kostencategorieën konden niet volledig worden geladen.');return (data||[]) as InvoiceCategory[];
}
export async function resolveOfficeCategory(db:DB,code:unknown,legacy:unknown){
 const categories=await officeCategories(db);const category=categories.find(c=>c.code===String(code||legacy||'overig')&&c.active);
 return category||null;
}
