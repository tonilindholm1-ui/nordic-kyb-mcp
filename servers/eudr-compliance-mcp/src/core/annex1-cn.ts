export type EudrCommodity =
  | "cattle"
  | "cocoa"
  | "coffee"
  | "oil_palm"
  | "rubber"
  | "soya"
  | "wood";

export interface CnScopeRule {
  prefix: string;
  commodity: EudrCommodity;
  description: string;
  isExScope: boolean;
  effectiveFrom: string;
  note?: string;
}

export interface RepealedCnRule {
  prefix: string;
  description: string;
  repealedBy: string;
  effectiveFrom: string;
  inScope: false;
}

const CORE_EFFECTIVE_DATE = "2026-12-30";
const DEFERRED_2026_2102_DATE = "2027-12-30";

export const EUDR_REPEALED_RULES: RepealedCnRule[] = [
  {
    prefix: "4101",
    description: "Raw hides and skins of bovine animals",
    repealedBy: "Commission Delegated Regulation (EU) 2026/2102",
    effectiveFrom: "2026-09-18",
    inScope: false
  },
  {
    prefix: "4104",
    description: "Tanned or crust hides and skins of bovine animals",
    repealedBy: "Commission Delegated Regulation (EU) 2026/2102",
    effectiveFrom: "2026-09-18",
    inScope: false
  },
  {
    prefix: "4107",
    description: "Leather further prepared after tanning of bovine animals",
    repealedBy: "Commission Delegated Regulation (EU) 2026/2102",
    effectiveFrom: "2026-09-18",
    inScope: false
  },
  {
    prefix: "49",
    description: "Printed books, newspapers, pictures and other products of the printing industry",
    repealedBy: "Regulation (EU) 2025/2650",
    effectiveFrom: "2025-12-26",
    inScope: false
  }
];

/**
 * Annex I of Regulation (EU) 2023/1115 as amended by (EU) 2025/2650 and (EU) 2026/2102.
 */
