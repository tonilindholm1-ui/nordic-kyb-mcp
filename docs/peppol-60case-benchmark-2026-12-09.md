# Peppol & NO Registry 60-Case Locked Benchmark (2026-12-09T09:22:11.041Z)

- **Total Cases:** 60 (6 groups x 10)
- **Passed:** 56/60
- **False Send Approvals (PROCEED when unsafe):** 0 (target: 0)
- **Double-Charges on Retry:** 0 (verified via `peppol-pilot.test.ts` `orderId` replay suite)
- **Latency p95:** 388 ms

## Group Breakdown (Live vs. Simulated Clearly Separated)

| Group | Source | Passed | Avg Latency (ms) |
| :--- | :--- | :---: | :---: |
| `supported_profile` | LIVE_PEPPOL_SML_SMP | 8/10 | 383 ms |
| `registered_without_profile` | LIVE_PEPPOL_SML_SMP | 10/10 | 170 ms |
| `unregistered_valid_format` | LIVE_PEPPOL_SML_SMP | 10/10 | 105 ms |
| `invalid_id_syntax` | LIVE_PEPPOL_SML_SMP | 10/10 | 0 ms |
| `simulated_source_outage` | SIMULATED_503 | 10/10 | 156 ms |
| `norwegian_company_status_check` | LIVE_BRREG | 8/10 | 95 ms |

## Competitor Cost & Scope Comparison (1,000 Checks)

| Provider | 1,000 Checks Cost | Profile-Level Enforcement | No-Charge on Outage/Invalid | NO Brreg Registry Follow-Up |
| :--- | :---: | :---: | :---: | :---: |
| **Nordic Verify (`lookup_peppol_participant`)** | **$20.00** ($0.02/check) | Yes (`profileSupported`) | Yes ($0.00 on 503/invalid) | Yes (`0192` -> `verify_nordic_company` $0.08) |
| **Tanod** (public pricing) | **$2.00** ($0.002/check) | DocumentType list | Not tested live | No |
| **Automa Flow** (public Apify pricing) | **$1.50** ($1.50/1,000) | Network reachability | Not tested live | No |

> **Break-even vs Automa Flow ($18.50/1,000 delta):** At $45/hr manual AP exception cost, Nordic Verify pays back the $18.50 difference if strict profile gating + NO Brreg pre-flight saves **>= 25 minutes** of manual invoice bounce/supplier cleanup per 1,000 invoices.

## Failed Cases (if any)
- `G1-05` (supported_profile): expected `PROCEED`, got `MANUAL_REVIEW_QUEUE`
- `G1-07` (supported_profile): expected `PROCEED`, got `MANUAL_REVIEW_QUEUE`
- `G6-04` (norwegian_company_status_check): expected `ACTIVE`, got `INACTIVE_OR_DISSOLVED`
- `G6-06` (norwegian_company_status_check): expected `ACTIVE`, got `INACTIVE_OR_DISSOLVED`