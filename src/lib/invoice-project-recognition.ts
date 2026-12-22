import {auditInvoiceText,auditedProjectValues,statedProjectHours} from './invoice-line-audit';
/**
 * Pure, deterministic project recognition. Project IDs and invoice numbers are distinct.
 * Never treat arbitrary 5-digit numbers as projects without an explicit label or a catalog match.
 */
export type InvoiceProjectLine={
 project_number:string;
 work_hours:number|null;
 hourly_rate?:number|null; // rate stated on invoice; arithmetic validation is separate
 travel_hours:number|null;
 expenses_amount:number|null;
 source:'pdf_text'|'manual';
 evidence:string|null;
};
export type ProjectReferenceResult={numbers:string[];lines:InvoiceProjectLine[];notes:string[]};
const numberPattern=/^[0-9]{4,8}$/;
const projectLabel=/\b(?:project(?:nummer|nr|no|number)?|project[\s-]*(?:nummer|nr|no|number)|opdracht(?:nummer|nr)?|job[\s-]*(?:number|no))\s*[#:.\-]?\s*(\d{4,8})\b/ig;
const hoursPattern=/(?<![\d:])(\d{1,3}:[0-5]\d|\d{1,3}(?:[.,]\d{1,2})?)\s*(?:uur|uren|hours?|hrs?)\b/ig;
const travelPattern=/\b(?:reistijd|reisuren|travel(?:\s*time)?|travel\s*hours?)\s*(?::|=|-)?\s*(\d{1,3}(?:[.,]\d{1,2})?)\s*(uur|uren|hours?|hrs?|min(?:uten|utes)?|m)\b/i;
function asHours(token:string){
 const time=token.match(/^(\d{1,3}):([0-5]\d)$/);
 const value=time?Number(time[1])+Number(time[2])/60:Number(token.replace(',','.'));
 return Number.isFinite(value)&&value>=0&&value<=500?Math.round(value*100)/100:null;
}
function round(value:number){return Math.round(value*100)/100;}
function inText(text:string,number:string){
 const re=new RegExp('(^|[^0-9])'+number+'([^0-9]|$)','g');
 return re.test(text);
}
function lineHours(line:string,travel=false){
 if(!travel&&/\b(?:reistijd|reisuren|travel|tarief|uurtarief|rate|btw|vat)\b/i.test(line))return null;
 // A finishing clock time (17:00-22:30 uur) is not a worked-hour claim.
 if(!travel&&/\b\d{1,2}[:.]\d{2}\s*[-–—]\s*\d{1,2}[:.]\d{2}/.test(line))return null;
 let match:RegExpExecArray|null,hours:number|null=null;
 hoursPattern.lastIndex=0;
 while((match=hoursPattern.exec(line))){
  const h=asHours(match[1]);
  if(h!==null)hours=h;
 }
 return hours;
}
function findWorkHours(lines:string[],index:number,end:number){
 const block=lines.slice(index,Math.min(end,index+18));
 for(const row of block){
  if(!/\b(?:totaal\s*(?:aantal\s*)?uren|totaal\s*gewerkt|total\s*hours|gewerkte\s*uren|worked\s*hours)\b/i.test(row))continue;
  const found=lineHours(row);
  if(found!==null)return found;
 }
 let hours=0,matched=0;
 for(const row of block){
  const amount=lineHours(row);
  if(amount===null)continue;
  // Use independent dated rows or explicit worked-hours lines, not a full-text search.
  if(!/\b(?:uren?|gewerkt|worked|hours?|hrs?)\b/i.test(row))continue;
  hours+=amount;matched++;
 }
 return matched>0?round(hours):null;
}
function findTravelHours(lines:string[],index:number,end:number){
 const block=lines.slice(index,Math.min(end,index+18));
 let hours=0,count=0;
 for(const row of block){
  const match=row.match(travelPattern);
  if(!match)continue;
  const amount=asHours(match[1]);
  if(amount===null)continue;
  hours+=/\bmin/i.test(match[2])?amount/60:amount;count++;
 }
 return count?round(hours):null;
}
function parseExpense(line:string):number|null{
 const match=line.match(/\b(?:onkosten|extra\s*kosten|expenses?|parking|parkeren|parkeerkosten)\b[^\n]{0,65}?[€]\s*(\d[\d.,]*)/i);
 if(!match)return null;
 const raw=match[1];
 const last=Math.max(raw.lastIndexOf(','),raw.lastIndexOf('.'));
 const value=last>=0&&raw.length-last-1<=2
  ?Number(raw.slice(0,last).replace(/[.,]/g,'')+'.'+raw.slice(last+1))
  :Number(raw.replace(/[.,]/g,''));
 return Number.isFinite(value)&&value>=0&&value<100000?round(value):null;
}

type InvoicedHourRow={line:number;hours:number;rate:number|null;projectNumber:string|null;description:string};
const quantityPattern=/^(\d{1,3}(?:[.,]\d{1,2})?)\s+(.+)$/;
const unitPricePattern=/\b(?:stuksprijs|unit\s*price|prijs\s*per\s*(?:uur|stuk)|uurtarief)\b/i;
const timeRangePattern=/(?:^|[^\d])([01]?\d|2[0-3])[.:]([0-5]\d)\s*[-–—]\s*([01]?\d|2[0-3])[.:]([0-5]\d)(?!\d)/;
const hourlyPriceRow=/(?:^|\s)(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:uur|uren|hours?|hrs?)\s*€\s*(\d{1,5}(?:[.,]\d{1,2})?)\s*€\s*(\d{1,7}(?:[.,]\d{1,2})?)/i;
function euroNumber(token:string):number|null{
 const decimal=token.lastIndexOf(',')>token.lastIndexOf('.')?',':'.';
 const separator=token.lastIndexOf(decimal);
 let normalized=token;
 if(separator>=0&&token.length-separator-1<=2)normalized=token.slice(0,separator).replace(/[.,]/g,'')+'.'+token.slice(separator+1);
 else normalized=token.replace(/[.,]/g,'');
 const n=Number(normalized);
 return Number.isFinite(n)&&n>=0?n:null;
}

/** A dated timesheet PDF uses a duration cell such as "5:30" rather than "5,5 uur".
 * Only attach rows to a uniquely verified and explicitly labelled project.
 * Both the clock range and amount must corroborate the duration.
 */
function findDatedTimeSheetHourRows(lines:string[],verifiedProjects:string[]):InvoicedHourRow[]{
 const header=lines.findIndex(row=>/\b(?:datum|date)\b/i.test(row)
  &&/\b(?:tijd|time)\b/i.test(row)&&/\b(?:uren|hours?)\b/i.test(row)
  &&/\b(?:uurtarief|hourly\s*rate|tarief)\b/i.test(row));
 if(header<0||verifiedProjects.length!==1)return [];
 const project=verifiedProjects[0];
 const labelled=lines.slice(0,header+1).some(row=>
  new RegExp('\\b(?:klusvermelding|project(?:nummer|nr)?|opdracht(?:nummer)?)\\s*[:#.-]?\\s*'+project+'\\b','i').test(row));
 if(!labelled)return [];
 const result:InvoicedHourRow[]=[];
 const date=/^(?:\d{1,2}[-./]\d{1,2}[-./]20\d{2}|20\d{2}[-./]\d{1,2}[-./]\d{1,2})\s+/;
 const startEnd=/^([01]?\d|2[0-3])[:.]([0-5]\d)\s*[-–—]\s*([01]?\d|2[0-3])[:.]([0-5]\d)\s+/;
 const pricedDuration=/^(\d{1,3}:[0-5]\d|\d{1,3}(?:[.,]\d{1,2})?)\s+€\s*(\d{1,5}(?:[.,]\d{1,2})?)\s+€\s*(\d{1,7}(?:[.,]\d{1,2})?)\b/i;
 for(let i=header+1;i<Math.min(lines.length,header+25);i++){
  if(/\b(?:subtotaal|totaal\s*te\s*betalen|totaalbedrag|grand\s*total)\b/i.test(lines[i]))break;
  const row=lines[i];
  const d=row.match(date);
  if(!d)continue;
  const span=row.slice(d[0].length).match(startEnd);
  if(!span)continue;
  const amounts=row.slice(d[0].length+span[0].length).match(pricedDuration);
  if(!amounts)continue;
  const qty=asHours(amounts[1]),rate=euroNumber(amounts[2]),total=euroNumber(amounts[3]);
  if(qty===null||qty<=0||qty>24||rate===null||rate<=0||rate>1000||total===null)continue;
  const start=Number(span[1])*60+Number(span[2]),end=Number(span[3])*60+Number(span[4]);
  const elapsed=((end-start+1440)%1440)/60;
  if(elapsed<=0||Math.abs(qty-elapsed)>0.05||Math.abs(qty*rate-total)>0.03)continue;
  result.push({line:i,hours:qty,rate,projectNumber:project,description:row.slice(0,180)});
 }
 return result;
}

/**
 * Recognize billed *hours*, not arbitrary item quantities: the table must contain an
 * explicit quantity, a unit price and a clock range confirming that quantity.
 * Rows without a verified project number are intentionally left unassigned.
 */
function findInvoicedHourRows(lines:string[],confirmedProjects:string[]):InvoicedHourRow[]{
 const header=lines.findIndex((row,i)=>/\baantal\b/i.test(row)
  &&lines.slice(i,i+3).some(value=>/\b(?:beschrijving|omschrijving)\b/i.test(value)));
 if(header<0)return findDatedTimeSheetHourRows(lines,confirmedProjects);
 const total=lines.findIndex((row,i)=>i>header
  &&/\b(?:totaalbedrag|subtotal|subtotaal|grand\s*total|totaal\s*(?:incl|excl)|btw\s+hoog)\b/i.test(row));
 const end=total>header?total:Math.min(lines.length,header+150);
 const verified=new Set(confirmedProjects);
 const found:InvoicedHourRow[]=[];
 for(let i=header+1;i<end;i++){
  const match=lines[i].match(quantityPattern);
  if(!match)continue;
  const hours=asHours(match[1]);
  if(hours===null||hours<=0||hours>24)continue;
  if(!lines.slice(i+1,Math.min(i+4,end)).some(value=>unitPricePattern.test(value)))continue;
  const description=match[2].replace(/\s*€.*$/,'').trim();
  const range=description.match(timeRangePattern);
  if(!range)continue;
  const start=Number(range[1])*60+Number(range[2]);
  const finish=Number(range[3])*60+Number(range[4]);
  const clockHours=((finish-start+1440)%1440)/60;
  if(Math.abs(clockHours-hours)>0.05)continue;
  const ref=description.match(/^\s*(?:project(?:nummer)?\s*[:#-]?\s*)?(\d{4,8})(?=\s*(?:[|:;\-]|$))/i)?.[1];
  const following=lines.slice(i+1,Math.min(i+6,end));
  const priceLine=following.find(value=>unitPricePattern.test(value));
  const priceToken=priceLine?.match(/€\s*(\d[\d.,]*)/)?.[1];
  // In Dutch PDF exports, "Stuksprijs: € 30,00" and
  // "€ 120,00  € 145,20" are separate text lines.
  // The FIRST total is excl. BTW; the second total includes BTW.
  const totalsLine=following.find(value=>/^€\s*\d[\d.,]*(?:\s+€\s*\d[\d.,]*)?$/.test(value));
  const lineTotalToken=(lines[i].match(/€\s*(\d[\d.,]*)/)||totalsLine?.match(/€\s*(\d[\d.,]*)/))?.[1];
  const candidateRate=priceToken?euroNumber(priceToken):null;
  const lineTotal=lineTotalToken?euroNumber(lineTotalToken):null;
  const rate=candidateRate!==null&&lineTotal!==null&&Math.abs(hours*candidateRate-lineTotal)<=0.03?candidateRate:null;
  found.push({line:i,hours,rate,projectNumber:ref&&verified.has(ref)?ref:null,description:description.slice(0,180)});
 }
 // In some PDF table layouts, the description and clock range occupy separate
 // lines and the hourly quantity/price/total is placed *after* them.
 // Corroborate all three values before treating an "x uur" as billable work.
 for(let i=header+1;i<end;i++){
  const m=lines[i].match(hourlyPriceRow);
  if(!m)continue;
  const qty=asHours(m[1]),rate=euroNumber(m[2]),totalAmount=euroNumber(m[3]);
  if(qty===null||qty<=0||qty>24||rate===null||rate<=0||rate>1000||totalAmount===null)continue;
  if(Math.abs(qty*rate-totalAmount)>0.03)continue;
  const nearby=lines.slice(Math.max(header+1,i-3),Math.min(end,i+4));
  const context=nearby.join(' ');
  if(!/\b(?:bartend\w*|cocktail\w*|catering|bar\s*service|horeca|dienst\w*|service\w*|gewerkt)\b/i.test(context))continue;
  const times=context.match(timeRangePattern);
  if(!times)continue;
  const begin=Number(times[1])*60+Number(times[2]);
  const finish=Number(times[3])*60+Number(times[4]);
  const expected=((finish-begin+1440)%1440)/60;
  if(Math.abs(expected-qty)>0.05)continue;
  const explicit=context.match(/\b(?:project(?:nummer)?|opdracht(?:nummer)?)\s*[:#-]?\s*(\d{4,8})\b/i)?.[1];
  const linked=explicit&&verified.has(explicit)?explicit:verified.size===1?[...verified][0]:null;
  found.push({
   line:i,hours:qty,rate,projectNumber:linked,
   description:nearby.join(' ').slice(0,180)
  });
 }
 // Some software invoices use a complete single-line item:
 // "6,5 uur 11071 | Catering € 40,00 € 260,00" without clock times.
 // Trust only a clearly hourly unit + a verified project + consistent arithmetic.
 for(let i=header+1;i<end;i++){
  if(found.some(item=>item.line===i))continue;
  const row=lines[i];
  const m=row.match(/^\s*(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:u(?:ur|ren)?|hours?|hrs?)\b\s+(.+?)\s+€\s*(\d{1,5}(?:[.,]\d{1,2})?)\s+€\s*(\d{1,7}(?:[.,]\d{1,2})?)\s*$/i);
  if(!m)continue;
  const qty=asHours(m[1]),rate=euroNumber(m[3]),amount=euroNumber(m[4]);
  if(qty===null||qty<=0||qty>24||rate===null||rate<=0||rate>1000||amount===null)continue;
  if(Math.abs(qty*rate-amount)>0.03)continue;
  const description=m[2].trim();
  if(!/\b(?:bartend\w*|cocktail\w*|catering|bar\s*service|horeca|dienst\w*|service\w*|gewerkt)\b/i.test(description))continue;
  const ref=description.match(/^(?:project(?:nummer)?\s*[:#-]?\s*)?(\d{4,8})(?=\s*(?:[|:;\-]|$))/i)?.[1];
  if(!ref||!verified.has(ref))continue;
  found.push({line:i,hours:qty,rate,projectNumber:ref,description:description.slice(0,180)});
 }
 return found;
}

/**
 * A catalog match is only a suggestion: office must confirm project refs before linking.
 * No available catalog means only explicitly labelled numbers can be recognized.
 */
export function recognizeInvoiceProjects(text:string,filename:string,knownNumbers:string[]):ProjectReferenceResult{
 const raw=(text||'').slice(0,65000).normalize('NFKC');
 const lines=raw.split(/\r?\n/).map(line=>line.replace(/\s+/g,' ').trim()).filter(Boolean).slice(0,1200);
 const source=[...lines.slice(0,300),String(filename||'')].join('\n');
 const numbers=new Set<string>();
 const notes:string[]=[];
 let match:RegExpExecArray|null;
 projectLabel.lastIndex=0;
 while((match=projectLabel.exec(source))&&numbers.size<15)numbers.add(match[1]);
 const known=[...new Set(knownNumbers.filter(n=>numberPattern.test(n)))].slice(0,4000);
 for(const n of known){
  if(numbers.size>=15)break;
  if(inText(source,n))numbers.add(n);
 }
 const sorted=[...numbers].sort((a,b)=>a.localeCompare(b,'nl'));
 const billedRows=findInvoicedHourRows(lines,sorted);
 const linesOut:InvoiceProjectLine[]=[];
 for(const n of sorted){
  const labeled=new RegExp('\\b(?:project(?:nummer|nr|no|number)?|opdracht(?:nummer|nr)?|job\\s*(?:number|no))\\s*[#:.\\-]?\\s*'+n+'\\b','i');
  const index=lines.findIndex(line=>labeled.test(line));
  const occurrences=lines.flatMap((line,i)=>inText(line,n)?[i]:[]);
  // Only the explicitly labelled project block can be trusted for quantitative claims.
  // For filename-only matches, hour totals remain unknown rather than guessed.
  const row=index>=0?index:occurrences.find(i=>i<110)??-1;
  let work_hours:number|null=null,hourly_rate:number|null=null,travel_hours:number|null=null,expenses_amount:number|null=null,evidence:string|null=null;
  if(row>=0){
   const next=sorted.flatMap(other=>other===n?[]:
    lines.flatMap((line,i)=>i>row&&inText(line,other)?[i]:[])).sort((a,b)=>a-b)[0];
   const end=next??Math.min(lines.length,row+18);
   // If there is more than one project, only explicit project lines bound the block.
   if(sorted.length===1||index>=0){
    work_hours=findWorkHours(lines,row,end);
    travel_hours=findTravelHours(lines,row,end);
    const expenses=lines.slice(row,Math.min(end,row+18)).map(parseExpense).filter((v):v is number=>v!==null);
    expenses_amount=expenses.length?round(expenses.reduce((a,b)=>a+b,0)):null;
   }
   evidence=lines[row].slice(0,160);
  }
  // A verified table row and corroborating clock times are stronger than
  // a free-form 'hours' mention in a nearby, potentially unrelated paragraph.
  const billedForProject=billedRows.filter(item=>item.projectNumber===n);
  if(billedForProject.length){
   work_hours=round(billedForProject.reduce((sum,item)=>sum+item.hours,0));
   const rates=billedForProject.map(item=>item.rate);
   if(rates.every((value):value is number=>value!==null)
      &&rates.every(value=>Math.abs(value!-rates[0]!)<=0.01))hourly_rate=rates[0];
   evidence=billedForProject.map(item=>item.description).join('; ').slice(0,160);
  }
  linesOut.push({project_number:n,work_hours,hourly_rate,travel_hours,expenses_amount,source:'pdf_text',evidence});
 }
 // Deterministic accounting audit recovers duration rows and parking/km charges.
 // Apply only an entirely reconciled invoice and never guess a project assignment.
 const audit=auditInvoiceText(raw,sorted);
 if(audit.verifiedTotal){
  for(const line of linesOut){
   const checked=auditedProjectValues(audit,line.project_number);
   if(!checked)continue;
   if(checked.work_hours!==null)line.work_hours=checked.work_hours;
   if(checked.hourly_rate!==null)line.hourly_rate=checked.hourly_rate;
   if(checked.expenses_amount!==null)line.expenses_amount=checked.expenses_amount;
   const travel=audit.lines.filter(row=>row.kind==='travel'&&row.projectNumber===line.project_number&&row.verified);
   if(travel.length)line.travel_hours=round(travel.reduce((sum,row)=>sum+row.quantity,0));
   line.evidence='Rekenkundig geverifieerde factuurregels, zie PDF-overzicht.';
  }
 }
 if(!audit.verifiedTotal){
  for(const line of linesOut){
   const stated=statedProjectHours(audit,line.project_number);
   if(!stated)continue;
   line.work_hours=stated.work_hours;
   if(stated.hourly_rate!==null)line.hourly_rate=stated.hourly_rate;
   line.evidence='Uit PDF gelezen; bedragen niet volledig geverifieerd. Controleer uren en tarief.';
  }
 }
 if(audit.lines.some(item=>item.kind==='hours'&&item.projectNumber===null))
  notes.push('Werkuren zonder bevestigd projectnummer: wijs die eerst aan het juiste project toe.');
 if(audit.status==='partial')notes.push('Niet alle factuurregels zijn rekenkundig bevestigd: '+audit.warnings.slice(0,2).join(' '));
 const unassigned=billedRows.filter(item=>item.projectNumber===null);
 // A one-piece service item ("1x") and a time window do not establish paid hours:
 // travel, breaks and a fixed-price service may be included. Surface it for review.
 for(const n of sorted){
  const hasWorkHours=linesOut.find(item=>item.project_number===n)?.work_hours!==null;
  if(hasWorkHours)continue;
  const hits=lines.filter(line=>inText(line,n));
  const serviceRows=hits.filter(line=>/\b1\s*x\b/i.test(line)&&timeRangePattern.test(line));
  if(serviceRows.length)notes.push('Project '+n+': diensttijd gevonden bij 1x-regel. Controleer gewerkte uren; 1x is geen uur.');
 }
 if(unassigned.length)notes.push('Factuurregel(s) zonder bevestigd projectnummer: '+
  unassigned.map(item=>String(item.hours).replace('.',',')+' uur – '+item.description).join('; ')+
  '. Wijs deze uren handmatig toe aan het juiste project voordat je koppelt.');
 if(sorted.length===0)notes.push('Geen projectnummer herkend. Controleer of het projectnummer op de PDF staat.');
 if(sorted.length>1)notes.push('Meerdere projectnummers gevonden. Controleer de uren per project voordat je koppelt.');
 if(sorted.some(n=>!known.includes(n)))notes.push('Een projectnummer staat nog niet in de projectcatalogus. Controleer de koppeling met Rentman.');
 // A vendor may reuse a Rentman project number as its invoice number. The header
 // alone does not establish that the billed work occurred on that project/date.
 const invoiceId=raw.match(/\bfactuurnummer\s*[:#-]?\s*(\d{4,8})\b/i)?.[1];
 if(invoiceId&&sorted.includes(invoiceId)&&!new RegExp('\\b(?:project(?:nummer)?|opdracht(?:nummer)?)\\s*[:#-]?\\s*'+invoiceId+'\\b','i').test(raw))
  notes.push('Factuurnummer '+invoiceId+' is ook een bekend Rentman-projectnummer. Controleer expliciet het project en de gewerkte datum.');
 return {numbers:sorted,lines:linesOut,notes};
}

