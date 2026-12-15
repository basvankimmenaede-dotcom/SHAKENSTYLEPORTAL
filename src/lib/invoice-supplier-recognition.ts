import {issuerHeader,isOwnInvoiceRecipient,multipleInvoiceIbans} from './invoice-identity';
import {legalKey,supplierKey,type InvoiceSupplier} from './invoice-suppliers';
export type SupplierEvidence={name:string;kvk:string;vat:string;email:string;address:string;postalCode:string;city:string;country:string;ibanWarning:boolean};
export type SupplierMatch={status:'known'|'possible'|'unknown'|'conflict';id:string|null;candidateIds:string[];reason:string;evidence:SupplierEvidence};
function single(values:string[]){const keys=[...new Set(values.filter(Boolean))];return keys.length===1?keys[0]:'';}
export function readSupplierEvidence(text:string,name:string|null,email:string|null):SupplierEvidence{
 const header=issuerHeader(text).filter(x=>!isOwnInvoiceRecipient(x)).join('\n');
 const kvk=single([...header.matchAll(/\b(?:kvk|kamer van koophandel)(?:[\s-]*(?:nummer|nr\.?))?\s*[:.]?\s*(\d{8})\b/gi)].map(m=>m[1]));
 const vat=single([...header.matchAll(/\b(?:btw|vat|p\.?\s*iva|ust[-.\s]*id)(?:[\s-]*(?:nummer|nr\.?|id|no\.?))?\s*[:.]?\s*([A-Z]{2}\s*[A-Z0-9]{8,14})\b/gi)].map(m=>legalKey(m[1])));
 const postal=header.match(/\b(\d{4}\s?[A-Z]{2})\s+([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ .'-]{1,60})/i);
 const street=header.split('\n').find(x=>/^[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ .'-]{2,70}\s+\d{1,5}[A-Za-z]?(?:[-/]\d+)?$/.test(x))||'';
 const knownName=name&&!isOwnInvoiceRecipient(name)?name:'';
 return {name:knownName,kvk,vat,email:email||'',address:postal?street:'',postalCode:postal?.[1]||'',city:postal?.[2]?.trim()||'',country:postal?'NL':'',ibanWarning:multipleInvoiceIbans(text)};
}
export function matchSupplier(evidence:SupplierEvidence,suppliers:InvoiceSupplier[],crewMatch:boolean):SupplierMatch{
 const base={evidence};const name=supplierKey(evidence.name);
 const all=suppliers.filter(s=>s.id);
 const legal=all.filter(s=>(evidence.kvk&&legalKey(s.kvk_number)===evidence.kvk)||(evidence.vat&&legalKey(s.vat_number)===evidence.vat));
 const byName=all.filter(s=>name.length>=3&&[s.company_name,...(s.aliases||[])].some(n=>supplierKey(n)===name));
 const byEmail=all.filter(s=>evidence.email&&[s.invoice_email,s.contact_email].some(e=>e?.trim().toLowerCase()===evidence.email.trim().toLowerCase()));
 const candidates=[...new Set([...legal,...byName,...byEmail].map(s=>s.id))];
 const id=legal.length===1?legal[0].id:byName.length===1?byName[0].id:null;
 const found=all.find(s=>s.id===id);
 const inconsistent=found&&((evidence.kvk&&legalKey(found.kvk_number)&&legalKey(found.kvk_number)!==evidence.kvk)||(evidence.vat&&legalKey(found.vat_number)&&legalKey(found.vat_number)!==evidence.vat));
 if(candidates.length>1||inconsistent||crewMatch&&candidates.length)return {...base,status:'conflict',id:null,candidateIds:candidates,reason:'Gegevens wijzen naar verschillende afzenders. Kies handmatig.'};
 if(found&&found.active!==false)return {...base,status:'known',id:found.id,candidateIds:candidates,reason:legal.length?'KvK of btw komt overeen':'Naam of bevestigde handelsnaam komt overeen'};
 if(candidates.length)return {...base,status:'possible',id:null,candidateIds:candidates,reason:found?.active===false?'Leverancier is inactief':'E-mailadres is een aanwijzing; bevestig de afzender.'};
 return {...base,status:'unknown',id:null,candidateIds:[],reason:'Geen bekende leverancier'};
}
