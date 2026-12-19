# Educator decisions for exam, order, result, and rubric catalogs

**Status:** Decision draft only. No exam, order, result-release rule, or scoring rubric is approved by this document. The learner workflows remain unavailable until the scenario-specific decisions below are supplied and reviewed.

Use the [educator decision-pack index](educator-decision-pack-index.md) to route all 130 disorder and 8 routine-care source records to candidate review families. Those groupings are organizational only; each selected case still needs its own completed approval record.

## Current implementation boundary

- Patient scenarios already carry private `physicalExamFindings`, `supportedExamFindings`, and `supportedTestResults`. The latter two use free-text values; they are scenario data, not an executable order or exam catalog.
- [`ClinicalActionSchema`](../services/api/src/session-contracts.ts) currently accepts free-text `testName`, `examName`, `result`, and `finding`. It is a record contract only; the learner route table in [`app.ts`](../services/api/src/app.ts) has no order or exam workflow that authorizes those values.
- The learner assessment route in [`app.ts`](../services/api/src/app.ts) records summary, differential, rationale, and plan as an unscored assessment. Session version pins keep `rubricVersion` nullable in [`session-contracts.ts`](../services/api/src/session-contracts.ts), and the store returns the submitted assessment with status `unscored`; scoring and actionable debrief are not enabled.
- The detailed checklist defers order/result nodes `d08`, `d15`, `o01–o11`; exam nodes `d09`, `e01–e14`; clinical synthesis `c02`; and scoring/debrief `c13–c15` until these rules exist.

### Existing educator-input reference

The runtime currently reads [`educator-input/obgyn-disorders.reference.diagnostics-tests-cleaned.json`](../educator-input/obgyn-disorders.reference.diagnostics-tests-cleaned.json), an educator-reviewed input catalog approved for GPTMD educator input on 2026-10-14. Its current snapshot contains 138 condition and routine-care records, including 811 structured illustrative diagnostic-test examples. Each example has a test name, specimen or method, mock indicative result, and interpretation; pertinent-negative examples and lab-reference links appear on some entries. None of the 811 examples has a stable item ID, case-specific indication, prerequisite, order status, release trigger, consent rule, or chaperone rule. The source itself says these examples are mock-report language, not patient data, orders, universal thresholds, clinical decision support, or patient-specific recommendations. The approval does not validate a specific patient case, authorize an executable order/exam item, or approve a rubric. Use it as attributed candidate reference material; define and approve any learner-actionable item, case-specific indication, allowed result, release condition, consent/chaperone rule, and score criterion separately below.

| Reference field or section | Possible future destination | Required educator decision before runtime use |
| --- | --- | --- |
| `test_name` | Learner-facing catalog label | Select the case-specific item and assign a stable ID; the source name alone does not authorize it. |
| `specimen_or_method` | Method detail on an approved item | Decide whether learners see it and whether collection or performance has prerequisites. |
| `example_indicative_result`, `pertinent_negative_example` | Scenario-seeded result/finding references | Select or author allowed values for this case; define which result may resolve and when it is released. |
| `interpretation` | Educator-only reference for feedback | Approve any use in a case answer key or debrief; it is not a learner score criterion by itself. |
| `reference_from_attached_lab_catalog` and section attribution | Source/provenance metadata | Preserve the citation and approve the exact source-backed statement used for this case. |
| Diagnostic sections `abdominal exam 9-quadrants`, `pelvic`, and `breast screen` | Candidate examination finding categories | Define the exam indication, consent/refusal/stop flow, chaperone rule, completion condition, and finding visibility. Their presence in a reference profile is not an examination protocol. |

These mappings are design notes only; they do not add defaults or mark any item approved.

### Candidate records matching the earlier irregular-period examples

The source has no record titled “irregular periods” or “irregular menstruation.” It does contain the following exact record names, with the indicated number of illustrative diagnostic examples in the current snapshot. Listing them does not equate their clinical scope or select a pilot.

| Existing record name | Record type | Illustrative diagnostic examples |
| --- | --- | ---: |
| Abnormal uterine bleeding | Condition | 7 |
| Heavy menstrual bleeding | Condition | 7 |
| Menstrual cramps | Condition | 7 |
| Premenstrual syndrome (PMS) | Condition | 7 |
| Contraception counseling and management | Routine-care service | 1 |

The educator selects the scenario and decides whether any source record applies before specific orders, exams, results, or rubric criteria are drafted.

### Implementation seams after scenario approval

The existing app already has an owner-scoped idempotent session lifecycle and an ordered durable event lane. The catalog work should extend those boundaries rather than create a parallel source of truth.

