import {NextRequest,NextResponse} from 'next/server';
import {createClient} from '@/lib/supabase/server';
import {createAdminClient} from '@/lib/supabase/admin';
import {getUserPermissionLevel,permissionAtLeast} from '@/lib/auth';
import {archiveUUID} from '@/lib/invoice-archive-v2';
export async function POST(request:NextRequest){
 try{const o=new URL(request.headers.get('origin')||'invalid');if(o.protocol!=='https:'||![request.nextUrl.host,request.headers.get('host')].includes(o.host))throw Error();}catch{return NextResponse.json({error:'Ongeldige herkomst.'},{status:403});}
 const client=await createClient();const {data:{user}}=await client.auth.getUser();if(!user)return NextResponse.json({error:'Niet ingelogd.'},{status:401});
 const [{data:p},level]=await Promise.all([client.from('profiles').select('role').eq('id',user.id).maybeSingle(),getUserPermissionLevel(client,user.id,'billing')]);
 if(p?.role!=='admin'&&!permissionAtLeast(level,'manage'))return NextResponse.json({error:'Geen toegang.'},{status:403});
 const b=await request.json().catch(()=>null),id=archiveUUID(b?.invoiceId),code=String(b?.categoryCode||''),expected=b?.expectedCode===null?null:String(b?.expectedCode||'');
 if(!id||!/^[a-z0-9_-]{1,60}$/.test(code)||expected!==null&&!/^[a-z0-9_-]{1,60}$/.test(expected))return NextResponse.json({error:'Ongeldige categorie.'},{status:400});
 const {data,error}=await createAdminClient().rpc('classify_archived_invoice',{p_invoice_id:id,p_category_code:code,p_expected_code:expected,p_actor:user.id});
 if(error||data!==true)return NextResponse.json({error:'Categorie niet opgeslagen; de factuur is gewijzigd of de categorie is inactief.'},{status:409});
 return NextResponse.json({ok:true});
}
