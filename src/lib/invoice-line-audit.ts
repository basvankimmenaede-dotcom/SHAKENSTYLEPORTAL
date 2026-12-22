/** Pure read-only accounting audit of textual PDFs. Never substitutes for worked-hour reports. */
import {multipleInvoiceIbans} from './invoice-identity';
export type AuditKind='hours'|'kilometres'|'parking'|'goods'|'travel'|'other';
export type AuditedLine={kind:AuditKind;description:string;quantity:number;unitPrice:number|null;net:number;vatRate:number|null;projectNumber:string|null;verified:boolean;source:string};
export type InvoiceLineAudit={lines:AuditedLine[];hourlyRate:number|null;workHours:number|null;expenses:number|null;net:number|null;vat:number|null;gross:number|null;lineNet:number|null;verifiedTotal:boolean;warnings:string[];status:'verified_amounts'|'partial'|'unreadable'};
const money=/€\s*(-?\d[\d.,]*)/g;
function eur(value:string):number|null{
 const raw=value.replace(/[^\d.,-]/g,'');if(!raw)return null;
 const comma=raw.lastIndexOf(','),dot=raw.lastIndexOf('.');const i=Math.max(comma,dot);
 const normalized=i>=0&&raw.length-i-1<=2?raw.slice(0,i).replace(/[.,]/g,'')+'.'+raw.slice(i+1):raw.replace(/[.,]/g,'');
 const n=Number(normalized);return Number.isFinite(n)&&n>=0&&n<1e8?Math.round(n*100)/100:null;
}
const round=(v:number)=>Math.round((v+Number.EPSILON)*100)/100;
/** A rate can contain three decimal places; only choose a reading that reconciles to the line amount. */
function rateFor(raw:string,q:number,net:number):number|null{
 const plain=raw.replace(/[^\d.,]/g,'');
 const values=[eur(plain)];
 if(/^\d+[.,]\d{3,4}$/.test(plain))values.push(Number(plain.replace(',','.')));
 const valid=[...new Set(values.filter((v):v is number=>v!==null&&Number.isFinite(v)&&v>=0&&Math.abs(round(q*v)-net)<=0.02))];
 return valid.length===1?valid[0]:null;
}
/** Read a plainly formatted rate even when the supplier's multiplication is wrong.
 * Do not interpret ambiguous three-decimal/thousands notation without reconciliation. */
