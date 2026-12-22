const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const ts=require('typescript');

function loadTypeScriptModule(file){
 const source=fs.readFileSync(path.join(__dirname,'..',file),'utf8');
 const output=ts.transpileModule(source,{compilerOptions:{
  module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022
 }}).outputText;
 const exported={};
 const context={module:{exports:exported},exports:exported,require:(name)=>{
  if(name==='server-only')return {};
  if(name==='./invoice-line-audit')return loadTypeScriptModule('src/lib/invoice-line-audit.ts');
  if(name==='./invoice-suppliers')return loadTypeScriptModule('src/lib/invoice-suppliers.ts');
  if(name==='./invoice-identity')return loadTypeScriptModule('src/lib/invoice-identity.ts');
  if(name==='./local-invoice-reader')return loadTypeScriptModule('src/lib/local-invoice-reader.ts');
  return require(name);
 },console,Buffer,Date,Set,Map,Number,String,setTimeout,clearTimeout,process};
 vm.runInNewContext(output,context,{filename:file});
 return context.module.exports;
}
const {recognizeInvoiceText,readInvoicePdfText}=loadTypeScriptModule('src/lib/local-invoice-reader.ts');
const {findCrewInvoiceMatch}=loadTypeScriptModule('src/lib/crew-invoice-matching.ts');

test('Dutch invoice 99, EU date and VAT-inclusive amount',()=>{
 const result=recognizeInvoiceText(
 'Messina Events & Entertainment\nFactuur nr. 99\nFactuurdatum: 26-10-2026\nSubtotaal: € 1.289,26\nBTW 21%: € 270,74\nTotaal incl. BTW: € 1.560,00',
 'Invoice 99 Rode Hoed.pdf');
 assert.equal(result.invoice_number,'99');
 assert.equal(result.invoice_date,'2026-10-26');
 assert.equal(result.total_amount,1560);
});
test('English invoice number and US currency',()=>{
 const result=recognizeInvoiceText('Invoice No. INV-99\nInvoice date: 2026-10-26\nTOTAL DUE: €1,560.00','Invoice.pdf');
 assert.equal(result.invoice_number,'INV-99');
 assert.equal(result.invoice_date,'2026-10-26');
 assert.equal(result.total_amount,1560);
});
test('Never use subtotal or VAT as the invoice amount',()=>{
 const result=recognizeInvoiceText('Invoice 144\nDate 10/11/2026\nSubtotal €200\nBTW 21% €42\nTotal €242','invoice144.pdf');
 assert.equal(result.invoice_number,'144');
 assert.equal(result.total_amount,242);
});
test('Invalid dates are not accepted',()=>{
 const result=recognizeInvoiceText('Factuur: 10\nFactuurdatum: 31-02-2026\nTotaal € 50,00','Factuur.pdf');
 assert.equal(result.invoice_number,'10');
 assert.equal(result.invoice_date,null);
});
test('No total is better than guessing from a percentage',()=>{
 const result=recognizeInvoiceText('Factuur: 10\nBTW 21%\nSubtotaal € 80,00','Factuur.pdf');
 assert.equal(result.total_amount,null);
});
test('Company plus supplier email gives a strong suggestion, not an automatic link',()=>{
 const crew=[{id:'crew-1',full_name:'Luca Messina',company_name:'Messina Events & Entertainment',
  company_alias:null,invoice_email:'luca@example.com',email:'luca@example.com',rentman_email:null,login_email_override:null}];
 const result=findCrewInvoiceMatch({
  supplierName:null,supplierEmail:'luca@example.com',detectedEmails:['luca@example.com'],
  documentText:'Messina Events & Entertainment\nInvoice 99\n',
 },crew);
 assert.equal(result.suggestedCrewMemberId,'crew-1');
 assert.equal(result.strength,'strong');
});
test('Contradictory supplier and company evidence blocks a strong match',()=>{
 const crew=[
  {id:'crew-1',full_name:'Luca',company_name:'Messina Events',company_alias:null,invoice_email:'luca@example.com',email:null,rentman_email:null,login_email_override:null},
  {id:'crew-2',full_name:'Iris',company_name:'Iris Productions',company_alias:null,invoice_email:'iris@example.com',email:null,rentman_email:null,login_email_override:null}
 ];
 const result=findCrewInvoiceMatch({
  supplierName:'Messina Events',supplierEmail:'iris@example.com',detectedEmails:['iris@example.com']
 },crew);
 assert.equal(result.suggestedCrewMemberId,null);
 assert.equal(result.strength,'ambiguous');
});

function makePdf(){
 const text='BT /F1 13 Tf 55 745 Td (Invoice No. 99) Tj 0 -24 Td (Invoice date: 2026-10-26) Tj 0 -24 Td (Total 195.00) Tj ET';
 const objects=[
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  '<< /Length '+Buffer.byteLength(text)+' >>\nstream\n'+text+'\nendstream'
 ];
 let pdf='%PDF-1.4\n';
 const offsets=[0];
 for(let i=0;i<objects.length;i++){
  offsets.push(Buffer.byteLength(pdf));
  pdf+=(i+1)+' 0 obj\n'+objects[i]+'\nendobj\n';
 }
 const xref=Buffer.byteLength(pdf);
 pdf+='xref\n0 '+(objects.length+1)+'\n0000000000 65535 f \n';
 for(const off of offsets.slice(1))pdf+=String(off).padStart(10,'0')+' 00000 n \n';
 pdf+='trailer\n<< /Size '+(objects.length+1)+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF';
 return Buffer.from(pdf);
}
test('pdf-parse extracts text on the Node server without DOMMatrix crashes',async()=>{
 const pdf=makePdf();
 const text=await readInvoicePdfText(pdf);
 assert.match(text,/Invoice No\. 99/);
 assert.match(text,/2026-10-26/);
});

test('A VAT percentage next to a total label is not treated as an amount',()=>{
 const result=recognizeInvoiceText('Invoice 44\nTotaal inclusief btw 21%\nBTW 21%','Invoice 44.pdf');
 assert.equal(result.total_amount,null);
});

const {recognizeInvoiceProjects}=loadTypeScriptModule('src/lib/invoice-project-recognition.ts');
const {compareInvoiceToShiftReports}=loadTypeScriptModule('src/lib/invoice-shift-comparison.ts');
test('Invoice 99 contains project 11057, not invoice number as project',()=>{
 const parsed=recognizeInvoiceProjects('Invoice 99\nFactuurdatum 26-10-2026\nTotaal € 1560,00',
  'Invoice 99 11057 TML Rode Hoed.pdf',['11057','11077']);
 assert.equal(parsed.numbers.join(','),'11057');
 assert.equal(parsed.lines[0].work_hours,null);
});
test('Explicit project number and worked hours are recognized',()=>{
 const parsed=recognizeInvoiceProjects('Projectnummer: 11057\nTotaal gewerkte uren: 35,5 uur\nReistijd 2 uur\nOnkosten € 16,50',
  'invoice.pdf',['11057']);
 assert.equal(parsed.lines[0].work_hours,35.5);
 assert.equal(parsed.lines[0].travel_hours,2);
 assert.equal(parsed.lines[0].expenses_amount,16.5);
});
test('Random five-digit invoice numbers are not assumed to be projects',()=>{
 const parsed=recognizeInvoiceProjects('Factuurnummer 12345\nFactuurdatum 21-10-2026','invoice.pdf',['11057']);
 assert.equal(parsed.numbers.length,0);
});
test('Missing reports remain missing, even when planned hours equal invoice hours',()=>{
 const result=compareInvoiceToShiftReports({
  crewMemberId:'luca',projectNumbers:['11057'],
  projectLines:[{project_number:'11057',work_hours:8,travel_hours:null,expenses_amount:null,source:'manual',evidence:null}],
  catalog:[{rentman_project_id:3578,project_number:'11057',project_name:'TML ADE'}],
  assignments:[{id:'a1',crew_member_id:'luca',rentman_project_id:3578,starts_at:'2026-10-21T08:00:00Z',ends_at:'2026-10-21T16:00:00Z'}],
  reports:[],billing:[]
 });
 assert.equal(result.status,'missing_report');
 assert.equal(result.projects[0].reportedHours,0);
 assert.equal(result.projects[0].plannedHours,8);
 // No report means no proven hours, travel or expenses difference.
 assert.equal(result.projects[0].differenceHours,null);
 assert.equal(result.projects[0].travelDifferenceHours,null);
 assert.equal(result.projects[0].expensesDifference,null);
});
test('A reported-hours difference is calculated per project',()=>{
 const result=compareInvoiceToShiftReports({
  crewMemberId:'luca',projectNumbers:['11057'],
  projectLines:[{project_number:'11057',work_hours:8,travel_hours:null,expenses_amount:null,source:'manual',evidence:null}],
  catalog:[{rentman_project_id:3578,project_number:'11057',project_name:'TML ADE'}],
  assignments:[{id:'a1',crew_member_id:'luca',rentman_project_id:3578,starts_at:'2026-10-21T08:00:00Z',ends_at:'2026-10-21T16:00:00Z'}],
  reports:[{assignment_id:'a1',work_started_at:'2026-10-21T08:00:00Z',work_ended_at:'2026-10-21T17:00:00Z',break_minutes:30,travel_minutes:0,expenses_amount:0,status:'submitted'}],
  billing:[{rentman_project_id:3578,status:'open',id:'billing1'}]
 });
 assert.equal(result.status,'difference');
 assert.equal(result.projects[0].reportedHours,8.5);
 assert.equal(result.projects[0].differenceHours,-0.5);
 assert.equal(result.projects[0].billingStatus,'open');
});
test('Actual work hours match but absent travel and expenses claims remain unverified',()=>{
 const result=compareInvoiceToShiftReports({
  crewMemberId:'luca',projectNumbers:['11057'],
  projectLines:[{project_number:'11057',work_hours:8,travel_hours:null,expenses_amount:null,source:'manual',evidence:null}],
  catalog:[{rentman_project_id:3578,project_number:'11057',project_name:'TML ADE'}],
  assignments:[{id:'a1',crew_member_id:'luca',rentman_project_id:3578,starts_at:'2026-10-21T08:00:00Z',ends_at:'2026-10-21T16:00:00Z'}],
  reports:[{assignment_id:'a1',work_started_at:'2026-10-21T08:00:00Z',work_ended_at:'2026-10-21T16:00:00Z',break_minutes:0,travel_minutes:0,expenses_amount:0,status:'submitted'}],
  billing:[]
 });
 assert.equal(result.status,'unverified');
});
test('Full work, travel and expenses match is allowed only with submitted reports',()=>{
 const result=compareInvoiceToShiftReports({
  crewMemberId:'luca',projectNumbers:['11057'],
  projectLines:[{project_number:'11057',work_hours:8,travel_hours:1,expenses_amount:3,source:'manual',evidence:null}],
  catalog:[{rentman_project_id:3578,project_number:'11057',project_name:'TML ADE'}],
  assignments:[{id:'a1',crew_member_id:'luca',rentman_project_id:3578,starts_at:'2026-10-21T08:00:00Z',ends_at:'2026-10-21T16:00:00Z'}],
  reports:[{assignment_id:'a1',work_started_at:'2026-10-21T08:00:00Z',work_ended_at:'2026-10-21T16:00:00Z',break_minutes:0,travel_minutes:60,expenses_amount:3,status:'submitted'}],
  billing:[]
 });
 assert.equal(result.status,'match');
});

