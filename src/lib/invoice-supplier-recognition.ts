import {issuerHeader,isOwnInvoiceRecipient,multipleInvoiceIbans} from './invoice-identity';
import {legalKey,supplierKey,validIban,type InvoiceSupplier} from './invoice-suppliers';
export type SupplierEvidence={name:string;kvk:string;vat:string;email:string;address:string;postalCode:string;city:string;country:string;ibanWarning:boolean;ibans?:string[];categoryHint?:string;};
export type SupplierMatch={status:'known'|'possible'|'unknown'|'conflict';id:string|null;candidateIds:string[];reason:string;evidence:SupplierEvidence;bankWarning?:string};
function categoryHint(text:string){const rules:[string,RegExp][]=[['alcohol',/\b(?:wodka|vodka|whisky|whiskey|gin|rum|tequila|jenever|likeur)\b/i],['glaswerk',/\b(?:glaswerk|wijnglazen|cocktailglazen|highballglazen)\b/i],['brandstof',/\b(?:diesel|benzine|brandstof)\b/i],['parkeren',/\b(?:parkeerkosten|parking fee|parkeren)\b/i],['printwerk',/\b(?:drukwerk|printwerk|full.?colour print|signing)\b/i],['voertuighuur',/\b(?:autohuur|voertuighuur|bestelbus huur)\b/i],['ijs',/\b(?:ijsblokjes|crushed ice|crushed ijs)\b/i],['software',/\b(?:software abonnement|software subscription|license fee)\b/i]];const found=rules.filter(([,re])=>re.test(text));return found.length===1?found[0][0]:'overig';}
const ibanLengths:Record<string,number>={NL:18,BE:16,DE:22,FR:27,IT:27,ES:24,GB:22,IE:22,AT:20,PL:28,PT:25,LU:20,CH:21,DK:18,SE:24,NO:15,FI:18};
function observedIbans(text:string){const out=new Set<string>();for(const m of text.matchAll(/\b([A-Z]{2})\s*(\d{2})(?=[\sA-Z0-9])/gi)){const len=ibanLengths[m[1].toUpperCase()];if(!len||m.index===undefined)continue;const candidate=legalKey(text.slice(m.index,m.index+len*2+10)).slice(0,len);if(candidate.length===len&&validIban(candidate))out.add(candidate);}return [...out];}
function single(values:string[]){const keys=[...new Set(values.filter(Boolean))];return keys.length===1?keys[0]:'';}
export function readSupplierEvidence(text:string,name:string|null,email:string|null):SupplierEvidence{
 const header=issuerHeader(text).filter(x=>!isOwnInvoiceRecipient(x)).join('\n');
 const kvk=single([...header.matchAll(/\b(?:kvk|kamer van koophandel)(?:[\s-]*(?:nummer|nr\.?))?\s*[:.]?\s*(\d{8})\b/gi)].map(m=>m[1]));
 const vat=single([...header.matchAll(/\b(?:btw|vat|p\.?\s*iva|ust[-.\s]*id)(?:[\s-]*(?:nummer|nr\.?|id|no\.?))?\s*[:.]?\s*((?:NL\s*\d{9}\s*B\s*\d{2}|BE\s*\d{10}|DE\s*\d{9}|IT\s*\d{11}|FR\s*[A-Z0-9]{2}\s*\d{9}|[A-Z]{2}\s*[A-Z0-9]{8,14}))\b/gi)].map(m=>legalKey(m[1])));
 const postal=header.match(/\b(\d{4}\s?[A-Z]{2})\s+([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ .'-]{1,60})/i);
 const street=header.split('\n').find(x=>/^[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ .'-]{2,70}\s+\d{1,5}[A-Za-z]?(?:[-/]\d+)?$/.test(x))||'';
 const knownName=name&&!isOwnInvoiceRecipient(name)?name:'';
 const ibans=observedIbans(text);
 return {name:knownName,kvk,vat,email:email||'',address:postal?street:'',postalCode:postal?.[1]||'',city:postal?.[2]?.trim()||'',country:postal?'NL':'',ibanWarning:multipleInvoiceIbans(text)||ibans.length>1,ibans,categoryHint:categoryHint(text)};
}
export function matchSupplier(evidence:SupplierEvidence,suppliers:InvoiceSupplier[],crewMatch:boolean):SupplierMatch{
 const {ibans,...publicEvidence}=evidence;const base={evidence:publicEvidence};const name=supplierKey(evidence.name);
 const all=suppliers.filter(s=>s.id);
 const legal=all.filter(s=>(evidence.kvk&&legalKey(s.kvk_number)===evidence.kvk)||(evidence.vat&&legalKey(s.vat_number)===evidence.vat));
 const byName=all.filter(s=>name.length>=3&&[s.company_name,...(s.aliases||[])].some(n=>supplierKey(n)===name));
 const byEmail=all.filter(s=>evidence.email&&[s.invoice_email,s.contact_email].some(e=>e?.trim().toLowerCase()===evidence.email.trim().toLowerCase()));
 const candidates=[...new Set([...legal,...byName,...byEmail].map(s=>s.id))];
 const id=legal.length===1?legal[0].id:byName.length===1?byName[0].id:null;
 const found=all.find(s=>s.id===id);
 const inconsistent=found&&((evidence.kvk&&legalKey(found.kvk_number)&&legalKey(found.kvk_number)!==evidence.kvk)||(evidence.vat&&legalKey(found.vat_number)&&legalKey(found.vat_number)!==evidence.vat));
 if(candidates.length>1||inconsistent||crewMatch&&candidates.length)return {...base,status:'conflict',id:null,candidateIds:candidates,reason:'Gegevens wijzen naar verschillende afzenders. Kies handmatig.'};
 if(found&&found.active!==false){const changed=Boolean(found.verified_iban&&ibans?.some(x=>legalKey(found.verified_iban)!==x));return {...base,status:'known',id:found.id,candidateIds:candidates,reason:legal.length?'KvK of btw komt overeen':'Naam of bevestigde handelsnaam komt overeen',bankWarning:evidence.ibanWarning?'Meerdere IBANs op de PDF; controleer betaalgegevens onafhankelijk.':changed?'IBAN wijkt af van gecontroleerde leveranciersgegevens. Controleer onafhankelijk.':undefined};}
 if(candidates.length)return {...base,status:'possible',id:null,candidateIds:candidates,reason:found?.active===false?'Leverancier is inactief':'E-mailadres is een aanwijzing; bevestig de afzender.'};
 return {...base,status:'unknown',id:null,candidateIds:[],reason:'Geen bekende leverancier'};
}