export const EUDR_ANNEX1_RULES: CnScopeRule[] = [
  // Cattle
  { prefix: "010221", commodity: "cattle", description: "Live cattle, pure-bred breeding animals", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "010229", commodity: "cattle", description: "Live cattle, other than pure-bred breeding animals", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "0201", commodity: "cattle", description: "Meat of bovine animals, fresh or chilled", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "0202", commodity: "cattle", description: "Meat of bovine animals, frozen", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "020610", commodity: "cattle", description: "Edible offal of bovine animals, fresh or chilled", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "020621", commodity: "cattle", description: "Edible bovine tongues, frozen", isExScope: true, effectiveFrom: DEFERRED_2026_2102_DATE, note: "Added by Commission Delegated Regulation (EU) 2026/2102; applies from 2027-12-30" },
  { prefix: "020622", commodity: "cattle", description: "Edible bovine livers, frozen", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "020629", commodity: "cattle", description: "Edible bovine offal (excl. tongues and livers), frozen", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "160250", commodity: "cattle", description: "Prepared or preserved meat or offal of bovine animals", isExScope: true, effectiveFrom: CORE_EFFECTIVE_DATE, note: "Only when containing cattle meat/offal" },

  // Cocoa
  { prefix: "1801", commodity: "cocoa", description: "Cocoa beans, whole or broken, raw or roasted", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "1802", commodity: "cocoa", description: "Cocoa shells, husks, skins and other cocoa waste", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "1803", commodity: "cocoa", description: "Cocoa paste, whether or not defatted", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "1804", commodity: "cocoa", description: "Cocoa butter, fat and oil", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "1805", commodity: "cocoa", description: "Cocoa powder, not containing added sugar", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "1806", commodity: "cocoa", description: "Chocolate and other food preparations containing cocoa", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },

  // Coffee
  { prefix: "0901", commodity: "coffee", description: "Coffee, whether or not roasted or decaffeinated; coffee husks and skins", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "210111", commodity: "coffee", description: "Extracts, essences and concentrates of coffee (soluble coffee)", isExScope: true, effectiveFrom: DEFERRED_2026_2102_DATE, note: "Added by Commission Delegated Regulation (EU) 2026/2102; applies from 2027-12-30" },

  // Oil palm
  { prefix: "120710", commodity: "oil_palm", description: "Palm nuts and kernels", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "1511", commodity: "oil_palm", description: "Palm oil and its fractions", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "151321", commodity: "oil_palm", description: "Crude palm kernel and babassu oil", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "151329", commodity: "oil_palm", description: "Palm kernel and babassu oil and fractions (excl. crude)", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "230660", commodity: "oil_palm", description: "Oilcake and other solid residues of palm nuts or kernels", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "290545", commodity: "oil_palm", description: "Glycerol, with purity >= 95% (ex: derived from oil palm)", isExScope: true, effectiveFrom: CORE_EFFECTIVE_DATE, note: "In scope when derived from oil palm" },
  { prefix: "291570", commodity: "oil_palm", description: "Palmitic acid, stearic acid, their salts and esters", isExScope: true, effectiveFrom: CORE_EFFECTIVE_DATE, note: "In scope when derived from oil palm" },
  { prefix: "291590", commodity: "oil_palm", description: "Saturated acyclic monocarboxylic acids (ex: palm-derived)", isExScope: true, effectiveFrom: CORE_EFFECTIVE_DATE, note: "In scope when derived from oil palm" },
  { prefix: "382311", commodity: "oil_palm", description: "Stearic acid, industrial monocarboxylic fatty acids", isExScope: true, effectiveFrom: CORE_EFFECTIVE_DATE, note: "In scope when derived from oil palm" },
  { prefix: "382312", commodity: "oil_palm", description: "Oleic acid, industrial monocarboxylic fatty acids", isExScope: true, effectiveFrom: CORE_EFFECTIVE_DATE, note: "In scope when derived from oil palm" },
  { prefix: "382319", commodity: "oil_palm", description: "Industrial monocarboxylic fatty acids, other", isExScope: true, effectiveFrom: CORE_EFFECTIVE_DATE, note: "In scope when derived from oil palm" },
  { prefix: "382370", commodity: "oil_palm", description: "Industrial fatty alcohols", isExScope: true, effectiveFrom: CORE_EFFECTIVE_DATE, note: "In scope when derived from oil palm" },

  // Rubber
  { prefix: "4001", commodity: "rubber", description: "Natural rubber, balata, gutta-percha, guayule, chicle", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "4005", commodity: "rubber", description: "Compounded rubber, unvulcanised, in primary forms", isExScope: true, effectiveFrom: CORE_EFFECTIVE_DATE, note: "Natural rubber in scope; purely synthetic excluded" },
  { prefix: "4006", commodity: "rubber", description: "Unvulcanised rubber forms and articles", isExScope: true, effectiveFrom: CORE_EFFECTIVE_DATE, note: "Natural rubber in scope" },
  { prefix: "4007", commodity: "rubber", description: "Vulcanised rubber thread and cord", isExScope: true, effectiveFrom: CORE_EFFECTIVE_DATE, note: "Natural rubber in scope" },
  { prefix: "4008", commodity: "rubber", description: "Plates, sheets, strip, rods of vulcanised rubber", isExScope: true, effectiveFrom: CORE_EFFECTIVE_DATE, note: "Natural rubber in scope" },
  { prefix: "4010", commodity: "rubber", description: "Conveyor or transmission belts or belting of vulcanised rubber", isExScope: true, effectiveFrom: CORE_EFFECTIVE_DATE, note: "Natural rubber in scope" },
  { prefix: "4011", commodity: "rubber", description: "New pneumatic tyres, of rubber", isExScope: true, effectiveFrom: CORE_EFFECTIVE_DATE, note: "Natural rubber in scope" },
  { prefix: "4012", commodity: "rubber", description: "Retreaded or used pneumatic tyres of rubber", isExScope: true, effectiveFrom: CORE_EFFECTIVE_DATE, note: "Second-hand/end-of-life rules & ex exemptions apply" },
  { prefix: "4013", commodity: "rubber", description: "Inner tubes, of rubber", isExScope: true, effectiveFrom: CORE_EFFECTIVE_DATE, note: "Natural rubber in scope" },
  { prefix: "4015", commodity: "rubber", description: "Articles of apparel and clothing accessories (gloves) of rubber", isExScope: true, effectiveFrom: CORE_EFFECTIVE_DATE, note: "Natural rubber in scope" },
  { prefix: "4016", commodity: "rubber", description: "Other articles of vulcanised rubber other than hard rubber", isExScope: true, effectiveFrom: CORE_EFFECTIVE_DATE, note: "Natural rubber in scope" },
  { prefix: "4017", commodity: "rubber", description: "Hard rubber (ebonite) in all forms", isExScope: true, effectiveFrom: CORE_EFFECTIVE_DATE, note: "Natural rubber in scope" },

  // Soya
  { prefix: "1201", commodity: "soya", description: "Soya beans, whether or not broken", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "120810", commodity: "soya", description: "Soya bean flour and meal", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "1507", commodity: "soya", description: "Soya-bean oil and its fractions", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "2304", commodity: "soya", description: "Oilcake and other solid residues from soya-bean oil", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },

  // Wood
  { prefix: "4401", commodity: "wood", description: "Fuel wood, wood in chips or particles, sawdust, wood waste", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "4402", commodity: "wood", description: "Wood charcoal (incl. shell or nut charcoal)", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "4403", commodity: "wood", description: "Wood in the rough", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "4404", commodity: "wood", description: "Hoopwood; split poles; piles, pickets and stakes of wood", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "4405", commodity: "wood", description: "Wood wool; wood flour", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "4406", commodity: "wood", description: "Railway or tramway sleepers (cross-ties) of wood", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "4407", commodity: "wood", description: "Wood sawn or chipped lengthwise, sliced or peeled (> 6mm)", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "4408", commodity: "wood", description: "Sheets for veneering, plywood or laminated wood (<= 6mm)", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "4409", commodity: "wood", description: "Wood continuously shaped along any edge, end or face", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "4410", commodity: "wood", description: "Particle board, oriented strand board (OSB) and similar board", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "4411", commodity: "wood", description: "Fibreboard of wood or other ligneous materials", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "4412", commodity: "wood", description: "Plywood, veneered panels and similar laminated wood", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "4413", commodity: "wood", description: "Densified wood, in blocks, plates, strips or profile shapes", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "4414", commodity: "wood", description: "Wooden frames for paintings, photographs, mirrors", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "4415", commodity: "wood", description: "Packing cases, boxes, crates, drums, pallets of wood", isExScope: true, effectiveFrom: CORE_EFFECTIVE_DATE, note: "Excluded when used exclusively as packaging for another product" },
  { prefix: "4416", commodity: "wood", description: "Casks, barrels, vats, tubs and other coopers' products", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "4417", commodity: "wood", description: "Tools, tool bodies, tool handles, broom or brush bodies of wood", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "4418", commodity: "wood", description: "Builders' joinery and carpentry of wood", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "4419", commodity: "wood", description: "Tableware and kitchenware, of wood", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "4420", commodity: "wood", description: "Wood marquetry and inlaid wood; caskets and cases", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "4421", commodity: "wood", description: "Other articles of wood", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "4701", commodity: "wood", description: "Mechanical wood pulp", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "4702", commodity: "wood", description: "Chemical wood pulp, dissolving grades", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "4703", commodity: "wood", description: "Chemical wood pulp, soda or sulphate", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "4704", commodity: "wood", description: "Chemical wood pulp, sulphite", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "4705", commodity: "wood", description: "Wood pulp obtained by mechanical + chemical pulping", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE },
  { prefix: "48", commodity: "wood", description: "Paper and paperboard; articles of paper pulp, of paper or of paperboard", isExScope: true, effectiveFrom: CORE_EFFECTIVE_DATE, note: "Excludes bamboo-based and 100% recycled/recovered waste paper" },
  { prefix: "9401", commodity: "wood", description: "Seats and parts thereof (wooden)", isExScope: true, effectiveFrom: CORE_EFFECTIVE_DATE, note: "In scope when made of wood (excludes rattan/bamboo)" },
  { prefix: "9403", commodity: "wood", description: "Other furniture and parts thereof (wooden)", isExScope: true, effectiveFrom: CORE_EFFECTIVE_DATE, note: "9403 30, 40, 50, 60, 91 wooden furniture in scope" },
  { prefix: "940610", commodity: "wood", description: "Prefabricated buildings of wood", isExScope: false, effectiveFrom: CORE_EFFECTIVE_DATE }
];

