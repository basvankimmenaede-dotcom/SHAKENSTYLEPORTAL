/**
 * Pure, non-authoritative matching: proposes crew, never creates or approves invoices.
 * Source emails inside an invoice may include the recipient and should not be treated as proof of identity.
 */
import {issuerHeader,issuerNames,personNameMatches} from './invoice-identity';
export type CrewMatchMember={
 id:string;full_name:string;company_name:string|null;company_alias:string|null;
 invoice_email:string|null;email:string|null;rentman_email:string|null;login_email_override:string|null;
};
export type CrewMatchInput={
 supplierName:string|null;supplierEmail:string|null;detectedEmails:string[]|null;documentText?:string|null;
 senderEmail?:string|null;historicalMemberIds?:string[];confirmedMemberIds?:string[];plannedMemberIds?:string[];
};
export type CrewMatchResult={
 suggestedCrewMemberId:string|null;
 strength:'strong'|'possible'|'ambiguous'|'none';
 reason:string;
};
const companyKey=(value:string|null|undefined)=>(value||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
const mailKey=(value:string|null|undefined)=>(value||'').trim().toLowerCase();
export function findCrewInvoiceMatch(input:CrewMatchInput,members:CrewMatchMember[]):CrewMatchResult{
 const company=companyKey(input.supplierName),supplierEmail=mailKey(input.supplierEmail);
 // A supplier heading can contain the legal name and a separately registered trade name.
 // Only compare entire delimited segments, never arbitrary substrings of a short name.
 const supplierCompanyKeys=new Set([company,...String(input.supplierName||'').split(/\s+[-–—|]\s+/).map(companyKey)].filter(Boolean));
 const historical=new Set(input.historicalMemberIds||[]),confirmed=new Set(input.confirmedMemberIds||[]),planned=new Set(input.plannedMemberIds||[]);
 if(new Set([...historical,...confirmed]).size>1)return {suggestedCrewMemberId:null,strength:'ambiguous',reason:'Eerder bevestigde leveranciersgegevens wijzen naar verschillende crewleden.'};
 const names=issuerNames(input.documentText||'');
 const sender=mailKey(input.senderEmail);
 if(historical.size>1)return {suggestedCrewMemberId:null,strength:'ambiguous',reason:'Eerder goedgekeurde facturen wijzen naar verschillende crewleden.'};
 const pdfEmails=new Set((input.detectedEmails||[]).map(mailKey).filter(Boolean));
 // Company mentions near the top of the invoice can suggest a match when the vendor label is missing.
 const headerKey=companyKey(issuerHeader(input.documentText||'').join(' '));
 type Candidate={id:string;score:number;company:boolean;companyFromText:boolean;personName:boolean;invoiceEmail:boolean;supplierAccountEmail:boolean;pdfEmail:boolean;issuerPerson:boolean;history:boolean;planned:boolean;sender:boolean;plannedSurname:boolean;confirmedHistory:boolean};
 const candidates:Candidate[]=[];
 for(const m of members){
  const sameCompany=[m.company_name,m.company_alias].some(n=>supplierCompanyKeys.has(companyKey(n)));
  const companyFromText=!sameCompany&&[m.company_name,m.company_alias].some(n=>companyKey(n).length>=7&&headerKey.includes(companyKey(n)));
  // A full name at the start of the PDF's *supplier* name is a tentative match.
  // Never search recipient/header text for people's names (it may contain SHAKENSTYLE staff).
  const normalizedSupplier=String(input.supplierName||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
  const normalizedName=String(m.full_name||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
  const personName=normalizedName.length>=10&&normalizedName.split(' ').length>=2
   &&(normalizedSupplier===normalizedName||normalizedSupplier.startsWith(normalizedName+' '));
  const invoiceEmail=Boolean(supplierEmail)&&supplierEmail===mailKey(m.invoice_email);
  const otherAddresses=[m.email,m.rentman_email,m.login_email_override].map(mailKey).filter(Boolean);
  const supplierAccountEmail=Boolean(supplierEmail)&&otherAddresses.includes(supplierEmail);
  const pdfEmail=[m.invoice_email,...otherAddresses].map(mailKey).filter(Boolean).some(x=>pdfEmails.has(x));
  const issuerPerson=names.some(name=>personNameMatches(name,m.full_name));
  const history=historical.has(m.id),confirmedHistory=confirmed.has(m.id),onProject=planned.has(m.id);
  const nameParts=normalizedName.split(' '),surname=nameParts.at(-1)||'';
  const sameSurname=names.some(line=>line.split(/\s+[-–—|]\s+/).some(part=>{const words=part.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim().split(' ');return words.length>=2&&words.at(-1)===surname&&words[0][0]===nameParts[0][0];}));
  const plannedSurname=onProject&&nameParts.length>=2&&surname.length>=5&&sameSurname&&members.filter(other=>other.id!==m.id&&planned.has(other.id)&&companyKey(other.full_name.split(' ').at(-1))===companyKey(surname)).length===0;
  const senderMatch=Boolean(sender)&&[m.invoice_email,...otherAddresses].map(mailKey).includes(sender);
  // Planning is corroboration, never sufficient on its own. Forwarders may share a mailbox.
  const identityScore=(sameCompany?4:0)+(companyFromText?3:0)+(personName?2:0)+(invoiceEmail?5:0)+(supplierAccountEmail?3:0)+(pdfEmail?1:0)+(issuerPerson?4:0)+(history?12:0)+(confirmedHistory?7:0)+(senderMatch?2:0)+(plannedSurname?2:0);
  const score=identityScore+(identityScore&&onProject?2:0);
  if(score)candidates.push({id:m.id,score,company:sameCompany,companyFromText,personName,invoiceEmail,supplierAccountEmail,pdfEmail,issuerPerson,history,planned:onProject,sender:senderMatch,plannedSurname,confirmedHistory});
 }
 if(!candidates.length)return {suggestedCrewMemberId:null,strength:'none',reason:'Geen overeenkomst gevonden. Selecteer de bartender handmatig.'};
 const companyIds=new Set(candidates.filter(c=>c.company||c.companyFromText||c.personName||c.issuerPerson||c.plannedSurname).map(c=>c.id));
 const knownIdentity=new Set([...historical,...confirmed]);
 if(knownIdentity.size&&companyIds.size&&![...knownIdentity].some(id=>companyIds.has(id)))return {suggestedCrewMemberId:null,strength:'ambiguous',reason:'Leveranciersnaam en eerdere goedgekeurde facturen wijzen naar verschillende crewleden.'};
 const supplierEmailIds=new Set(candidates.filter(c=>c.invoiceEmail||c.supplierAccountEmail).map(c=>c.id));
 // Contradictory direct evidence: a supplier company and sender's invoice email refer to different people.
 if((knownIdentity.size&&supplierEmailIds.size&&![...knownIdentity].some(id=>supplierEmailIds.has(id)))||(companyIds.size>0&&supplierEmailIds.size>0&&![...companyIds].some(id=>supplierEmailIds.has(id)))){
  return {suggestedCrewMemberId:null,strength:'ambiguous',reason:'Bedrijfsnaam en e-mailadres wijzen naar verschillende crewleden. Handmatig controleren.'};
 }
 candidates.sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id));
 const best=candidates[0],second=candidates[1];
 if(second&&second.score===best.score){
  return {suggestedCrewMemberId:null,strength:'ambiguous',reason:'Meerdere crewleden komen even goed overeen. Selecteer de juiste persoon.'};
 }
 const email=best.invoiceEmail||best.supplierAccountEmail;
 const strong=best.history||((best.company||best.companyFromText)&&email);
 const reason=best.history?'KvK, btw-nummer of IBAN komt overeen met eerder goedgekeurde facturen.':
  strong?'Bedrijfsnaam én factuur-e-mailadres komen overeen.':
  best.confirmedHistory?'KvK, btw-nummer of IBAN komt overeen met een eerder handmatig gekoppelde factuur; bevestig de koppeling.':
  best.issuerPerson?(best.planned?'Naam/initialen in leveranciersblok én Rentman-planning komen overeen.':'Naam/initialen in leveranciersblok komen overeen; controleer de koppeling.'):
  best.plannedSurname?'Achternaam en eerste initiaal komen overeen met een unieke ingeplande bartender; bevestig de naam.':
  best.sender?'Afzender komt overeen met een crewprofiel; controleer of dit geen doorgestuurde factuur is.':
  best.invoiceEmail?'Factuur e-mailadres komt overeen.':
  best.supplierAccountEmail?'E-mailadres van het crewprofiel komt overeen.':
  best.company?'Bedrijfsnaam of handelsnaam komt overeen.':
  best.companyFromText?'Bedrijfsnaam gevonden in de PDF.':
  best.personName?'Volledige naam vooraan in de leveranciernaam; controleer de koppeling.':
  'Een e-mailadres in de PDF komt overeen; controleer of dit de leverancier is.';
 return {suggestedCrewMemberId:best.id,strength:strong?'strong':'possible',reason:'Voorgestelde match: '+reason+' Bevestig de koppeling na controle van de PDF.'};
}
