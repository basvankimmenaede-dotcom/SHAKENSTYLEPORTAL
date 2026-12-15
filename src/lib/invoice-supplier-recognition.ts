import {issuerHeader,isOwnInvoiceRecipient,multipleInvoiceIbans} from './invoice-identity';
import {legalKey,supplierKey,validIban,type InvoiceSupplier} from './invoice-suppliers';
export type SupplierEvidence={name:string;kvk:string;vat:string;email:string;address:string;postalCode:string;city:string;country:string;ibanWarning:boolean;ibans?:string[];categoryHint?:string;nameSource?:'document'|'domain';contactEmail?:string;invoiceEmail?:string;bankAccountHint?:string;identityWarning?:string;};
export type SupplierMatch={status:'known'|'possible'|'unknown'|'conflict';id:string|null;candidateIds:string[];reason:string;evidence:SupplierEvidence;bankWarning?:string};
function categoryHint(text:string){const rules:[string,RegExp][]=[['alcohol',/\b(?:wodka|vodka|whisky|whiskey|gin|rum|tequila|jenever|likeur)\b/i],['glaswerk',/\b(?:glaswerk|wijnglazen|cocktailglazen|highballglazen)\b/i],['brandstof',/\b(?:diesel|benzine|brandstof)\b/i],['parkeren',/\b(?:parkeerkosten|parking fee|parkeren)\b/i],['printwerk',/\b(?:drukwerk|printwerk|full.?colour print|signing)\b/i],['voertuighuur',/\b(?:autohuur|voertuighuur|bestelbus huur)\b/i],['ijs',/\b(?:ijsblokjes|crushed ice|crushed ijs)\b/i],['software',/\b(?:software abonnement|software subscription|license fee)\b/i],['productie',/\b(?:plamuur|verfroller|schuurpapier|grondverf|lakverf|aflak|houtprimer|verfkwast)\b/i]];const found=rules.filter(([,re])=>re.test(text));return found.length===1?found[0][0]:'overig';}
const ibanLengths:Record<string,number>={NL:18,BE:16,DE:22,FR:27,IT:27,ES:24,GB:22,IE:22,AT:20,PL:28,PT:25,LU:20,CH:21,DK:18,SE:24,NO:15,FI:18};
function observedIbans(text:string){const out=new Set<string>();for(const m of text.matchAll(/\b([A-Z]{2})\s*(\d{2})(?=[\sA-Z0-9])/gi)){const len=ibanLengths[m[1].toUpperCase()];if(!len||m.index===undefined)continue;const candidate=legalKey(text.slice(m.index,m.index+len*2+10)).slice(0,len);if(candidate.length===len&&validIban(candidate))out.add(candidate);}return [...out];}
function single(values:string[]){const keys=[...new Set(values.filter(Boolean))];return keys.length===1?keys[0]:'';}
type IssuerDetails={kvks:string[];vats:string[];emails:string[];address:string;postalCode:string;city:string};
const ownEmail=(email:string)=>/(?:^|@|\.)shakenstyle\.(?:com|nl)$/i.test(email)||/(?:^|@|\.)shakeandstyle\.(?:com|nl)$/i.test(email);
const emailsFrom=(text:string)=>[...new Set((text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi)||[]).map(x=>x.toLowerCase()).filter(x=>!ownEmail(x)))];
const domainOf=(email:string)=>email.split('@').pop()||'';
function stripColumns(line:string){
 return line.replace(/\s+(?:[TF]\s+(?=\+?\d)|E\s+(?=[^\s]+@)|(?:IBAN|BIC|KvK|BTW|VAT|Tel(?:efoon)?\.?|E-?mail)\b).*$/i,'').trim();
}
function issuerDetails(lines:string[]):IssuerDetails{
 const text=lines.join('\n');
 const kvks=[...new Set([...text.matchAll(/\b(?:kvk|kamer van koophandel)(?:[\s-]*(?:nummer|nr\.?))?\s*[:.]?\s*(\d{8})\b/gi)].map(m=>m[1]))];
 const vats=[...new Set([...text.matchAll(/\b(?:btw|vat|p\.?\s*iva|ust[-.\s]*id)(?:[\s-]*(?:nummer|nr\.?|id|no\.?))?\s*[:.]?\s*((?:NL\s*\d{9}\s*B\s*\d{2}|BE\s*\d{10}|DE\s*\d{9}|IT\s*\d{11}|FR\s*[A-Z0-9]{2}\s*\d{9}|[A-Z]{2}\s*[A-Z0-9]{8,14}))\b/gi)].map(m=>legalKey(m[1])))];
 const addresses:{address:string;postalCode:string;city:string}[]=[];
 for(let i=1;i<lines.length;i++){
  const postal=stripColumns(lines[i]).match(/^(\d{4}\s?[A-Z]{2})\s+([\p{L}][\p{L} .'-]{1,60})$/iu);
  if(!postal)continue;
  const street=stripColumns(lines[i-1]);
  if(!/^[\p{L}][\p{L} .'-]{2,80}\s+\d{1,5}[A-Za-z]?(?:[-/]\d+)?$/u.test(street))continue;
  addresses.push({address:street,postalCode:postal[1].toUpperCase().replace(/^(\d{4})\s?([A-Z]{2})$/,'$1 $2'),city:postal[2].trim()});
 }
 const unique=[...new Map(addresses.map(a=>[supplierKey(a.address+a.postalCode+a.city),a])).values()];
 return {kvks,vats,emails:emailsFrom(text),...(unique.length===1?unique[0]:{address:'',postalCode:'',city:''})};
}
const recipientBoundary=(line:string)=>isOwnInvoiceRecipient(line)||/^(?:factuur\s+aan|invoice\s+to|bill\s+to|ship\s+to|aan\s*:|debiteur\s*:|klantgegevens|afleveradres|factuuradres|customer\s*:)(?:\s|:|$)/i.test(line);
const issuerMarker=(line:string)=>/^(?:hoofdkantoor|head office|maatschappelijke zetel|sede legale|registered office|leverancier\s*:|supplier\s*:|afzender\s*:|verkoper\s*:|van\s*:|from\s*:)(?:\s|:|$)/i.test(line);
const documentBoundary=(line:string)=>/^(?:debiteurnummer|klantnummer|customer\s+(?:no|number)|factuurnummer|factuurdatum|vervaldatum|invoice(?:\s*(?:no|date|number))?|factuur|totaal(?:bedrag)?|subtotaal|amount due|betaling|payment terms|op al onze leveringen)(?:\s|:|$)/i.test(line);
const legalMarker=(line:string)=>/\b(?:kvk|kamer van koophandel|btw|vat|p\.?\s*iva|ust[-.\s]*id)\b/i.test(line);
function footerDetails(text:string):IssuerDetails|null{
 const lines=text.normalize('NFKC').split(/\r?\n/).map(x=>x.trim().replace(/[\u00a0\u202f\t]+/g,' ')).filter(Boolean).slice(0,2000);
 const blocks:IssuerDetails[]=[];
 for(let i=0;i<lines.length;i++){
  if(!legalMarker(lines[i])||recipientBoundary(lines[i])||documentBoundary(lines[i]))continue;
  let left=i,right=i;
  // Legal and contact details are often interleaved by PDF text extraction.
  // Stop at a recipient or invoice metadata boundary, never absorb its address.
  while(left>0&&i-left<4&&!recipientBoundary(lines[left-1])&&!documentBoundary(lines[left-1])&&!issuerMarker(lines[left]))left--;
  while(right+1<lines.length&&right-i<4&&!recipientBoundary(lines[right+1])&&!documentBoundary(lines[right+1])&&!issuerMarker(lines[right+1]))right++;
  const block=lines.slice(left,right+1);
  const preceding=lines.slice(Math.max(0,i-8),i);let recentRecipient=-1;for(let j=preceding.length-1;j>=0;j--)if(recipientBoundary(preceding[j])){recentRecipient=j;break;}
  if(recentRecipient>=0){
   const recipientIndex=Math.max(0,i-8)+recentRecipient;
   // A bare buyer address and its tax IDs are not supplier evidence. Require
   // an explicit issuer section or a separated later invoice/footer section.
   if(!lines.slice(recipientIndex+1,i+1).some(issuerMarker)&&
      !lines.slice(recipientIndex+1,left).some(x=>documentBoundary(x)&&!/^(?:debiteurnummer|klantnummer|customer\s+(?:no|number))/i.test(x)))continue;
  }
  const details=issuerDetails(block);
  const domains=new Set(details.emails.map(domainOf));
  const hasIds=details.kvks.length===1||details.vats.length===1;
  if(!hasIds&&!(details.kvks.length>1||details.vats.length>1))continue;
  const completeAddress=Boolean(details.address&&details.postalCode&&details.city);
  const strongContact=details.emails.length>0&&domains.size===1;
  if(strongContact&&(completeAddress||details.kvks.length>=1&&details.vats.length>=1)||completeAddress&&details.kvks.length>=1&&details.vats.length>=1&&block.some(issuerMarker))blocks.push(details);
 }
 if(!blocks.length)return null;
 const kvks=[...new Set(blocks.flatMap(b=>b.kvks))],vats=[...new Set(blocks.flatMap(b=>b.vats))],emails=[...new Set(blocks.flatMap(b=>b.emails))];
 const addresses=[...new Map(blocks.filter(b=>b.address).map(b=>[supplierKey(b.address+b.postalCode+b.city),b])).values()];
 // Multiple incompatible legal/contact blocks require manual review; never pick
 // an arbitrary first supplier.
 if(kvks.length>1||vats.length>1||new Set(emails.map(domainOf)).size>1||addresses.length>1)return {kvks,vats,emails,address:'',postalCode:'',city:''};
 return {kvks,vats,emails,address:addresses[0]?.address||'',postalCode:addresses[0]?.postalCode||'',city:addresses[0]?.city||''};
}
function domainName(email:string){
 const domain=domainOf(email).toLowerCase();
 if(/^(?:gmail|hotmail|outlook|live|icloud|yahoo|protonmail|proton|gmx|ziggo|kpnmail|xs4all|hetnet|mail|tutanota|me)\./.test(domain))return '';
 const root=domain.match(/^([a-z][a-z0-9-]{2,44})\.(?:nl|be|de|fr|it|es|com|net|eu|org|co\.uk)$/)?.[1];
 if(!root)return '';
 return root.split('-').map(x=>x.charAt(0).toUpperCase()+x.slice(1)).join(' ');
}
function emailRole(email:string){return /^(?:factur(?:en|atie|a)|invoices?|billing|accounting|administratie|finance|boekhouding|debiteuren)@/i.test(email)?'invoice':'contact';}
export function readSupplierEvidence(text:string,name:string|null,email:string|null):SupplierEvidence{
 const header=issuerDetails(issuerHeader(text).filter(x=>!isOwnInvoiceRecipient(x)));
 const footer=footerDetails(text);
 const kvks=[...new Set([...header.kvks,...(footer?.kvks||[])])];
 const vats=[...new Set([...header.vats,...(footer?.vats||[])])];
 const identityWarning=kvks.length>1||vats.length>1||Boolean(footer&&new Set(footer.emails.map(domainOf)).size>1)?'Meerdere mogelijke bedrijfsidentiteiten op de PDF. Controleer de leverancier handmatig.':undefined;
 const trustedFooter=identityWarning?null:footer;
 const explicitEmail=email&&!ownEmail(email)&&emailsFrom(email).length===1?emailsFrom(email)[0]:'';
 const candidates=[...new Set([explicitEmail,...(trustedFooter?.emails||[]),...header.emails].filter(Boolean))];
 const emailDomains=new Set(candidates.map(domainOf));
 const usableEmails=!identityWarning&&emailDomains.size===1?candidates:[];
 const invoiceEmail=single(usableEmails.filter(e=>emailRole(e)==='invoice'));
 const contactEmail=single(usableEmails.filter(e=>emailRole(e)==='contact'));
 const selectedEmail=invoiceEmail||contactEmail||'';
 const knownName=name&&!isOwnInvoiceRecipient(name)&&!/^(?:hoofdkantoor|head office|factuur|invoice|debiteurnummer|klantnummer)$/i.test(name.trim())?name.trim():'';
 // An image-only logo may leave no textual business name. A domain found in
 // a coherent legal/contact block is a suggestion, not a verified legal name.
 const derivedName=!knownName&&trustedFooter&&selectedEmail&&trustedFooter.emails.includes(selectedEmail)?domainName(selectedEmail):'';
 const address=trustedFooter?.address?trustedFooter:header;
 const ibans=observedIbans(text),ibanWarning=multipleInvoiceIbans(text)||ibans.length>1;
 return {name:knownName||derivedName,nameSource:knownName?'document':derivedName?'domain':undefined,
  kvk:identityWarning?'':single(kvks),vat:identityWarning?'':single(vats),email:selectedEmail,contactEmail,invoiceEmail,
  address:identityWarning?'':address.address,postalCode:identityWarning?'':address.postalCode,city:identityWarning?'':address.city,country:!identityWarning&&address.postalCode?'NL':'',
  ibanWarning,ibans,bankAccountHint:!ibanWarning&&ibans.length===1?ibans[0].slice(-4):undefined,
  identityWarning,categoryHint:categoryHint(text)};
}
export function matchSupplier(evidence:SupplierEvidence,suppliers:InvoiceSupplier[],crewMatch:boolean):SupplierMatch{
 const {ibans,...publicEvidence}=evidence;const base={evidence:publicEvidence};const name=supplierKey(evidence.name);
 const all=suppliers.filter(s=>s.id);
 const legal=all.filter(s=>(evidence.kvk&&legalKey(s.kvk_number)===evidence.kvk)||(evidence.vat&&legalKey(s.vat_number)===evidence.vat));
 const byName=all.filter(s=>name.length>=3&&[s.company_name,...(s.aliases||[])].some(n=>supplierKey(n)===name));
 const byEmail=all.filter(s=>evidence.email&&[s.invoice_email,s.contact_email].some(e=>e?.trim().toLowerCase()===evidence.email.trim().toLowerCase()));
 const candidates=[...new Set([...legal,...byName,...byEmail].map(s=>s.id))];
 const id=legal.length===1?legal[0].id:byName.length===1&&evidence.nameSource!=='domain'?byName[0].id:null;
 const found=all.find(s=>s.id===id);
 const inconsistent=found&&((evidence.kvk&&legalKey(found.kvk_number)&&legalKey(found.kvk_number)!==evidence.kvk)||(evidence.vat&&legalKey(found.vat_number)&&legalKey(found.vat_number)!==evidence.vat));
 if(evidence.identityWarning||candidates.length>1||inconsistent||crewMatch&&candidates.length)return {...base,status:'conflict',id:null,candidateIds:candidates,reason:'Gegevens wijzen naar verschillende afzenders. Kies handmatig.'};
 if(found&&found.active!==false){const changed=Boolean(found.verified_iban&&ibans?.some(x=>legalKey(found.verified_iban)!==x));return {...base,status:'known',id:found.id,candidateIds:candidates,reason:legal.length?'KvK of btw komt overeen':'Naam of bevestigde handelsnaam komt overeen',bankWarning:evidence.ibanWarning?'Meerdere IBANs op de PDF; controleer betaalgegevens onafhankelijk.':changed?'IBAN wijkt af van gecontroleerde leveranciersgegevens. Controleer onafhankelijk.':undefined};}
 if(candidates.length)return {...base,status:'possible',id:null,candidateIds:candidates,reason:found?.active===false?'Leverancier is inactief':'E-maildomein of naam is een aanwijzing; bevestig de afzender.'};
 return {...base,status:'unknown',id:null,candidateIds:[],reason:evidence.name||evidence.kvk||evidence.vat?'Leveranciersgegevens gevonden op de PDF; controleer het voorstel.':'Geen betrouwbare leveranciersgegevens gevonden op de PDF'};
}