// Representative, synthetic version of an invoice with a separate date line and
// a quantity/description table. No real customer or supplier personal data.
const tableInvoice=[
 'Example Hospitality dienstverlening','Voorbeeldstraat 25','2041BS Voorbeeld',
 'Btw-nummer: NL001234567B01','KVK-nummer: 12345678',
 "SHAKE 'N STYLE B.V.",'Factuurdatum:','09/11/2026','Vervaldatum: 23/11/2026',
 'Factuur: 2026110014','Aantal Beschrijving Bedrag excl. btw Bedrag incl. btw',
 '4 11071 | 29.10 | Cocktail Catering | Tuschinski 16.00-20.00 € 120,00 € 145,20',
 'Stuksprijs: € 30,00',
 '4.75 Theater 18.45-23.30 € 142,50 € 172,43',
 'Stuksprijs: € 30,00',
 '10.25 11060 | 07.11 | Catering | King of Reach 16.30-02.45 € 307,50 € 372,08',
 'Stuksprijs: € 30,00',
 'Totaalbedrag excl. btw € 570,00','Btw hoog (21.0%) € 119,71',
 'Totaalbedrag incl. btw € 689,71'
].join('\n');
test('Invoice date on the following PDF line is recognized, not the payment due date',()=>{
 const result=recognizeInvoiceText(tableInvoice,'invoice.pdf');
 assert.equal(result.invoice_number,'2026110014');
 assert.equal(result.invoice_date,'2026-11-09');
 assert.equal(result.supplier_name,'Example Hospitality dienstverlening');
 assert.equal(result.total_amount,689.71);
});
test('Verified quantity and clock ranges yield hours for each specific project',()=>{
 const parsed=recognizeInvoiceProjects(tableInvoice,'invoice.pdf',['11071','11060']);
 assert.equal(parsed.numbers.join(','),'11060,11071');
 assert.equal(parsed.lines.find(x=>x.project_number==='11071').work_hours,4);
 assert.equal(parsed.lines.find(x=>x.project_number==='11060').work_hours,10.25);
 assert.match(parsed.notes.join(' '),/4,75 uur.*Theater.*handmatig/i);
});
test('Unassigned invoice rows must not be silently allocated to a single project',()=>{
 const parsed=recognizeInvoiceProjects(tableInvoice.replace('10.25 11060 |','10.25 onbekend |'),'invoice.pdf',['11071']);
 assert.equal(parsed.numbers.join(','),'11071');
 assert.equal(parsed.lines[0].work_hours,4);
 assert.match(parsed.notes.join(' '),/10,25 uur.*onbekend/i);
});
test('Item quantities without corroborating clock times are not treated as work hours',()=>{
 const text='Aantal Beschrijving Bedrag\n4 11071 | Verhuur glazen € 20,00\nStuksprijs: € 5,00\nTotaalbedrag incl. btw € 24,20';
 const parsed=recognizeInvoiceProjects(text,'invoice.pdf',['11071']);
 assert.equal(parsed.lines[0].work_hours,null);
});
test('Duplicate confirmed project rows are summed but missing project rows stay separate',()=>{
 const text=tableInvoice.replace('4.75 Theater','4.75 11071 | Theater');
 const parsed=recognizeInvoiceProjects(text,'invoice.pdf',['11071','11060']);
 assert.equal(parsed.lines.find(x=>x.project_number==='11071').work_hours,8.75);
 assert.equal(parsed.notes.some(x=>/zonder bevestigd projectnummer/.test(x)),false);
});


const {canDeclineInvoice}=loadTypeScriptModule('src/lib/invoice-decision.ts');
test('Either assigned approver may reject before forwarding; outsiders cannot',()=>{
 const inv={status:'in_review',approved_first_by:'bas',approved_second_by:null,approval_policy_one:'bas',approval_policy_two:'michael',forward_attempted_at:null,forwarded_at:null};
 assert.equal(canDeclineInvoice(inv,'michael',true,'bas','michael'),true);
 assert.equal(canDeclineInvoice(inv,'bas',true,'bas','michael'),true);
 assert.equal(canDeclineInvoice(inv,'outsider',true,'bas','michael'),false);
 assert.equal(canDeclineInvoice(inv,'michael',false,'bas','michael'),false);
 assert.equal(canDeclineInvoice({...inv,forward_attempted_at:'2026-11-10'},'michael',true,'bas','michael'),false);
 assert.equal(canDeclineInvoice({...inv,status:'approved'},'michael',true,'bas','michael'),false);
 assert.equal(canDeclineInvoice({...inv,status:'rejected'},'michael',true,'bas','michael'),false);
});
test('Office can request corrections before first approval, but not after forwarding',()=>{
 const inv={status:'received',approved_first_by:null,approved_second_by:null,approval_policy_one:null,approval_policy_two:null,forward_attempted_at:null,forwarded_at:null};
 assert.equal(canDeclineInvoice(inv,'office',true,null,null),true);
 assert.equal(canDeclineInvoice({...inv,forward_attempted_at:'pending'},'office',true,null,null),false);
});


// New supply-side invoice identity rules are tested without touching live data.
const {isSupplierInvoice,isValidSupplierEmail,INVOICE_SUPPLIER_CATEGORIES}=loadTypeScriptModule('src/lib/invoice-suppliers.ts');
test('Only a general supplier invoice is not subject to crew shift comparisons',()=>{
 assert.equal(isSupplierInvoice(null,'supplier-id'),true);
 assert.equal(isSupplierInvoice('crew-id',null),false);
 assert.equal(isSupplierInvoice(null,null),false);
});
test('Supplier e-mail validation and categories are strict',()=>{
 assert.equal(isValidSupplierEmail('accounts@example.com'),true);
 assert.equal(isValidSupplierEmail('bad@x'),false);
 assert.equal(isValidSupplierEmail('name <a@example.com>'),false);
 assert.ok(INVOICE_SUPPLIER_CATEGORIES.includes('algemeen'));
});


// Synthetic two-page bar-service invoice where vendor name precedes a person,
// and the PDF library emits the service, time range and hourly prices on separate lines.
const splitServiceInvoice=[
 'FACTUUR 11077 5-11 EVENT',
 'Example Bar Operations','Alex Example','Voorbeeldstraat 96','1506 DK Zaandam','Nederland',
 'KvK-nummer: 12345678','BTW-identificatienummer: NL000000000B01',
 'FACTUURGEGEVENS','Factuurnummer 11077','Factuurdatum 08-11-2026',
 'OMSCHRIJVING VAN DE DIENSTEN','Omschrijving Aantal Tarief Bedrag',
 'Bartending services','– 6-11-2026','(17:00–23:00)','6 uur € 30,00 € 180,00',
 'Bedrag','Subtotaal excl. BTW € 180,00','BTW (21%) € 37,80','TOTAAL INCL. BTW € 217,80'
].join('\n');
test('Company heading is chosen over a contact person before KvK',()=>{
 const parsed=recognizeInvoiceText(splitServiceInvoice,'invoice.pdf');
 assert.equal(parsed.supplier_name,'Example Bar Operations');
 assert.equal(parsed.invoice_number,'11077');
 assert.equal(parsed.invoice_date,'2026-11-08');
 assert.equal(parsed.total_amount,217.8);
});
test('Recognize split hourly-service table only if time, quantity and price agree',()=>{
 const parsed=recognizeInvoiceProjects(splitServiceInvoice,'FACTUUR 11077 5-11 EVENT.pdf',['11077']);
 assert.equal(parsed.numbers.join(','),'11077');
 assert.equal(parsed.lines[0].work_hours,6);
 assert.match(parsed.notes.join(' '),/Factuurnummer 11077.*projectnummer/i);
});
test('Also recognize the one-line visual version of a split-service invoice',()=>{
 const visual=splitServiceInvoice.replace(
  'Bartending services\n– 6-11-2026\n(17:00–23:00)\n6 uur € 30,00 € 180,00',
  'Bartending services 6 uur € 30,00 € 180,00\n– 6-11-2026\n(17:00–23:00)'
 );
 assert.equal(recognizeInvoiceProjects(visual,'factuur.pdf',['11077']).lines[0].work_hours,6);
});
test('Do not trust service hours when amount or time does not match the quantity',()=>{
 const invalidAmount=splitServiceInvoice.replace('6 uur € 30,00 € 180,00','6 uur € 30,00 € 200,00');
 const invalidTime=splitServiceInvoice.replace('17:00–23:00','17:00–22:00');
 assert.equal(recognizeInvoiceProjects(invalidAmount,'invoice.pdf',['11077']).lines[0].work_hours,null);
 assert.equal(recognizeInvoiceProjects(invalidTime,'invoice.pdf',['11077']).lines[0].work_hours,null);
});
test('Do not silently allocate a standalone hourly line to several suggested projects',()=>{
 const withSecond=splitServiceInvoice+'\\nProjectnummer 11076';
 const parsed=recognizeInvoiceProjects(withSecond,'invoice.pdf',['11077','11076']);
 assert.equal(parsed.lines.find(p=>p.project_number==='11077').work_hours,null);
 assert.match(parsed.notes.join(' '),/zonder bevestigd projectnummer/i);
});


const {normalizeRentmanCrew}=loadTypeScriptModule('src/lib/crew/rentman-member-data.ts');
test('Import an inactive Rentman crew member without e-mail',()=>{
 const row=normalizeRentmanCrew({id:427,firstname:'Iván ',lastname:'Gachassin',email:'',active:false});
 assert.equal(row.rentman_crew_id,427);
 assert.equal(row.full_name,'Iván Gachassin');
 assert.equal(row.rentman_email,null);
 assert.equal(row.active,false);
});
test('Reject invalid IDs and e-mail without inventing a login',()=>{
 assert.equal(normalizeRentmanCrew({id:0,firstname:'Example',lastname:'Person',email:'',active:true}),null);
 const row=normalizeRentmanCrew({id:428,firstname:' Example ',lastname:'Person',email:'bad-email',active:true});
 assert.equal(row.full_name,'Example Person');
 assert.equal(row.rentman_email,null);
 assert.equal(row.active,true);
});
test('Rentman e-mail is a contact field, not automatic portal permission',()=>{
 const row=normalizeRentmanCrew({id:429,firstname:'Alex',lastname:'Example',email:' INFO@EXAMPLE.COM ',active:true});
 assert.equal(row.rentman_email,'info@example.com');
 assert.equal(Object.prototype.hasOwnProperty.call(row,'portal_enabled'),false);
});


const {crewInvoiceHoursBlockReason,crewInvoiceApprovalReview,invoiceDifferencesConfirmed}=loadTypeScriptModule('src/lib/invoice-shift-comparison.ts');
function sampleShiftCheck(o={}) {return Object.assign({
 projectNumber:'11059',projectId:123,projectName:'Example',status:'match',
 plannedShifts:1,submittedShifts:1,plannedHours:6,reportedHours:6,
 invoicedHours:6,differenceHours:0,reportedTravelHours:0,
 invoicedTravelHours:null,travelDifferenceHours:null,reportedExpenses:0,
 invoicedExpenses:null,expensesDifference:null,billingStatus:null,billingItemId:null,note:''
 },o);}
test('Crew invoice: matching submitted shift hours can be approved',()=>{
 assert.equal(crewInvoiceHoursBlockReason({status:'match',projects:[sampleShiftCheck()]}),null);
});
test('Crew invoice: more or less claimed work hours need correction',()=>{
 assert.match(crewInvoiceHoursBlockReason({status:'difference',projects:[sampleShiftCheck({invoicedHours:6.5,differenceHours:0.5})]}),/wijken af/);
 assert.match(crewInvoiceHoursBlockReason({status:'difference',projects:[sampleShiftCheck({invoicedHours:5.5,differenceHours:-0.5})]}),/wijken af/);
});
test('Crew invoice: missing report and missing invoice hours are reported',()=>{
 assert.match(crewInvoiceHoursBlockReason({status:'missing_report',projects:[sampleShiftCheck({submittedShifts:0})]}),/ontbreken/);
 assert.match(crewInvoiceHoursBlockReason({status:'unverified',projects:[sampleShiftCheck({invoicedHours:null,differenceHours:null})]}),/Vul de factuururen/);
 assert.match(crewInvoiceHoursBlockReason({status:'unverified',projects:[]}),/Koppel het project/);
});
test('Outgoing customer hours do not read crew invoices',()=>{
 const sidebar=fs.readFileSync(path.join(__dirname,'../src/components/UnifiedSidebar.tsx'),'utf8');
 const outbound=fs.readFileSync(path.join(__dirname,'../src/components/BillingHours.tsx'),'utf8');
 assert.match(sidebar,/label:'Inkomende facturen'/);
 assert.match(sidebar,/label:'Uitgaande facturen'/);
 assert.match(outbound,/sheet.status==='submitted'/);
 assert.ok(!outbound.includes('crew_invoices'));
});


const {allInvoiceAttachmentsReviewed}=loadTypeScriptModule('src/lib/invoice-attachment-status.ts');
test('Mail with an invoice and a Lidl receipt closes only after receipt classification',()=>{
 const links=[{attachment_index:0,linked_invoice_id:'already-linked'}];
 assert.equal(allInvoiceAttachmentsReviewed(2,links,[]),false);
 assert.equal(allInvoiceAttachmentsReviewed(2,links,[{attachment_index:1}]),true);
});
test('Missing or duplicate attachment decisions never close a multi-PDF email',()=>{
 const links=[{attachment_index:0,linked_invoice_id:'already-linked'}];
 assert.equal(allInvoiceAttachmentsReviewed(3,links,[{attachment_index:1},{attachment_index:1}]),false);
 assert.equal(allInvoiceAttachmentsReviewed(0,links,[{attachment_index:1}]),false);
});
test('Unlinked extracted invoice and one receipt cannot prematurely close an email',()=>{
 assert.equal(allInvoiceAttachmentsReviewed(2,[{attachment_index:0,linked_invoice_id:null}],[{attachment_index:1}]),false);
});
test('Customer receipt costs are opt-in and distinct from incoming crew invoices',()=>{
 const src=fs.readFileSync(path.join(__dirname,'../src/app/api/planning/billing/receipt-costs/[id]/route.ts'),'utf8');
 const sidebar=fs.readFileSync(path.join(__dirname,'../src/components/UnifiedSidebar.tsx'),'utf8');
 assert.match(src,/action==='include'/);
 assert.match(src,/billing_status:action==='include'\?'included'/);
 assert.ok(!src.includes("from('crew_invoices')"));
 assert.match(sidebar,/label:'Inkomende facturen'/);
 assert.match(sidebar,/label:'Uitgaande facturen'/);
});


