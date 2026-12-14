/** Supplier-side evidence only. Exact identifiers are never taken from unrelated recipient text. */
const normalize=(s:string)=>s.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const compact=(s:string)=>s.toUpperCase().replace(/[^A-Z0-9]/g,'');
export function isOwnInvoiceRecipient(value:string){
 return /^(?:(?:to|aan|factuur aan|invoice to|bill to) )?shake(?: n | and | en | )?style(?: b v| bv)?(?: |$)/.test(normalize(value))||/^shakenstyle(?: b v| bv)?(?: |$)/.test(normalize(value));
}
export function multipleInvoiceIbans(text:string){
 return new Set([...text.matchAll(/\bNL\s*\d{2}\s*[A-Z]{4}(?:\s*\d){10}\b/gi)].map(m=>compact(m[0]))).size>1;
}
export function issuerHeader(text:string){
 const lines=text.normalize('NFKC').split(/\r?\n/).map(x=>x.trim()).filter(Boolean).slice(0,40);
 // A recipient-first PDF can put the supplier below the customer's address.
 const own=lines.findIndex(x=>isOwnInvoiceRecipient(x)&&!/\t/.test(x));
 if(own>=0){
  const next=lines.slice(own+1),legal=next.findIndex(x=>/\b(?:kvk|kamer van koophandel)\b/i.test(x));
  if(legal>=2&&legal<=15){
   const start=next.slice(0,legal).findIndex((x,i)=>/\b(?:b\.?\s*v\.?|v\.?\s*o\.?\s*f\.?)$/i.test(x)&&!isOwnInvoiceRecipient(x)&&next.slice(i+1,legal).some(y=>/\b\d{4}\s?[a-z]{2}\b/i.test(y)));
   if(start>=0){const after=next.slice(start),end=after.findIndex(x=>/^(?:factuur(?:nummer|datum)?\b|kenmerk\b|invoice\b|vervaldatum\b)/i.test(x));return after.slice(0,end>=0?end:12);}
  }
 }
 const explicit=lines.findIndex(x=>/^(?:van|from|leverancier|supplier|afzender)\s*:\s*$/i.test(x));
 if(explicit>=0){const after=lines.slice(explicit+1),stop=after.findIndex(x=>/^(?:factuur\s+aan\b|invoice\s+to\b|bill\s*to\b|aan\s*:|debiteur\s*:|SHAKE\s*['’]?N?\s*STYLE|klusvermelding\b|projectnummer\b)/i.test(x));return after.slice(0,stop>=0?stop:12);}
 const end=lines.findIndex(x=>/^(?:SHAKE\s*['’]?N?\s*STYLE|factuur(?:nummer|datum)?\b|invoice(?:\s*(?:no|date))?\b|bill\s*to\b|aan\s*:|debiteur\s*:)/i.test(x));
 return (end>=0?lines.slice(0,end):lines.slice(0,12));
}
export function issuerNames(text:string){
 const header=issuerHeader(text);
 // An issuer header must contain legal/address context before matching initials.
 if(!header.some(x=>/\b(?:kvk|btw|iban|bank|[0-9]{4}\s?[a-z]{2})\b/i.test(x)))return [];
 return header.filter(x=>x.length<=100&&!/[\d@€:]/.test(x)&&!/^(?:t\.?\s*a\.?\s*v\.?|contactpersoon|telefoon|bank|iban|kvk|btw)\b/i.test(x));
}
export function personNameMatches(line:string,profile:string){
 const source=normalize(line),name=normalize(profile),parts=name.split(' ');
 if(parts.length<2||parts[0].length<2||parts[parts.length-1].length<3)return false;
 if(source===name)return true;
 const suffix=parts.slice(1).join(' ');
 if(!source.endsWith(' '+suffix))return false;
 const prefix=source.slice(0,-suffix.length-1).split(' ');
 return prefix.length<=4&&prefix.every(p=>p.length===1)&&prefix[0]===parts[0][0];
}
function unique(values:string[]){const keys=[...new Set(values.filter(Boolean))];return keys.length===1?keys[0]:null;}
export function invoiceIdentifiers(text:string){
 const header=issuerHeader(text).join('\n');
 const kvk=unique([...header.matchAll(/\b(?:kvk|kamer van koophandel)(?:[\s-]*(?:nummer|nr\.?))?\s*[:.]?\s*(\d{8})\b/gi)].map(m=>m[1]));
 const vat=unique([...header.matchAll(/\b(?:btw|vat)(?:[\s-]*(?:nummer|nr\.?|id))?\s*[:.]?\s*(NL\s*\d{9}\s*B\s*\d{2})\b/gi)].map(m=>compact(m[1])));
 const iban=multipleInvoiceIbans(text)?null:unique([...header.matchAll(/\b(?:iban|bank(?:rekening)?|rekeningnummer)\s*[:.]?\s*(NL\s*\d{2}\s*[A-Z]{4}(?:\s*\d){10})\b/gi)].map(m=>compact(m[1])));
 return [kvk&&'kvk:'+kvk,vat&&'vat:'+vat,iban&&'iban:'+iban].filter((v):v is string=>Boolean(v));
}
export type HistoricalIdentity={memberId:string;text:string};
export function historicalMatches(text:string,history:HistoricalIdentity[]){
 const keys=new Set(invoiceIdentifiers(text));if(!keys.size)return [];
 return [...new Set(history.filter(row=>invoiceIdentifiers(row.text).some(key=>keys.has(key))).map(row=>row.memberId))];
}
