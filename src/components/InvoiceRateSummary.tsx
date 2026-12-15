import type {ProjectCheck} from '@/lib/invoice-shift-comparison';
const euro=(value:number)=>value.toLocaleString('nl-NL',{style:'currency',currency:'EUR',maximumFractionDigits:4});
type Rate=Pick<ProjectCheck,'invoicedHourlyRate'|'agreedHourlyRate'|'rateStatus'|'referenceHourlyRate'|'referenceRateValidFrom'>;
export default function InvoiceRateSummary({rate}:{rate:Rate}){
 const status=rate.rateStatus;
 const labels:Record<string,string>={match:'Tarief klopt',difference:'Tarief wijkt af',missing_invoice_rate:'Factuurtarief niet herkend',not_registered:'Geen geldige tariefafspraak',variable:'Meerdere tarieven op werkdata',date_unverified:'Werkdatum niet bevestigd',not_checked:'Tarief niet gecontroleerd'};
 return <div className={'invoiceRateComparison invoiceRateSummary '+(status==='difference'?'difference':status==='match'?'match':'pending')}>
  <span><strong>Factuurtarief</strong> {rate.invoicedHourlyRate==null?'Niet herkend':euro(rate.invoicedHourlyRate)+'/u'}</span>
  <span><strong>Afgesproken</strong> {rate.agreedHourlyRate!=null?euro(rate.agreedHourlyRate)+'/u':rate.referenceHourlyRate!=null?euro(rate.referenceHourlyRate)+'/u (laatst vastgelegd, vanaf '+rate.referenceRateValidFrom+')':'Niet vastgesteld'}</span>
  <span className="invoiceRateResult">{labels[status||'not_checked']}</span>
 </div>;
}
