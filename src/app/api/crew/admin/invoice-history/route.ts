import {NextRequest,NextResponse} from 'next/server';
import {createClient} from '@/lib/supabase/server';
import {createAdminClient} from '@/lib/supabase/admin';
import {getUserPermissionLevel,permissionAtLeast} from '@/lib/auth';
import {loadInvoiceHistory} from '@/lib/invoice-history-server';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const runtime='nodejs';
export async function POST(request:NextRequest){
 try{const origin=new URL(request.headers.get('origin')||'invalid');if(origin.protocol!=='https:'||![request.nextUrl.host,request.headers.get('host')].includes(origin.host))return NextResponse.json({error:'Ongeldige herkomst.'},{status:403});}
 catch{return NextResponse.json({error:'Ongeldige herkomst.'},{status:403});}
 const client=await createClient();const {data:{user}}=await client.auth.getUser();
 if(!user)return NextResponse.json({error:'Log opnieuw in.'},{status:401});
 const {data:profile}=await client.from('profiles').select('role').eq('id',user.id).maybeSingle();
 const permission=await getUserPermissionLevel(client,user.id,'billing');
 if(profile?.role!=='admin'&&!permissionAtLeast(permission,'view'))return NextResponse.json({error:'Geen toestemming.'},{status:403});
 const b=await request.json().catch(()=>null),crew=typeof b?.crew_member_id==='string'?b.crew_member_id:'',supplier=typeof b?.supplier_id==='string'?b.supplier_id:'';
 const numbers=Array.isArray(b?.project_numbers)?b.project_numbers:[];
 if((Boolean(crew)===Boolean(supplier))||!uuid.test(crew||supplier)||b?.id&&!uuid.test(String(b.id))||numbers.length>15||numbers.some((n:unknown)=>!/^\d{4,8}$/.test(String(n)))||String(b?.invoice_number||'').length>64)
  return NextResponse.json({error:'Ongeldige factuurgegevens.'},{status:400});
 const amount=b?.total_amount===null||b?.total_amount===''||b?.total_amount===undefined?null:Number(b.total_amount);
 if(amount!==null&&(!Number.isFinite(amount)||amount<0||amount>99999999))return NextResponse.json({error:'Ongeldig bedrag.'},{status:400});
 try{const matches=await loadInvoiceHistory(createAdminClient(),{id:b.id||undefined,crew_member_id:crew||null,supplier_id:supplier||null,invoice_number:String(b.invoice_number||''),total_amount:amount,project_numbers:numbers.map(String)});
 return NextResponse.json({matches},{headers:{'Cache-Control':'private, no-store'}});}
 catch{return NextResponse.json({error:'Factuurhistorie tijdelijk niet beschikbaar.'},{status:503});}
}
