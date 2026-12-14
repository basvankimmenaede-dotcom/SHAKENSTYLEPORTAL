import 'server-only';
import {isOwnInvoiceRecipient} from './invoice-identity';
export type ParsedInvoice={
 invoice_number:string|null;invoice_date:string|null;total_amount:number|null;
 supplier_name:string|null;supplier_email:string|null;detected_emails:string[];raw_text:string;
 ai_fields:Record<string,{value:string;confidence:number|null}>;ai_confidence:number|null;
};

const emailPattern=/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const months:Record<string,number>={
 januari:1,februari:2,maart:3,april:4,mei:5,juni:6,juli:7,augustus:8,september:9,
 oktober:10,november:11,december:12,
 january:1,february:2,march:3,may:5,june:6,july:7,august:8,october:10
};
const numericDate=/\b(20\d{2})[.\/-](\d{1,2})[.\/-](\d{1,2})\b|\b(\d{1,2})[.\/-](\d{1,2})[.\/-](20\d{2})\b/;
const namedDate=/\b(\d{1,2})\s+(januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december|january|february|march|may|june|july|august|october|december)\s+(20\d{2})\b/i;
function isoDate(raw:string):string|null{
 const match=raw.match(numericDate);
 let y:number,m:number,d:number;
 if(match){
  if(match[1]){y=Number(match[1]);m=Number(match[2]);d=Number(match[3]);}
  else{y=Number(match[6]);m=Number(match[5]);d=Number(match[4]);}
 }else{
  const named=raw.match(namedDate);
  if(!named)return null;
  y=Number(named[3]);m=months[named[2].toLowerCase()];d=Number(named[1]);
 }
 if(!m||m<1||m>12||!d||d>31)return null;
 const date=new Date(Date.UTC(y,m-1,d));
 const out=y+'-'+String(m).padStart(2,'0')+'-'+String(d).padStart(2,'0');
 return date.toISOString().slice(0,10)===out?out:null;
}
function euroValue(raw:string):number|null{
 const value=raw.replace(/[^\d,.-]/g,'').replace(/^-+/,'-');
 if(!value||value==='-'||value.length>22)return null;
 const comma=value.lastIndexOf(','),dot=value.lastIndexOf('.');
 const decimalIndex=Math.max(comma,dot);
 let clean=value;
 if(decimalIndex>=0){
  const digitsAfter=value.length-decimalIndex-1;
  if(digitsAfter===2||digitsAfter===1)clean=value.slice(0,decimalIndex).replace(/[.,]/g,'')+'.'+value.slice(decimalIndex+1);
  else clean=value.replace(/[.,]/g,'');
 }
 const parsed=Number(clean);
 return Number.isFinite(parsed)&&parsed>=0&&parsed<1e8?Math.round(parsed*100)/100:null;
}
function priceOnLine(line:string):number|null{
 // Prefer explicitly monetary € amounts: the final "2026" in a payment
 // sentence is a due-date year, NOT the invoice amount.
 const euro=[...line.matchAll(/€\s*(-?\d+(?:[.,\s]\d+)*)/g)]
  .map(match=>euroValue(match[1])).filter((value):value is number=>value!==null);
 if(euro.length)return euro[euro.length-1];
 const fragments=[...line.matchAll(/(?:€\s*)?\b\d{1,8}(?:[.,\s]\d{3})*(?:[.,]\d{1,2})?\b\s*€?/g)]
  .filter(match=>!line.slice((match.index||0)+match[0].length).trimStart().startsWith('%'))
  .map(match=>({raw:match[0],value:euroValue(match[0])})).filter(x=>x.value!==null);
 return fragments.length?fragments[fragments.length-1].value:null;
}
type Field={value:string;confidence:number};
export type LocalParsedInvoice=ParsedInvoice;
const invoiceLabel=/\b(?:factuur(?:nummer|nr\.?|no\.?)?|invoice(?:\s*(?:number|no\.?|nr\.?|id))?|nota(?:nummer|nr\.?)?)\s*(?:nr\.?|no\.?|nummer|number)?\s*[#:.\-]?\s*([A-Za-z0-9][A-Za-z0-9_./-]{0,63})/i;
function invoiceNo(lines:string[],filename:string):{value:string|null;confidence:number}{
 for(const line of lines){
  const match=line.match(invoiceLabel);
  if(!match)continue;
  const value=match[1].replace(/[.;,]$/,'');
  // Many Dutch KOR invoices contain "Kenmerk: Factuur vrijgesteld van btw".
  // Free-text words are not invoice IDs; do not take "vrijgesteld" as a number.
  // Actual numeric or mixed invoice IDs such as 2026-0025 and INV-99 have digits.
  if(!/\d/.test(value))continue;
  if(!/^(?:datum|date|nr|nummer|number|no|bedrag|total|totaal|btw|incl|excl|van|voor|de)$/i.test(value))
   return {value,confidence:0.9};
 }
 const fromFilename=filename.match(/(?:factuur|invoice|inv)[\s_-]*(?:nr\.?|no\.?|#)?\s*([A-Za-z0-9][A-Za-z0-9_./-]{0,63})/i);
 return {value:fromFilename?.[1]?.replace(/\.pdf$/i,'').replace(/[.,;]$/,'')||null,confidence:fromFilename?0.54:0};
}
function invoiceDate(lines:string[]):{value:string|null;confidence:number}{
 const label=/(?:factuurdatum|invoice\s*date|datum\s*factuur|datum\s*uitgifte|issue\s*date)/i;
 const unrelatedDate=/(?:vervaldatum|due\s*date|betaal\s*voor|payment\s*date|leverdatum|delivery\s*date)/i;
 for(let i=0;i<Math.min(lines.length,100);i++){
  if(!label.test(lines[i])||unrelatedDate.test(lines[i]))continue;
  const date=isoDate(lines[i]);
  if(date)return {value:date,confidence:0.92};
  // PDF layout engines often put the label and its value on consecutive lines.
  // Do not scan past a new label or accidentally interpret a payment due date.
  for(let offset=1;offset<=2&&i+offset<lines.length;offset++){
   const following=lines[i+offset];
   if(unrelatedDate.test(following)||label.test(following))break;
   const next=isoDate(following);
   if(next)return {value:next,confidence:offset===1?0.91:0.83};
   // Only empty/mere punctuation can separate a date label and its value.
   if(/[a-z]/i.test(following)||/\b\d{4}\b/.test(following))break;
  }
 }
 for(const line of lines.slice(0,55)){
  if(unrelatedDate.test(line))continue;
  if(!/\bdatum\b|\bdate\b/i.test(line))continue;
  const date=isoDate(line);
  if(date)return {value:date,confidence:0.75};
 }
 return {value:null,confidence:0};
}
function invoiceAmount(lines:string[]):{value:number|null;confidence:number}{
 const excluded=/(?:subtotaal|subtotal|totaal(?:bedrag)?\s*(?:excl|exclusief|btw)|total\s*(?:excl|vat)|tegoed|korting)/i;
 // Explicit total rows take priority over prose and payment instructions.
 const totalRow=/^(?:totaal(?:bedrag)?\b|total\b|te\s*betalen\b|nog\s*te\s*betalen\b|eindbedrag\b|factuurbedrag\b|grand\s*total\b|amount\s*due\b|saldo\b|verschuldigd\b)/i;
 for(const line of lines){
  if(excluded.test(line)||!totalRow.test(line))continue;
  const value=priceOnLine(line);
  if(value!==null)return {value,confidence:0.94};
 }
 // Prefer explicit currency in a payment instruction; never read the due date.
 const paymentLine=/(?:factuurbedrag|totaal\s*te\s*betalen|te\s*betalen|amount\s*due|grand\s*total)/i;
 for(const line of lines){
  if(excluded.test(line)||!paymentLine.test(line)||!line.includes('€'))continue;
  const value=priceOnLine(line);
  if(value!==null)return {value,confidence:0.78};
 }
 return {value:null,confidence:0};
}
function supplierFromLines(lines:string[]):{value:string|null;confidence:number}{
 // "Van:" on a separate line identifies the issuer, not the party receiving the invoice.
 for(let i=0;i<Math.min(lines.length-1,60);i++){
  if(!/^(?:van|from|afzender|leverancier|supplier|vendor)\s*:\s*$/i.test(lines[i]))continue;
  const candidate=lines[i+1].trim();
  if(candidate.length>=4&&candidate.length<=140&&!isOwnInvoiceRecipient(candidate)
   &&!/^(?:factuur|invoice|datum|date|kvk|iban)\b/i.test(candidate))
   return {value:candidate,confidence:0.88};
 }
 // Explicit labels take priority. Never assume the addressee is the supplier.
 const labeled=/^(?:leverancier|afzender|supplier|vendor|verkoper|uitgegeven\s*door|issued\s*by|from|van)\s*[:\-]\s*(.+)$/i;
 for(const line of lines.slice(0,60)){
  const named=line.match(labeled)?.[1]?.trim();
  if(named&&named.length>=4&&named.length<=140&&!isOwnInvoiceRecipient(named))
   return {value:named,confidence:0.8};
 }
 // A logo may be an image, but an explicitly named payee is still textual evidence.
 const footer=lines.slice(-22);
 for(let i=0;i<footer.length;i++){
  const named=footer[i].match(/^(?:att\.?|t\.?\s*a\.?\s*v\.?|begunstigde|beneficiary|payee|rekeninghouder)\s*:\s*(.+)$/i)?.[1]?.trim();
  if(named&&named.length>=4&&named.length<=100&&!isOwnInvoiceRecipient(named)&&!/[€@]/.test(named)&&footer.slice(Math.max(0,i-3),i).some(x=>/\bIBAN\b/i.test(x)))
   return {value:named,confidence:0.83};
 }
 // For invoice templates with the supplier heading followed by address, postcode
 // and a KvK registration, find that heading rather than the customer's address.
 for(let i=0;i<Math.min(lines.length,60);i++){
  if(!/\bkvk\s*[-:]?\s*(?:nummer|nr\.?|number)?\b/i.test(lines[i]))continue;
  // A legal trading name often comes before a person's contact name. Prefer the
  // earliest credible business heading above the vendor's address, not the closest
  // name before KvK (which is frequently the contact person).
  const possibilities:string[]=[];
  for(let j=Math.max(0,i-9);j<=i-2;j++){
   const candidate=lines[j].trim();
   const following=lines.slice(j+1,i);
   const hasPostalAddress=following.some(row=>/\b\d{4}\s?[a-z]{2}\b/i.test(row));
   if(!hasPostalAddress||candidate.length<5||candidate.length>120||/\d|[@:€]/.test(candidate))continue;
   if(/\b(?:factuur|invoice|btw|vat|kvk|iban|telefoon|tel\.?|e-mail|email|t\.a\.v\.|straat|weg)\b/i.test(candidate))continue;
   if(/^(?:nederland|netherlands|belgium|belgië|duitsland|germany)$/i.test(candidate))continue;
   if(isOwnInvoiceRecipient(candidate))continue;
   possibilities.push(candidate);
  }
  if(possibilities.length)return {value:possibilities[0],confidence:0.72};
 }
 return {value:null,confidence:0};
}
function supplierEmail(lines:string[]):{value:string|null;confidence:number}{
 // Do not confuse a recipient address on a forwarded invoice with the vendor's address.
 for(const line of lines.slice(0,65)){
  if(!/(?:leverancier|vendor|supplier|afzender|from|bedrijfsgegevens)/i.test(line))continue;
  const email=line.match(emailPattern)?.[0];
  if(email)return {value:email.toLowerCase(),confidence:0.8};
 }
 return {value:null,confidence:0};
}
export function recognizeInvoiceText(rawText:string,filename:string):LocalParsedInvoice{
 const text=rawText.slice(0,65000).replace(/[\u00a0\u202f]/g,' ').normalize('NFKC');
 const lines=text.split(/\r?\n/).map(line=>line.trim().replace(/[ \t]+/g,' ')).filter(Boolean).slice(0,1200);
 const number=invoiceNo(lines,filename),date=invoiceDate(lines),amount=invoiceAmount(lines),
  vendor=supplierFromLines(lines),vendorEmail=supplierEmail(lines);
 // Repeated PDF text layers can duplicate a company heading on the same line.
 if(vendor.value){const w=vendor.value.split(' ');if(w.length%2===0&&w.slice(0,w.length/2).join(' ').toLowerCase()===w.slice(w.length/2).join(' ').toLowerCase())vendor.value=w.slice(0,w.length/2).join(' ');}
 const detected=[...new Set((text.match(emailPattern)||[]).map(x=>x.toLowerCase()))].slice(0,40);
 const fields:Record<string,Field>={};
 if(number.value)fields.invoice_id={value:number.value,confidence:number.confidence};
 if(date.value)fields.invoice_date={value:date.value,confidence:date.confidence};
 if(amount.value!==null)fields.total_amount={value:String(amount.value),confidence:amount.confidence};
 if(vendor.value)fields.supplier_name={value:vendor.value,confidence:vendor.confidence};
 if(vendorEmail.value)fields.supplier_email={value:vendorEmail.value,confidence:vendorEmail.confidence};
 return {
  invoice_number:number.value,invoice_date:date.value,total_amount:amount.value,
  supplier_name:vendor.value,supplier_email:vendorEmail.value,detected_emails:detected,
  raw_text:text.slice(0,20000),ai_fields:fields,ai_confidence:null
 };
}

export type ReadInvoiceDocument={text:string;method:'pdf_text'|'local_ocr';ocrPages:number};
function readable(text:string){return text.replace(/--\s*\d+\s+of\s+\d+\s*--/gi,'').replace(/[^a-z0-9\u00c0-\u024f]/gi,'').length>=25;}
/** Rasterize only pages lacking a text layer; recognition runs on this server, not a document API. */
export async function readInvoicePdfDocument(content:Buffer):Promise<ReadInvoiceDocument>{
 if(content.length>15*1024*1024||content.subarray(0,5).toString('ascii')!=='%PDF-')
  throw new Error('Dit bestand is geen geldige PDF van maximaal 15 MB.');
 const {CanvasFactory,getPath}=await import('pdf-parse/worker');
 const {PDFParse}=await import('pdf-parse');
 PDFParse.setWorker(getPath());
 const parser=new PDFParse({data:new Uint8Array(content),CanvasFactory});
 try{
  const response=await parser.getText();
  const text=String(response.text||'');
  const pages=response.pages||[];
  const scans=pages.filter(page=>!readable(String(page.text||'')));
  if(!scans.length&&readable(text))return {text,method:'pdf_text',ocrPages:0};
  if(scans.length>3)throw new Error('Meer dan drie beeldpagina’s: splits de PDF of controleer handmatig.');
  const numbers=scans.length?scans.map(p=>p.num):[1];
  const {createWorker,PSM}=await import('tesseract.js');
  const stop=Date.now()+32000;
  let abandoned=false;
  const init=createWorker(['eng','nld'],1,{cachePath:'/tmp',logger:()=>undefined,errorHandler:()=>undefined});
  let timer:ReturnType<typeof setTimeout>|undefined;
  const bounded=async<T>(operation:Promise<T>):Promise<T>=>{
   try{return await Promise.race([operation,new Promise<T>((_,reject)=>{timer=setTimeout(()=>reject(new Error('Lokale OCR duurde te lang; probeer Opnieuw herkennen.')),Math.max(1,stop-Date.now()));})]);}
   finally{if(timer!==undefined)clearTimeout(timer);}
  };
  let worker:Awaited<typeof init>|undefined;
  try{
   init.then(w=>{if(abandoned)void w.terminate().catch(()=>undefined);}).catch(()=>undefined);
   worker=await bounded(init);
   await bounded(worker.setParameters({tessedit_pageseg_mode:PSM.AUTO,preserve_interword_spaces:'1'}));
   const recognized=new Map<number,string>();
   for(const number of numbers){
    const rendered=await bounded(parser.getScreenshot({partial:[number],desiredWidth:1800,imageDataUrl:false,imageBuffer:true}));
    const image=rendered.pages[0]?.data;
    if(!image?.length)throw Error('Beeldpagina kon niet worden gerenderd.');
    const result=await bounded(worker.recognize(Buffer.from(image)));
    const ocr=String(result.data.text||'').trim();
    if(!readable(ocr))throw Error('Lokale OCR kon een beeldpagina niet betrouwbaar uitlezen.');
    recognized.set(number,ocr);
   }
   const combined=pages.length?pages.map(p=>recognized.get(p.num)??p.text).join('\n'):recognized.get(1)||'';
   if(!readable(combined))throw Error('PDF bevat onvoldoende herkenbare tekst.');
   return {text:combined,method:'local_ocr',ocrPages:numbers.length};
  }finally{abandoned=true;if(worker)await worker.terminate().catch(()=>undefined);}
 }finally{await parser.destroy().catch(()=>undefined);}
}
export async function readInvoicePdfText(content:Buffer):Promise<string>{return (await readInvoicePdfDocument(content)).text;}
