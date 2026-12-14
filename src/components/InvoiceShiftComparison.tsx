'use client';
import Link from 'next/link';
import {crewInvoiceApprovalReview,type InvoiceCheck,type ProjectCheck} from '@/lib/invoice-shift-comparison';

export const checkLabels={
 match:'Uren & kosten komen overeen',
 difference:'Afwijking gevonden',
 missing_report:'Shiftrapport ontbreekt',
 unverified:'Controle nodig'
};
const euro=(value:number)=>value.toLocaleString('nl-NL',{style:'currency',currency:'EUR'});
const hours=(value:number)=>value.toLocaleString('nl-NL',{maximumFractionDigits:2})+' u';
function projectStatus(item:ProjectCheck){
 if(item.status==='match')return 'Klopt';
 if(item.status==='difference')return 'Afwijking';
 if(item.status==='missing_report')return 'Rapport ontbreekt';
 if(item.status==='missing_assignment')return 'Geen dienst';
 if(item.status==='unknown_project')return 'Onbekend project';
 return 'Controleren';
}
export default function InvoiceShiftComparison({comparison}:{comparison:InvoiceCheck}){
 if(!comparison.projects.length)return <div className="invoiceCompareEmpty">
  <strong>Shiftrapportcontrole niet mogelijk</strong>
  <span>Er is nog geen bevestigd projectnummer gekoppeld.</span>
 </div>;
 const approval=crewInvoiceApprovalReview(comparison);
 const status=approval.differences.length?'difference':approval.warnings.length?'missing_report':'match';
 return <div className="invoiceComparison invoiceComparisonCompact">
  <div className="invoiceComparisonTitle">
   <strong>Vergelijking met shiftrapporten</strong>
   <span className={'invoiceCompareTag '+status}>{status==='missing_report'?'Niet volledig controleerbaar':status==='match'?'Geen afwijking gevonden':checkLabels[status]}</span>
  </div>
  {comparison.projects.map(item=>{
   const complete=item.projectId!==null&&item.plannedShifts>0&&item.submittedShifts===item.plannedShifts;
   const difference=complete?item.differenceHours:null;
   const extra= item.invoicedTravelHours!==null||item.invoicedExpenses!==null||Boolean(item.note);
   const issues=crewInvoiceApprovalReview({status:comparison.status,projects:[item]});
   const visualStatus=issues.differences.length?'difference':issues.warnings.length?'missing_report':'match';
   return <div className="invoiceCompareCompactRow" key={item.projectNumber}>
    <div className="invoiceCompareCompactGrid">
     <div className="invoiceCompareCompactProject">
      <strong title={item.projectName||''}>#{item.projectNumber}{item.projectName?' · '+item.projectName:''}</strong>
      <small>{item.projectId===null?'Project niet gekoppeld':item.submittedShifts+'/'+item.plannedShifts+' shiftrapporten'}</small>
     </div>
     <div className="invoiceCompareCompactValue"><small>Factuur</small><strong>{item.invoicedHours===null?'—':hours(item.invoicedHours)}</strong></div>
     <div className="invoiceCompareCompactValue"><small>Rapport</small><strong>{item.submittedShifts?hours(item.reportedHours):'—'}</strong></div>
     <div className="invoiceCompareCompactValue"><small>{item.previousInvoiceClaims?.length?'Verschil (totaal)':'Verschil'}</small>
      <strong className={difference!==null&&Math.abs(difference)>0.05?'difference':''}>{difference===null?'—':(difference>0?'+':'')+hours(difference)}</strong>
     </div>
     <div className="invoiceCompareCompactStatus">
      {comparison.projects.length>1&&<span className={'invoiceCompareTag '+visualStatus}>{issues.differences.length?'Afwijking':issues.warnings.length?projectStatus(item):'Geen afwijking'}</span>}
      {extra&&<details className="invoiceCompareCompactDetails">
       <summary>Details</summary>
       <div className="invoiceCompareCompactExtra">
        <span>Planning: {item.plannedShifts?hours(item.plannedHours):'—'} (alleen info)</span>
        {item.invoicedTravelHours!==null&&<span>Reistijd: factuur {hours(item.invoicedTravelHours)} · rapport {complete?hours(item.reportedTravelHours):'—'}</span>}
        {item.invoicedExpenses!==null&&<span>Onkosten: factuur {euro(item.invoicedExpenses)} · rapport {complete?euro(item.reportedExpenses):'—'}</span>}
        {item.note&&<span>{item.note}</span>}
       </div>
      </details>}
     </div>
    </div>
    {Boolean(item.previousInvoiceClaims?.length)&&<div className="invoicePreviousClaims">
      <strong>Al eerder gefactureerd op #{item.projectNumber} door deze bartender:</strong>
      {item.previousInvoiceClaims!.map(claim=><Link key={claim.invoiceId}
        href={'/planning/crew-invoices?view='+(claim.status==='approved'?'archive':'open')+
          '&q='+encodeURIComponent(claim.invoiceNumber)+'&invoice='+encodeURIComponent(claim.invoiceId)+
          '#invoice-'+claim.invoiceId} target="_blank" rel="noopener noreferrer">
        {claim.invoiceNumber} ({claim.workHours===null?'uren onbekend':hours(claim.workHours)} · {claim.status==='approved'?'goedgekeurd':'openstaand'})
       </Link>)}
      {item.cumulativeOverbilledHours!=null&&item.cumulativeOverbilledHours>0.05&&<span className="invoicePreviousWarning">
       Samen {hours(item.totalSubmittedHours||0)}, rapport {hours(item.reportedHours)} — {hours(item.cumulativeOverbilledHours)} te veel.
      </span>}
    </div>}
    {item.rateStatus&&item.rateStatus!=='not_checked'&&<div className={'invoiceRateComparison '+(item.rateStatus==='difference'?'difference':item.rateStatus==='match'?'match':'pending')}>
     <span><strong>Uurtarief factuur</strong> {item.invoicedHourlyRate===null?'Niet herkend':euro(item.invoicedHourlyRate||0)}</span>
     <span><strong>Afspraak</strong> {item.agreedHourlyRate===null?'Niet ingesteld':euro(item.agreedHourlyRate||0)}</span>
     <span>{item.rateStatus==='match'?'Tarief klopt':
      item.rateStatus==='difference'?'Tarief wijkt af':
      item.rateStatus==='not_registered'?'Tarief ontbreekt in crewadministratie':
      item.rateStatus==='variable'?'Meerdere tarieven op deze dienst':
      'Controleer het tarief op de PDF'}</span>
    </div>}
   </div>;
  })}
  <details className="invoiceCompareMethod">
   <summary>Over deze controle</summary>
   <p>Alleen ingediende shiftrapporten worden vergeleken. Geplande uren zijn uitsluitend informatief. Uurtarieven worden gecontroleerd tegen de afspraak op de werkdatum. Het volledige factuurtotaal wordt nog niet automatisch gecontroleerd.</p>
  </details>
 </div>;
}
