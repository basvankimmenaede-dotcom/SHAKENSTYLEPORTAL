/** A missing printed project number must never become a confirmed reference solely from a date. */
export function invoiceWorkDate(source:string):string|null{
 const m=source.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2})\b/);
 if(!m)return null;
 const date=m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0');
 const t=Date.parse(date+'T00:00:00Z');
 return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===date?date:null;
}
const normalize=(s:string)=>s.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const stop=new Set(['catering','cocktailcatering','cocktail','cocktails','bartender','bartending','gewerkte','uren','uur','event','evenement','service','diensten','worked','hours','price','total','rentman','project','gewerkt']);
export function uniqueLocationProject(source:string,projects:{number:string;name:string;location:string}[]){
 const words=new Set(normalize(source).split(' ').filter(x=>x.length>=4&&/[a-z]/.test(x)&&!stop.has(x)));
 const matches=projects.filter(p=>normalize(p.name+' '+p.location).split(' ').some(x=>words.has(x)));
 return matches.length===1?matches[0]:null;
}
