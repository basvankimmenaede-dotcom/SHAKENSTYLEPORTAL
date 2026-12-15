import {NextResponse} from 'next/server';
import {requireModulePermission} from '@/lib/auth';
import {createAdminClient} from '@/lib/supabase/admin';
import {loadArchiveSelection} from '@/lib/invoice-archive-server';
import {archiveKindLabel,archiveStatusLabel,archiveUUID} from '@/lib/invoice-archive-v2';
import {archiveWorkbook,zipFiles} from '@/lib/invoice-archive-export';
export const runtime='nodejs';export const maxDuration=60;export const dynamic='force-dynamic';
const limit=4*1024*1024;
export async function GET(request:Request){
 await requireModulePermission('billing','view');
 const db=createAdminClient(),q=Object.fromEntries(new URL(request.url).searchParams.entries());
 try{
  const data=await loadArchiveSelection(db,q);const target=archiveUUID(q.invoice);const selected=target?data.rows.filter(r=>r.invoiceId===target):data.selected;
  let bytes:Buffer,filename:string,type:string;
  if(q.format==='xlsx'){
   if(selected.length>10000)return NextResponse.json({error:'Selecteer een kleinere periode.'},{status:413});
   bytes=archiveWorkbook([['Afzender','Factuurnummer','Documenttype','Status','Factuurdatum','Verwerkt','Categorie','Projectnummers','Projecttoewijzing','Excl. btw','Btw','Incl. btw','Bestand'],...selected.map(r=>[r.name,r.number,archiveKindLabel[r.kind],archiveStatusLabel(r.status),r.invoiceDate,r.processedAt?.slice(0,10)||null,r.categoryLabel,r.projectNumbers.join(', '),r.projectScope,r.net,r.vat,r.gross,r.filename])]);filename='factuurarchief.xlsx';type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  }else if(q.format==='zip'){
   const ids=[...new Set(selected.flatMap(r=>r.extractionId?[r.extractionId]:[]))];
   if(!ids.length)return NextResponse.json({error:'Geen PDF-bestanden in deze selectie.'},{status:400});
   if(ids.length>25)return NextResponse.json({error:'Selecteer maximaal 25 PDF-bestanden per export.'},{status:413});
   const {data,error}=await db.from('invoice_pdf_extractions').select('id,message_id,storage_path,filename').in('id',ids);if(error||data?.length!==ids.length)throw Error();
   const files:{name:string;data:Buffer}[]=[];let size=0;
   for(const p of data||[]){if(!p.storage_path.startsWith('incoming/'+p.message_id+'/')||!p.storage_path.endsWith('.pdf'))throw Error();const {data:blob,error:e}=await db.storage.from('incoming-invoices').download(p.storage_path);if(e||!blob)throw Error();size+=blob.size;if(size>limit)return NextResponse.json({error:'PDF-selectie groter dan 4 MB. Gebruik een kleinere selectie.'},{status:413});const safe=String(p.filename||'factuur.pdf').replace(/[^a-zA-Z0-9._-]/g,'_').slice(-100);files.push({name:p.id.slice(0,8)+'-'+safe,data:Buffer.from(await blob.arrayBuffer())});}
   bytes=zipFiles(files);filename='factuurarchief-pdfs.zip';type='application/zip';
  }else return NextResponse.json({error:'Onbekend exportformaat.'},{status:400});
  if(bytes.length>limit)return NextResponse.json({error:'Export te groot; beperk de selectie.'},{status:413});
  return new Response(new Uint8Array(bytes),{headers:{'Content-Type':type,'Content-Disposition':'attachment; filename="'+filename+'"','Cache-Control':'private, no-store'}});
 }catch{return NextResponse.json({error:'Export niet volledig beschikbaar; er is geen onvolledig bestand geleverd.'},{status:503});}
}
