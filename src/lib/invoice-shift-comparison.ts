/**
 * Compares submitted shift reports with invoice claims. Planned hours are only context;
 * an absent report is not evidence that an invoice is incorrect.
 */
import type {InvoiceProjectLine} from '@/lib/invoice-project-recognition';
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
 rateStatus?:'match'|'difference'|'not_registered'|'missing_invoice_rate'|'variable'|'not_checked';
 previousInvoiceClaims?:PreviousInvoiceClaim[];
 totalSubmittedHours?:number|null;
 cumulativeOverbilledHours?:number|null;
};
export type InvoiceCheck={status:'match'|'difference'|'missing_report'|'unverified';projects:ProjectCheck[]};
const two=(value:number)=>Math.round(value*100)/100;
function durationHours(start:string,end:string,breakMinutes=0){
 const ms=new Date(end).getTime()-new Date(start).getTime();
 return Number.isFinite(ms)?Math.max(0,ms/3600000-breakMinutes/60):0;
}
export function compareInvoiceToShiftReports(input:{
 crewMemberId:string;projectNumbers:string[];projectLines:InvoiceProjectLine[];
 catalog:InvoiceProjectRef[];assignments:InvoiceAssignment[];
 reports:InvoiceShiftReport[];billing:InvoiceBillingItem[];agreements?:CrewRateAgreement[];
 currentInvoiceId?:string;otherInvoices?:OtherCrewInvoice[];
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
  // Rates are selected by each scheduled workday, not by the invoice issue date.
  // Never apply a newly negotiated rate retroactively to older shifts.
  const rateRows=input.agreements?.filter(rate=>rate.crew_member_id===crewMemberId)||[];
  const validRates=assignmentsForProject.map(a=>{
   const d=new Date(a.starts_at);
   const shiftDay=Number.isFinite(d.getTime())
    ?new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Amsterdam',year:'numeric',month:'2-digit',day:'2-digit'}).format(d)
    :'';
   const current=rateRows.filter(rate=>rate.valid_from<=shiftDay)
    .sort((x,y)=>y.valid_from.localeCompare(x.valid_from))[0];
   const num=Number(current?.hourly_rate_eur);
   return current&&Number.isFinite(num)&&num>0?num:null;
  });
  const distinctRates=[...new Set(validRates.filter((rate):rate is number=>rate!==null))];
  const agreedRate=validRates.length>0&&validRates.every(rate=>rate!==null)&&distinctRates.length===1
   ?distinctRates[0]:null;
  const invoiceRate=line?.hourly_rate??null;
  const hourlyRateDifference=agreedRate!==null&&invoiceRate!==null?two(invoiceRate-agreedRate):null;
  const rateStatus:ProjectCheck['rateStatus']=input.agreements===undefined?'not_checked':
   !assignmentsForProject.length?'not_checked':
   validRates.some(rate=>rate===null)?'not_registered':
   distinctRates.length>1?'variable':
   invoiceRate===null?'missing_invoice_rate':
   Math.abs(hourlyRateDifference??0)>0.01?'difference':'match';
  const queueItem=project?billing.find(b=>b.rentman_project_id===project.rentman_project_id):undefined;
  let status:ProjectCheck['status']='unverified',note='Controleer de uren en bedragen met de originele PDF.';
  if(!project){status='unknown_project';note='Dit projectnummer is nog niet gekoppeld aan een Rentman-project.';}
  else if(!assignmentsForProject.length){status='missing_assignment';note='Geen ingeroosterde diensten voor dit crewlid op dit project.';}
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
   agreedHourlyRate:agreedRate,invoicedHourlyRate:invoiceRate,hourlyRateDifference,rateStatus,
   previousInvoiceClaims,totalSubmittedHours:cumulativeHours,cumulativeOverbilledHours
  });
 }
 const status=checks.some(c=>c.status==='difference'||c.status==='missing_assignment')?'difference':
  checks.some(c=>c.status==='missing_report')?'missing_report':
  checks.length>0&&checks.every(c=>c.status==='match')?'match':'unverified';
 return {status,projects:checks};
}

/** Only submitted shift-report hours determine whether a crew invoice can be approved.
 * This check does not read outgoing customer billings or their charge rates.
 */