test('Kaj KOR invoice number takes precedence over exempt-from-VAT text',()=>{
 const source=[
  'Omschrijving Bedrag Totaal Btw',
  '1 x 11052 | 17.10 - 19.10 | Perrier-Jouët | De Oesterij € 382,50 € 382,50 0%',
  'Subtotaal € 382,50',
  '0% btw € 0,00',
  'Totaal € 382,50',
  "SHAKE 'N STYLE B.V.",
  'KJ Langendijk',
  'Laurens Reaellaan 39',
  '2024BC Haarlem',
  'kaj.langendijk@gmail.com',
  'KVK: 99034409',
  'Kenmerk: Factuur vrijgesteld van btw op grond van de',
  'kleineondernemersregeling (KOR).',
  'Factuurdatum: 20-10-2026',
  'Vervaldatum: 03-11-2026',
  'Factuur 2026-0025'
 ].join('\n');
 const recognized=recognizeInvoiceText(source,'2026-0025.pdf');
 assert.equal(recognized.invoice_number,'2026-0025');
 assert.equal(recognized.invoice_date,'2026-10-20');
 assert.equal(recognized.total_amount,382.50);
 assert.equal(recognized.supplier_name,'KJ Langendijk');
});
test('Kaj invoice 2026-0027 no longer recognizes vrijgesteld as invoice ID',()=>{
 const recognized=recognizeInvoiceText(
  'Kenmerk: Factuur vrijgesteld van btw op grond van de KOR.\nFactuurdatum: 29-10-2026\nFactuur 2026-0027\nTotaal € 120,00',
  '2026-0027.pdf');
 assert.equal(recognized.invoice_number,'2026-0027');
 assert.equal(recognized.invoice_date,'2026-10-29');
 assert.equal(recognized.total_amount,120);
});
test('Kaj invoice name and email propose an existing crew profile rather than guessing',()=>{
 const result=findCrewInvoiceMatch({
  supplierName:'KJ Langendijk',supplierEmail:null,
  detectedEmails:['kaj.langendijk@gmail.com'],
  documentText:'KJ Langendijk\\nkaj.langendijk@gmail.com\\nKVK: 99034409'
 },[{id:'kaj',full_name:'Kaj Langendijk',company_name:'KJ Langendijk',
  company_alias:null,invoice_email:'kaj.langendijk@gmail.com',
  email:'kaj@shakenstyle.com',rentman_email:null,login_email_override:null}]);
 assert.equal(result.suggestedCrewMemberId,'kaj');
});
test('Invoice overview has its own manual synchronization, separate from settings',()=>{
 const page=fs.readFileSync(path.join(__dirname,'../src/app/planning/crew-invoices/page.tsx'),'utf8');
 const route=fs.readFileSync(path.join(__dirname,'../src/app/api/crew/admin/invoice-sync/route.ts'),'utf8');
 assert.match(page,/InvoiceInboxSync/);
 assert.match(route,/synchronizeInvoiceInbox\(\{manual:true\}\)/);
 assert.match(route,/permissionAtLeast\(permission,'manage'\)/);
 assert.match(route,/Ongeldige herkomst/);
});


test('Project-aware hourly row is read without a clock when units and arithmetic agree',()=>{
 const source=[
  'Aantal Beschrijving Bedrag excl. btw',
  '6,5 uur 11071 | Catering bartender € 40,00 € 260,00',
  'Totaalbedrag excl. btw € 260,00'
 ].join('\n');
 const parsed=recognizeInvoiceProjects(source,'invoice.pdf',['11071']);
 assert.equal(parsed.lines[0].work_hours,6.5);
 assert.equal(parsed.lines[0].source,'pdf_text');
});
test('Do not infer work hours from fixed-price 1x service with a time window',()=>{
 const source=[
  'Omschrijving Bedrag Totaal Btw',
  '1x 11071 | 29.10 | Catering 12:00-15:00 € 120,00 € 120,00 0%',
  'Totaal € 120,00'
 ].join('\n');
 const parsed=recognizeInvoiceProjects(source,'2026-0027.pdf',['11071']);
 assert.equal(parsed.lines[0].work_hours,null);
 assert.match(parsed.notes.join(' '),/1x is geen uur/);
});
test('Read explicit hourly quantities and rates with mismatched arithmetic but never invent a project',()=>{
 const malformed=['Aantal Beschrijving Bedrag','6,5 uur 11071 | Catering bartender € 40,00 € 280,00',
  'Totaalbedrag excl. btw € 280,00'].join('\n');
 const withoutProject=['Aantal Beschrijving Bedrag','6,5 uur onbekend | Catering bartender € 40,00 € 260,00',
  'Totaalbedrag excl. btw € 260,00'].join('\n');
 assert.equal(recognizeInvoiceProjects(malformed,'invoice.pdf',['11071']).lines[0].work_hours,6.5);
 assert.equal(recognizeInvoiceProjects(malformed,'invoice.pdf',['11071']).lines[0].hourly_rate,40);
 assert.equal(auditInvoiceText(malformed,['11071']).verifiedTotal,false);
 assert.equal(recognizeInvoiceProjects(withoutProject,'invoice.pdf',['11071']).lines.length,0);
});

test('Partial reports do not produce a misleading hour difference',()=>{
 const result=compareInvoiceToShiftReports({
  crewMemberId:'luca',projectNumbers:['11057'],
  projectLines:[{project_number:'11057',work_hours:8,travel_hours:1,expenses_amount:5,source:'manual',evidence:null}],
  catalog:[{rentman_project_id:3578,project_number:'11057',project_name:'Demo'}],
  assignments:[
   {id:'a1',crew_member_id:'luca',rentman_project_id:3578,starts_at:'2026-10-21T08:00:00Z',ends_at:'2026-10-21T12:00:00Z'},
   {id:'a2',crew_member_id:'luca',rentman_project_id:3578,starts_at:'2026-10-22T08:00:00Z',ends_at:'2026-10-22T12:00:00Z'}
  ],
  reports:[{assignment_id:'a1',work_started_at:'2026-10-21T08:00:00Z',work_ended_at:'2026-10-21T12:00:00Z',
   break_minutes:0,travel_minutes:0,expenses_amount:0,status:'submitted'}],
  billing:[]
 });
 assert.equal(result.status,'missing_report');
 assert.equal(result.projects[0].reportedHours,4);
 assert.equal(result.projects[0].differenceHours,null);
 assert.equal(result.projects[0].travelDifferenceHours,null);
 assert.equal(result.projects[0].expensesDifference,null);
});


// The two anonymized layouts below mirror actual PDF structures without personal details.
const durationInvoice=[
 'Factuur',
 'Factuurnummer: 2026-08-01',
 'Factuurdatum: 27-11-2026',
 'Van:',
 'Example Crew - Mavolm',
 'Voorbeeldstraat 32',
 '2022 XE Haarlem',
 'KvK: 94986029',
 'Factuur aan:',
 "Shake 'N Style B.V.",
 'Klusvermelding: 11123 | 27.11 | Brand | Shelter Anniversary',
 'Datum Tijd Uren Uurtarief Subtotaal',
 '27-11-2026 17:00 - 22:30 5:30 € 27,00 € 148,50',
 'Totaal te betalen: € 148,50',
 'Totaal aantal uren: 5:30 uur (geen pauze)',
 'Vrijgesteld van btw door de Kleineondernemersregeling (KOR).'
].join('\n');

test('Timesheet-style freelancer invoice reads 5:30 as 5.5 hours, not 30',()=>{
 const parsed=recognizeInvoiceProjects(durationInvoice,'Shelter.pdf',['11123']);
 assert.equal(parsed.numbers.join(','),'11123');
 assert.equal(parsed.lines[0].work_hours,5.5);
 assert.equal(parsed.lines[0].expenses_amount,null);
});
test('Timesheet table alone establishes 5:30 when clock and pricing agree',()=>{
 const withoutSummary=durationInvoice.replace('Totaal aantal uren: 5:30 uur (geen pauze)','');
 const parsed=recognizeInvoiceProjects(withoutSummary,'Shelter.pdf',['11123']);
 assert.equal(parsed.lines[0].work_hours,5.5);
});
test('Supplier below standalone Van: is recognized without using recipient',()=>{
 const parsed=recognizeInvoiceText(durationInvoice,'Shelter.pdf');
 assert.equal(parsed.supplier_name,'Example Crew - Mavolm');
 assert.equal(parsed.invoice_number,'2026-08-01');
 assert.equal(parsed.invoice_date,'2026-11-27');
 assert.equal(parsed.total_amount,148.5);
});
test('Time ranges and malformed minute durations are not guessed as hours',()=>{
 const malformed=durationInvoice.replaceAll('5:30','5:75');
 const parsed=recognizeInvoiceProjects(malformed,'Shelter.pdf',['11123']);
 assert.equal(parsed.lines[0].work_hours,null);
 const clocksOnly='Klusvermelding: 11123\nTijd 17:00 - 22:30 uur\nTotaal € 148,50';
 assert.equal(recognizeInvoiceProjects(clocksOnly,'test.pdf',['11123']).lines[0].work_hours,null);
});
test('Normal decimal 7.25 hours and 30 uur remain valid',()=>{
 const regular=recognizeInvoiceProjects('Projectnummer: 11123\nTotaal aantal uren: 30 uur',
  'test.pdf',['11123']);
 assert.equal(regular.lines[0].work_hours,30);
});
const parkingInvoice=[
 'Example Bar Services',
 'Voorbeeldlaan 25',
 '2041 BS Zandvoort',
 'KvK-nummer: 12345678',
 'Factuurdatum: 23/11/2026',
 'Factuur: 2026110019',
 'Aantal Beschrijving Bedrag excl. btw Bedrag incl. btw',
 '7.25 11117 | 26.11 | Catering | Venue 17.15-00.30 € 217,50 € 263,18',
 'Stuksprijs: € 30,00',
 '1 Parkeren € 28,83 € 34,88',
 'Totaalbedrag excl. btw € 246,33',
 'Btw hoog (21.0%) € 51,73',
 'Totaalbedrag incl. btw € 298,06'
].join('\n');
test('Parking cost is the first excl-VAT amount, never the VAT-inclusive amount',()=>{
 const parsed=recognizeInvoiceProjects(parkingInvoice,'services.pdf',['11117']);
 assert.equal(parsed.lines[0].work_hours,7.25);
 assert.equal(parsed.lines[0].expenses_amount,28.83);
 assert.equal(parsed.lines[0].travel_hours,null);
 const summary=recognizeInvoiceText(parkingInvoice,'services.pdf');
 assert.equal(summary.total_amount,298.06);
});
test('Parking quantities do not get counted as hours',()=>{
 const parsed=recognizeInvoiceProjects(parkingInvoice,'services.pdf',['11117']);
 assert.equal(parsed.lines[0].work_hours,7.25);
});

test('Suggest a previously unknown freelancer by full name at start of supplier name',()=>{
 const crew=[
  {id:'mihail',full_name:'Mihail Ovedenski',company_name:null,company_alias:null,
   invoice_email:null,email:null,rentman_email:null,login_email_override:null},
  {id:'office',full_name:'Michael Goossens',company_name:null,company_alias:null,
   invoice_email:null,email:null,rentman_email:null,login_email_override:null}
 ];
 const result=findCrewInvoiceMatch({
  supplierName:'Mihail Ovedenski - Mavolm',supplierEmail:null,detectedEmails:[],
  documentText:'Van:\nMihail Ovedenski - Mavolm\nFactuur aan:\nShake N Style\nT.a.v. Michael Goossens'
 },crew);
 assert.equal(result.suggestedCrewMemberId,'mihail');
 assert.equal(result.strength,'possible');
});
test('Do not pick an office recipient whose name appears on a supplier invoice',()=>{
 const office={id:'office',full_name:'Michael Goossens',company_name:null,company_alias:null,
  invoice_email:null,email:null,rentman_email:null,login_email_override:null};
 const result=findCrewInvoiceMatch({
  supplierName:'Other Company B.V.',supplierEmail:null,detectedEmails:[],
  documentText:'Other Company\nFactuur aan:\nShake N Style\nT.a.v. Michael Goossens'
 },[office]);
 assert.equal(result.suggestedCrewMemberId,null);
});


