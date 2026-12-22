import 'server-only';
import {createAdminClient} from '@/lib/supabase/admin';
import {officeSuppliers,officeCategories} from './invoice-office-server';
import {categoryLabel} from './invoice-suppliers';
import {parseArchiveFilters,selectArchiveRows,type ArchiveRow,type ArchiveQuery,type ArchiveKind} from './invoice-archive-v2';
type Db=ReturnType<typeof createAdminClient>;
type RawInvoice={id:string;crew_member_id:string|null;supplier_id:string|null;invoice_number:string;invoice_date:string|null;total_amount:number|null;net_amount:number|null;vat_amount:number|null;status:string;cost_category:string|null;category_code:string|null;document_kind:string;project_scope:string|null;project_numbers:string[];approved_first_by:string|null;approved_second_by:string|null;correction_reason:string|null;updated_at:string;forwarded_at:string|null;document_path:string|null};
type Extraction={id:string;linked_invoice_id:string|null;message_id:string;filename:string;supplier_name:string|null;invoice_number:string|null;invoice_date:string|null;total_amount:number|null;project_numbers:string[];processing_provider:string|null};
type Review={id:string;extraction_id:string;classification:string;merchant:string|null;document_date:string|null;cost_amount:number|null;project_number:string|null;linked_invoice_id:string|null;note:string|null;reviewed_at:string};
type Mail={id:string;subject:string|null;sender:string|null;archived_at:string|null;archive_reason:string|null};
type Project={rentman_project_id:number;project_number:string;project_name:string};
type Member={id:string;full_name:string;company_name:string|null;company_alias:string|null};
export async function fullRows<T>(read:(offset:number)=>PromiseLike<{data:unknown[]|null;error:unknown}>):Promise<T[]>{
 const out:T[]=[];for(let offset=0;;offset+=500){const {data,error}=await read(offset);if(error)throw Error('Documentgegevens konden niet volledig worden geladen.');const batch=(data||[]) as T[];out.push(...batch);if(batch.length<500)return out;if(offset>=20000)throw Error('Selectie te groot; beperk de periode.');}
}
export const OFFICE_INVOICE_FIELDS='id,crew_member_id,supplier_id,invoice_number,invoice_date,total_amount,net_amount,vat_amount,status,cost_category,category_code,document_kind,project_scope,project_numbers,approved_first_by,approved_second_by,correction_reason,updated_at,forwarded_at,document_path';
const numeric=(v:unknown)=>v===null||v===undefined||!Number.isFinite(Number(v))?null:Number(v);
export async function loadOfficeDocuments(db:Db,options:{allInvoices?:boolean;includeOther?:boolean}={}){
 const [suppliers,categories,crew,projects,invoices,extractions,reviews,mails]=await Promise.all([
  officeSuppliers(db),officeCategories(db),
  fullRows<Member>(o=>db.from('crew_portal_members').select('id,full_name,company_name,company_alias').order('id').range(o,o+499)),
  fullRows<Project>(o=>db.from('crew_invoice_project_catalog').select('rentman_project_id,project_number,project_name').order('rentman_project_id').range(o,o+499)),
  fullRows<RawInvoice>(o=>{const q=db.from('crew_invoices').select(OFFICE_INVOICE_FIELDS);return (options.allInvoices?q:q.in('status',['approved','rejected'])).order('id').range(o,o+499);}),
  fullRows<Extraction>(o=>db.from('invoice_pdf_extractions').select('id,linked_invoice_id,message_id,filename,supplier_name,invoice_number,invoice_date,total_amount,project_numbers,processing_provider').order('id').range(o,o+499)),
  options.includeOther===false?Promise.resolve([]):fullRows<Review>(o=>db.from('invoice_attachment_reviews').select('id,extraction_id,classification,merchant,document_date,cost_amount,project_number,linked_invoice_id,note,reviewed_at').order('id').range(o,o+499)),
  options.includeOther===false?Promise.resolve([]):fullRows<Mail>(o=>db.from('invoice_inbox_messages').select('id,subject,sender,archived_at,archive_reason').not('archived_at','is',null).order('id').range(o,o+499))
 ]);
 const supplierMap=new Map(suppliers.map(s=>[s.id,s])),crewMap=new Map(crew.map(s=>[s.id,s])),projectMap=new Map(projects.map(p=>[p.project_number,p.project_name]));
 const linked=new Map(extractions.filter(e=>e.linked_invoice_id).map(e=>[e.linked_invoice_id,e]));
 const names=(nums:string[])=>nums.map(n=>projectMap.get(n)||'');
 const rows:ArchiveRow[]=invoices.map(i=>{
  const s=i.supplier_id?supplierMap.get(i.supplier_id):null,m=i.crew_member_id?crewMap.get(i.crew_member_id):null,e=linked.get(i.id);
  const c=i.category_code||(i.crew_member_id?'personeel':i.cost_category)||null;const numbers=i.project_numbers||[];
  return {id:i.id,invoiceId:i.id,extractionId:e?.id||null,messageId:e?.message_id||null,kind:i.document_kind==='receipt'||['manual_receipt','receipt_ocr'].includes(e?.processing_provider||'')?'receipt':'invoice',party:i.supplier_id?'supplier':'crew',partyId:i.supplier_id||i.crew_member_id,name:s?.company_name||m?.full_name||'Onbekende afzender',searchText:[s?.kvk_number,s?.vat_number,...(s?.aliases||[]),m?.company_name,m?.company_alias].filter(Boolean).join(' '),number:i.invoice_number,invoiceDate:i.invoice_date,processedAt:i.status==='approved'?i.forwarded_at||i.updated_at:i.updated_at,status:i.status,categoryCode:c,storedCategoryCode:i.category_code,categoryLabel:categoryLabel(categories,c,i.cost_category),projectNumbers:numbers,projectNames:names(numbers),projectScope:numbers.length?'project':i.project_scope==='general'?'general':'pending',gross:numeric(i.total_amount),net:numeric(i.net_amount),vat:numeric(i.vat_amount),firstBy:i.approved_first_by,secondBy:i.approved_second_by,reason:i.correction_reason,filename:e?.filename||null,forwardedAt:i.forwarded_at,relatedInvoiceId:null};
 });
 const mailMap=new Map(mails.map(m=>[m.id,m])),reviewMap=new Map(reviews.map(r=>[r.extraction_id,r])),messageHasExtraction=new Set(extractions.map(e=>e.message_id));
 const rejectedMessageIds=[...new Set(extractions.filter(e=>reviewMap.get(e.id)?.classification==='rejected'&&!mailMap.has(e.message_id)).map(e=>e.message_id))];
 for(let i=0;i<rejectedMessageIds.length;i+=100){
  const {data,error}=await db.from('invoice_inbox_messages').select('id,subject,sender,archived_at,archive_reason').in('id',rejectedMessageIds.slice(i,i+100));
  if(error)throw Error('Afgekeurde documenten konden niet worden geladen.');
  for(const m of (data||[]) as Mail[])mailMap.set(m.id,m);
 }
 for(const e of extractions){const m=mailMap.get(e.message_id),review=reviewMap.get(e.id),rejected=review?.classification==='rejected';if(!m||e.linked_invoice_id||!m.archived_at&&!rejected)continue;const kind=(rejected?'invoice':review?.classification||'unclassified') as ArchiveKind;const numbers=review?.project_number?[review.project_number]:(e.project_numbers||[]);
  rows.push({id:'doc-'+e.id,invoiceId:null,extractionId:e.id,messageId:m.id,kind,party:'unknown',partyId:null,name:review?.merchant||e.supplier_name||m.subject||e.filename,searchText:m.sender||'',number:e.invoice_number,invoiceDate:review?.document_date||e.invoice_date,processedAt:rejected?review!.reviewed_at:m.archived_at,status:rejected?'rejected':review?'classified':'archived',categoryCode:null,categoryLabel:'Nog te categoriseren',projectNumbers:numbers,projectNames:names(numbers),projectScope:numbers.length?'project':'pending',gross:kind==='receipt'?numeric(review?.cost_amount):rejected?numeric(e.total_amount):null,net:null,vat:null,firstBy:null,secondBy:null,reason:rejected?review!.note:review?.note||m.archive_reason,filename:e.filename,forwardedAt:null,relatedInvoiceId:review?.linked_invoice_id||null});
 }
 for(const m of mails){if(messageHasExtraction.has(m.id)||m.archive_reason==='linked')continue;
  rows.push({id:'mail-'+m.id,invoiceId:null,extractionId:null,messageId:m.id,kind:'email',party:'unknown',partyId:null,name:m.subject||'Zonder onderwerp',searchText:m.sender||'',number:null,invoiceDate:null,processedAt:m.archived_at,status:'archived',categoryCode:null,categoryLabel:'Nog te categoriseren',projectNumbers:[],projectNames:[],projectScope:'pending',gross:null,net:null,vat:null,firstBy:null,secondBy:null,reason:m.archive_reason,filename:null,forwardedAt:null,relatedInvoiceId:null});
 }
 return {rows,suppliers,categories,crew,projects};
}
export async function loadArchiveSelection(db:Db,query:ArchiveQuery){
 const data=await loadOfficeDocuments(db),filters=parseArchiveFilters(query);
 const codes=new Set([filters.category,...data.categories.filter(c=>c.parent_code===filters.category).map(c=>c.code)]);
 const rows=selectArchiveRows(data.rows,filters,codes);
 return {...data,filters,selected:rows};
}

