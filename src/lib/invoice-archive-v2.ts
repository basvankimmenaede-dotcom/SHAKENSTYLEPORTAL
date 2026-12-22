/** Shared archive selection, used by screen and download. No amounts are allocated to projects. */
export type ArchiveKind='invoice'|'receipt'|'evidence'|'ignored'|'unclassified'|'email';
export type ArchiveRow={id:string;invoiceId:string|null;extractionId:string|null;messageId:string|null;kind:ArchiveKind;party:'crew'|'supplier'|'unknown';partyId:string|null;name:string;searchText:string;number:string|null;invoiceDate:string|null;processedAt:string|null;status:string;categoryCode:string|null;storedCategoryCode?:string|null;categoryLabel:string;projectNumbers:string[];projectNames:string[];projectScope:string;gross:number|null;net:number|null;vat:number|null;firstBy:string|null;secondBy:string|null;reason:string|null;filename:string|null;forwardedAt:string|null;relatedInvoiceId:string|null};
export type ArchiveFilters={q:string;status:string;party:string;partyId:string;category:string;project:string;from:string;to:string;dateType:string;kind:string;group:string;sort:string;approver:string;scope:string;min:string;max:string};
export type ArchiveQuery=Record<string,string|undefined>;
const oneOf=(v:unknown,options:string[],fallback:string)=>typeof v==='string'&&options.includes(v)?v:fallback;
const str=(v:unknown,max=120)=>typeof v==='string'?v.trim().slice(0,max):'';
const date=(v:unknown)=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))?v:'';
export const archiveUUID=(v:unknown)=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)?v:'';
function amount(v:unknown){const s=str(v,20);return s&&/^\d+(\.\d{1,2})?$/.test(s)&&Number.isFinite(Number(s))?s:'';}
export function parseArchiveFilters(q:ArchiveQuery):ArchiveFilters{return {q:str(q.q),status:oneOf(q.status,['all','approved','rejected','other'],'all'),party:oneOf(q.party,['all','crew','supplier','unknown'],'all'),partyId:archiveUUID(q.partyId),category:str(q.category,60),project:str(q.project,100),from:date(q.from),to:date(q.to),dateType:oneOf(q.dateType,['invoice','processed'],'invoice'),kind:oneOf(q.kind,['all','invoice','receipt','evidence','ignored','unclassified','email'],'all'),group:oneOf(q.group,['none','party','project','category','month'],'none'),sort:oneOf(q.sort,['newest','oldest','amount_desc','amount_asc'],'newest'),approver:archiveUUID(q.approver),scope:oneOf(q.scope,['all','project','general','pending'],'all'),min:amount(q.min),max:amount(q.max)};}
const norm=(s:string)=>s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
const rowDate=(r:ArchiveRow,f:ArchiveFilters)=>f.dateType==='invoice'?r.invoiceDate:r.processedAt?.slice(0,10)||null;
export function archiveGroup(r:ArchiveRow,f:ArchiveFilters){
 return f.group==='party'?r.name:f.group==='category'?r.categoryLabel:f.group==='project'?(r.projectNumbers.length===1?'#'+r.projectNumbers[0]+' '+(r.projectNames[0]||''):r.projectNumbers.length>1?'Meerdere projecten':r.projectScope==='general'?'Algemene kosten':'Project nog te bepalen'):f.group==='month'?(rowDate(r,f)?.slice(0,7)||'Datum onbekend'):'';
}
export function selectArchiveRows(rows:ArchiveRow[],f:ArchiveFilters,categoryCodes?:Set<string>){
 const search=norm(f.q),project=norm(f.project);
 return rows.filter(r=>{
  if(f.status!=='all'&&(f.status==='other'?Boolean(r.invoiceId)||r.status==='rejected':r.status!==f.status))return false;
  if(f.party!=='all'&&r.party!==f.party||f.partyId&&r.partyId!==f.partyId||f.kind!=='all'&&r.kind!==f.kind||f.scope!=='all'&&r.projectScope!==f.scope)return false;
  if(f.category&&!(categoryCodes?.has(r.categoryCode||'')??r.categoryCode===f.category))return false;
  if(f.approver&&r.firstBy!==f.approver&&r.secondBy!==f.approver)return false;
  if(project&&!norm([...r.projectNumbers,...r.projectNames].join(' ')).includes(project))return false;
  if(search&&!norm([r.name,r.searchText,r.number,r.filename,r.categoryLabel,...r.projectNumbers,...r.projectNames].filter(Boolean).join(' ')).includes(search))return false;
  const d=rowDate(r,f);if(f.from&&(!d||d<f.from)||f.to&&(!d||d>f.to))return false;
  if(f.min&&(r.gross===null||r.gross<Number(f.min))||f.max&&(r.gross===null||r.gross>Number(f.max)))return false;
  return true;
 }).sort((a,b)=>{
  const group=archiveGroup(a,f).localeCompare(archiveGroup(b,f),'nl');if(group)return group;
  if(f.sort==='amount_asc'||f.sort==='amount_desc'){if(a.gross===null&&b.gross!==null)return 1;if(a.gross!==null&&b.gross===null)return -1;const diff=(a.gross||0)-(b.gross||0);if(diff)return f.sort==='amount_asc'?diff:-diff;}
  const d=(rowDate(a,f)||'').localeCompare(rowDate(b,f)||'');return (f.sort==='oldest'?d:-d)||a.id.localeCompare(b.id);
 });
}
export function archiveQueryString(f:ArchiveFilters){const q=new URLSearchParams();for(const [k,v] of Object.entries(f))if(v&&v!=='all'&&v!=='none')q.set(k,v);return q.toString();}
export const archiveKindLabel:Record<ArchiveKind,string>={invoice:'Factuur',receipt:'Bonnetje',evidence:'Bewijsstuk',ignored:'Niet relevant / duplicaat',unclassified:'Niet geclassificeerd',email:'E-mail'};
export const archiveStatusLabel=(status:string)=>status==='approved'?'Doorgestuurd':status==='rejected'?'Afgekeurd':status==='in_review'?'Wacht op akkoord':status==='received'?'Ontvangen':status==='correction_needed'||status==='correction_sending'?'Correctie nodig':status==='classified'?'Geclassificeerd':'Gearchiveerd';

