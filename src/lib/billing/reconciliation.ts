// Pure helpers. No DB writes, no pricing guesses.
export type Row = Record<string, unknown>;
export type BillingMode = 'cocktails' | 'posts' | 'rental' | 'sale' | 'crew' | 'logistics' | 'ice' | 'project';
export function refId(value: unknown): number | null {
  if (typeof value === 'object' && value !== null) return refId((value as Row).id);
  if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 ? value : null;
  const match = typeof value === 'string' ? value.match(/(?:^|\/)(\d+)$/) : null;
  return match && Number.isSafeInteger(Number(match[1])) && Number(match[1]) > 0 ? Number(match[1]) : null;
}
export function numeric(value: unknown): number | null {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
export const round = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export function modeFor(type: unknown): BillingMode {
  switch (refId(type)) {
    case 110: return 'cocktails';
    case 106: return 'posts';
    case 102: case 117: return 'rental';
    case 105: return 'sale';
    case 108: return 'crew';
    case 109: return 'logistics';
    case 111: case 115: return 'ice';
    default: return 'project';
  }
}
export const modeLabels: Record<BillingMode, string> = {
  cocktails: 'Per cocktail', posts: 'Per kostenpost', rental: 'Verhuur & staffel',
  sale: 'Per verkoopartikel', crew: 'Personeel & uren', logistics: 'Logistiek',
  ice: 'Producten & bezorging', project: 'Projectcalculatie',
};
export function movementTotals(movements: Row[], rowId: number) {
  const relevant = movements.filter(m => refId(m.projectequipment) === rowId);
  let out = 0, back = 0;
  const ids = new Set<number>();
  for (const m of relevant) {
    const id = refId(m.id);
    if (id === null || ids.has(id)) continue;
    ids.add(id);
    // Verified Rentman booking/return descriptions; arbitrary corrections are not consumption.
    if (m.type !== 'manual' && m.type !== 'sale') continue;
    const amount = numeric(m.amount);
    const description = String(m.description ?? '');
    if (amount === null) continue;
    if (amount < 0 && /^(booked on project|geboekt op project)\b/i.test(description)) out -= amount;
    if (amount > 0 && /^(booked back from project|teruggeboekt van project|terug geboekt van project|retour geboekt van project|teruggeboekt op project)\b/i.test(description)) back += amount;
  }
  return { out, back, net: out > 0 && out >= back ? round(out - back) : null, hasUnclassified: relevant.some(m => m.type !== 'manual' && m.type !== 'sale') || (relevant.length > 0 && out === 0 && back === 0) };
}
export function folderPath(folder: unknown, folders: Map<number, Row>): string {
  let id = refId(folder);
  const seen = new Set<number>(), names: string[] = [];
  while (id !== null && !seen.has(id)) {
    seen.add(id);
    const node = folders.get(id);
    if (!node) break;
    names.unshift(String(node.name ?? ''));
    id = refId(node.parent);
  }
  return names.join(' / ');
}
export function categoryFor(path: string, name: string) {
  const s = (path + ' ' + name).toLowerCase();
  // Existing Rentman Spirits folder also includes lime juice and syrup; prefer specific mixer terms.
  if (/\b(ijs|ice|crushed)\b/.test(s)) return 'IJs';
  if (/fruit\s*\/\s*groentes|gedroogd[e]?|garnering|garnish|munt bosje|\b(limoen|citroen|passievrucht)\b(?!\s*(sap|puree))/.test(s) && !/sap|puree|siroop|juice/.test(s)) return 'Fruit & garneringen';
  if (/rietjes|servetten|disposable|straw|bekers|napkin/.test(s)) return 'Disposables';
  if (/\b(0[.,]0|alcoholvrij|non[- ]?alcohol|mocktail)\b|siroop|sap\b|juice|puree|soda|tonic|ginger|cola|frisdrank|water\b/.test(s)) return 'Non Alcohol';
  if (/\b(vodka|rum|whisk\w*|tequila|mezcal|cognac|gin|bourbon|jenever|likeur|liqueur|vermouth|wijn|champagne|prosecco|bier|havana|absolut|patr[oó]n)\b/.test(s)) return 'Alcohol';
  // Do not assume everything in a Spirits or brand folder is alcoholic.
  return 'Overig / beoordelen';
}
export type MaterialLine = {
  id: number; name: string; category: string; folder: string; planned: number | null; out: number; back: number;
  net: number | null; buy: number | null; sell: number | null; knownCost: number | null;
  provisional: boolean; issue: string | null;
};
export function materialLines(rows: Row[], movements: Row[], folders: Map<number, Row>, returned: boolean): MaterialLine[] {
  const byId = new Map<number, Row>();
  const parents = new Set<number>();
  for (const row of rows) {
    const id = refId(row.id), parent = refId(row.parent);
    if (id !== null) byId.set(id,row);
    if (parent !== null) parents.add(parent);
  }
  const lines: MaterialLine[] = [];
  for (const row of rows) {
    const id = refId(row.id);
    if (id === null) continue;
    const eq = row.equipment && typeof row.equipment === 'object' ? row.equipment as Row : null;
    if (!eq || String(eq.rental_sales).toLowerCase() !== 'sale') continue;
    // Calculate ingredient costs from leaf items, never both a recipe set and its contents.
    if (parents.has(id) && (eq.type === 'set' || eq.type === 'case' || eq.is_combination === true)) continue;
    if (eq.is_physical === 'Virtual package') continue;
    const name = String(row.name ?? eq.name ?? 'Onbekend artikel');
    const folder = folderPath(eq.folder,folders);
    const totals = movementTotals(movements,id);
    const rawBuy = numeric(eq.subrental_costs);
    const buy = rawBuy !== null && rawBuy > 0 ? rawBuy : null;
    const sell = numeric(row.unit_price) ?? numeric(eq.price);
    const planned = numeric(row.quantity_total) ?? numeric(row.quantity);
    const knownCost = totals.net !== null && (totals.net === 0 || buy !== null) ? round(totals.net * (buy ?? 0)) : null;
    let issue: string | null = null;
    if (totals.hasUnclassified) issue = 'Voorraadcorrectie beoordelen';
    else if (totals.net === null && (planned ?? 0) > 0) issue = 'Geen verifieerbare uitboeking';
    else if (buy === null && (totals.net ?? planned ?? 0) > 0) issue = 'Inkoopprijs ontbreekt of is nul';
    else if (!returned && totals.net !== null) issue = 'Retourcontrole nog open';
    lines.push({id,name,category:categoryFor(folder,name),folder,planned,out:totals.out,back:totals.back,net:totals.net,buy,sell,knownCost,provisional:!returned||issue!==null,issue});
  }
  return lines;
}
export function cocktailSets(rows: Row[]) {
  // Only top-level sale recipe sets in a cocktail folder. A set's quote price may be 0
  // if the customer is billed by a separate agreed post. Never replace it with a universal €7.
  const entries = rows.filter(r => !refId(r.parent) && r.equipment && typeof r.equipment === 'object' && String((r.equipment as Row).rental_sales).toLowerCase() === 'sale' && (r.equipment as Row).type === 'set');
  return entries.map(r=>({name:String(r.name ?? 'Cocktailset'),quantity:numeric(r.quantity_total) ?? numeric(r.quantity),price:numeric(r.unit_price),folder:refId((r.equipment as Row).folder)}));
}
export function singleHourlyRate(rate: Row | null, factors: Row[]): number | null {
  if (!rate || factors.length !== 1) return null;
  const factor = factors[0], price = numeric(factor.variable), fixed = numeric(factor.fixed);
  if (price === null || price <= 0 || fixed !== 0 || numeric(factor.from) !== 0 || (numeric(factor.to) ?? 0) < 86400) return null;
  // Only unambiguous single hourly rates. Staffels/fixed prices are flagged for review.
  if (rate.subtype !== 'flat' && !/\/u\b|per uur|hourly/i.test(String(rate.name ?? ''))) return null;
  return price;
}
export function projectBudget(project: Row) {
  const revenue = numeric(project.project_total_price), costs = numeric(project.planned_cost);
  return {revenue, costs, result:revenue!==null&&costs!==null?round(revenue-costs):null,
    margin:revenue!==null&&revenue>0&&costs!==null?round((revenue-costs)/revenue*100):null};
}