export type CnScopeStatus =
  | "in_scope_core"
  | "in_scope_deferred_2027_12_30"
  | "repealed"
  | "needs_specific_code"
  | "out_of_scope";

export interface CnScopeCheckResult {
  ok: true;
  regulationVersion: string;
  normalizedCode: string;
  inScope: boolean | null;
  scopeStatus: CnScopeStatus;
  effectiveFrom: string | null;
  exScopeCondition: string | null;
  matchedRule: CnScopeRule | null;
  requiresMaterialCheck: boolean;
  requiresMoreSpecificCode?: boolean;
  candidateChildCodes?: string[];
  guidance: string;
}

const REG_VERSION =
  "Regulation (EU) 2023/1115 as amended by Regulation (EU) 2025/2650 and Commission Delegated Regulation (EU) 2026/2102";

export function checkEudrCnScope(rawCode: string): CnScopeCheckResult | null {
  const digits = rawCode.replace(/[^0-9]/g, "");
  if (digits.length < 4 || digits.length > 10) return null;

  const repealedSorted = [...EUDR_REPEALED_RULES].sort((a, b) => b.prefix.length - a.prefix.length);
  const repealedMatch = repealedSorted.find((r) => digits.startsWith(r.prefix)) ?? null;
  if (repealedMatch) {
    return {
      ok: true,
      regulationVersion: REG_VERSION,
      normalizedCode: digits,
      inScope: false,
      scopeStatus: "repealed",
      effectiveFrom: repealedMatch.effectiveFrom,
      exScopeCondition: null,
      matchedRule: null,
      requiresMaterialCheck: false,
      guidance: `CN ${digits} (${repealedMatch.description}) was removed from EUDR Annex I by ${repealedMatch.repealedBy} (effective ${repealedMatch.effectiveFrom}).`
    };
  }

  // Longest prefix match first
  const sorted = [...EUDR_ANNEX1_RULES].sort((a, b) => b.prefix.length - a.prefix.length);
  const match = sorted.find((r) => digits.startsWith(r.prefix)) ?? null;

  if (!match) {
    const childRules = EUDR_ANNEX1_RULES.filter((r) => r.prefix.startsWith(digits));
    if (childRules.length > 0) {
      const candidateChildCodes = childRules.map((r) => r.prefix);
      return {
        ok: true,
        regulationVersion: REG_VERSION,
        normalizedCode: digits,
        inScope: null,
        scopeStatus: "needs_specific_code",
        effectiveFrom: null,
        exScopeCondition: null,
        matchedRule: null,
        requiresMaterialCheck: false,
        requiresMoreSpecificCode: true,
        candidateChildCodes,
        guidance: `CN heading ${digits} contains specific EUDR-regulated subheadings (${candidateChildCodes.join(", ")}). Supply a 6-digit or 8-digit CN code to determine EUDR scope.`
      };
    }

    return {
      ok: true,
      regulationVersion: REG_VERSION,
      normalizedCode: digits,
      inScope: false,
      scopeStatus: "out_of_scope",
      effectiveFrom: null,
      exScopeCondition: null,
      matchedRule: null,
      requiresMaterialCheck: false,
      guidance: `CN/HS code ${digits} does not match EUDR Regulation (EU) 2023/1115 Annex I (as amended by (EU) 2025/2650 and (EU) 2026/2102).`
    };
  }

  const scopeStatus: CnScopeStatus =
    match.effectiveFrom === DEFERRED_2026_2102_DATE ? "in_scope_deferred_2027_12_30" : "in_scope_core";
  const exScopeCondition = match.isExScope ? (match.note ?? null) : null;

  return {
    ok: true,
    regulationVersion: REG_VERSION,
    normalizedCode: digits,
    inScope: true,
    scopeStatus,
    effectiveFrom: match.effectiveFrom,
    exScopeCondition,
    matchedRule: match,
    requiresMaterialCheck: match.isExScope,
    guidance: match.isExScope
      ? `CN ${digits} is an 'ex' entry under ${match.commodity}: EUDR applies only if the product actually contains or is derived from ${match.commodity}. ${match.note ?? ""}`.trim()
      : `CN ${digits} falls directly under EUDR Annex I (${match.commodity}). Full geolocation & DDS obligations apply.`
  };
}