test('The hourly rate from a dated 5:30 freelancer PDF row is retained',()=>{
 const parsed=recognizeInvoiceProjects(durationInvoice,'Shelter.pdf',['11123']);
 assert.equal(parsed.lines[0].work_hours,5.5);
 assert.equal(parsed.lines[0].hourly_rate,27);
});
test('Catering invoice: verify price from stuksprijs instead of gross amount',()=>{
 const parsed=recognizeInvoiceProjects(parkingInvoice,'services.pdf',['11117']);
 assert.equal(parsed.lines[0].hourly_rate,30);
 assert.equal(parsed.lines[0].expenses_amount,28.83);
});
function crewRateCheck({invoiceRate=35,invoiceHours=7.25,rates=[{crew_member_id:'freelancer',valid_from:'2026-01-01',hourly_rate_eur:35}],date='2026-11-26T14:00:00Z',otherInvoices=[]}={}){
 return compareInvoiceToShiftReports({
  crewMemberId:'freelancer',projectNumbers:['11117'],
  projectLines:[{project_number:'11117',work_hours:invoiceHours,hourly_rate:invoiceRate,travel_hours:null,expenses_amount:null,source:'pdf_text',evidence:'verified'}],
  catalog:[{rentman_project_id:1001,project_number:'11117',project_name:'Demo'}],
  assignments:[{id:'a',crew_member_id:'freelancer',rentman_project_id:1001,starts_at:date,ends_at:'2026-11-27T00:00:00Z'}],
  reports:[{assignment_id:'a',work_started_at:'2026-11-26T14:00:00Z',work_ended_at:'2026-11-26T21:15:00Z',break_minutes:0,
   travel_minutes:null,expenses_amount:null,status:'submitted'}],
  billing:[],agreements:rates,currentInvoiceId:'current',otherInvoices
 });
}
test('An agreed rate matches the invoice and permits approval when hours match',()=>{
 const result=crewRateCheck();
 assert.equal(result.projects[0].agreedHourlyRate,35);
 assert.equal(result.projects[0].invoicedHourlyRate,35);
 assert.equal(result.projects[0].rateStatus,'match');
 assert.equal(crewInvoiceHoursBlockReason(result),null);
});
test('An invoice with a higher hourly rate reports a difference even when worked hours match',()=>{
 const result=crewRateCheck({invoiceRate:40});
 assert.equal(result.projects[0].rateStatus,'difference');
 assert.equal(result.projects[0].hourlyRateDifference,5);
 assert.match(crewInvoiceHoursBlockReason(result),/Afwijkend uurtarief/);
});
test('Crew invoices without agreed or readable hourly rate cannot be auto-approved',()=>{
 assert.match(crewInvoiceHoursBlockReason(crewRateCheck({rates:[]})),/Geen afgesproken uurtarief/);
 assert.match(crewInvoiceHoursBlockReason(crewRateCheck({invoiceRate:null})),/niet bevestigd/);
});
test('A later rate agreement never changes the historical expected rate',()=>{
 const result=crewRateCheck({invoiceRate:35,rates:[
  {crew_member_id:'freelancer',valid_from:'2026-01-01',hourly_rate_eur:35},
  {crew_member_id:'freelancer',valid_from:'2026-12-01',hourly_rate_eur:40}
 ]});
 assert.equal(result.projects[0].agreedHourlyRate,35);
 assert.equal(result.projects[0].rateStatus,'match');
});
test('Crew administration replaces the scattered portal status and rate navigation',()=>{
 const sidebar=fs.readFileSync(path.join(__dirname,'../src/components/UnifiedSidebar.tsx'),'utf8');
 const admin=fs.readFileSync(path.join(__dirname,'../src/components/CrewProfilesManager.tsx'),'utf8');
 assert.match(sidebar,/label:'Crewadministratie'/);
 assert.ok(!sidebar.includes("label:'Crew-loginstatus'"));
 assert.match(admin,/Afgesproken uurtarief/);
 assert.match(admin,/Portaaltoegang en inloggen/);
});


test('Multi-line Van Andel style invoice reads €30/hour excl. btw for each project',()=>{
 const source=[
  'Factuur: 2026110014',
  'Aantal Beschrijving Bedrag excl. btw Bedrag incl. btw',
  '4 11071 | 29.10 | Cocktail Catering | Tuschinski 16.00-20.00',
  'Stuksprijs: € 30,00',
  '€ 120,00 € 145,20',
  '21% Btw',
  '4.75 Tobacco theater 18.45-23.30',
  'Stuksprijs: € 30,00',
  '€ 142,50 € 172,43',
  '21% Btw',
  '10.25 11060 | 07.11 | Catering | Party 16.30-02.45',
  'Stuksprijs: € 30,00',
  '€ 307,50 € 372,08',
  '21% Btw',
  'Totaalbedrag excl. btw € 570,00',
  'Btw hoog (21.0%) € 119,71',
  'Totaalbedrag incl. btw € 689,71'
 ].join('\n');
 const result=recognizeInvoiceProjects(source,'invoice.pdf',['11071','11060']);
 assert.equal(result.lines.find(x=>x.project_number==='11071').hourly_rate,30);
 assert.equal(result.lines.find(x=>x.project_number==='11060').hourly_rate,30);
 assert.equal(result.lines.find(x=>x.project_number==='11071').work_hours,4);
 assert.equal(result.lines.find(x=>x.project_number==='11060').work_hours,10.25);
 assert.match(result.notes.join(' '),/4,75 uur.*Tobacco/);
});
test('Read stated stuksprijs despite an incorrect multiplication; never use the VAT-inclusive amount as hourly price',()=>{
 const source=[
 'Aantal Beschrijving Bedrag excl. btw Bedrag incl. btw',
 '4 11071 | Catering | Tuschinski 16.00-20.00',
 'Stuksprijs: € 30,00',
 '€ 135,00 € 163,35',
 'Totaalbedrag excl. btw € 135,00'
 ].join('\n');
 const parsed=recognizeInvoiceProjects(source,'invoice.pdf',['11071']);
 assert.equal(parsed.lines[0].work_hours,4);
 assert.equal(parsed.lines[0].hourly_rate,30);
 assert.equal(auditInvoiceText(source,['11071']).verifiedTotal,false);
});


test('Already invoiced hours: same bartender, same project, same shift triggers overbilling warning',()=>{
 const otherInvoices=[{
  id:'previous',invoice_number:'2026110014',crew_member_id:'freelancer',status:'approved',
  project_lines:[{project_number:'11117',work_hours:7.25,hourly_rate:35,travel_hours:null,expenses_amount:null}]
 }];
 const check=crewRateCheck({otherInvoices});
 assert.equal(check.projects[0].previousInvoiceClaims.length,1);
 assert.equal(check.projects[0].cumulativeOverbilledHours,7.25);
 assert.match(crewInvoiceHoursBlockReason(check),/gezamenlijke factuururen/);
});
test('Different bartender on the same project is NOT considered an invoice duplicate',()=>{
 const otherInvoices=[{
  id:'other-crew-invoice',invoice_number:'OTHER-1',crew_member_id:'someone-else',status:'approved',
  project_lines:[{project_number:'11117',work_hours:7.25,hourly_rate:35}]
 }];
 const check=crewRateCheck({otherInvoices});
 assert.equal(check.projects[0].previousInvoiceClaims.length,0);
 assert.equal(crewInvoiceHoursBlockReason(check),null);
});
test('Rejected prior invoice does not produce false double-billed hours',()=>{
 const otherInvoices=[{
  id:'rejected',invoice_number:'REJECTED-1',crew_member_id:'freelancer',status:'rejected',
  project_lines:[{project_number:'11117',work_hours:7.25,hourly_rate:35}]
 }];
 const check=crewRateCheck({otherInvoices});
 assert.equal(check.projects[0].previousInvoiceClaims.length,0);
});
test('UI has exact archive link and optional invoice rejection reason',()=>{
 const admin=fs.readFileSync(path.join(__dirname,'../src/components/CrewInvoiceAdminList.tsx'),'utf8');
 const inbox=fs.readFileSync(path.join(__dirname,'../src/components/InvoiceInboxReview.tsx'),'utf8');
 assert.match(admin,/Reden \(optioneel\)/);
 assert.ok(!admin.includes("window.confirm('Factuur afkeuren"));
 assert.match(inbox,/Bestaande factuur bekijken/);
 assert.match(inbox,/Als duplicaat archiveren/);
});

test('An invoice awaiting correction is not counted as an active prior billing claim',()=>{
 const otherInvoices=[{
  id:'awaiting-correction',invoice_number:'OLD-1',crew_member_id:'freelancer',status:'correction_needed',
  project_lines:[{project_number:'11117',work_hours:7.25,hourly_rate:35}]
 }];
 const check=crewRateCheck({otherInvoices});
 assert.equal(check.projects[0].previousInvoiceClaims.length,0);
 assert.equal(crewInvoiceHoursBlockReason(check),null);
});


test('Two partial invoices on the same project are compared cumulatively to submitted shift hours',()=>{
 const otherInvoices=[{
  id:'first-part',invoice_number:'PART-1',crew_member_id:'freelancer',status:'approved',
  project_lines:[{project_number:'11117',work_hours:3,hourly_rate:35}]
 }];
 const check=crewRateCheck({invoiceHours:4.25,otherInvoices});
 assert.equal(check.projects[0].invoicedHours,4.25);
 assert.equal(check.projects[0].totalSubmittedHours,7.25);
 assert.equal(check.projects[0].differenceHours,0);
 assert.equal(crewInvoiceHoursBlockReason(check),null);
});


test('Reject and archive use an inline explanation, never a native prompt',()=>{
 const inbox=fs.readFileSync(path.join(__dirname,'../src/components/InvoiceInboxReview.tsx'),'utf8');
 const approval=fs.readFileSync(path.join(__dirname,'../src/components/CrewInvoiceAdminList.tsx'),'utf8');
 assert.equal(inbox.includes('window.prompt('),false);
 assert.match(inbox,/Archiveren bevestigen/);
 assert.match(inbox,/errorEmailId===mail.id/);
 assert.match(approval,/invoiceProcessMessage error/);
});
test('Previously forwarded invoices remain non-rejectable',()=>{
 const inv={status:'approved',approved_first_by:'bas',approved_second_by:'michael',
  approval_policy_one:'bas',approval_policy_two:'michael',forward_attempted_at:null,
  forwarded_at:'2026-12-10T12:00:00Z'};
 assert.equal(canDeclineInvoice(inv,'bas',true,'bas','michael'),false);
});


test('Archive and reject state update locally instead of reloading the full invoice report',()=>{
 const review=fs.readFileSync(path.join(__dirname,'../src/components/InvoiceInboxReview.tsx'),'utf8');
 const approval=fs.readFileSync(path.join(__dirname,'../src/components/CrewInvoiceAdminList.tsx'),'utf8');
 assert.match(review,/setHiddenEmailIds/);
 assert.match(approval,/setHiddenIds/);
 assert.match(approval,/invoiceDecisionOverlay/);
 assert.match(approval,/>Afkeuren<\/button>/);
 assert.match(review,/if\(payload.action==='archive'\)[\s\S]*?else router.refresh\(\)/);
});
test('Vercel Git autodeploy is disabled in pending release config',()=>{
 const config=JSON.parse(fs.readFileSync(path.join(__dirname,'../vercel.json'),'utf8'));
 assert.equal(config.git.deploymentEnabled,false);
});


