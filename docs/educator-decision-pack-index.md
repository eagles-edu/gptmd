# Educator decision-pack index for the OBGYN catalog

**Status:** Local planning index. Family assignments organize educator review only. They do not approve a case, order, test, result, exam, treatment, counseling statement, emergency rule, or rubric.

## Source and scope

This index covers the 138 records in [`obgyn-disorders.reference.diagnostics-tests-cleaned.json`](../educator-input/obgyn-disorders.reference.diagnostics-tests-cleaned.json): 130 disorder records and 8 routine-care records. The [office-visit interview corpus](../educator-input/obgyn_new_patient_interview_and_exam_english_corpus.md#appendix-a-condition-coverage-index) connects each record's focused probe sets to its primary pack ID. Record-level family assignments are listed in the linked evidence guide. Each record has one primary review family for inventory purposes; educators may request additional cross-family review where a case requires it.

The source catalog is approved for GPTMD educator input, not as an executable clinical catalog or patient-specific answer key. Its diagnostic examples are illustrative mock-report language. The separate [catalog and rubric approval draft](educator-catalog-rubric-approval.md) describes the authorization boundary. The existing [contraception decision pack](educator-decision-pack-contraception.md) is one illustrative pack shell, not approval of a case.

## Required decision pack for every selected case

Complete one pack per selected case and version it before runtime use. Mark every decision `approved`, `rejected`, or `deferred`; an empty field is not approval.

1. **Case identity and scope:** selected catalog record(s), visit type, age/life stage, pregnancy or postpartum status where relevant, learner level, jurisdiction, educator owner, sources, version, and review date.
2. **History and case facts:** authored patient-specific facts, relevant history, explicit negatives, unknown/not-applicable states, differential boundaries, and facts the learner must elicit. Do not infer facts from demographics.
3. **Orders and results:** stable item IDs, allowed order names, case indication, prerequisites, specimen/method, contraindications or exclusions selected for this case, deterministic seeded result references, pending/release conditions, absent/not-ready behavior, result visibility, and source/answer-key provenance.
4. **Exams and procedures:** case indication, exact permitted actions, explicit request and consent, refusal/stop behavior, chaperone offer and choice where applicable, completion criteria, incomplete-exam behavior, seeded findings, and when findings may be shown. No exam is implied by a diagnosis or source example.
5. **Patient education and plan:** case-specific teaching points, options to discuss, teach-back evidence, shared-decision behaviors, boundaries on advice, and any locally approved follow-up language. Education content does not itself authorize an order or intervention.
6. **Urgent and emergency decisions:** case cues, expected recognition/escalation behavior, allowed disposition choices, timing and communication criteria, and unsafe-action critical items. Define only for the selected case and reviewed sources.
7. **Sensitive and reproductive-care decisions:** privacy and trauma-aware approach; patient autonomy; consent and refusal; pregnancy intention; contraception, fertility, pregnancy continuation, miscarriage, or abortion content only when in the selected case scope and jurisdictionally reviewed. Do not assume intent or prescribe an option.
8. **Genetic/DNA decisions:** whether family history or genetic information is in scope; what is patient-reported versus tested; approved counseling boundaries, consent, referral, and result handling. No genetic test is implied by family history or a catalog mention.
9. **Rubric and debrief:** versioned criteria, behavioral anchors for each score, criterion weights, evidence source for each score, critical safety items, partial/not-observed handling, feedback wording, fairness/accessibility rules, and score/debrief release conditions. No learner score is enabled until approved.
10. **Runtime and governance:** scenario/catalog/rubric pinning, role and entitlement, audit events, retry/idempotency expectations, privacy limits, test cases, approving educator(s), and re-review triggers.

## Candidate family inventory

The canonical family map is the [OBGYN evidence review and educator decision pack](RUBRIC-TREATMWNT%20GUIDE.MD#disorder-and-service-family-map-20-educator-decision-packs). It defines 12 disorder-family packs and 8 routine-care service packs and lists every assigned source label. This index follows that 20-pack structure; the linked guide is the source of truth for family names, assignments, evidence requirements, and case-pack contents.

For cross-document references, pack IDs `P01`–`P12` follow disorder-family order, and `P13`–`P20` follow routine-care service-family order. The office-visit corpus uses these IDs to map each catalog label to its primary educator-review pack.

These families route records to educator review only. Every selected case and visit variant still needs its own completed pack; a shared family shell cannot silently supply a case rule. The disorder list in [`obgyn disirders.md`](obgyn%20disirders.md) now contains all 130 canonical disorder labels. The eight routine-care records are separate service packs and do not count as disorders.

| Pack ID | Family / service | Record count | Selected case | Approval status | Canonical assignment |
| --- | --- | ---: | --- | --- | --- |
| P01 | Menstrual bleeding and uterine disorders | 12 | None selected | Draft / unapproved | [Disorder family 1](RUBRIC-TREATMWNT%20GUIDE.MD#disorder-families) |
| P02 | Endometriosis and pelvic pain | 4 | None selected | Draft / unapproved | [Disorder family 2](RUBRIC-TREATMWNT%20GUIDE.MD#disorder-families) |
| P03 | Reproductive endocrinology and fertility | 5 | None selected | Draft / unapproved | [Disorder family 3](RUBRIC-TREATMWNT%20GUIDE.MD#disorder-families) |
| P04 | Menopause, sexual function and vulvovaginal disease | 8 | None selected | Draft / unapproved | [Disorder family 4](RUBRIC-TREATMWNT%20GUIDE.MD#disorder-families) |
| P05 | Infections, STIs and pelvic inflammatory disease | 9 | None selected | Draft / unapproved | [Disorder family 5](RUBRIC-TREATMWNT%20GUIDE.MD#disorder-families) |
| P06 | Cervical and lower-genital-tract dysplasia | 4 | None selected | Draft / unapproved | [Disorder family 6](RUBRIC-TREATMWNT%20GUIDE.MD#disorder-families) |
| P07 | Gynecologic masses and oncology | 18 | None selected | Draft / unapproved | [Disorder family 7](RUBRIC-TREATMWNT%20GUIDE.MD#disorder-families) |
| P08 | Congenital and structural reproductive-tract conditions | 7 | None selected | Draft / unapproved | [Disorder family 8](RUBRIC-TREATMWNT%20GUIDE.MD#disorder-families) |
| P09 | Urogynecology, urinary conditions, pelvic floor and fistula | 23 | None selected | Draft / unapproved | [Disorder family 9](RUBRIC-TREATMWNT%20GUIDE.MD#disorder-families) |
| P10 | Maternal obstetric complications | 22 | None selected | Draft / unapproved | [Disorder family 10](RUBRIC-TREATMWNT%20GUIDE.MD#disorder-families) |
| P11 | Fetal, multiple-gestation and perinatal conditions | 17 | None selected | Draft / unapproved | [Disorder family 11](RUBRIC-TREATMWNT%20GUIDE.MD#disorder-families) |
| P12 | Pediatric and other presentations | 1 | None selected | Draft / unapproved | [Disorder family 12](RUBRIC-TREATMWNT%20GUIDE.MD#disorder-families) |
| P13 | Well-woman / preventive gynecologic visit | 1 | None selected | Draft / unapproved | [Service pack 13](RUBRIC-TREATMWNT%20GUIDE.MD#routine-care-service-families) |
| P14 | Breast health assessment and breast-cancer screening | 1 | None selected | Draft / unapproved | [Service pack 14](RUBRIC-TREATMWNT%20GUIDE.MD#routine-care-service-families) |
| P15 | Pelvic examination | 1 | None selected | Draft / unapproved | [Service pack 15](RUBRIC-TREATMWNT%20GUIDE.MD#routine-care-service-families) |
| P16 | Cervical cancer screening | 1 | None selected | Draft / unapproved | [Service pack 16](RUBRIC-TREATMWNT%20GUIDE.MD#routine-care-service-families) |
| P17 | Contraception counseling and management | 1 | Counseling-only reversible-options example proposed; no method selected | Draft / unapproved | [Service pack 17](RUBRIC-TREATMWNT%20GUIDE.MD#routine-care-service-families) |
| P18 | Preconception care | 1 | None selected | Draft / unapproved | [Service pack 18](RUBRIC-TREATMWNT%20GUIDE.MD#routine-care-service-families) |
| P19 | Routine prenatal / antenatal care | 1 | None selected | Draft / unapproved | [Service pack 19](RUBRIC-TREATMWNT%20GUIDE.MD#routine-care-service-families) |
| P20 | Postpartum / postnatal care | 1 | None selected | Draft / unapproved | [Service pack 20](RUBRIC-TREATMWNT%20GUIDE.MD#routine-care-service-families) |

**Coverage audit:** Disorder-family counts sum to 130; service-pack counts sum to 8; total source coverage is 138 records. The canonical guide holds the full label-level crosswalk. These assignments do not change runtime sampling, scenario facts, order eligibility, exam eligibility, or scoring.

## Approval ledger

The 20-row family inventory above is the ledger. Every row remains draft/unapproved until an educator records the case, owner, version, decisions, date, and rationale in its case-specific pack.