export function crewInvoiceHoursBlockReason(check:InvoiceCheck):string|null{
 if(!check.projects.length)return 'Koppel het project en vul de factuururen in voor de shiftrapportcontrole.';
 for(const p of check.projects){
  if(p.projectId===null||p.status==='unknown_project')
   return 'Project #'+p.projectNumber+' is niet gekoppeld aan Rentman.';
  if(p.status==='missing_assignment'||p.plannedShifts===0)
   return 'Er zijn geen gekoppelde diensten voor project #'+p.projectNumber+'.';
  if(p.submittedShifts===0||p.submittedShifts<p.plannedShifts)
   return 'Er ontbreken nog ingediende shiftrapporten voor project #'+p.projectNumber+'.';
  if(p.invoicedHours===null||p.differenceHours===null)
   return p.previousInvoiceClaims?.length?
    'De uren van een eerdere factuur op project #'+p.projectNumber+' zijn onbekend. Controleer alle facturen voordat je goedkeurt.':
    'Vul de factuururen voor project #'+p.projectNumber+' in voordat je de factuur goedkeurt.';
  if(Math.abs(p.differenceHours)>0.05)
   return p.previousInvoiceClaims?.length?
    'De gezamenlijke factuururen voor #'+p.projectNumber+' wijken af van het shiftrapport ('+
     p.totalSubmittedHours+' uur inclusief eerdere facturen tegenover '+p.reportedHours+' uur). Controleer mogelijke dubbeltelling.':
    'De factuururen voor #'+p.projectNumber+' wijken af van het shiftrapport ('+
     p.invoicedHours+' uur tegenover '+p.reportedHours+' uur). Vraag een correctie aan.';
  if(p.cumulativeOverbilledHours!==null&&p.cumulativeOverbilledHours!==undefined
     &&p.cumulativeOverbilledHours>0.05)
   return 'Op project #'+p.projectNumber+' is door deze bartender al eerder gefactureerd. Samen '+
    p.totalSubmittedHours+' uur tegenover '+p.reportedHours+' uur in shiftrapporten; mogelijke dubbeltelling.';
  if(p.rateStatus==='not_registered')
   return 'Geen afgesproken uurtarief gevonden voor project #'+p.projectNumber+'. Vul dit in bij Crewadministratie.';
  if(p.rateStatus==='variable')
   return 'Er zijn verschillende tarieven geldig binnen project #'+p.projectNumber+'. Controleer deze factuur handmatig.';
  if(p.rateStatus==='missing_invoice_rate')
   return 'Uurtarief op de PDF van project #'+p.projectNumber+' is niet bevestigd. Vul het factuurtarief in via Gegevens aanpassen.';
  if(p.rateStatus==='difference')
   return 'Afwijkend uurtarief bij project #'+p.projectNumber+': gefactureerd € '+
    p.invoicedHourlyRate+' /uur, afgesproken € '+p.agreedHourlyRate+' /uur. Vraag een correctie aan.';
 }
 return null;
}


/**
 * A manual exception is possible only for MISSING administrative evidence.
 * This never waives a documented rate mismatch, a completed shift-report
 * discrepancy, an unknown project, an unreadable invoice rate or prior invoices
 * that could already claim the same project hours.
 *
 * The API must ALSO require affirmative confirmation by each authorized approver.
 */
export function canManuallyApproveMissingCrewEvidence(check:InvoiceCheck):boolean{
 if(!check.projects.length)return false;
 return check.projects.every(p=>{
  const missingReport=p.plannedShifts===0||p.submittedShifts<p.plannedShifts;
  const missingAgreement=p.rateStatus==='not_registered';
  if(!missingReport&&!missingAgreement)return false;
  if(p.projectId===null||p.status==='unknown_project')return false;
  if(p.invoicedHours===null||!Number.isFinite(p.invoicedHours)||p.invoicedHours<=0)return false;
  if(p.invoicedHourlyRate===null||p.invoicedHourlyRate===undefined||
    !Number.isFinite(p.invoicedHourlyRate)||p.invoicedHourlyRate<=0)return false;
  if(p.rateStatus==='difference'||p.rateStatus==='variable'||p.rateStatus==='missing_invoice_rate')return false;
  if((p.previousInvoiceClaims?.length||0)>0||(p.cumulativeOverbilledHours||0)>0.05)return false;
  // A complete actual report demonstrating a discrepancy may never be bypassed.
  if(p.plannedShifts>0&&p.submittedShifts>=p.plannedShifts&&p.status==='difference')return false;
  return true;
 });
}
