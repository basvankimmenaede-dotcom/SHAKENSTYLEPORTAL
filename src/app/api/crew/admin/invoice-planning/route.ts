import {NextRequest,NextResponse} from 'next/server';
import {createClient} from '@/lib/supabase/server';
import {createAdminClient} from '@/lib/supabase/admin';
import {getUserPermissionLevel,permissionAtLeast} from '@/lib/auth';
import {loadLiveInvoicePlanning} from '@/lib/invoice-rentman-planning-server';
export const runtime='nodejs';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function POST(request:NextRequest){
 try{const source=new URL(request.headers.get('origin')||'invalid');if(source.protocol!=='https:'||![request.nextUrl.host,request.headers.get('host')].includes(source.host))return NextResponse.json({error:'Ongeldige herkomst.'},{status:403});}
 catch{return NextResponse.json({error:'Ongeldige herkomst.'},{status:403});}
 const client=await createClient();const {data:{user}}=await client.auth.getUser();
 if(!user)return NextResponse.json({error:'Log opnieuw in.'},{status:401});
 const {data:profile}=await client.from('profiles').select('role').eq('id',user.id).maybeSingle();
 const permission=await getUserPermissionLevel(client,user.id,'billing');
 if(profile?.role!=='admin'&&!permissionAtLeast(permission,'view'))return NextResponse.json({error:'Geen toestemming.'},{status:403});
 const b=await request.json().catch(()=>null);
 const numbers:string[]=Array.isArray(b?.projectNumbers)?[...new Set<string>(b.projectNumbers.map(String))]:[];
 if(typeof b?.memberId!=='string'||!uuid.test(b.memberId)||!numbers.length||numbers.length>15||numbers.some(n=>!/^\d{4,8}$/.test(n)))return NextResponse.json({error:'Ongeldige bartender of projectnummers.'},{status:400});
 try{
  const projects=await loadLiveInvoicePlanning(createAdminClient(),b.memberId,numbers);
  return NextResponse.json({projects},{headers:{'Cache-Control':'private, no-store'}});
 }catch{return NextResponse.json({error:'Projectkoppeling kon niet worden geladen.'},{status:503});}
}