const {auditInvoiceText}=loadTypeScriptModule('src/lib/invoice-line-audit.ts');
const monamFixture=[
 'Omschrijving Bedrag Totaal Btw',
 '06:00 Gewerkte uren','Datum: 6 november 2026','€ 30,00 € 180,00 21%',
 '05:30 Gewerkte uren','Datum: 7 november 2026','€ 30,00 € 165,00 21%',
 '140 x Kilometervergoeding','Datum: 6 november 2026','€ 0,23 € 32,20 21%',
 '70 x Kilometervergoeding','Datum: 7 november 2026','€ 0,23 € 16,10 21%',
 '1 x Aardbeien Nederland','Datum: 7 november 2026','€ 10,43 € 10,43 9%',
 'Subtotaal € 403,73','21% btw over € 393,30 € 82,59',
 '9% btw over € 10,43 € 0,94','Totaal € 487,26',
 'Kenmerk: 11059 | 06.11 & 07.11 | Macallan | Bentley'
].join('\n');
const jurrFixture=[
 'Aantal Beschrijving Bedrag excl. btw Bedrag incl. btw',
 '1 Parkeren € 36,60 € 44,29','21% Btw',
 '15.25 11113 | 10.12 | Cocktailcatering | Clayton | Rotterdam 12.15 - 03.30',
 'Stuksprijs: € 30,00','€ 457,50 € 553,58','21% Btw',
 'Totaalbedrag excl. btw € 494,10','Btw hoog (21.0%) € 103,77',
 'Totaalbedrag incl. btw € 597,87'
].join('\n');
test('Casper MONAM: actual PDF hours, mixed VAT, mileage and strawberries are itemized',()=>{
 const x=auditInvoiceText(monamFixture,['11059'],487.26);
 assert.equal(x.workHours,11.5);
 assert.equal(x.hourlyRate,30);
 assert.equal(x.expenses,58.73);
 assert.equal(x.lines.filter(l=>l.kind==='kilometres').length,2);
 assert.equal(x.lines.filter(l=>l.kind==='goods').length,1);
 assert.equal(x.net,403.73);
 assert.equal(x.vat,83.53);
 assert.equal(x.gross,487.26);
 assert.equal(x.verifiedTotal,true);
 const p=recognizeInvoiceProjects(monamFixture,'monam.pdf',['11059']);
 assert.equal(p.lines[0].work_hours,11.5);
 assert.equal(p.lines[0].hourly_rate,30);
 assert.equal(p.lines[0].expenses_amount,58.73);
});
test('Van Andel: parking BEFORE work hours is recognized in its net amount',()=>{
 const x=auditInvoiceText(jurrFixture,['11113'],597.87);
 assert.equal(x.verifiedTotal,true);
 assert.equal(x.hourlyRate,30);
 assert.equal(x.workHours,15.25);
 assert.equal(x.expenses,36.60);
 const p=recognizeInvoiceProjects(jurrFixture,'jurr.pdf',['11113']);
 assert.equal(p.lines[0].work_hours,15.25);
 assert.equal(p.lines[0].expenses_amount,36.6);
});
test('MONAM 08:15 duration is 8.25 hours, not an arbitrary time string',()=>{
 const s=['Omschrijving Bedrag Totaal Btw','08:15 Gewerkte uren',
  '€ 30,00 € 247,50 21%','Subtotaal € 247,50',
  '21% btw € 51,98','Totaal € 299,48','Kenmerk: 11076 | Catering'].join('\n');
 const x=auditInvoiceText(s,['11076'],299.48);
 assert.equal(x.workHours,8.25);
 assert.equal(x.verifiedTotal,true);
});
test('No project is invented for an unlabeled Tobacco Theater line',()=>{
 const s=['Aantal Beschrijving Bedrag excl. btw Bedrag incl. btw',
  '4 11071 | Catering | Tuschinski 16.00-20.00','Stuksprijs: € 30,00','€ 120,00 € 145,20',
  '4.75 Tobacco theater 18.45-23.30','Stuksprijs: € 30,00','€ 142,50 € 172,43',
  '10.25 11060 | Catering | Party 16.30-02.45','Stuksprijs: € 30,00','€ 307,50 € 372,08',
  'Totaalbedrag excl. btw € 570,00','Btw hoog (21.0%) € 119,71','Totaalbedrag incl. btw € 689,71'
 ].join('\n');
 const x=auditInvoiceText(s,['11071','11060'],689.71);
 assert.equal(x.verifiedTotal,true);
 assert.equal(x.lines.filter(l=>l.kind==='hours'&&l.projectNumber===null).length,1);
});
test('A mismatching subtotal cannot become a verified invoice',()=>{
 const x=auditInvoiceText(monamFixture.replace('Subtotaal € 403,73','Subtotaal € 405,73'),['11059'],487.26);
 assert.equal(x.verifiedTotal,false);
 assert.equal(x.status,'partial');
});
test('1x fixed-price services do not establish paid work hours',()=>{
 const s=['Omschrijving Bedrag Totaal Btw','1 x 11071 | Catering | Tuschinski € 120,00 € 120,00 0%',
  'Subtotaal € 120,00','0% btw € 0,00','Totaal € 120,00'].join('\n');
 assert.equal(auditInvoiceText(s,['11071'],120).workHours,null);
 assert.equal(recognizeInvoiceProjects(s,'invoice.pdf',['11071']).lines[0].work_hours,null);
});

test('Never call totals verified when the source PDF itself lacks a total',()=>{
 const stripped=monamFixture.replace('Totaal € 487,26','');
 const result=auditInvoiceText(stripped,['11059'],487.26);
 assert.equal(result.verifiedTotal,false);
 assert.equal(result.status,'partial');
});

test('Never give unlabelled hours to a known project when another work row is project-labelled',()=>{
 const s=['Aantal Beschrijving Bedrag excl. btw Bedrag incl. btw',
 '4 11071 | Catering | Tuschinski 16.00-20.00','Stuksprijs: € 30,00','€ 120,00 € 145,20',
 '10.25 onbekend | Catering | Bar 16.30-02.45','Stuksprijs: € 30,00','€ 307,50 € 372,08',
 'Totaalbedrag excl. btw € 427,50','Btw hoog (21.0%) € 89,78','Totaalbedrag incl. btw € 517,28'].join('\n');
 const a=auditInvoiceText(s,['11071'],517.28);
 assert.equal(a.lines.find(x=>x.kind==='hours'&&x.projectNumber===null)?.quantity,10.25);
 const p=recognizeInvoiceProjects(s,'invoice.pdf',['11071']);
 assert.equal(p.lines[0].work_hours,4);
});


test('Casper MONAM invoice prefers PDF total over year in due date and payment instruction',()=>{
 const source=[
  'Omschrijving Bedrag Totaal Btw',
  '08:15 Gewerkte uren',
  'Periode: 10 december - 11 december 2026',
  '€ 30,00 € 247,50 21%',
  'Subtotaal € 247,50','21% btw € 51,98','Totaal € 299,48',
  'Factuurdatum: 11-12-2026','Vervaldatum: 25-12-2026',
  'Factuur 202612113080',
  'Gelieve het factuurbedrag van € 299,48 over te maken vóór 25-12-2026.'
 ].join('\n');
 const invoice=recognizeInvoiceText(source,'202612113080.pdf');
 assert.equal(invoice.total_amount,299.48);
 const audit=auditInvoiceText(source,['11076'],null);
 assert.equal(audit.gross,299.48);
 assert.equal(audit.verifiedTotal,true);
 const wrongOldAmount=auditInvoiceText(source,['11076'],2026);
 assert.equal(wrongOldAmount.verifiedTotal,false);
});
test('Payment instruction fallback chooses explicit euro amount, not the due-date year',()=>{
 const source='Factuur 202612113080\nGelieve het factuurbedrag van € 299,48 over te maken vóór 25-12-2026.';
 assert.equal(recognizeInvoiceText(source,'202612113080.pdf').total_amount,299.48);
});
test('Invoice year without an amount is not taken from a payment instruction',()=>{
 const source='Factuur 202612113080\nGelieve dit factuurbedrag over te maken vóór 25-12-2026.';
 assert.equal(recognizeInvoiceText(source,'202612113080.pdf').total_amount,null);
});
test('Invoice overview distinguishes financial verification, correction and missing shift data visually',()=>{
 const ui=fs.readFileSync(path.join(__dirname,'../src/components/InvoiceInboxReview.tsx'),'utf8');
 const page=fs.readFileSync(path.join(__dirname,'../src/app/planning/crew-invoices/page.tsx'),'utf8');
 assert.match(ui,/invoiceAuditStatus--/);
 assert.match(ui,/invoiceAuditShift--/);
 assert.match(ui,/Herkenningsfout hersteld/);
 assert.match(page,/recognition_total_amount/);
 assert.match(page,/auditInvoiceText\(String\(e\.text_preview\|\|''\),\(e\.project_numbers\|\|\[\]\) as string\[\],null\)/);
});


test('Compact invoice inbox renders one collapsed row per PDF and only loads details on expand',()=>{
 const s=fs.readFileSync(path.join(__dirname,'../src/components/InvoiceInboxReview.tsx'),'utf8');
 assert.match(s,/const inboxRows=visibleEmails\.flatMap/);
 assert.match(s,/mail\.attachments\.map\(\(file,index\)/);
 assert.match(s,/const \[expanded,setExpanded\]=useState<string\|null>\(null\)/);
 assert.match(s,/isExpanded&&<div id=\{'invoice-queue-'/);
 assert.match(s,/Andere actie: bonnetje of duplicaat/);
 assert.match(s,/E-mail archiveren/);
 assert.match(s,/Koppelen aan bartender/);
});
test('Reject remains optional while corrective email requires a reason',()=>{
 const c=fs.readFileSync(path.join(__dirname,'../src/components/CrewInvoiceAdminList.tsx'),'utf8');
 const api=fs.readFileSync(path.join(__dirname,'../src/app/api/crew/admin/invoices/[id]/reject/route.ts'),'utf8');
 assert.match(c,/decision==='correct'&&reason\.trim\(\)\.length<8/);
 assert.match(c,/Reden \(optioneel\)/);
 assert.ok(!api.includes('reason.length<8'));
});
test('Compact invoice rows preserve amount and shift error color distinctions',()=>{
 const s=fs.readFileSync(path.join(__dirname,'../src/components/InvoiceInboxReview.tsx'),'utf8');
 const css=fs.readFileSync(path.join(__dirname,'../src/app/globals.css'),'utf8');
 assert.match(s,/invoiceQueueFlag--/);
 assert.match(s,/amountMismatch\?'danger'/);
 assert.match(s,/shiftDifference\?'danger'/);
 assert.match(css,/\.invoiceQueueFlag--success/);
 assert.match(css,/\.invoiceQueueFlag--warning/);
 assert.match(css,/\.invoiceQueueFlag--danger/);
});

const identity=loadTypeScriptModule('src/lib/invoice-identity.ts');
const exampleV2=[
 'Examplebar Examplebar','A.B. Jansen','Voorbeeldweg 15','1025DE Amsterdam','KVK: 12345678','BTW: NL001234567B01','Bank: NL12 TEST 0123 4567 89',
 'SHAKENSTYLE B.V.','T.a.v. Office Employee','Factuur','Factuurnummer: 2026001 Factuurdatum: 11-12-2026','Vervaldatum: 11-01-2027',
 'Omschrijving Aantal Bedrag ex. Btw Btw Totaal','ex. Btw','11002 | 04.09 | Catering | Event A','| 18:30-02:00','7,5 €25 21% 187,5','11088 | 10.12 | Catering | Event B |','19:20-02:20','7 €25 21% 175',
 'Subtotaal','Totaal btw 21%','€362,5','€76,12','Totaal incl. Btw €438,62'
].join('\n');
const personV2={id:'a',full_name:'Anna Jansen',company_name:null,company_alias:null,invoice_email:null,email:null,rentman_email:null,login_email_override:null};
test('Duplicated issuer heading, split table, overnight hours and fractional amounts',()=>{
 const fields=recognizeInvoiceText(exampleV2,'invoice.pdf');
 assert.equal(fields.supplier_name,'Examplebar');assert.equal(fields.total_amount,438.62);
 const result=recognizeInvoiceProjects(exampleV2,'invoice.pdf',['11002','11088']);
 assert.equal(result.lines[0].work_hours,7.5);assert.equal(result.lines[0].hourly_rate,25);
 assert.equal(result.lines[1].work_hours,7);assert.equal(result.lines[1].hourly_rate,25);
});
test('Initials in issuer block and project planning suggest existing crew member',()=>{
 const result=findCrewInvoiceMatch({supplierName:'Examplebar',supplierEmail:null,detectedEmails:[],documentText:exampleV2,plannedMemberIds:['a']},[personV2]);
 assert.equal(result.suggestedCrewMemberId,'a');assert.equal(result.strength,'possible');
});
test('Never identify crew from planning alone or the recipient block',()=>{
 const result=findCrewInvoiceMatch({supplierName:'Examplebar',supplierEmail:null,detectedEmails:[],documentText:exampleV2,plannedMemberIds:['b']},[{...personV2,id:'b',full_name:'Office Employee'}]);
 assert.equal(result.suggestedCrewMemberId,null);
});
test('Learn from approved historical invoice identifiers, not a company alias',()=>{
 assert.equal(identity.historicalMatches(exampleV2,[{memberId:'a',text:exampleV2.replace('Examplebar','Other trading name')}]).join(','),'a');
 const result=findCrewInvoiceMatch({supplierName:'Other trading name',supplierEmail:null,detectedEmails:[],historicalMemberIds:['a']},[personV2]);
 assert.equal(result.strength,'strong');assert.equal(result.suggestedCrewMemberId,'a');
});
test('Local recognition checks the complete split-table invoice total',()=>{
 const audit=auditInvoiceText(exampleV2,['11002','11088'],438.62);
 assert.equal(audit.net,362.5);assert.equal(audit.vat,76.12);
 assert.equal(audit.workHours,14.5);assert.equal(audit.verifiedTotal,true);
});
test('Invoice processor does not depend on paid AI and upgrades unreviewed PDFs once',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../src/lib/invoice-pdf-extraction.ts'),'utf8');
 assert.doesNotMatch(source,/readInvoiceWithAi|AI_GATEWAY|OPENAI_API_KEY/);
 assert.match(source,/recognition_version/);
 assert.match(source,/!e.reviewed_at/);
 assert.match(source,/existing\?\.status==='linked'/);
});

test('Missing assignments and missing reports warn without blocking ordinary approval',()=>{
 for(const project of [sampleShiftCheck({status:'missing_assignment',plannedShifts:0,submittedShifts:0,differenceHours:null}),sampleShiftCheck({status:'missing_report',submittedShifts:0,differenceHours:null})]){
  const review=crewInvoiceApprovalReview({status:'difference',projects:[project]});
  assert.ok(review.warnings.length);assert.equal(review.differences.length,0);
  assert.equal(invoiceDifferencesConfirmed(review,undefined),true);
 }
});
test('Unregistered rates are warnings; actual rate differences require exact acknowledgement',()=>{
 const missing=crewInvoiceApprovalReview(crewRateCheck({rates:[]}));
 assert.equal(missing.differences.length,0);assert.ok(missing.warnings.length);
 const different=crewInvoiceApprovalReview(crewRateCheck({invoiceRate:40}));
 assert.equal(different.differences.length,1);
 assert.equal(invoiceDifferencesConfirmed(different,undefined),false);
 assert.equal(invoiceDifferencesConfirmed(different,true),false);
 assert.equal(invoiceDifferencesConfirmed(different,['old discrepancy']),false);
 assert.equal(invoiceDifferencesConfirmed(different,different.differences),true);
});
test('Actual discrepancies from multiple projects are not hidden by missing evidence',()=>{
 const result=crewInvoiceApprovalReview({status:'difference',projects:[
  sampleShiftCheck({status:'missing_assignment',plannedShifts:0,submittedShifts:0,differenceHours:null}),
  sampleShiftCheck({projectNumber:'11060',invoicedHours:7,differenceHours:1,rateStatus:'difference',invoicedHourlyRate:40,agreedHourlyRate:30}),
  sampleShiftCheck({projectNumber:'11061',invoicedExpenses:20,reportedExpenses:10,expensesDifference:10})
 ]});
 assert.equal(result.warnings.length,1);assert.equal(result.differences.length,3);
 assert.equal(invoiceDifferencesConfirmed(result,result.differences.slice(1)),false);
 assert.equal(invoiceDifferencesConfirmed(result,[...result.differences].reverse()),true);
});
test('Approval button remains enabled and server rechecks discrepancies on both approvals',()=>{
 const ui=fs.readFileSync(path.join(__dirname,'../src/components/CrewInvoiceAdminList.tsx'),'utf8');
 const api=fs.readFileSync(path.join(__dirname,'../src/app/api/crew/admin/invoices/[id]/approve/route.ts'),'utf8');
 assert.doesNotMatch(ui,/Boolean\(shiftHoursBlock\)/);
 assert.match(ui,/Afwijkingen bevestigen & goedkeuren/);
 assert.match(api,/invoiceDifferencesConfirmed\(approvalReview,body\?\.confirmedDifferences\)/);
 assert.match(api,/first_approved[^\n]+reviewAudit/);assert.match(api,/second_approved[^\n]+reviewAudit/);
 assert.match(api,/invoice\.approved_first_by===user\.id/);assert.match(api,/\.is\('approved_second_by',null\)/);
});

test('Saved short trade name recognizes a delimited supplier heading despite a different first name',()=>{
 const member={id:'crew-trade',full_name:'Alex Example',company_name:'Abcde',company_alias:null,invoice_email:null,email:null,rentman_email:null,login_email_override:null};
 const input={supplierName:'Alexander Example - Abcde',supplierEmail:null,detectedEmails:[],documentText:'Van:\nAlexander Example - Abcde\nFactuur aan:\nOffice'};
 const match=findCrewInvoiceMatch(input,[member]);
 assert.equal(match.suggestedCrewMemberId,member.id);
 assert.equal(match.strength,'possible');
 const unrelated=findCrewInvoiceMatch({...input,supplierName:'Different - Abcdef',documentText:'Van:\nDifferent - Abcdef'},[member]);
 assert.equal(unrelated.suggestedCrewMemberId,null);
});
test('Unrecognized bartender is marked red in both incoming invoice overview and details',()=>{
 const ui=fs.readFileSync(path.join(__dirname,'../src/components/InvoiceInboxReview.tsx'),'utf8');
 const css=fs.readFileSync(path.join(__dirname,'../src/app/globals.css'),'utf8');
 assert.match(ui,/crewNotRecognized&&<span className="invoiceQueueFlag invoiceQueueFlag--danger">Afzender controleren/);
 assert.match(ui,/invoiceQuickCrewMissing/);
 assert.match(ui,/!displayName&&!knownSupplier/);
 assert.match(css,/\.invoiceQuickCrewMissing strong/);
});

const {matchInvoiceHistory,historyInvoiceUrl}=loadTypeScriptModule('src/lib/invoice-history.ts');
test('History checks same crew only, across project, number, amount and rejected invoices',()=>{
 const input={id:'current',crew_member_id:'crew1',invoice_number:' ABC-1 ',total_amount:375.50,project_numbers:['11121']};
 const row=(id,extra={})=>({id,crew_member_id:'crew1',invoice_number:'old',status:'approved',total_amount:10,project_numbers:[],...extra});
 const matches=matchInvoiceHistory(input,[row('current',{invoice_number:'abc-1'}),row('other',{crew_member_id:'crew2',invoice_number:'abc-1',total_amount:375.50,project_numbers:['11121']}),row('number',{invoice_number:'abc-1',status:'rejected'}),row('project',{project_numbers:['11121']}),row('amount',{total_amount:'375.50'}),row('unrelated')]);
 assert.equal(matches.length,3);assert.equal(matches[0].id,'number');assert.equal(matches.find(x=>x.id==='project').overlap[0],'11121');assert.equal(matches.find(x=>x.id==='amount').sameAmount,true);
 assert.match(historyInvoiceUrl(matches[0]),/view=archive&invoice=number/);
});
test('Book uses original protected PDF links, separate steps, fixed footer, and explicit success navigation',()=>{
 const book=fs.readFileSync(path.join(__dirname,'../src/components/InvoiceBook.tsx'),'utf8');
 const inbox=fs.readFileSync(path.join(__dirname,'../src/components/InvoiceInboxReview.tsx'),'utf8');
 const approval=fs.readFileSync(path.join(__dirname,'../src/components/CrewInvoiceAdminList.tsx'),'utf8');
 const page=fs.readFileSync(path.join(__dirname,'../src/app/planning/crew-invoices/page.tsx'),'utf8');
 assert.match(book,/Niet-opgeslagen wijzigingen/);assert.match(book,/invoiceBookFooter/);assert.match(book,/createPortal/);
 assert.match(inbox,/book\.finish\(keys\)/);assert.match(approval,/book\.finish\(\[id\]/);
 assert.match(page,/effectiveMatches/);assert.match(page,/row\.crew_member_id===match\.suggestedCrewMemberId/);
 assert.match(inbox,/action:'classify',kind:'ignored',note:'Duplicaat/);
});
test('History is refreshed on approval server and project/amount warnings do not reject registration',()=>{
 const api=fs.readFileSync(path.join(__dirname,'../src/app/api/crew/admin/invoices/[id]/approve/route.ts'),'utf8');
 const link=fs.readFileSync(path.join(__dirname,'../src/app/api/crew/admin/invoice-extraction/[id]/route.ts'),'utf8');
 assert.match(api,/await loadInvoiceHistory/);assert.match(api,/approvalReview\.warnings\.push/);
 assert.match(link,/history\.filter\(m=>m\.sameNumber\)/);
});

test('Rejected number can be replaced only after explicit confirmation; live numbers remain unique',()=>{
 const api=fs.readFileSync(path.join(__dirname,'../src/app/api/crew/admin/invoice-extraction/[id]/route.ts'),'utf8');
 const sql=fs.readFileSync(path.join(__dirname,'../docs/invoice-corrected-number-index.sql'),'utf8');
 assert.match(api,/sameNumbers\.every\(m=>m\.canReplace\)&&body\.replaceRejected===true/);
 assert.match(api,/createHash\('sha256'\)/);assert.match(sql,/status is distinct from 'rejected'/);
 const [m]=matchInvoiceHistory({crew_member_id:'c',invoice_number:'X' },[{id:'old',crew_member_id:'c',invoice_number:'X',status:'rejected',forwarded_at:'2026-01-01'}]);
 assert.equal(m.canReplace,false);
});
test('Explicit issuer block after invoice heading excludes the recipient identity',()=>{
 const x=identity.invoiceIdentifiers('Factuur\nFactuurnummer: 12\nVan:\nA Example\nKvK: 12345678\nFactuur aan:\nOther\nKvK: 87654321');
 assert.equal(x.join(','),'kvk:12345678');
});
test('Unique planned surname with matching initial suggests but never strongly verifies nickname',()=>{
 const member={id:'planned',full_name:'Alex Example',company_name:null,company_alias:null,invoice_email:null,email:null,rentman_email:null,login_email_override:null};
 const input={supplierName:'Alexander Example - Trade',supplierEmail:null,detectedEmails:[],documentText:'Factuur\nVan:\nAlexander Example - Trade\nKvK: 12345678\nFactuur aan:\nOffice',plannedMemberIds:['planned']};
 assert.equal(findCrewInvoiceMatch(input,[member]).suggestedCrewMemberId,'planned');
 assert.equal(findCrewInvoiceMatch(input,[member]).strength,'possible');
 assert.equal(findCrewInvoiceMatch({...input,plannedMemberIds:[]},[member]).suggestedCrewMemberId,null);
});
test('Explicit KOR invoice checks dated labor, parking and zero VAT without guessing tax',()=>{
 const text='Klusvermelding: 11121 | Catering\nDatum Tijd Uren Uurtarief Subtotaal\n12-12-2026 16:00 - 05:00 13:00 € 27,00 € 351,00\nParkeerkosten € 24,50\nTotaal te betalen: € 375,50\nDeze factuur is vrijgesteld van btw op grond van de Kleineondernemersregeling (KOR).';
 const x=auditInvoiceText(text,['11121'],375.5);
 assert.equal(x.verifiedTotal,true);assert.equal(x.workHours,13);assert.equal(x.expenses,24.5);assert.equal(x.vat,0);assert.equal(x.gross,375.5);
 assert.equal(auditInvoiceText(text.split('\n').slice(0,-1).join('\n'),['11121'],375.5).verifiedTotal,false);
});

test('The book displays secondary actions in a fixed footer and preserves protected direct invoice links',()=>{
 const book=fs.readFileSync(path.join(__dirname,'../src/components/InvoiceBook.tsx'),'utf8');
 const page=fs.readFileSync(path.join(__dirname,'../src/app/planning/crew-invoices/page.tsx'),'utf8');
 const css=fs.readFileSync(path.join(__dirname,'../src/app/planning/crew-invoices/invoice-office.css'),'utf8');
 assert.match(book,/invoiceBookInlineActions/);assert.doesNotMatch(book,/invoiceBookOtherMenu/);assert.match(book,/createPortal/);assert.match(page,/if\(targetId\).*select\('status'\)/);
 assert.match(css,/min-height:40px!important/);assert.match(css,/min-height:44px!important/);
});

test('Manually confirmed supplier identity remains a possible match even if financial invoice was rejected',()=>{
 const m={id:'crew',full_name:'Alex Example',company_name:null,company_alias:null,invoice_email:null,email:null,rentman_email:null,login_email_override:null};
 const input={supplierName:'Unknown trade name',supplierEmail:null,detectedEmails:[],confirmedMemberIds:['crew']};
 assert.equal(findCrewInvoiceMatch(input,[m]).suggestedCrewMemberId,'crew');
 assert.equal(findCrewInvoiceMatch(input,[m]).strength,'possible');
 assert.equal(findCrewInvoiceMatch({...input,historicalMemberIds:['different']},[m]).strength,'ambiguous');
});

const {normalizeInvoiceRentmanShifts}=loadTypeScriptModule('src/lib/invoice-rentman-planning.ts');
test('Rentman personal overnight assignment keeps date, crew identity, and duration in minutes',()=>{
 const rows=[{id:1,crewmember:{id:42},function:{name:'Bartender',usageperiod_start:'2026-01-01T17:00:00+01:00'},planperiod_start:'2026-01-01T15:55:00+01:00',planperiod_end:'2026-01-02T05:00:00+01:00'},{id:2,crewmember:{id:43},planperiod_start:'2026-01-01T15:55:00+01:00',planperiod_end:'2026-01-02T05:00:00+01:00'}];
 const result=normalizeInvoiceRentmanShifts([...rows,rows[0]],42);
 assert.equal(result.length,1);assert.equal(result[0].minutes,785);assert.equal(result[0].startsAt,rows[0].planperiod_start);
});
test('Rentman planning never invents personal times from function times or unzoned strings',()=>{
 const result=normalizeInvoiceRentmanShifts([{id:1,crewmember:'/crew/42',function:{usageperiod_start:'2026-01-01T10:00:00+01:00'},planperiod_start:'2026-01-01 10:00:00',planperiod_end:null}],42);
 assert.equal(result.length,1);assert.equal(result[0].startsAt,null);assert.equal(result[0].minutes,null);
});
test('Personal Rentman planning is informational in both invoice stages and restricted to billing viewers',()=>{
 const inbox=fs.readFileSync(path.join(__dirname,'../src/components/InvoiceInboxReview.tsx'),'utf8');
 const approval=fs.readFileSync(path.join(__dirname,'../src/components/CrewInvoiceAdminList.tsx'),'utf8');
 const api=fs.readFileSync(path.join(__dirname,'../src/app/api/crew/admin/invoice-planning/route.ts'),'utf8');
 const panel=fs.readFileSync(path.join(__dirname,'../src/components/InvoiceRentmanPlanning.tsx'),'utf8');
 assert.match(inbox,/<InvoiceRentmanPlanning memberId=\{memberId\}/);
 assert.match(approval,/<InvoiceRentmanPlanning memberId=\{inv\.crew_member_id\}/);
 assert.match(api,/permissionAtLeast\(permission,'view'\)/);
 const server=fs.readFileSync(path.join(__dirname,'../src/lib/invoice-rentman-planning-server.ts'),'utf8');
 assert.match(server,/next\.origin!==origin/);
 assert.match(panel,/Geen bewijs van gewerkte uren/);
});

test('Project control displays planning, invoice and reports together with detailed evidence still accessible',()=>{
 const planning=fs.readFileSync(path.join(__dirname,'../src/components/InvoiceRentmanPlanning.tsx'),'utf8');
 const approval=fs.readFileSync(path.join(__dirname,'../src/components/CrewInvoiceAdminList.tsx'),'utf8');
 const history=fs.readFileSync(path.join(__dirname,'../src/components/InvoiceHistoryPanel.tsx'),'utf8');
 assert.match(planning,/invoiceProjectMetrics/);assert.match(planning,/Verschil planning/);assert.match(planning,/invoiceProjectReportDetails/);assert.match(planning,/<InvoiceShiftComparison comparison=\{updatedComparison\}/);
 assert.equal((approval.match(/<InvoiceRentmanPlanning /g)||[]).length,1);
 assert.match(approval,/comparison=\{editId===inv.id\?undefined:review\}/);assert.match(approval,/approvalReview\.differences/);
 assert.match(history,/invoiceHistoryPanelClear/);
});

const {mergeApprovalState,hasOwnApproval}=loadTypeScriptModule('src/lib/invoice-approval-state.ts');
test('Persisted first approval immediately wins over stale list; newer corrections remain authoritative',()=>{
 const row={id:'a',status:'received',updated_at:'2026-01-01T10:00:00Z',approved_first_by:null,approved_second_by:null,approval_policy_one:null,approval_policy_two:null,forward_attempted_at:null,forwarded_at:null,forward_error:null,name:'Example'};
 const saved={...row,status:'in_review',updated_at:'2026-01-01T10:01:00Z',approved_first_by:'a1',approval_policy_one:'a1',approval_policy_two:'a2'};
 const merged=mergeApprovalState(row,saved);
 assert.equal(merged.status,'in_review');assert.equal(hasOwnApproval(merged,'a1'),true);assert.equal(hasOwnApproval(merged,'a2'),false);
 assert.equal(hasOwnApproval(mergeApprovalState({...row,status:'correction_needed',updated_at:'2026-01-01T10:02:00Z'},saved),'a1'),false);
 assert.equal(mergeApprovalState(row,{...saved,id:'other'}),row);
});
test('Approval API returns persisted state and a replay is read-only before the sending path',()=>{
 const api=fs.readFileSync(path.join(__dirname,'../src/app/api/crew/admin/invoices/[id]/approve/route.ts'),'utf8');
 const ui=fs.readFileSync(path.join(__dirname,'../src/components/CrewInvoiceAdminList.tsx'),'utf8');
 assert.match(api,/approvalState:updated/);assert.match(api,/approvalState:forwarded/);
 assert.ok(api.indexOf('if(hasOwnApproval(invoice,user.id)')<api.indexOf("const {data:updated,error}"));
 assert.match(ui,/mergeApprovalState\(inv,savedApprovals\[inv.id\]\)/);
 assert.match(ui,/!hasOwnApproval\(inv,currentUserId\)/);assert.match(ui,/if\(!canManage\|\|inFlight.current\)return/);
});

test('Rentman retains single and compound middle names for existing crew',()=>{
 assert.equal(normalizeRentmanCrew({id:42,firstname:'Test',middle_name:' van ',lastname:'Example'}).full_name,'Test van Example');
 assert.equal(normalizeRentmanCrew({id:42,firstname:'Test',middle_name:' van der ',lastname:'Example',active:false}).full_name,'Test van der Example');
 assert.match(fs.readFileSync(path.join(__dirname,'../src/lib/rentman.ts'),'utf8'),/fields=id,firstname,middle_name,lastname,email,active/);
});
test('Recipient-first PDF excludes own company, recognizes three-decimal travel rate and flags clock mismatch',()=>{
 const s=['Omschrijving Bedrag Totaal Btw','7 10-12-2026 | Event Rotterdam | 18:30-23:30 | 7 uur € 27,50 € 192,50 21%','1,5 Reistijd 16:45-18:30 23:30-00:30 € 20,625 € 30,94 21%','1 x Parkeerkosten € 23,94 € 23,94 21%','Subtotaal € 247,38','21% btw € 51,95','Totaal € 299,33','Shake and Style','Street 1','1234 AB City','Example B.V.','Street 2','2345 CD Town','KvK: 12345678','Factuurdatum: 11-12-2026','Factuur ABC-32'].join('\n');
 const p=recognizeInvoiceText(s,'ABC-32.pdf');assert.equal(p.supplier_name,'Example B.V.');
 const a=auditInvoiceText(s,[],299.33);assert.equal(a.verifiedTotal,true);assert.equal(a.workHours,7);assert.equal(a.lines.find(x=>x.kind==='travel').unitPrice,20.625);assert.equal(a.lines.find(x=>x.kind==='travel').net,30.94);assert.ok(a.warnings.some(x=>/werktijden/.test(x)));assert.equal(a.lines.find(x=>x.kind==='hours').projectNumber,null);
});
test('Split English job table and payee under IBAN recover hours and total; two IBANs warn',()=>{
 const s=['To: SHAKE ‘N STYLE B.V.','Date: 10-12-2026','Invoice #: TEST-1','Job Description Date Start End Total Price/Unit Total','11076 | 10.12','Catering | Event Amsterdam','10-12-2026 18:30 02:30 8 €30,00 €240,-','Subtotal €240,00','BTW 21% €50,40','Taxless €','Total €290,40','Transfer to IBAN NL00 TEST 0000000000','IBAN: NL00 TEST 0000000001','Att.: Example Waiters'].join('\n');
 const p=recognizeInvoiceText(s,'Invoice TEST-1.pdf');assert.equal(p.supplier_name,'Example Waiters');
 const a=auditInvoiceText(s,['11076'],290.40);assert.equal(a.verifiedTotal,true);assert.equal(a.workHours,8);assert.equal(a.hourlyRate,30);assert.ok(a.warnings.some(x=>/Meerdere verschillende IBAN/.test(x)));
 assert.equal(recognizeInvoiceProjects(s,'Invoice TEST-1.pdf',['11076']).lines[0].work_hours,8);
});
test('PDF with only pixels is recognized locally by the real OCR worker',{timeout:55000},async()=>{
 const {CanvasFactory,getPath}=require('pdf-parse/worker');const {PDFParse}=require('pdf-parse');const {PDFDocument}=require('pdf-lib');PDFParse.setWorker(getPath());
 const parser=new PDFParse({data:new Uint8Array(makePdf()),CanvasFactory});
 let image;try{const result=await parser.getScreenshot({desiredWidth:1800,imageDataUrl:false,imageBuffer:true});image=result.pages[0].data;}finally{await parser.destroy();}
 const doc=await PDFDocument.create();const png=await doc.embedPng(image);const page=doc.addPage([595,842]);page.drawImage(png,{x:0,y:0,width:595,height:842});
 const {readInvoicePdfDocument}=loadTypeScriptModule('src/lib/local-invoice-reader.ts');
 const result=await readInvoicePdfDocument(Buffer.from(await doc.save()));
 assert.equal(result.method,'local_ocr');assert.equal(result.ocrPages,1);
 assert.match(result.text,/Invoice\s+No\.?\s*99/i);
 assert.equal(recognizeInvoiceText(result.text,'scan.pdf').total_amount,195);
});

test('Unnumbered project suggestion requires a uniquely matching location and actual work date',()=>{
 const {invoiceWorkDate,uniqueLocationProject}=loadTypeScriptModule('src/lib/invoice-project-suggestion.ts');
 assert.equal(invoiceWorkDate('7 10-12-2026 | Event Rotterdam | 18:30-23:30'),'2026-12-10');
 assert.equal(invoiceWorkDate('31-02-2026'),null);
 const projects=[{number:'1',name:'Catering Rotterdam',location:'Example Hall'},{number:'2',name:'Catering Haarlem',location:'Other Hall'}];
 assert.equal(uniqueLocationProject('Event Rotterdam',projects).number,'1');
 assert.equal(uniqueLocationProject('Catering 7 uur',projects),null);
 assert.equal(uniqueLocationProject('Event Rotterdam', [...projects,{number:'3',name:'Other Rotterdam',location:''}]),null);
});

test('A complete live Rentman result distinguishes planned, unplanned, and unavailable',()=>{
 const {invoicePlanningEvidence,rentmanPlanningApprovalReview}=loadTypeScriptModule('src/lib/invoice-rentman-planning.ts');
 const planned={number:'11076',name:'Example',status:'ok',shifts:[{id:7,startsAt:'2026-01-01T18:30:00+01:00',endsAt:'2026-01-02T01:30:00+01:00',minutes:420}]};
 const unplanned={number:'11077',status:'ok',shifts:[]};
 const unavailable={number:'11078',status:'unavailable',shifts:[]};
 assert.equal(invoicePlanningEvidence(planned),'planned');assert.equal(invoicePlanningEvidence(unplanned),'not_planned');
 assert.equal(invoicePlanningEvidence(unavailable),'unverified');
 assert.equal(invoicePlanningEvidence({...planned,shifts:[{id:8,startsAt:null,endsAt:null,minutes:null}]}),'unverified');
 const result=rentmanPlanningApprovalReview(['11076','11077','11078'],[planned,unplanned,unavailable]);
 assert.equal(result.confirmed.length,1);assert.equal(result.differences.length,2);
 assert.match(result.differences[0],/niet ingepland/);assert.match(result.differences[1],/niet worden bevestigd/);
 assert.equal(invoiceDifferencesConfirmed({warnings:[],differences:result.differences},undefined),false);
 assert.equal(invoiceDifferencesConfirmed({warnings:[],differences:result.differences},result.differences),true);
 assert.equal(rentmanPlanningApprovalReview([],[]).differences.length,1);
});
test('Both approval steps recheck stored crew and project identifiers live before approval writes',()=>{
 const api=fs.readFileSync(path.join(__dirname,'../src/app/api/crew/admin/invoices/[id]/approve/route.ts'),'utf8');
 const panel=fs.readFileSync(path.join(__dirname,'../src/components/InvoiceRentmanPlanning.tsx'),'utf8');
 const server=fs.readFileSync(path.join(__dirname,'../src/lib/invoice-rentman-planning-server.ts'),'utf8');
 assert.match(api,/await loadLiveInvoicePlanning\(admin,invoice\.crew_member_id,numbers\)/);
 assert.ok(api.indexOf('approvalReview.differences.push(...planning.differences)')<api.indexOf('invoiceDifferencesConfirmed(approvalReview'));
 assert.match(api,/Persoonlijke planning bevestigd in Rentman/);
 assert.match(api,/\.eq\('updated_at',invoice\.updated_at\)/);
 assert.match(server,/next_page_url/);assert.match(server,/rentmanCrewRefId\(row.crewmember\)/);
 assert.match(panel,/Bartender ingepland/);assert.match(panel,/Bartender niet ingepland/);assert.match(panel,/Planning niet bevestigd/);
 assert.match(panel,/Boolean\(report\?\.submittedShifts\)/);
});

test('Agreed hourly rate works from live Rentman dates without local assignments or shift reports',()=>{
 const base={crewMemberId:'crew',projectNumbers:['11073'],projectLines:[{project_number:'11073',work_hours:7,hourly_rate:31.5,travel_hours:null,expenses_amount:null,source:'manual',evidence:null}],catalog:[{rentman_project_id:100,project_number:'11073',project_name:'Example'}],assignments:[],reports:[],billing:[],agreements:[{crew_member_id:'crew',valid_from:'2026-08-18',hourly_rate_eur:31.5},{crew_member_id:'crew',valid_from:'2027-01-01',hourly_rate_eur:35}],livePlanning:[{number:'11073',status:'ok',shifts:[{startsAt:'2026-12-11T18:30:00+01:00',endsAt:'2026-12-12T01:00:00+01:00',minutes:390}]}]};
 const good=compareInvoiceToShiftReports(base);
 assert.equal(good.projects[0].rateStatus,'match');assert.equal(good.projects[0].agreedHourlyRate,31.5);assert.equal(good.projects[0].status,'missing_assignment');assert.equal(good.status,'missing_report');
 assert.equal(crewInvoiceApprovalReview(good).differences.length,0);
 const higher=compareInvoiceToShiftReports({...base,projectLines:[{...base.projectLines[0],hourly_rate:35}]});
 assert.equal(higher.projects[0].rateStatus,'difference');assert.match(crewInvoiceApprovalReview(higher).differences[0],/Afwijkend uurtarief/);
 const missing=compareInvoiceToShiftReports({...base,projectLines:[{...base.projectLines[0],hourly_rate:null}]});
 assert.equal(missing.projects[0].invoicedHourlyRate,null);assert.equal(missing.projects[0].rateStatus,'missing_invoice_rate');assert.equal(missing.projects[0].agreedHourlyRate,31.5);
 const unavailable=compareInvoiceToShiftReports({...base,livePlanning:[{number:'11073',status:'unavailable',shifts:[]}]});
 assert.equal(unavailable.projects[0].rateStatus,'date_unverified');assert.equal(unavailable.projects[0].agreedHourlyRate,null);
});
test('Rate resolution uses Amsterdam work date, not newest agreement or invoice date',()=>{
 const {resolveCrewRateAgreement}=loadTypeScriptModule('src/lib/invoice-shift-comparison.ts');
 const rates=[{valid_from:'2026-12-01',hourly_rate_eur:'31.50'},{valid_from:'2027-01-01',hourly_rate_eur:'35'}];
 assert.equal(resolveCrewRateAgreement(rates,['2026-12-31T22:30:00Z']).agreedHourlyRate,31.5);
 assert.equal(resolveCrewRateAgreement(rates,['2026-12-31T23:30:00Z']).agreedHourlyRate,35);
 assert.equal(resolveCrewRateAgreement(rates,['2026-12-31T22:30:00Z','2026-12-31T23:30:00Z']).status,'variable');
 assert.equal(resolveCrewRateAgreement(rates,['2026-11-30T12:00:00Z']).status,'not_registered');
 assert.equal(resolveCrewRateAgreement(rates,[]).status,'date_unverified');
});
test('Both approval and live project panel resolve historical agreed rates without inventing invoice rate',()=>{
 const api=fs.readFileSync(path.join(__dirname,'../src/app/api/crew/admin/invoices/[id]/approve/route.ts'),'utf8');
 const planning=fs.readFileSync(path.join(__dirname,'../src/app/api/crew/admin/invoice-planning/route.ts'),'utf8');
 const ui=fs.readFileSync(path.join(__dirname,'../src/components/InvoiceRentmanPlanning.tsx'),'utf8');
 const details=fs.readFileSync(path.join(__dirname,'../src/components/InvoiceShiftComparison.tsx'),'utf8');
 assert.match(api,/\{\[invoice.id\]:liveProjects\}/);assert.match(planning,/resolveCrewRateAgreement/);
 assert.match(ui,/compareInvoiceRate\(agreement,invoiceRates\[number\]\)/);
 assert.match(details,/missing_assignment'\)return 'Shiftrapport ontbreekt'/);
 assert.doesNotMatch(details,/return 'Geen dienst'/);
});

test('Supplier recognition uses legal identity and confirmed aliases, not partial names',()=>{
 const {matchSupplier,readSupplierEvidence}=loadTypeScriptModule('src/lib/invoice-supplier-recognition.ts');
 const suppliers=[{id:'one',company_name:'Example Drinks BV',aliases:['Example Bar'],kvk_number:'12345678',active:true},{id:'two',company_name:'Example Logistics',kvk_number:'87654321',active:true}];
 const e=readSupplierEvidence('Example Drinks BV\nKvK: 12345678\nInvoice 12','Example Bar',null);
 assert.equal(matchSupplier(e,suppliers,false).id,'one');
 assert.equal(matchSupplier({...e,kvk:'87654321'},suppliers,false).status,'conflict');
 assert.equal(matchSupplier({...e,kvk:'',name:'Example'},suppliers,false).status,'unknown');
 assert.equal(matchSupplier(e,suppliers,true).status,'conflict');
 assert.equal(matchSupplier(e,[{...suppliers[0],active:false}],false).status,'possible');
});
test('Bank account changes use mod97 validation',()=>{
 const {validIban}=loadTypeScriptModule('src/lib/invoice-suppliers.ts');
 assert.equal(validIban('NL91 ABNA 0417 1643 00'),true);
 assert.equal(validIban('NL91 ABNA 0417 1643 01'),false);
});

test('Archive selection applies combined full-dataset filters and never counts a multi-project invoice twice',()=>{
 const {parseArchiveFilters,selectArchiveRows,archiveGroup}=loadTypeScriptModule('src/lib/invoice-archive-v2.ts');
 const base={id:'a',invoiceId:'a',kind:'invoice',party:'supplier',partyId:'supplier',name:'Example',searchText:'Alias 12345678',number:'1',invoiceDate:'2026-12-01',processedAt:'2026-12-05',status:'approved',categoryCode:'alcohol',categoryLabel:'Voorraad · Alcohol',projectNumbers:['11001','11002'],projectNames:['Party A','Party B'],projectScope:'project',gross:100};
 const filter=parseArchiveFilters({q:'alias',status:'approved',category:'voorraad',project:'Party B',from:'2026-12-01',to:'2026-12-31',group:'project'});
 const result=selectArchiveRows([base,{...base,id:'b',status:'rejected'},{...base,id:'c',invoiceDate:'2026-11-30'}],filter,new Set(['voorraad','alcohol']));
 assert.equal(result.length,1);assert.equal(result[0].id,'a');assert.equal(archiveGroup(result[0],filter),'Meerdere projecten');
});
test('Export produces valid ZIP signatures, CRC32 and inline-string cells for untrusted text',()=>{
 const {archiveWorkbook,zipFiles,crc32}=loadTypeScriptModule('src/lib/invoice-archive-export.ts');
 assert.equal(crc32(Buffer.from('123456789')),0xcbf43926);
 const zip=zipFiles([{name:'test.pdf',data:Buffer.from('abc')}]);
 assert.equal(zip.readUInt32LE(0),0x04034b50);assert.equal(zip.readUInt32LE(zip.length-22),0x06054b50);
 const sheet=archiveWorkbook([['Factuur','Bedrag'],['=HYPERLINK("example")',12.5]]).toString('utf8');
 assert.match(sheet,/t="inlineStr"/);assert.match(sheet,/&quot;example&quot;/);assert.match(sheet,/<v>12.5<\/v>/);assert.doesNotMatch(sheet,/<f>/);
});

test('Purchase office migration keeps approvals and restricts all new tables and privileged functions',()=>{
 const sql=fs.readFileSync(path.join(__dirname,'../docs/purchase-office-v2.sql'),'utf8');
 for(const table of ['invoice_cost_categories','invoice_supplier_audit','invoice_project_links'])assert.match(sql,new RegExp('alter table public.'+table+' enable row level security'));
 assert.match(sql,/revoke all on function public.classify_archived_invoice.*from public,anon,authenticated/);
 assert.match(sql,/update public.crew_invoices set category_code=p_category_code/);
 assert.doesNotMatch(sql,/update public.crew_invoices set status=/);
 assert.match(sql,/on conflict do nothing/);
});

test('Supplier bank detail changes are warnings, never auto-populated in a proposed profile',()=>{
 const {matchSupplier,readSupplierEvidence}=loadTypeScriptModule('src/lib/invoice-supplier-recognition.ts');
 const evidence=readSupplierEvidence('Example Drinks BV\nKvK: 12345678\nInvoice 12\nIBAN: NL91 ABNA 0417 1643 00','Example Drinks BV',null);
 const result=matchSupplier(evidence,[{id:'one',company_name:'Example Drinks BV',kvk_number:'12345678',verified_iban:'NL02ABNA0123456789',active:true}],false);
 assert.equal(result.id,'one');assert.match(result.bankWarning,/wijkt af/);assert.equal(result.evidence.ibans,undefined);
});

test('Recipient-first, column-interleaved supplier footer proposes legal IDs, contact and postal address without borrowing recipient data',()=>{
 const {matchSupplier,readSupplierEvidence}=loadTypeScriptModule('src/lib/invoice-supplier-recognition.ts');
 const text=['Uw referentie: Reparatie','ABC012 1,00 POLYESTER PLAMUUR 250 GR 8,48 8,48','facturen@shakenstyle.com','FACTUUR',"SHAKE 'N STYLE B.V.",'Klantweg 900','1000 AA Amsterdam','Debiteurnummer 12345','Hoofdkantoor T 030 123 45 67 (algemeen) IBAN NL91 ABNA 0417 1643 00 KvK 12345678 onderdeel van:','Voorbeeldlaan 8 T 030 123 45 68 (administratie) BIC ABNA NL 2A BTW NL 123456789B01 Voorbeeld Groep','1234 AB Utrecht E info@examplepaint.nl','Op al onze leveringen zijn voorwaarden van toepassing.','Factuurnummer 98765432','Totaalbedrag € 54,55'].join('\n');
 const evidence=readSupplierEvidence(text,null,null);
 assert.equal(evidence.name,'Examplepaint');assert.equal(evidence.nameSource,'domain');
 assert.equal(evidence.kvk,'12345678');assert.equal(evidence.vat,'NL123456789B01');
 assert.equal(evidence.address,'Voorbeeldlaan 8');assert.equal(evidence.postalCode,'1234 AB');assert.equal(evidence.city,'Utrecht');assert.equal(evidence.country,'NL');
 assert.equal(evidence.contactEmail,'info@examplepaint.nl');assert.equal(evidence.invoiceEmail,'');assert.equal(evidence.categoryHint,'productie');assert.equal(evidence.bankAccountHint,'4300');
 assert.equal(matchSupplier(evidence,[{id:'one',company_name:'Examplepaint',active:true}],false).status,'possible');
 assert.equal(matchSupplier(evidence,[{id:'one',company_name:'Examplepaint',kvk_number:'12345678',active:true}],false).id,'one');
});
test('Do not infer a supplier from a recipient-only tax/contact block or a free email domain',()=>{
 const {readSupplierEvidence}=loadTypeScriptModule('src/lib/invoice-supplier-recognition.ts');
 const buyer=readSupplierEvidence("Factuur\nSHAKE 'N STYLE B.V.\nKlantweg 900\n1000 AA Amsterdam\nKvK 87654321 BTW NL 987654321B01\nE facturen@shakenstyle.com\nFactuurnummer 99",null,null);
 assert.equal(buyer.name,'');assert.equal(buyer.kvk,'');assert.equal(buyer.vat,'');assert.equal(buyer.address,'');assert.equal(buyer.email,'');
 const footer=readSupplierEvidence("FACTUUR\nHoofdkantoor KvK 12345678 BTW NL123456789B01\nVoorbeeldlaan 8\n1234 AB Utrecht E example@gmail.com\nFactuurnummer 99",null,null);
 assert.equal(footer.name,'');assert.equal(footer.kvk,'12345678');
});
test('Conflicting footer legal identities cannot produce an automatic supplier match',()=>{
 const {readSupplierEvidence,matchSupplier}=loadTypeScriptModule('src/lib/invoice-supplier-recognition.ts');
 const t=['FACTUUR','Hoofdkantoor KvK 12345678 BTW NL123456789B01','Voorbeeldlaan 8','1234 AB Utrecht E info@examplepaint.nl','Factuurnummer 99','Hoofdkantoor KvK 87654321 BTW NL987654321B01','Voorbeeldweg 9','2345 CD Leiden E info@exampleother.nl','Totaalbedrag € 50'].join('\n');
 const e=readSupplierEvidence(t,null,null);assert.ok(e.identityWarning);assert.equal(e.kvk,'');assert.equal(matchSupplier(e,[],false).status,'conflict');
});


test('English job table: keep stated hours and rate independent from arithmetic and time anomalies',()=>{
 const h='Job Description Date Start End Total Price/Unit Total';
 for(const rows of [
  ['11119 | 17.12 | Catering | Example venue','17-12-2026 17:00 23:30 7 €30,00 €21,00'],
  ['11119 | 17.12 | Catering | 17-12-2026 17:00 23:30 7 €30,00 €21,00','Example venue']
 ]){
  const pdf=['Invoice #: EXAMPLE-1','Date: 18-12-2026',h,...rows,'Subtotal €210,00','BTW 21% €44,10','Taxless €','Total €254,10'].join('\n');
  const audit=auditInvoiceText(pdf,['11119']);
  assert.equal(audit.lines[0].quantity,7);assert.equal(audit.lines[0].unitPrice,30);
  assert.equal(audit.lines[0].net,21);assert.equal(audit.gross,254.1);
  assert.equal(audit.verifiedTotal,false);assert.equal(audit.lines[0].verified,false);
  assert.ok(audit.warnings.some(w=>/werktijden/.test(w)));
  const project=recognizeInvoiceProjects(pdf,'invoice.pdf',['11119']).lines[0];
  assert.equal(project.work_hours,7);assert.equal(project.hourly_rate,30);
 }
});
test('Direct inbox rejection stores only the PDF disposition, not a payable invoice',()=>{
 const route=fs.readFileSync(path.join(__dirname,'../src/app/api/crew/admin/invoice-extraction/[id]/route.ts'),'utf8');
 const block=route.slice(route.indexOf("if(action==='reject_attachment')"),route.indexOf("if(action==='prepare')"));
 assert.match(block,/classification:'rejected'/);assert.match(block,/billing_status:'not_bill'/);
 assert.match(block,/ignoreDuplicates:true/);assert.match(block,/linked_invoice_id/);
 assert.doesNotMatch(block,/from\('crew_invoices'\)/);
 const archive=fs.readFileSync(path.join(__dirname,'../src/lib/invoice-archive-server.ts'),'utf8');
 assert.match(archive,/status:rejected\?'rejected'/);
 const processor=fs.readFileSync(path.join(__dirname,'../src/lib/invoice-pdf-extraction.ts'),'utf8');
 assert.match(processor,/processing_provider==='manual'&&!e.processed_at/);
});