| Sequence | Existing implementation surface | Work after educator approval | Required invariant |
| --- | --- | --- | --- |
| 1. Pin catalog data | [`patient-profile.ts`](../services/api/src/patient-profile.ts), [`session-contracts.ts`](../services/api/src/session-contracts.ts), and immutable scenario storage in [`session-store.ts`](../services/api/src/session-store.ts) | Add strict versioned schemas for scenario-scoped catalog IDs, item definitions, and result/finding references; pin the exact approved catalog version with the immutable scenario/session. | A session always resolves an item and answer key from its pinned version, even after later catalog edits. |
| 2. Authorize actions | Authenticated route table in [`app.ts`](../services/api/src/app.ts) and owner/tenant checks in [`session-store.ts`](../services/api/src/session-store.ts) | Add order/exam endpoints that validate session owner, tenant, phase, role/entitlement, catalog membership, case indication, prerequisites, and consent/chaperone rules. | Unsupported IDs and invalid transitions fail before any action or result is recorded. |
| 3. Commit idempotently | Atomic Redis state/event commits in [`patient-state-store.ts`](../services/api/src/patient-state-store.ts); durable ordered events and replay in [`session-event-worker.ts`](../services/api/src/session-event-worker.ts) and [`session-store.ts`](../services/api/src/session-store.ts) | Add stable action/event IDs and order/exam event types, then project them through the current worker and restore path. | A matching retry returns the original outcome; a reused key with changed action data conflicts; no duplicate action/result event appears. |
| 4. Resolve findings/results | Immutable private scenario result references in [`patient-profile.ts`](../services/api/src/patient-profile.ts); patient output validation in [`patient-turn.ts`](../services/api/src/patient-turn.ts) | Resolve only educator-authored references after the approved completion/release trigger; keep model output unable to author or release results. | Refusal, stop, incomplete exam, unsupported item, or unreleased result never returns a finding. |
| 5. Score and debrief | Assessment submission and nullable rubric pin in [`session-contracts.ts`](../services/api/src/session-contracts.ts) and [`session-store.ts`](../services/api/src/session-store.ts) | Pin the approved rubric version, score only against its evidence anchors, and persist an evidence-linked result in the post-session lane. | No scoring without an approved rubric; demographic labels or patient traits do not affect scores without scenario-specific observable evidence. |

The sequence is a dependency map, not authorization to implement or enable a clinical item before its case rules and rubric are approved.

## Approval decisions

Complete one record per scenario before enabling it. These are owner inputs, not defaults.

### Scenario catalog identity

- Scenario/group key and intended learner level:
- Catalog ID, version, and effective date:
- Educator owner and review date:
- Catalog changes that require a new scenario or rubric version:

### Each orderable test or procedure

| Decision | Educator definition |
| --- | --- |
| Stable item ID and learner-facing name | |
| Scenario indications and required supporting facts | |
| Exclusions or prerequisites | |
| Who may request it and in which encounter phase | |
| Order status transitions and cancellation behavior | |
| Scenario-seeded result reference(s) | |
| Result release trigger and learner-visible wording | |
| Behavior when no result is authored or the result is not yet releasable | |

### Each examination

| Decision | Educator definition |
| --- | --- |
| Stable exam ID and learner-facing name | |
| Scenario indication and expected purpose | |
| Consent request, affirmative consent, refusal, pause, and stop behavior | |
| Whether a chaperone must be offered or is required, and how the choice is recorded | |
| Allowed sequence, encounter phase, and completion criteria | |
| Finding references available only after a completed, authorized exam | |
| Findings withheld after refusal, stop, or incomplete examination | |

### Assessment rubric and debrief

- Rubric ID, version, effective date, educator approval, and scenarios covered:
- Criteria and performance anchors for each level:
- Scoring weights or explicit unweighted method:
- Evidence source for each criterion (seeded fact, elicited fact, authorized action, or learner submission):
- “Not observed” and “not applicable” handling:
- Any critical safety findings, their evidence anchors, and the debrief wording:
- Actionable feedback format and learner next-step guidance:
- Explicit fairness guardrails, including traits or demographic labels that must not affect scoring without scenario-specific observable evidence:

## Implementation gates after approval

1. Replace free-text authorization with versioned stable catalog IDs scoped to the immutable scenario.
2. Validate owner, phase, entitlement, indication, consent, chaperone, and allowed transitions in the API; retries must preserve one action ID and one outcome.
3. Resolve only authored scenario result/finding references. A patient statement or model proposal cannot create or release a result.
4. Append order, exam, phase, refusal, completion, and result-release events with stable IDs and replayable ordering.
5. Pin catalog and rubric versions in the session. Score only against the pinned approved rubric and return an evidence-linked debrief.
6. Add regression checks for unsupported items, cross-session access, repeated requests, refusal/stop/incomplete cases, delayed results, and rubric replay before exposing the workflow.

## Educator sign-off

- Approved scenario catalog entries and version:
- Approved exam entries and version:
- Approved result-release rules and version:
- Approved rubric and version:
- Approval date:
- Remaining exclusions or open decisions:
