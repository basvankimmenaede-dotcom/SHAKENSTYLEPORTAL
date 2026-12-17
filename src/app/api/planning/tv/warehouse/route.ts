import { NextResponse } from 'next/server';
import { getUserPermissionLevel, permissionAtLeast } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { getWarehouseIndex, getWarehouseProject } from '@/lib/rentman-planning-warehouse';
import { amsterdamDateKey } from '@/lib/planning-tv';

export const dynamic='force-dynamic';
export const runtime='nodejs';
export const maxDuration=60;
const headers={'Cache-Control':'private, no-store, max-age=0'};

export async function GET(request:Request){
  try{
    const supabase=await createClient();
    const {data:{user},error}=await supabase.auth.getUser();
    if(error||!user) return NextResponse.json({error:'Log opnieuw in om de TV-planning te bekijken.'},{status:401,headers});
    const {data:profile,error:profileError}=await supabase.from('profiles').select('role').eq('id',user.id).maybeSingle();
    if(profileError) throw new Error('Toegang kon niet worden gecontroleerd.');
    if(!profile) return NextResponse.json({error:'Geen toegang tot de planning.'},{status:403,headers});
    if(profile.role!=='admin'){
      const level=await getUserPermissionLevel(supabase,user.id,'planning');
      if(!permissionAtLeast(level,'view')) return NextResponse.json({error:'Geen toegang tot de planning.'},{status:403,headers});
    }
    const id=new URL(request.url).searchParams.get('project');
    const date=amsterdamDateKey();
    if(id!==null){
      if(!/^\d+$/.test(id)||!Number.isSafeInteger(Number(id)))return NextResponse.json({error:'Ongeldig project'},{status:400,headers});
      const project=await getWarehouseProject(date,Number(id));
      return project?NextResponse.json(project,{headers}):NextResponse.json({error:'Project valt buiten de TV-periode'},{status:404,headers});
    }
    return NextResponse.json(await getWarehouseIndex(date),{headers});
  }catch(error){
    console.warn('Warehouse TV index/request failed',error instanceof Error?error.message:'unknown');
    return NextResponse.json({error:'Magazijnplanning kon niet worden bijgewerkt. De laatst opgehaalde planning blijft zichtbaar.'},{status:502,headers});
  }
}