function statedRate(raw:string,q:number,net:number):number|null{
 const verified=rateFor(raw,q,net);
 if(verified!==null)return verified;
 return /^\d+(?:[.,]\d{1,2})?$/.test(raw)?eur(raw):null;
}
function clockDifference(desc:string,q:number){
 const m=desc.match(/\b([01]?\d|2[0-3])[:.]([0-5]\d)\s*[-–—]\s*([01]?\d|2[0-3])[:.]([0-5]\d)\b/);
 if(!m)return null;
 const elapsed=((Number(m[3])*60+Number(m[4])-Number(m[1])*60-Number(m[2])+1440)%1440)/60;
 return Math.abs(elapsed-q)>.05?'Vermelde werktijden komen niet overeen met '+String(q).replace('.',',')+' gefactureerde uur. Controleer pauze of extra uren.':null;
}
function prices(s:string):number[]{return [...s.matchAll(money)].map(m=>eur(m[1])).filter((n):n is number=>n!==null);}
function hours(s:string):number|null{
 const m=s.match(/^(\d{1,3}):([0-5]\d)$/);if(m)return round(Number(m[1])+Number(m[2])/60);
 const n=Number(s.replace(',','.'));return Number.isFinite(n)&&n>0&&n<=24?n:null;
}
function relevantProject(description:string,projects:string[]):string|null{
 const matches=projects.filter(n=>new RegExp('(^|[^0-9])'+n+'([^0-9]|$)').test(description));
 // Never infer that an unlabelled service belongs to the only catalog match.
 return matches.length===1?matches[0]:null;
}
/** Only call amounts verified when EVERY row and the VAT and total math agree. */
export function auditInvoiceText(text:string,projects:string[]=[],reportedGross:number|null=null):InvoiceLineAudit{
 const rows=(text||'').normalize('NFKC').split(/\r?\n/).map(x=>x.replace(/[\t ]+/g,' ').trim()).filter(Boolean).slice(0,1200);
 const items:AuditedLine[]=[];const warnings:string[]=[];
 if(multipleInvoiceIbans(text))warnings.push('Meerdere verschillende IBANs op de PDF: controleer de betaalgegevens bij de leverancier.');
 const explicitKor=/\b(?:vrijgesteld van btw|btw[- ]vrijgesteld|geen btw (?:in rekening|verschuldigd))\b/i.test(text)&&/\b(?:kleineondernemersregeling|KOR)\b/i.test(text);
 const distinct=[...new Set(projects.filter(n=>/^\d{4,8}$/.test(n)))];
 const totalStart=/^(?:subtotaal|totaal(?:bedrag)?\s*(?:excl|incl)|totaal\s*te\s*betalen|totaal\s*btw|btw\s*(?:hoog|laag)|\d{1,2}%\s*btw|total\s*(?:due|incl|excl))/i;
 const splitHeader=rows.findIndex(x=>/\b(?:job description|omschrijving|description)\b/i.test(x)&&/\b(?:date|datum)\b/i.test(x)&&/\b(?:start|begin)\b/i.test(x)&&/\b(?:end|eind)\b/i.test(x)&&/\b(?:price\/unit|unit price|uurtarief|tarief)\b/i.test(x));
 for(let i=0;i<rows.length;i++){
  const row=rows[i];if(totalStart.test(row))continue;
  const future=rows.slice(i+1,i+7);
  // A date/start/end/quantity/rate/net row below an explicitly described job (e.g. split table).
  const split=splitHeader>=0&&i>splitHeader?row.match(/^(?:(.*?)\s+)?(\d{1,2}[-/.]\d{1,2}[-/.]20\d{2})\s+([0-2]?\d:[0-5]\d)\s*[-–—]?\s*([0-2]?\d:[0-5]\d)\s+(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:u(?:ur|ren)?|hours?|hrs?)?\s*€\s*(\d[\d.,]*)\s+€\s*(\d[\d.,]*)(?:-)?(?:\s+(\d{1,2})\s*%)?$/i):null;
  if(split){
   const q=hours(split[5]),net=eur(split[7]);
   const before=rows.slice(Math.max(splitHeader+1,i-3),i);
   const preceding:string[]=[];
   for(let j=before.length-1;j>=0;j--){if(totalStart.test(before[j])||/\d{1,2}:\d{2}.*€/.test(before[j]))break;preceding.unshift(before[j]);}
   const desc=split[1]?.trim()||preceding.join(' ');
   if(q!==null&&net!==null&&desc){
    const rate=statedRate(split[6],q,net),project=relevantProject(desc,distinct);
    const valid=rateFor(split[6],q,net)!==null;
    items.push({kind:'hours',description:desc.slice(0,120),quantity:q,unitPrice:rate,net,vatRate:split[8]?Number(split[8]):null,projectNumber:project,verified:valid,source:row});
    const difference=clockDifference(split[3]+'-'+split[4],q);if(difference)warnings.push(difference);
    if(!valid)warnings.push('Uurtarief en regelbedrag komen niet overeen: '+q+' × '+(rate===null?'onduidelijk tarief':rate.toFixed(2))+' = '+(rate===null?'onbekend':round(q*rate).toFixed(2))+'; op de PDF '+net.toFixed(2)+'.');
    continue;
   }
  }
  // Inline Dutch hour, travel and cost rows, including three-decimal unit prices.
  const inline=row.match(/^(\d{1,3}(?:[.,]\d{1,2})?|\d{1,2}:[0-5]\d)\s+(.*?)\s*€\s*(\d[\d.,]*)\s+€\s*(\d[\d.,]*)(?:-)?\s+(\d{1,2})\s*%$/i);
  if(inline){
   const desc=inline[2],q=hours(inline[1]),net=eur(inline[4]);
   const kind:AuditKind|null=/\b(?:reistijd|reisuren|travel time|travel hours?)\b/i.test(desc)?'travel':/\b(?:parkeren|parkeerkosten|parking)\b/i.test(desc)?'parking':/\b(?:kilometers?|km)\b/i.test(desc)?'kilometres':/^(?:x\b)/i.test(desc)?'goods':/\b(?:uur|uren|hours?|hrs?|gewerkt|bartend\w*)\b/i.test(desc)?'hours':null;
   if(kind&&q!==null&&net!==null){
    const rate=statedRate(inline[3],q,net),valid=rateFor(inline[3],q,net)!==null;
    items.push({kind,description:desc.slice(0,120),quantity:q,unitPrice:rate,net,vatRate:Number(inline[5]),projectNumber:relevantProject(desc,distinct),verified:valid,source:row});
    if(!valid)warnings.push('Tarief en regelbedrag komen niet overeen: '+desc.slice(0,70));
    if(kind==='hours'){const difference=clockDifference(desc,q);if(difference)warnings.push(difference);}
    continue;
   }
  }
  // Explicit hours and price, even without a separate VAT column. These are stated values,
  // not proof of actual elapsed hours, and never mean a fixed-price service is hourly.
  const explicitHours=row.match(/^(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:u(?:ur|ren)?|hours?|hrs?)\b\s+(.+?)\s+€\s*(\d[\d.,]*)\s+€\s*(\d[\d.,]*)(?:-)?$/i);
  if(explicitHours){
   const q=hours(explicitHours[1]),net=eur(explicitHours[4]),desc=explicitHours[2];
   if(q!==null&&net!==null){
    const rate=statedRate(explicitHours[3],q,net),valid=rateFor(explicitHours[3],q,net)!==null;
    const kind:AuditKind=/\b(?:reistijd|reisuren|travel time|travel hours?)\b/i.test(desc)?'travel':'hours';
    items.push({kind,description:desc.slice(0,120),quantity:q,unitPrice:rate,net,vatRate:null,projectNumber:relevantProject(desc,distinct),verified:valid,source:row});
    if(!valid)warnings.push('Tarief en regelbedrag komen niet overeen: '+desc.slice(0,70));
    if(kind==='hours'){const difference=clockDifference(desc,q);if(difference)warnings.push(difference);}
    continue;
   }
  }
  // Date, start/end time, duration and two amounts on one row.
  const dated=row.match(/^(\d{2}[-/.]\d{2}[-/.]\d{4})\s+([0-2]?\d):([0-5]\d)\s*[-–—]\s*([0-2]?\d):([0-5]\d)\s+(\d{1,2}:[0-5]\d)\s+€\s*(\d[\d.,]*)\s+€\s*(\d[\d.,]*)$/);
  if(dated){const q=hours(dated[6]),rate=eur(dated[7]),net=eur(dated[8]);if(q!==null&&rate!==null&&net!==null){const elapsed=((Number(dated[4])*60+Number(dated[5])-Number(dated[2])*60-Number(dated[3])+1440)%1440)/60;const valid=q<=elapsed+0.02&&Math.abs(round(q*rate)-net)<=0.02;items.push({kind:'hours',description:'Gewerkte uren · '+dated[1],quantity:q,unitPrice:rate,net,vatRate:explicitKor?0:null,projectNumber:relevantProject(row,distinct),verified:valid,source:row});}continue;}
  if(explicitKor&&/^parkeerkosten\s+€\s*\d[\d.,]*$/i.test(row)){const amount=prices(row)[0];if(amount!==undefined)items.push({kind:'parking',description:'Parkeerkosten',quantity:1,unitPrice:amount,net:amount,vatRate:0,projectNumber:relevantProject(row,distinct),verified:true,source:row});continue;}
  const worked=row.match(/^(\d{1,3}:[0-5]\d)\s+(?:gewerkte\s*uren|worked\s*hours?)\b/i);
  if(worked){
   const quantity=hours(worked[1]);
   const priceRow=future.find(x=>/^€\s*\d[\d.,]*\s+€\s*\d[\d.,]*\s+\d{1,2}\s*%\s*$/.test(x));
   const vals=priceRow?prices(priceRow):[];const vat=priceRow?.match(/(\d{1,2})\s*%\s*$/);
   if(quantity!==null&&vals.length>=2){
    const valid=Math.abs(round(quantity*vals[0])-vals[1])<=0.02;
    items.push({kind:'hours',description:'Gewerkte uren',quantity,unitPrice:vals[0],net:vals[1],
     vatRate:vat?Number(vat[1]):null,projectNumber:relevantProject(row,distinct),verified:valid,source:row});
    if(!valid)warnings.push('Uurtarief en subtotaal komen niet overeen bij '+row);
   }else warnings.push('Urenregel niet volledig herkenbaar: '+row);
   continue;
  }
  const item=row.match(/^(\d{1,5})\s*x\s+(.+)$/i);
  if(item&&!/\b(?:factuur|betaling)\b/i.test(item[2])){
   const quantity=Number(item[1]);
   const priceRow=future.find(x=>/^€\s*\d[\d.,]*\s+€\s*\d[\d.,]*\s+\d{1,2}\s*%\s*$/.test(x));
   const vals=priceRow?prices(priceRow):[];const vat=priceRow?.match(/(\d{1,2})\s*%\s*$/);
   if(vals.length>=2){
    const kind:AuditKind=/kilometer/i.test(item[2])?'kilometres':/parkeren|parking/i.test(item[2])?'parking':'goods';
    const valid=Math.abs(round(quantity*vals[0])-vals[1])<=0.02;
    items.push({kind,description:item[2].slice(0,100),quantity,unitPrice:vals[0],net:vals[1],
     vatRate:vat?Number(vat[1]):null,projectNumber:relevantProject(row,distinct),verified:valid,source:row});
    if(!valid)warnings.push('Onkostenregel klopt rekenkundig niet: '+row);
   }else warnings.push('Onkostenregel niet volledig herkenbaar: '+row);
   continue;
  }
  // Van Andel: 15.25 project | catering / Stuksprijs: €30 / €457.50 €553.58.
  // Fixed parking is an expense even when it appears BEFORE the labor row.
  const service=row.match(/^(\d{1,3}(?:[.,]\d{1,2})?)\s+(.+)$/);
  if(service&&(
     /\b(?:catering|bartend\w*|cocktail\w*|gewerkt|parkeren|parking|reistijd)\b/i.test(service[2])
     ||(future.some(x=>/^(?:stuksprijs|uurtarief)/i.test(x))&&/\d{1,2}[.:][0-5]\d\s*[-–—]\s*\d{1,2}[.:][0-5]\d/.test(service[2]))
    )&&!/^(?:datum|factuur)/i.test(service[2])){
   const quantity=hours(service[1]);if(quantity===null)continue;
   const desc=service[2];const inline=prices(desc);
   const unitLine=future.find(x=>/^(?:stuksprijs|uurtarief|prijs per)/i.test(x));
   const unit=unitLine?prices(unitLine)[0]??null:null;
   const netLine=future.find(x=>/^€\s*\d[\d.,]*\s+€\s*\d[\d.,]*\s*$/.test(x));
   const vals=inline.length>=2?inline:netLine?prices(netLine):[];
   const net=vals[0]??null;
   if(net!==null){
    const kind:AuditKind=/parkeren|parking/i.test(desc)?'parking':/reistijd/i.test(desc)?'travel':'hours';
    const valid=kind!=='hours'&&quantity===1?true:unit!==null&&Math.abs(round(quantity*unit)-net)<=0.02;
    items.push({kind,description:desc.replace(/€.*$/,'').trim().slice(0,120),quantity,
     unitPrice:kind!=='hours'&&quantity===1?net:unit,net,vatRate:null,
     projectNumber:relevantProject(desc,distinct),verified:valid,source:row});
    if(!valid)warnings.push('Tarief en regelbedrag komen niet overeen voor '+desc.slice(0,70));
    if(kind==='hours'){const difference=clockDifference(desc,quantity);if(difference)warnings.push(difference);}
   }
  }
 }
 // Description, overnight shift and quantity/rate/VAT/net can appear on separate lines.
 // Bind only to a verified project number and a single numeric row in its own block.
 const table=rows.findIndex(x=>/\baantal\b/i.test(x)&&/\b(?:omschrijving|beschrijving)\b/i.test(x));
 if(table>=0){
  const starts=rows.flatMap((row,i)=>i>table&&/^\d{4,8}\s*[|:;-]/.test(row)?[i]:[]);
  for(const [index,start] of starts.entries()){
   const project=relevantProject(rows[start],distinct);if(!project)continue;
   if(items.some(item=>item.projectNumber===project))continue;
   let end=starts[index+1]??Math.min(rows.length,start+8);
   const stop=rows.findIndex((row,i)=>i>start&&i<end&&totalStart.test(row));if(stop>=0)end=stop;
   const block=rows.slice(start,end),source=block.join(' ');
   const time=source.match(/\b([01]?\d|2[0-3])[:.]([0-5]\d)\s*[-–—]\s*([01]?\d|2[0-3])[:.]([0-5]\d)\b/);
   if(!time)continue;
   const numeric=block.map(row=>row.match(/^\s*(\d{1,3}(?:[.,]\d{1,2})?)\s+€\s*(\d[\d.,]*)\s+(\d{1,2})\s*%\s+€?\s*(\d[\d.,]*)\s*$/)).filter(Boolean);
   if(numeric.length!==1)continue;
   const m=numeric[0]!,qty=hours(m[1]),rate=eur(m[2]),net=eur(m[4]),vatRate=Number(m[3]);
   if(qty===null||rate===null||net===null||rate<=0)continue;
   const elapsed=((Number(time[3])*60+Number(time[4])-Number(time[1])*60-Number(time[2])+1440)%1440)/60;
   const valid=Math.abs(round(qty*rate)-net)<=0.02;
   if(Math.abs(qty-elapsed)>0.05)warnings.push('Vermelde werktijden komen niet overeen met '+qty+' gefactureerde uur. Controleer pauze of extra uren.');
   if(!valid)warnings.push('Tarief en regelbedrag komen niet overeen voor project '+project+'.');
   items.push({kind:'hours',description:block[0],quantity:qty,unitPrice:rate,net,vatRate,projectNumber:project,verified:valid,source});
  }
 }
 // Only attribute unlabelled billed hours to a single project when the invoice
 // itself explicitly labels that project and NO other hours row references one.
 // For mixed invoices, keep ambiguous hours unassigned for office review.
 const invoiceProject=distinct.length===1&&rows.some(row=>
  new RegExp('^(?:kenmerk|klusvermelding|project(?:nummer|nr)?|opdracht(?:nummer)?)\\s*[:#.-]?\\s*'+distinct[0]+'\\b','i').test(row))
  ?distinct[0]:null;
 const hasExplicitWorkProject=items.some(item=>item.kind==='hours'&&item.projectNumber!==null);
 if(invoiceProject&&!hasExplicitWorkProject){
  for(const item of items)if(item.kind==='hours'&&item.projectNumber===null)
   item.projectNumber=invoiceProject;
 }
 // Miscellaneous costs on a single-job invoice may follow an explicitly
 // labelled job even when the cost row itself has no project number.
 if(distinct.length===1&&(invoiceProject||hasExplicitWorkProject)){
  for(const item of items)if(item.kind!=='hours'&&item.projectNumber===null)
   item.projectNumber=distinct[0];
 }
 const subtotalRow=rows.find(x=>/^(?:subtotaal|subtotal\b|totaal(?:bedrag)?\s*excl\.?\s*(?:btw)?|total\s*excl)/i.test(x));
 const netInline=subtotalRow?prices(subtotalRow).slice(-1)[0]??null:null;
 const grossRow=rows.find(x=>/^(?:totaal(?:bedrag)?\s*(?:incl\.?\s*(?:btw)?|te\s*betalen)|totaal\s*€|total\s*(?:due|incl|€))/i.test(x));
 const gross=grossRow?prices(grossRow).slice(-1)[0]??null:null; // never trust a form value as missing PDF evidence
 const subtotalIndex=subtotalRow?rows.indexOf(subtotalRow):-1;
 const vatRows=rows.filter((x,i)=>i>subtotalIndex&&/^(?:\d{1,2}%\s*btw|btw\s*(?:hoog|laag)|totaal\s*btw|btw\s*\(?\d{1,2}%\)?)/i.test(x));
 // Some PDFs emit all total labels, then their corresponding amount cells.
 let net=netInline;
 let vat=vatRows.length&&vatRows.every(row=>prices(row).length>0)?round(vatRows.reduce((sum,row)=>sum+prices(row).slice(-1)[0],0)):null;
 if(subtotalRow&&net===null&&vat===null){
  const i=rows.indexOf(subtotalRow);
  const labels=[subtotalRow];let j=i+1;
  while(j<rows.length&&j<i+6&&/^(?:totaal\s*btw|btw\s*(?:hoog|laag|\d{1,2}%))/i.test(rows[j])&&!prices(rows[j]).length){labels.push(rows[j]);j++;}
  const values=rows.slice(j,j+labels.length);
  if(labels.length>=2&&values.length===labels.length&&values.every(x=>/^€\s*\d[\d.,]*$/.test(x))){
   net=prices(values[0])[0]??null;vat=round(values.slice(1).reduce((sum,row)=>sum+prices(row)[0],0));
  }
 }
 const sum=items.length?round(items.reduce((total,row)=>total+row.net,0)):null;
 if(explicitKor&&vat===null&&!vatRows.length&&items.length&&items.every(x=>x.verified&&(x.vatRate===null||x.vatRate===0))&&gross!==null&&sum!==null&&Math.abs(sum-gross)<=0.02){vat=0;if(net===null)net=gross;}
 const netVerified=net!==null&&sum!==null&&Math.abs(net-sum)<=0.02;
 if(!netVerified&&items.length)warnings.push('Som van factuurregels wijkt af van het subtotaal, of het subtotaal ontbreekt.');
 const grossVerified=net!==null&&vat!==null&&gross!==null&&Math.abs(round(net+vat)-gross)<=0.02;
 if(!grossVerified&&items.length)warnings.push('Factuurtotaal of btw is niet volledig te verifiëren.');
 if(reportedGross!==null&&gross!==null&&Math.abs(reportedGross-gross)>0.02)
  warnings.push('Uitgelezen factuurbedrag wijkt af van het berekende totaal.');
 const work=items.filter(x=>x.kind==='hours');const rates=work.map(x=>x.unitPrice);
 const rate=work.length>0&&rates.every(x=>x!==null&&Math.abs((x||0)-(rates[0]||0))<0.01)
  &&work.every(x=>x.verified)?rates[0]:null;
 const expenses=items.filter(x=>x.kind!=='hours');
 if(work.some(x=>x.projectNumber===null))warnings.push('Niet alle werkuren hebben een bevestigd projectnummer.');
 if(expenses.some(x=>!x.verified))warnings.push('Niet alle onkosten zijn rekenkundig bevestigd.');
 const verifiedTotal=items.length>0&&items.every(x=>x.verified)&&netVerified&&grossVerified
  &&(reportedGross===null||gross===null||Math.abs(reportedGross-gross)<=0.02);
 return {lines:items,hourlyRate:rate,
  workHours:work.length&&work.every(x=>x.verified)?round(work.reduce((s,x)=>s+x.quantity,0)):null,
  expenses:expenses.length&&expenses.every(x=>x.verified)?round(expenses.reduce((s,x)=>s+x.net,0)):null,
  net,vat,gross,lineNet:sum,verifiedTotal,warnings,
  status:!items.length?'unreadable':verifiedTotal?'verified_amounts':'partial'};
}
/** Use only independently verified invoice rows to prefill a project. No guessing from planning. */
export function auditedProjectValues(audit:InvoiceLineAudit,projectNumber:string):
 {work_hours:number|null;hourly_rate:number|null;expenses_amount:number|null}|null{
 if(!audit.verifiedTotal)return null;
 const work=audit.lines.filter(x=>x.kind==='hours'&&x.projectNumber===projectNumber);
 const cost=audit.lines.filter(x=>x.kind!=='hours'&&x.projectNumber===projectNumber);
 if(!work.length&&!cost.length)return null;
 const rates=work.map(x=>x.unitPrice);
 return {
  work_hours:work.length&&work.every(x=>x.verified)?round(work.reduce((s,x)=>s+x.quantity,0)):null,
  hourly_rate:work.length&&rates.every(x=>x!==null&&Math.abs((x||0)-(rates[0]||0))<0.01)?rates[0]:null,
  expenses_amount:cost.length&&cost.every(x=>x.verified)?round(cost.reduce((s,x)=>s+x.net,0)):null
 };
}


/** Clearly printed quantities/rates; may disagree with arithmetic or worked-time reports.
 * No inferred rates, charges, or project assignments. Caller must surface warnings. */
export function statedProjectHours(audit:InvoiceLineAudit,projectNumber:string):{work_hours:number;hourly_rate:number|null}|null{
 const work=audit.lines.filter(x=>x.kind==='hours'&&x.projectNumber===projectNumber);
 if(!work.length)return null;
 const rates=work.map(x=>x.unitPrice);
 return {work_hours:round(work.reduce((sum,row)=>sum+row.quantity,0)),
  hourly_rate:rates.every(x=>x!==null&&Math.abs((x||0)-(rates[0]||0))<0.01)?rates[0]:null};
}
