/**
 * Companies that keep the app exactly as it was before the workplace features
 * (rota, tablet, checklists, payslips, morning summary, new clock-out and location rules).
 * The same list is in firestore.rules, in keepsOriginalRules().
 */
const ORIGINAL_ONLY = ['ABSAR'];

export const hasWorkplaceFeatures = (companyId?: string | null): boolean =>
  !ORIGINAL_ONLY.includes((companyId || '').trim().toUpperCase());
