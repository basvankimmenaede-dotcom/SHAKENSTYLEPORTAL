import {NextRequest,NextResponse} from 'next/server';
import {createClient} from '@/lib/supabase/server';
import {createAdminClient} from '@/lib/supabase/admin';
import {getUserPermissionLevel,permissionAtLeast} from '@/lib/auth';
import {officeCategories} from '@/lib/invoice-office-server';
import {INVOICE_SUPPLIER_CATEGORIES,supplierKey} from '@/lib/invoice-suppliers';
import {randomUUID} from 'node:crypto';
export async function POST(request:NextRequest){
 try{const o=new URL(request.headers.get('origin')||'invalid');if(o.protocol!=='https:'||![request.nextUrl.host,request.headers.get('host')].includes(o.host))throw Error();}catch{return NextResponse.json({error:'Ongeldige herkomst.'},{status:403});}
 const c=await createClient();const {data:{user}}=await c.auth.getUser();if(!user)return NextResponse.json({error:'Niet ingelogd.'},{status:401});
 const [{data:p},level]=await Promise.all([c.from('profiles').select('role').eq('id',user.id).maybeSingle(),getUserPermissionLevel(c,user.id,'billing')]);
 if(p?.role!=='admin'&&!permissionAtLeast(level,'manage'))return NextResponse.json({error:'Geen toegang.'},{status:403});
 const b=await request.json().catch(()=>null);if(!b)return NextResponse.json({error:'Ongeldige aanvraag.'},{status:400});
 try{
  const db=createAdminClient(),cats=await officeCategories(db);const existing=cats.find(x=>x.code===b.code),parent=cats.find(x=>x.code===b.parentCode&&!x.parent_code&&x.active);
  const label=typeof b.label==='string'?b.label.trim().slice(0,100):'';
  if(label.length<2||b.code&&!existing||b.parentCode&&!parent)return NextResponse.json({error:'Controleer de categorie.'},{status:400});
  if(existing&&existing.parent_code!==(b.parentCode||null))return NextResponse.json({error:'Verplaats bestaande categorieën niet; maak een nieuwe categorie aan.'},{status:409});
  const legacy=existing?.legacy_code||parent?.legacy_code||(INVOICE_SUPPLIER_CATEGORIES.includes(b.legacyCode)?b.legacyCode:'overig');
  const code=existing?.code||'custom_'+randomUUID().replace(/-/g,'').slice(0,20);
  if(cats.some(x=>x.code!==code&&x.parent_code===(parent?.code||null)&&supplierKey(x.label)===supplierKey(label)))return NextResponse.json({error:'Deze categorie bestaat al.'},{status:409});
  if(b.active===false&&cats.some(x=>x.parent_code===code&&x.active))return NextResponse.json({error:'Deactiveer eerst de actieve subcategorieën.'},{status:409});
  const res=existing?await db.from('invoice_cost_categories').update({label,active:b.active!==false}).eq('code',code):await db.from('invoice_cost_categories').insert({code,label,parent_code:parent?.code||null,legacy_code:legacy,active:true});
  if(res.error)return NextResponse.json({error:'Categorie opslaan mislukt.'},{status:409});return NextResponse.json({ok:true});
 }catch{return NextResponse.json({error:'Categorieën niet beschikbaar.'},{status:503});}
}
