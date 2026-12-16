# Apify Dataset -> FI Company Batch Resolver -> Nordic Verify -> CRM

This example shows how to turn a raw Google Maps / Apify `datasetId` into verified Finnish B2B CRM records **without** false matches, **without** double-charging duplicate entities, and **without** sending rows that already have a Y-tunnus.

---

## 1. Before: Raw Apify / Google Maps Dataset (`datasetId: "apify_ds_fi_991"`)

| `rowId` | `name` | `city` | `domain` | `businessId` | Notes |
|---|---|---|---|---|---|
| `gmap-1` | `Sähköasennus Virtanen Oy` | `Espoo` | `virtanensahko.fi` | *(missing)* | Independent company |
| `gmap-2` | `Sähköasennus Virtanen Oy` | `Espoo` | `virtanensahko.fi` | *(missing)* | Second branch of same legal entity |
| `gmap-3` | `K-Market Kallio` | `Helsinki` | `k-ruoka.fi` | *(missing)* | Chain/franchise + shared domain |
| `gmap-4` | `Konecranes Oyj` | `Hyvinkää` | `konecranes.com` | `0942718-2` | Already has valid Y-tunnus |

---

## 2. Step A — Filter & Resolve Missing Y-tunnus (`fi-company-resolver-exceptions.json`)

Only rows missing `businessId` (`gmap-1`, `gmap-2`, `gmap-3`) are sent to `resolveFiCompanyBatch` with strict `clientId` isolation and `maxBatchBudgetUsd`.

- `gmap-1`: Unambiguously matched in PRH -> `resolutionStatus: "resolved"`, `chargedAmountUsd: 0.05` (`billingEvent: "resolved-company"`).
- `gmap-2`: Resolves to the same legal entity -> `resolutionStatus: "resolved_duplicate_entity"`, `chargedAmountUsd: 0.00` (deduplicated per `(clientId, batchId, resolvedBusinessId)`).
- `gmap-3`: Chain brand (`K-Market`) + shared domain (`k-ruoka.fi`) -> `resolutionStatus: "needs_review"`, `chargedAmountUsd: 0.00` (never guesses franchisee identity).
- `gmap-4`: Already had Y-tunnus -> skipped before billing (`$0.00`).

---

## 3. Step B — Nordic Verify (`verify_company`)

Resolved unique `businessId` values are passed to `nordic-kyb-mcp` (`verify_company`) to fetch official PRH/YTJ register flags (Trade Register, VAT, Prepayment Register) and VIES / Peppol status.

---

## 4. After: CRM Write (Strictly Whitelisted `allowedWriteFields`)

Only the 5 whitelisted fields (`officialName`, `businessId`, `registryStatus`, `sourceRef`, `checkedAt`) are written back to your CRM — no shared lead registry is ever created across clients:

```json
[
  {
    "rowId": "gmap-1",
    "officialName": "Sähköasennus Virtanen Oy",
    "businessId": "1234567-1",
    "registryStatus": "ACTIVE",
    "sourceRef": "prh-ytj:1234567-1",
    "checkedAt": "2026-12-08T09:00:00.000Z",
    "resolutionStatus": "resolved",
    "chargedAmountUsd": 0.05,
    "allowedWriteFields": ["officialName", "businessId", "registryStatus", "sourceRef", "checkedAt"]
  },
  {
    "rowId": "gmap-2",
    "officialName": "Sähköasennus Virtanen Oy",
    "businessId": "1234567-1",
    "registryStatus": "ACTIVE",
    "sourceRef": "prh-ytj:1234567-1",
    "checkedAt": "2026-12-08T09:00:00.000Z",
    "resolutionStatus": "resolved_duplicate_entity",
    "chargedAmountUsd": 0,
    "allowedWriteFields": ["officialName", "businessId", "registryStatus", "sourceRef", "checkedAt"]
  },
  {
    "rowId": "gmap-3",
    "officialName": null,
    "businessId": null,
    "registryStatus": null,
    "sourceRef": null,
    "checkedAt": "2026-12-08T09:00:00.000Z",
    "resolutionStatus": "needs_review",
    "chargedAmountUsd": 0,
    "allowedWriteFields": ["officialName", "businessId", "registryStatus", "sourceRef", "checkedAt"]
  }
]
```
