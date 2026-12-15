/**
 * Compares submitted shift reports with invoice claims. Planned hours are only context;
 * an absent report is not evidence that an invoice is incorrect.
 */
import type {InvoiceProjectLine} from '@/lib/invoice-project-recognition';
import type {RentmanInvoiceProject} from '@/lib/invoice-rentman-planning';
export type InvoiceProjectRef={rentman_project_id:number;project_number:string;project_name:string};
export type InvoiceAssignment={id:string;crew_member_id:string;rentman_project_id:number;starts_at:string;ends_at:string};
export type InvoiceShiftReport={assignment_id:string;work_started_at:string;work_ended_at:string;break_minutes:number|null;travel_minutes:number|null;expenses_amount:number|string|null;status:string};
export type InvoiceBillingItem={rentman_project_id:number;status:string;id:string};
export type CrewRateAgreement={crew_member_id:string;valid_from:string;hourly_rate_eur:number|string};
export type OtherCrewInvoice={
 id:string;crew_member_id:string;invoice_number:string;status:string;project_lines:InvoiceProjectLine[];
};
export type PreviousInvoiceClaim={
 invoiceId:string;invoiceNumber:string;status:string;workHours:number|null;
};
export type ProjectCheck={
 projectNumber:string;projectId:number|null;projectName:string|null;
 status:'match'|'difference'|'missing_report'|'missing_assignment'|'unverified'|'unknown_project';
 plannedShifts:number;submittedShifts:number;plannedHours:number;reportedHours:number;
 invoicedHours:number|null;differenceHours:number|null;reportedTravelHours:number;invoicedTravelHours:number|null;
 travelDifferenceHours:number|null;reportedExpenses:number;invoicedExpenses:number|null;expensesDifference:number|null;
 billingStatus:string|null;billingItemId:string|null;note:string;
 agreedHourlyRate?:number|null;invoicedHourlyRate?:number|null;hourlyRateDifference?:number|null;
 rateStatus?:'match'|'difference'|'not_registered'|'missing_invoice_rate'|'variable'|'not_checked'|'date_unverified';
 referenceHourlyRate?:number|null;referenceRateValidFrom?:string|null;
 previousInvoiceClaims?:PreviousInvoiceClaim[];
 totalSubmittedHours?:number|null;
 cumulativeOverbilledHours?:number|null;
};
export type InvoiceCheck={status:'match'|'difference'|'missing_report'|'unverified';projects:ProjectCheck[]};
const two=(value:number)=>Math.round(value*100)/100;
export type CrewRateResolution={status:'verified'|'not_registered'|'variable'|'date_unverified'|'not_checked';agreedHourlyRate:number|null;referenceHourlyRate:number|null;referenceRateValidFrom:string|null};
export function resolveCrewRateAgreement(rates:CrewRateAgreement[]|undefined,workStarts:(string|null)[]):CrewRateResolution{
 const empty={agreedHourlyRate:null,referenceHourlyRate:null,referenceRateValidFrom:null};
 if(rates===undefined)return {...empty,status:'not_checked'};
 const ordered=rates.filter(r=>/^\d{4}-\d{2}-\d{2}$/.test(r.valid_from)&&Number.isFinite(Number(r.hourly_rate_eur))&&Number(r.hourly_rate_eur)>0).sort((a,b)=>b.valid_from.localeCompare(a.valid_from));
 if(!ordered.length)return {...empty,status:'not_registered'};
 const dates=workStarts.map(start=>start&&Number.isFinite(Date.parse(start))?new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Amsterdam',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(start)):null);
 if(!dates.length||dates.some(d=>d===null))return {...empty,status:'date_unverified',referenceHourlyRate:Number(ordered[0].hourly_rate_eur),referenceRateValidFrom:ordered[0].valid_from};
 const selected=dates.map(day=>ordered.find(rate=>rate.valid_from<=day!));
 if(selected.some(r=>!r))return {...empty,status:'not_registered'};
 const values=[...new Set(selected.map(r=>Number(r!.hourly_rate_eur)))];
 if(values.length!==1)return {...empty,status:'variable'};
 return {...empty,status:'verified',agreedHourlyRate:values[0]};
}
export function liveInvoiceWorkStarts(project:RentmanInvoiceProject|undefined):(string|null)[]{
 return project?.status==='ok'?project.shifts.map(s=>s.startsAt&&s.endsAt&&s.minutes!==null&&s.minutes>0?s.startsAt:null):[];
}
export function compareInvoiceRate(agreement:CrewRateResolution,claimed:number|string|null|undefined){
 const invoiceRate=claimed!==null&&claimed!==undefined&&claimed!==''&&Number.isFinite(Number(claimed))&&Number(claimed)>=0?Number(claimed):null;
 const diff=agreement.agreedHourlyRate!==null&&invoiceRate!==null?two(invoiceRate-agreement.agreedHourlyRate):null;
 const rateStatus:ProjectCheck['rateStatus']=agreement.status!=='verified'?agreement.status:invoiceRate===null?'missing_invoice_rate':Math.abs(diff??0)>0.01?'difference':'match';
 return {agreedHourlyRate:agreement.agreedHourlyRate,invoicedHourlyRate:invoiceRate,hourlyRateDifference:diff,rateStatus,referenceHourlyRate:agreement.referenceHourlyRate,referenceRateValidFrom:agreement.referenceRateValidFrom};
}
function durationHours(start:string,end:string,breakMinutes=0){
 const ms=new Date(end).getTime()-new Date(start).getTime();
 return Number.isFinite(ms)?Math.max(0,ms/3600000-breakMinutes/60):0;
}
export function compareInvoiceToShiftReports(input:{
 crewMemberId:string;projectNumbers:string[];projectLines:InvoiceProjectLine[];
 catalog:InvoiceProjectRef[];assignments:InvoiceAssignment[];
 reports:InvoiceShiftReport[];billing:InvoiceBillingItem[];agreements?:CrewRateAgreement[];
 currentInvoiceId?:string;otherInvoices?:OtherCrewInvoice[];livePlanning?:RentmanInvoiceProject[];
}):InvoiceCheck{
 const {crewMemberId,projectNumbers,projectLines,catalog,assignments,reports,billing}=input;
 const directory=new Map(catalog.map(p=>[p.project_number,p]));
 const reportByAssignment=new Map(reports.filter(r=>r.status==='submitted').map(r=>[r.assignment_id,r]));
 const checks:ProjectCheck[]=[];
 for(const n of [...new Set(projectNumbers)]){
  const project=directory.get(n);
  const line=projectLines.find(line=>line.project_number===n);
  const assignmentsForProject=project?assignments.filter(a=>a.crew_member_id===crewMemberId&&a.rentman_project_id===project.rentman_project_id):[];
  const actualReports=assignmentsForProject.map(a=>reportByAssignment.get(a.id)).filter((r):r is InvoiceShiftReport=>Boolean(r));
  const planned=two(assignmentsForProject.reduce((sum,a)=>sum+durationHours(a.starts_at,a.ends_at),0));
  const worked=two(actualReports.reduce((sum,r)=>sum+durationHours(r.work_started_at,r.work_ended_at,Number(r.break_minutes||0)),0));
  const travel=two(actualReports.reduce((sum,r)=>sum+Number(r.travel_minutes||0)/60,0));
  const expenses=two(actualReports.reduce((sum,r)=>sum+Number(r.expenses_amount||0),0));
  const invoiceHours=line?.work_hours??null,travelClaim=line?.travel_hours??null,expensesClaim=line?.expenses_amount??null;
  // Same bartender + same project, never a different bartender on the same job.
  const previousInvoiceClaims:PreviousInvoiceClaim[]=(input.otherInvoices||[])
   .filter(i=>i.id!==input.currentInvoiceId&&i.crew_member_id===crewMemberId
    &&['received','in_review','approved'].includes(i.status))
   .flatMap(i=>(i.project_lines||[])
     .filter(l=>l.project_number===n)
     .map(l=>({invoiceId:i.id,invoiceNumber:i.invoice_number,status:i.status,workHours:l.work_hours??null})));
  const allKnown=invoiceHours!==null&&previousInvoiceClaims.every(item=>item.workHours!==null);
  const cumulativeHours=allKnown?two(invoiceHours+previousInvoiceClaims.reduce((sum,item)=>sum+Number(item.workHours||0),0)):null;
  // An incomplete set of submitted reports cannot establish a monetary or hourly deviation.
  const completeReports=assignmentsForProject.length>0&&actualReports.length===assignmentsForProject.length;
  // For a project invoiced in parts, compare the cumulative hours with the
  // report total. Comparing each partial invoice individually gives false deviations.
  // If a prior invoice has unknown hours, refuse to claim the sum is verified.
  const comparedHours=previousInvoiceClaims.length?cumulativeHours:invoiceHours;
  const hoursDiff=!completeReports||comparedHours===null?null:two(comparedHours-worked);
  // A repeat invoice may individually match the report, while the combined
  // billed hours exceed what the bartender actually reported on that project.
  const cumulativeOverbilledHours=completeReports&&cumulativeHours!==null&&previousInvoiceClaims.length
   ?Math.max(0,two(cumulativeHours-worked)):null;
  const travelDiff=!completeReports||travelClaim===null?null:two(travelClaim-travel);
  const expensesDiff=!completeReports||expensesClaim===null?null:two(expensesClaim-expenses);
  // Independently of reports: use live personal work dates where supplied, never today's rate retroactively.
  const rateRows=input.agreements?.filter(rate=>rate.crew_member_id===crewMemberId);
  const starts=input.livePlanning!==undefined?liveInvoiceWorkStarts(input.livePlanning.find(p=>p.number===n)):assignmentsForProject.map(a=>a.starts_at);
  const rateCheck=compareInvoiceRate(resolveCrewRateAgreement(rateRows,starts),line?.hourly_rate);
  const {rateStatus}=rateCheck;
  const queueItem=project?billing.find(b=>b.rentman_project_id===project.rentman_project_id):undefined;
  let status:ProjectCheck['status']='unverified',note='Controleer de uren en bedragen met de originele PDF.';
  if(!project){status='unknown_project';note='Dit projectnummer is nog niet gekoppeld aan een Rentman-project.';}
  else if(!assignmentsForProject.length){status='missing_assignment';note='Geen lokale dienst gekoppeld voor de shiftrapportcontrole; de persoonlijke Rentman-planning wordt afzonderlijk gecontroleerd.';}
  else if(actualReports.length<assignmentsForProject.length){status='missing_report';note='Er ontbreken '+(assignmentsForProject.length-actualReports.length)+' shiftrapport(en). Geplande uren zijn geen bewijs van gewerkte uren.';}
  else if((hoursDiff!==null&&Math.abs(hoursDiff)>0.05)||(travelDiff!==null&&Math.abs(travelDiff)>0.05)||(expensesDiff!==null&&Math.abs(expensesDiff)>0.01)){
   status='difference';note='De opgegeven uren of onkosten verschillen van de ingediende shiftrapporten.';
  }else if(cumulativeOverbilledHours!==null&&cumulativeOverbilledHours>0.05){
   status='difference';note='De gezamenlijke uren van meerdere facturen overtreffen de ingediende shiftrapporten.';
  }else if(rateStatus==='difference'){
   status='difference';note='Het gefactureerde uurtarief wijkt af van de afspraak in de crewadministratie.';
  }else if(hoursDiff!==null&&travelDiff!==null&&expensesDiff!==null){
   status='match';note='Gewerkte uren, reistijd en onkosten komen overeen met de shiftrapporten. Uurtarief en factuurtotaal moeten nog afzonderlijk worden gecontroleerd.';
  }else if(hoursDiff!==null&&Math.abs(hoursDiff)<=0.05){
   status='unverified';note='Gewerkte uren komen overeen. Reistijd, onkosten en factuurtotaal zijn niet volledig vergelijkbaar.';
  }else{note='Shiftrapporten gevonden, maar de factuur bevat geen betrouwbaar herkenbaar urentotaal.';}
  checks.push({
   projectNumber:n,projectId:project?.rentman_project_id??null,projectName:project?.project_name??null,
   status,plannedShifts:assignmentsForProject.length,submittedShifts:actualReports.length,
   plannedHours:planned,reportedHours:worked,invoicedHours:invoiceHours,differenceHours:hoursDiff,
   reportedTravelHours:travel,invoicedTravelHours:travelClaim,travelDifferenceHours:travelDiff,
   reportedExpenses:expenses,invoicedExpenses:expensesClaim,expensesDifference:expensesDiff,
   billingStatus:queueItem?.status??null,billingItemId:queueItem?.id??null,note,
   ...rateCheck,
   previousInvoiceClaims,totalSubmittedHours:cumulativeHours,cumulativeOverbilledHours
  });
 }
 const status=checks.some(c=>c.status==='difference'||c.rateStatus==='difference')?'difference':
  checks.some(c=>c.status==='missing_report'||c.status==='missing_assignment')?'missing_report':
  checks.length>0&&checks.every(c=>c.status==='match')?'match':'unverified';
 return {status,projects:checks};
}


/** Missing evidence is a warning, not proof of an incorrect invoice. Confirm actual discrepancies explicitly. */
export type InvoiceApprovalReview={warnings:string[];differences:string[]};
export function crewInvoiceApprovalReview(check:InvoiceCheck):InvoiceApprovalReview{
 const warnings:string[]=[],differences:string[]=[];
 if(!check.projects.length)warnings.push('Koppel het project en vul de factuururen in voor de shiftrapportcontrole.');
 for(const p of check.projects){
  const n='#'+p.projectNumber;
  const complete=p.projectId!==null&&p.plannedShifts>0&&p.submittedShifts>=p.plannedShifts;
  if(p.projectId===null||p.status==='unknown_project')
   warnings.push('Project '+n+' is niet gekoppeld aan Rentman.');
  else if(p.plannedShifts===0||p.status==='missing_assignment')
   warnings.push('Geen lokaal shiftrapport gekoppeld voor project '+n+'.');
  else if(!complete)
   warnings.push('Er ontbreken nog ingediende shiftrapporten voor project '+n+'.');
  if(p.invoicedHours===null)
   warnings.push('Vul de factuururen voor project '+n+' in voor een automatische urencontrole.');
  else if(complete&&p.differenceHours===null)
   warnings.push(p.previousInvoiceClaims?.length?'De uren van een eerdere factuur op project '+n+' zijn onbekend. Controleer alle facturen.':'Factuururen voor project '+n+' konden niet worden vergeleken.');
  if(complete&&p.differenceHours!==null&&Math.abs(p.differenceHours)>0.05)
   differences.push(p.previousInvoiceClaims?.length?
    'De gezamenlijke factuururen voor '+n+' wijken af van het shiftrapport ('+p.totalSubmittedHours+' uur inclusief eerdere facturen tegenover '+p.reportedHours+' uur). Controleer mogelijke dubbeltelling.':
    'De factuururen voor '+n+' wijken af van het shiftrapport ('+p.invoicedHours+' uur tegenover '+p.reportedHours+' uur).');
  else if(complete&&(p.cumulativeOverbilledHours??0)>0.05)
   differences.push('Mogelijke dubbeltelling op '+n+': '+p.totalSubmittedHours+' uur gezamenlijk gefactureerd tegenover '+p.reportedHours+' uur gemeld.');
  else if(p.previousInvoiceClaims?.length&&(!complete||p.differenceHours===null))
   warnings.push('Eerder gefactureerd op '+n+'; controleer mogelijke dubbeltelling handmatig.');
  if(complete&&p.travelDifferenceHours!==null&&Math.abs(p.travelDifferenceHours)>0.05)
   differences.push('Reisuren wijken af op '+n+': '+p.invoicedTravelHours+' uur gefactureerd tegenover '+p.reportedTravelHours+' uur gemeld.');
  if(complete&&p.expensesDifference!==null&&Math.abs(p.expensesDifference)>0.01)
   differences.push('Onkosten wijken af op '+n+': € '+p.invoicedExpenses+' gefactureerd tegenover € '+p.reportedExpenses+' gemeld.');
  if(p.rateStatus==='not_registered')
   warnings.push('Geen afgesproken uurtarief gevonden voor project '+n+'.');
  else if(p.rateStatus==='variable')
   warnings.push('Meerdere geldige uurtarieven voor project '+n+'; controleer handmatig.');
  else if(p.rateStatus==='missing_invoice_rate')
   warnings.push('Uurtarief op de PDF van project '+n+' is niet bevestigd. Afgesproken: € '+p.agreedHourlyRate+' /uur.');
  else if(p.rateStatus==='difference')
   differences.push('Afwijkend uurtarief bij project '+n+': gefactureerd € '+p.invoicedHourlyRate+' /uur, afgesproken € '+p.agreedHourlyRate+' /uur.');
 }
 return {warnings,differences};
}
/** A stale or incomplete acknowledgement cannot confirm a changed discrepancy. */
export function invoiceDifferencesConfirmed(review:InvoiceApprovalReview,confirmed:unknown):boolean{
 if(!review.differences.length)return true;
 return Array.isArray(confirmed)&&confirmed.length===review.differences.length&&confirmed.every(x=>typeof x==='string')
  &&JSON.stringify([...confirmed].sort())===JSON.stringify([...review.differences].sort());
}
/** Diagnostic compatibility for earlier callers; never use as a hard approval block. */
export function crewInvoiceHoursBlockReason(check:InvoiceCheck):string|null{
 const review=crewInvoiceApprovalReview(check);
 return review.differences[0]||review.warnings[0]||null;
}
