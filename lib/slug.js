// A stable id for a company name, so the same company from two sources lands on one row.
// Keep in step with slug() in scanner/scan.mjs and public/index.html.
export function slug(name) {
  return String(name).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[,.]?\s+(inc|incorporated|corp|corporation|co|company|ltd|limited|llc|plc|pbc|gmbh|sas|bv|ab)\.?$/i, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
}
