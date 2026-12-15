import {NextResponse} from 'next/server';
import {requireModulePermission} from '@/lib/auth';
import {createAdminClient} from '@/lib/supabase/admin';
import {fullRows,OFFICE_INVOICE_FIELDS} from '@/lib/invoice-archive-server';
import {officeCategories,officeSuppliers} from '@/lib/invoice-office-server';
import {categoryLabel} from '@/lib/invoice-suppliers';
import {archiveUUID} from '@/lib/invoice-archive-v2';
export const dynamic='force-dynamic';
export async function GET(_req:Request,{params}:{params:Promise<{id:string}>}){
 await requireModulePermission('billing','view');const {id}=await params;if(!archiveUUID(id))return NextResponse.json({error:'Ongeldig project.'},{status:400});
 try{
  const db=createAdminClient();const {data:item,error}=await db.from('billing_items').select('rentman_project_id,rentman_project_number,supplier_invoice_id').eq('id',id).maybeSingle();if(error||!item)return NextResponse.json({error:'Project niet gevonden.'},{status:404});
  const number=String(item.rentman_project_number||'');const validNumber=/^\d{4,8}$/.test(number);
  const links=item.rentman_project_id?await fullRows<{invoice_id:string}>(o=>db.from('invoice_project_links').select('invoice_id').eq('rentman_project_id',item.rentman_project_id).order('invoice_id').range(o,o+499)):[];
  const legacy=validNumber?await fullRows<{id:string}>(o=>db.from('crew_invoices').select('id').contains('project_numbers',[number]).order('id').range(o,o+499)):[];
  const ids=[...new Set([...links.map(x=>x.invoice_id),...legacy.map(x=>x.id),...(item.supplier_invoice_id?[item.supplier_invoice_id]:[])])];
  const invoices: {id:string;crew_member_id:string|null;supplier_id:string|null;invoice_number:string;invoice_date:string|null;status:string;cost_category:string|null;category_code:string|null;document_kind:string;project_numbers:string[]}[]=[];
  for(let i=0;i<ids.length;i+=100){const res=await db.from('crew_invoices').select(OFFICE_INVOICE_FIELDS).in('id',ids.slice(i,i+100));if(res.error)throw Error();invoices.push(...(res.data||[]));}
  const [suppliers,categories,crew,receipts]=await Promise.all([officeSuppliers(db),officeCategories(db),fullRows<{id:string;full_name:string}>(o=>db.from('crew_portal_members').select('id,full_name').order('id').range(o,o+499)),validNumber?fullRows<{extraction_id:string;merchant:string|null;document_date:string|null;billing_status:string;linked_invoice_id:string|null}>(o=>db.from('invoice_attachment_reviews').select('extraction_id,merchant,document_date,billing_status,linked_invoice_id').eq('classification','receipt').eq('project_number',number).order('id').range(o,o+499)):[]]);
  const s=new Map(suppliers.map(x=>[x.id,x.company_name])),m=new Map(crew.map(x=>[x.id,x.full_name]));
  const documents=[...invoices.map(i=>({id:i.id,name:i.supplier_id?s.get(i.supplier_id)||'Leverancier':m.get(i.crew_member_id||'')||'Crew',number:i.invoice_number,date:i.invoice_date,status:i.status,kind:i.document_kind,category:categoryLabel(categories,i.category_code,i.crew_member_id?'personeel':i.cost_category),multipleProjects:i.project_numbers.length>1,url:'/planning/crew-invoices?invoice='+i.id})),...receipts.filter(r=>!r.linked_invoice_id||!ids.includes(r.linked_invoice_id)).map(r=>({id:r.extraction_id,name:r.merchant||'Bonnetje',number:null,date:r.document_date,status:'classified',kind:'receipt',category:'Bonnetje',multipleProjects:false,url:'/api/crew/admin/invoice-extraction/'+r.extraction_id+'/pdf'}))];
  return NextResponse.json({documents},{headers:{'Cache-Control':'private, no-store'}});
 }catch{return NextResponse.json({error:'Inkoopdocumenten konden niet volledig worden geladen.'},{status:503});}
}
