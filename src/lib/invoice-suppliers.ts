export const INVOICE_SUPPLIER_CATEGORIES=[
 'algemeen','werkplaats','magazijn','voorraad','transport',
 'marketing','abonnementen','projectkosten','overig'
] as const;
export type InvoiceCostCategory=typeof INVOICE_SUPPLIER_CATEGORIES[number];
export const INVOICE_COST_CATEGORY_LABELS:Record<InvoiceCostCategory,string>={
 algemeen:'Algemene kosten',werkplaats:'Werkplaats',magazijn:'Magazijn / opslag',
 voorraad:'Voorraad',transport:'Transport',marketing:'Marketing',
 abonnementen:'Abonnementen',projectkosten:'Projectkosten',overig:'Overig'
};
export function isValidSupplierEmail(email:string):boolean{
 return email.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)&&!/[<>\r\n]/.test(email);
}
export type InvoiceCategory={code:string;label:string;parent_code:string|null;legacy_code:InvoiceCostCategory;active:boolean;sort_order:number};
export type InvoiceSupplier={id:string;company_name:string;contact_email:string|null;default_cost_category:InvoiceCostCategory;default_category_code?:string|null;active?:boolean;aliases?:string[];vat_number?:string|null;kvk_number?:string|null;address?:string|null;postal_code?:string|null;city?:string|null;country?:string|null;invoice_email?:string|null;exact_reference?:string|null;notes?:string|null;verified_iban?:string|null;updated_at?:string};
export function categoryLabel(categories:InvoiceCategory[],code:string|null|undefined,legacy?:string|null){
 const c=categories.find(x=>x.code===(code||legacy));const parent=c?.parent_code?categories.find(x=>x.code===c.parent_code):null;
 return c?(parent?parent.label+' · ':'')+c.label:INVOICE_COST_CATEGORY_LABELS[(legacy||'overig') as InvoiceCostCategory]||'Nog te categoriseren';
}
export const supplierKey=(s:string)=>s.normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]/g,'');
export const legalKey=(s:string|null|undefined)=>String(s||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
export function validIban(input:string){const s=legalKey(input);if(!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s))return false;let rem=0;for(const c of s.slice(4)+s.slice(0,4)){for(const n of (/[A-Z]/.test(c)?String(c.charCodeAt(0)-55):c))rem=(rem*10+Number(n))%97;}return rem===1;}

export function isSupplierInvoice(crewMemberId:string|null,supplierId:string|null):boolean{
 return crewMemberId===null&&Boolean(supplierId);
}
