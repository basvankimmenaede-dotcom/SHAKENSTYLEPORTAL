import {NextRequest,NextResponse} from 'next/server';
import {createClient} from '@/lib/supabase/server';
import {createAdminClient} from '@/lib/supabase/admin';
import {getUserPermissionLevel,permissionAtLeast} from '@/lib/auth';
import {isValidSupplierEmail,legalKey,supplierKey,validIban} from '@/lib/invoice-suppliers';
import {officeSuppliers,resolveOfficeCategory,SUPPLIER_FIELDS} from '@/lib/invoice-office-server';
import {isOwnInvoiceRecipient} from '@/lib/invoice-identity';
export const runtime='nodejs';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function POST(request:NextRequest){
 try{const o=new URL(request.headers.get('origin')||'invalid');if(o.protocol!=='https:'||![request.nextUrl.host,request.headers.get('host')].includes(o.host))throw Error();}catch{return NextResponse.json({error:'Ongeldige herkomst.'},{status:403});}
 const client=await createClient();const {data:{user}}=await client.auth.getUser();if(!user)return NextResponse.json({error:'Log opnieuw in.'},{status:401});
 const [{data:profile},level]=await Promise.all([client.from('profiles').select('role').eq('id',user.id).maybeSingle(),getUserPermissionLevel(client,user.id,'billing')]);
 if(profile?.role!=='admin'&&!permissionAtLeast(level,'manage'))return NextResponse.json({error:'Geen toegang tot leveranciersbeheer.'},{status:403});
 const body=await request.json().catch(()=>null);if(!body)return NextResponse.json({error:'Ongeldige aanvraag.'},{status:400});
 const db=createAdminClient();const id=typeof body.id==='string'?body.id:'';
 if(id&&!uuid.test(id))return NextResponse.json({error:'Ongeldige leverancier.'},{status:400});
 try{
  const existing=await officeSuppliers(db);const old=id?existing.find(s=>s.id===id):null;
  if(id&&!old)return NextResponse.json({error:'Leverancier niet gevonden.'},{status:404});
  if(id&&body.expectedUpdatedAt!==old?.updated_at)return NextResponse.json({error:'Leveranciersprofiel is inmiddels gewijzigd. Vernieuw het overzicht.'},{status:409});
  const val=(key:string,max:number)=>typeof body[key]==='string'?body[key].trim().slice(0,max):'';
  const name=val('companyName',160).replace(/\s+/g,' '),contact=val('contactEmail',254).toLowerCase(),invoiceEmail=val('invoiceEmail',254).toLowerCase(),kvk=legalKey(val('kvkNumber',40)),vat=legalKey(val('vatNumber',40));
  const category=await resolveOfficeCategory(db,body.defaultCategoryCode,body.defaultCostCategory);
  const aliases=[...new Set<string>((Array.isArray(body.aliases)?body.aliases as unknown[]:[]).filter((x):x is string=>typeof x==='string').map(x=>x.trim().slice(0,160)).filter(Boolean))].slice(0,30);
  if(name.length<2||isOwnInvoiceRecipient(name)||aliases.some(isOwnInvoiceRecipient)||!category||(contact&&!isValidSupplierEmail(contact))||(invoiceEmail&&!isValidSupplierEmail(invoiceEmail)))return NextResponse.json({error:'Controleer bedrijfsnaam, categorie en e-mailadressen.'},{status:400});
  const keys=new Set([name,...aliases].map(supplierKey));
  const duplicate=existing.find(s=>s.id!==id&&((kvk&&legalKey(s.kvk_number)===kvk)||(vat&&legalKey(s.vat_number)===vat)||[s.company_name,...(s.aliases||[])].some(n=>keys.has(supplierKey(n)))));
  if(duplicate)return NextResponse.json({error:'Mogelijke bestaande leverancier: '+duplicate.company_name+'. Gebruik het bestaande profiel.',existingId:duplicate.id},{status:409});
  let iban=old?.verified_iban||null;
  if(body.confirmBankChange===true){const candidate=legalKey(val('verifiedIban',42));if(candidate&&!validIban(candidate))return NextResponse.json({error:'IBAN-controle mislukt.'},{status:400});iban=candidate||null;}
  const values={company_name:name,contact_email:contact||null,invoice_email:invoiceEmail||null,kvk_number:kvk||null,vat_number:vat||null,aliases,address:val('address',250)||null,postal_code:val('postalCode',30)||null,city:val('city',100)||null,country:val('country',80)||null,exact_reference:val('exactReference',80)||null,notes:val('notes',2000)||null,verified_iban:iban,default_cost_category:category.legacy_code,default_category_code:category.code,active:body.active!==false,updated_at:new Date().toISOString()};
  const saved=id?await db.from('invoice_suppliers').update(values).eq('id',id).eq('updated_at',old!.updated_at).select(SUPPLIER_FIELDS).maybeSingle():await db.from('invoice_suppliers').insert(values).select(SUPPLIER_FIELDS).single();
  if(saved.error?.code==='23505')return NextResponse.json({error:'Leverancier met dezelfde naam of registratie bestaat al.'},{status:409});
  if(saved.error||!saved.data)return NextResponse.json({error:'Opslaan mislukt of profiel inmiddels gewijzigd. Vernieuw het overzicht.'},{status:409});
  const changed=Object.keys(values).filter(k=>k!=='updated_at'&&JSON.stringify((old as unknown as Record<string,unknown>|null)?.[k])!==JSON.stringify((values as Record<string,unknown>)[k]));
  const audit=await db.from('invoice_supplier_audit').insert({supplier_id:saved.data.id,actor_id:user.id,action:id?'updated':'created',changed_fields:changed});
  return NextResponse.json({ok:true,id:saved.data.id,supplier:saved.data,message:audit.error?'Leverancier opgeslagen; wijzigingslog kon niet worden geschreven.':'Leverancier opgeslagen.'});
 }catch{return NextResponse.json({error:'Leverancierscontrole tijdelijk niet beschikbaar.'},{status:503});}
}
