# GPTMD OBGYN Evidence Review and Educator Decision Pack

## Objective

Prepare a current, source-traceable evidence pack for the GPTMD educator-owner to review when building scenario-specific clinical catalogs and assessment rubrics.

Research and organize recommendations for outpatient well-care, obstetrics, contraception, gynecologic conditions, emergencies, diagnostic tests, imaging, examinations, procedures, patient education, genetic testing, and abortion-related care.

This is an evidence-gathering and educator-review task. Do not convert recommendations into approved GPTMD orders, results, exam protocols, answer keys, scores, or learner workflows. Do not treat source approval or an illustrative example as educator approval for a particular case.

## Scope and jurisdiction

- Research current guidance available as of [AS_OF_DATE].
- Use United States guidance as the primary practice context because the internal catalog and listed sources are U.S.-oriented.
- Keep WHO and other international recommendations in a separate “international guidance” field. Do not blend them with U.S. recommendations or present them as interchangeable.
- If a recommendation depends on jurisdiction, age, pregnancy status or stage, medical history, medication use, method, symptoms, or risk group, record those conditions explicitly.
- Separate clinical recommendations from laws, regulations, coverage rules, and institutional protocols. For abortion-related care, identify jurisdiction-specific legal questions and send them for separate current legal review; do not infer legal availability from clinical guidance.

## Internal GPTMD inputs to inventory and crosswalk

Read these repository files before external research:

1. `educator-input/obgyn-disorders.reference.diagnostics-tests-cleaned.json`
   - Current cleaned condition and routine-care catalog.
   - Crosswalk every condition and service; retain its existing label, record type, source attribution, section, and diagnostic example.
   - Its test and result examples are educational mock language, not orders or universal thresholds.

2. `educator-input/obgyn-disorders.reference.diagnostics-modeled.json`
   - Includes modeled encounter relevance by context.
   - Use these values only to organize sampling and research priorities. They are not incidence, prevalence, individual risk, or diagnostic certainty. Do not derive clinical indications or scores from them.

3. `educator-input/obgyn-disorders.reference.json`
   - Compare older source labels, attributions, and content with the cleaned catalog; document differences without silently replacing the current source.

4. `educator-input/obgyn_lab_pathology_reference.csv`
   - Review alongside its HTML, ODS, and PDF counterparts.
   - Treat it as a local reference to reconcile against current primary guidelines, not as a source of independent indications or result thresholds.

5. `educator-input/obgyn_new_patient_interview_and_exam_english_corpus.md`
   - Use as an interview/exam-topic reference, not as a clinical guideline or approved exam protocol.

6. `educator-input/Menopause_ What Your Ob-Gyn Wants You to Know _ ACOG.pdf`
   - Record its publication/version date and compare it with current official guidance before using it.

7. `docs/obgyn disirders.md` and relevant existing GPTMD educator/catalog documentation
   - Treat previously supplied lists as crosswalk inputs; report duplicates, missing items, and naming conflicts. Keep the reconciled disorder list aligned to canonical cleaned-catalog labels and preserve historical discrepancies in the audit.

First verify the actual record counts and schema from the files. Report counts and discrepancies rather than assuming counts from documentation. Produce a complete crosswalk so no condition, routine-care service, office-visit context, or diagnostic example is silently omitted.

## Disorder and service family map: 20 educator decision packs

The cleaned input contains 138 records: 130 disorder records and 8 routine-care service records. Its `catalog_counts.condition_records` field currently reports 138, so report that field alongside the independently counted disorder/service split rather than repeating it as a disorder-only count. Build 12 disorder-family packs and 8 routine-care service packs. This is an editorial routing map for review, not a clinical taxonomy or a set of approved rules. Keep every input label and link each record to exactly one primary family; add cross-cutting tags where a case spans families. Do not use modeled clinic probabilities as clinical indications or sum them across overlapping contexts.

### Crosswalk audit (2026-12-19)

- Independent counts: cleaned catalog 138 records (130 disorders, 8 routine-care services); modeled catalog 138 records with the same labels; older `obgyn-disorders.reference.json` has the same 130 disorder labels, while the cleaned catalog adds the 8 routine-care services.
- The family map contains each of the 130 cleaned disorder labels exactly once across 12 packs, with no extra or duplicate labels. Its 8 numbered service packs match the 8 routine-care records exactly.
- Before reconciliation, the legacy `docs/obgyn disirders.md` contained 113 labels: 112 canonical labels plus the input alias “Polyendocrine metabolic ovarian syndrome (PMOS)” for “Polycystic ovary syndrome (PCOS).” It omitted 17 cleaned disorder records: Uterine fibroids; Pelvic inflammatory disease; Urinary tract infections; Cervicitis; Abnormal Pap smear; Cervical polyps; Chronic urinary tract infections; Interstitial cystitis; Urinary retention; Pelvic floor disorders; Vaginal prolapse; Dermoid cyst; Fitz-Hugh–Curtis syndrome; Vaginismus; Vaginal cysts; Premenstrual syndrome (PMS); and Trichomoniasis.
- Reconciled `docs/obgyn disirders.md` to the 130 canonical disorder labels from the cleaned catalog, including those 17 records and using the canonical PCOS label. It excludes the eight routine-care service records, which remain separate packs. The historical 113-label discrepancy and alias are preserved here for auditability.
- No clinical indication, office-visit order, exam, result, or score is inferred from this editorial crosswalk. The raw modeled probability fields remain sampling metadata only.

The selected family has a separate [contraception educator decision pack](educator-decision-pack-contraception.md). It presents source-traceable candidate decisions and leaves the scenario variant, patient facts, allowed actions, seeded results, exam rules, and rubric approval unfilled.

### Disorder families

1. **Menstrual bleeding and uterine disorders (12):** Abnormal uterine bleeding; Adenomyosis; Amenorrhea; Asherman syndrome (intrauterine adhesions); Heavy menstrual bleeding; Menstrual cramps; Postmenopausal bleeding; Premenstrual syndrome (PMS); Uterine fibroids; Uterine isthmocele; Uterine polyps; Vaginal bleeding. Pack emphasis: bleeding-pattern and pregnancy-context case framing; age- and history-dependent candidate evaluation; source-defined urgent bleeding and follow-up; avoid turning illustrative diagnostics into a universal panel.
2. **Endometriosis and pelvic pain (4):** Chronic pelvic pain; Endometriosis; Extrapelvic endometriosis; Thoracic endometriosis. Pack emphasis: symptom and functional-impact history; differential and escalation decisions; candidate imaging, examination, or procedures only when case facts and sources support review; chronic-pain communication and follow-up.
3. **Reproductive endocrinology and fertility (5):** Female infertility; Infertility; Hirsutism; Polycystic ovary syndrome (PCOS); Primary ovarian insufficiency. Pack emphasis: reproductive goals and timeline; relevant menstrual, medication, metabolic, and family history; distinguish screening from diagnostic and fertility testing; counseling, referral, and result interpretation boundaries.
4. **Menopause, sexual function and vulvovaginal disease (8):** Female sexual dysfunction; Lichen planus; Lichen sclerosus; Menopause; Perimenopause; Vaginal atrophy; Vaginismus; Vulvodynia. Pack emphasis: symptom burden, goals, medication and contraindication context; trauma-aware, consent-led examination choices; differential, treatment-option counseling, and follow-up; do not presume an intimate exam is required.
5. **Infections, STIs and pelvic inflammatory disease (9):** Bacterial vaginosis; Cervicitis; Fitz-Hugh–Curtis syndrome; HPV infection; Pelvic inflammatory disease; Sexually transmitted diseases (STDs); Trichomoniasis; Vaginitis; Yeast infection (vaginal). Pack emphasis: exposure and symptom history; specimen-specific test candidates and timing; treatment and partner/follow-up counseling tied to current source and case; urgent complications and confidentiality considerations.
6. **Cervical and lower-genital-tract dysplasia (4):** Abnormal Pap smear; Cervical dysplasia; Lower genital tract dysplasia; Vulvar dysplasia. Pack emphasis: prior screening/result history and risk context; separate screening, triage, diagnostic procedures, and surveillance; result disclosure and follow-up; consent for any proposed examination or procedure.
7. **Gynecologic masses and oncology (18):** Adnexal tumors and masses; Cancer; Cancer during pregnancy; Cervical cancer; Cervical polyps; Dermoid cyst; Endometrial cancer; Fallopian tube cancer; Germ cell tumors; Granulosa cell tumor; Ovarian cancer; Ovarian cysts; Ovarian remnant syndrome; Peritoneal cancer; Uterine sarcoma; Vaginal cancer; Vaginal cysts; Vulvar cancer. Pack emphasis: symptom/family-history and prior-result context; distinguish incidental finding, diagnostic work-up, staging, surveillance, and emergency pathways; imaging/pathology/genetic-test candidates with source provenance; referral, uncertainty, and pregnancy overlay when relevant.
8. **Congenital and structural reproductive-tract conditions (7):** Double uterus; Imperforate hymen; Mullerian anomalies; Septate uterus; Uterine anomalies; Vaginal agenesis; Vaginal septum. Pack emphasis: developmental, menstrual, pain, fertility, and prior-imaging history; imaging and referral candidates; examination only when indicated and consented; explain uncertainty and avoid assumptions about anatomy or goals.
9. **Urogynecology, urinary conditions, pelvic floor and fistula (23):** Anterior vaginal prolapse (cystocele); Bladder outlet obstruction; Chronic urinary tract infections; Fecal incontinence; Interstitial cystitis; Overactive bladder; Pelvic floor disorders; Pelvic organ prolapse; Posterior vaginal prolapse (rectocele); Post-hysterectomy prolapse; Rectovaginal fistula; Small bowel prolapse (enterocele); Stress incontinence; Transvaginal mesh complications; Urethral diverticulum; Urge incontinence; Urinary incontinence; Urinary retention; Urinary tract infections; Uterine prolapse; Vaginal fistula; Vaginal prolapse; Vesicovaginal fistula. Pack emphasis: urinary/bowel/sexual and functional history; distinguish urine testing, imaging, and functional studies by indication; consented focused examination; retention, infection, fistula, and postoperative escalation/follow-up.
10. **Maternal obstetric complications (22):** Atypical isoimmunization; Bleeding during pregnancy; Cholestasis of pregnancy; Ectopic pregnancy; Gestational diabetes; Heart disease in pregnancy; High blood pressure (hypertension); Incompetent cervix; Miscarriage; Peripartum cardiomyopathy; Placenta accreta; Placenta previa; Postpartum preeclampsia; Preeclampsia; Pregestational diabetes; Pregnancy after transplant; Premature birth; Preterm labor; Recurrent miscarriage; Rh disease; Rupture of membranes; Thrombophilia. Pack emphasis: gestational/postpartum stage and maternal history; source-defined urgent triage and escalation; candidate laboratory, urine, imaging, and fetal/maternal monitoring decisions with timing; medication and specialty coordination; postpartum safety-net overlay.
11. **Fetal, multiple-gestation and perinatal conditions (17):** Amniotic band syndrome; Congenital cystic adenomatoid malformation (CCAM); Congenital diaphragmatic hernia (CDH); Congenital high airway obstruction syndrome (CHAOS); Conjoined twins; Diaphragmatic hernia; Fetal anemia; Fetal heart disease; Fetal macrosomia; Mediastinal teratoma; Multiple gestation; Pulmonary sequestration; Sacrococcygeal teratoma (SCT); Spina bifida; Twin anemia-polycythemia sequence (TAPS); Twin reversed arterial perfusion (TRAP) sequence; Twin-to-twin transfusion syndrome (TTTS). Pack emphasis: gestational age, prior screening and imaging, counseling preferences, and referral context; distinguish prenatal screening from diagnostic genetic testing and invasive sampling; specify who interprets/releases each result; multidisciplinary and emergency planning only as source-supported candidates.
12. **Pediatric and other presentations (1):** Pediatric neck masses. Pack emphasis: age-appropriate history and communication; differential, examination, imaging, referral, and urgent signs as source-backed candidate decisions; involve guardian/assent/consent policies for educator review.

### Routine-care service families

13. **Well-woman / preventive gynecologic visit:** Keep periodic preventive care across reproductive, perimenopausal, and postmenopausal life stages separate from an initial/establishing reproductive-health visit. Review risk- and age-conditioned screening/prevention, individualized history, patient priorities, and what is not routinely indicated; do not imply that a pelvic exam or laboratory panel is universal.
14. **Breast health assessment and breast-cancer screening:** Separate risk assessment/symptom evaluation, average-risk screening mammography, and evaluation of a symptom/abnormal finding. Review risk category, age, prior results, diagnostic versus screening imaging, result communication, and follow-up.
15. **Pelvic examination:** Keep symptom/history-directed examination, shared-decision examination in an asymptomatic nonpregnant patient, and examination for a known/increased-risk condition distinct. The pack centers on indication, components, consent/refusal/stop, chaperone policy, completion, and finding-release rules.
16. **Cervical cancer screening:** Separate Pap/cytology, primary high-risk HPV testing, cotesting, and abnormal/high-risk follow-up. Review eligible population and interval source, specimen/method, result pathways, and follow-up; flag guidance that is under update rather than silently resolving it.
17. **Contraception counseling and management:** Separate initiation/method selection, continuation/refill/side-effect/bleeding management, named method-specific visits (IUD, implant, pill, injectable, emergency, barrier, or permanent contraception), and postpartum contraception. Review patient priorities, reproductive goals, medical history/medications, method-specific eligibility and prerequisites, pregnancy/postpartum timing, alternatives, consent, counseling, and follow-up. Do not pick a method or create a test panel before educator selection of the case variant.
18. **Preconception care:** Separate prepregnancy counseling, interpregnancy counseling, and optimization for chronic disease or medication exposure. Review reproductive goals, history/medications, candidate screening/testing, counseling/referral, and timing without assuming pregnancy or ordering universal tests.
19. **Routine prenatal / antenatal care:** Separate initial booking/first visit, routine follow-up, and risk-adapted/additional care. Review gestational timing, prior prenatal results, age/history/medications, maternal and fetal testing/imaging candidates, education, escalation, and pending-result behavior.
20. **Postpartum / postnatal care:** Separate early postpartum contact, comprehensive postpartum visit, fourth-trimester/primary-care transition, and postpartum contraception/birth-spacing. Review delivery and pregnancy complications, recovery, mental/physical health, lactation and patient goals if relevant, medication, urgent symptoms, follow-up, and contraception choices.

### Required contents of every family pack

Each family pack is a review shell; educator approval is per concrete scenario and variant, not per broad family. Include:

1. **Scope card:** exact internal label(s), record IDs if available, visit variant, population, age, pregnancy/postpartum stage, authored history facts, exclusions, learner objective, and cross-family overlays.
2. **Source and evidence ledger:** source identity/version/date/jurisdiction/retrieval date; concise paraphrase; population and exceptions; evidence/consensus grades exactly as stated or “not stated”; source conflict and freshness notes; links from each decision to its supporting source. The internal input’s source attribution is traceability, not current validation or educator signoff.
3. **Candidate action catalog:** case-specific options for blood/urine/microbiology/pathology/genetic or DNA testing, radiology, physical examination, procedures, treatment, referral, and emergency actions only where relevant. For every item state indication and supporting case facts, category (screening/diagnostic/monitoring/confirmatory/emergency), prerequisites/contraindications, timing/specimen/method, alternatives, responsible role, and source status (recommended/conditional/not routinely indicated/not addressed). No universal panel and no inferred threshold.
4. **Results and findings:** authored synthetic result/finding references, units/ranges only when sourced, readiness/release trigger, learner-visible wording, reflex/confirmatory steps, and exact behavior when absent, not completed, delayed, or unavailable. Do not invent a result or expose an exam finding without an authorized completed exam.
5. **Exam/procedure consent card when applicable:** indication, scope, qualified performer, explanation and affirmative consent, questions, chaperone offer/choice and local-policy dependency, refusal/pause/withdrawal/stop flow, completion criteria, and withheld findings after incomplete or declined exam.
6. **Safety and education:** source-defined red flags, urgency/escalation, return precautions, patient education, shared decision-making, follow-up owner/timing, and unresolved legal/institutional policy items.
7. **Rubric/debrief proposal:** observable criteria and level anchors, source and case evidence for each score, proposed or explicitly unweighted scoring, critical safety items, “not observed”/“not applicable”/unavailable-result rules, feedback language, and fairness review. Never score an action the approved case did not make available; do not score demographic labels or disclosure style without educator-approved, observable, relevant evidence.
8. **Approval and version record:** educator decision per candidate action, result rule, exam flow, and rubric criterion; approver/role/date; rationale; conditions/variant; unresolved items; effective version and next review trigger. Until filled, every item is draft-only and unavailable to runtime.

Apply cross-cutting tags rather than duplicating or omitting cases: pregnancy/postpartum; urgent/emergency; cancer/oncology; age/history/medications; genetics/amniotic testing; intimate-exam consent; infection/partner follow-up; and jurisdiction-specific law/policy (including abortion-related care). Route “Cancer during pregnancy” to oncology plus pregnancy; postpartum preeclampsia to obstetric plus postpartum; HPV/dysplasia to cervical screening; fetal/multiple-gestation conditions to antenatal/fetal review. Cross-tags require additional review fields but do not create extra disorder records.

## External source set and source roles

Check current, publicly accessible material from:

- [ACOG:](https://www.acog.org/)
- [ACOG Clinical Practice Guidelines:](https://www.acog.org/clinical/guidance/clinical-practice-guideline/)
- [Guideline Central ACOG index:](https://www.guidelinecentral.com/guidelines/acog)
- [AAOGF:](https://www.aaogf.org/)
- [CDC:](https://www.cdc.gov/)
- [AGOS:](https://www.agosonline.org/)
- [WHO Women’s Health:](https://www.who.int/health-topics/women-s-health#tab=tab_1)

Use ACOG, CDC, and WHO as primary issuers only for their own formal guidelines, recommendations, consensus statements, or official clinical guidance. For U.S. recommendations, check relevant CDC guidance such as U.S. MEC, U.S. SPR, STI guidance, immunization guidance, and other topic-specific recommendations where applicable.

Use Guideline Central to discover, index, and compare documents. Verify every clinical statement against the original issuing organization’s full text whenever available. If full text is unavailable, label the item “secondary-source only” and do not convert it into an approved catalog rule.

For AAOGF or AGOS, include clinical recommendations only when you locate a formal, attributable guideline, consensus statement, position statement, or evidence-based clinical resource. Organization descriptions, scholarship pages, news, and general education pages are not clinical recommendations by themselves.

Add another authoritative source only when the listed set leaves a material gap. State why it was needed and keep its jurisdiction and source role explicit.

Use publicly accessible Guideline Central material as one of several sources for internal, noncommercial educational research: discover and compare recommendations, verify against issuing-organization guidance where available, and cite the source/version. The work is internal research and synthesis in original wording; no one is reproducing or republishing Guideline Central's work. No Guideline Central permission or API-access check is a prerequisite for this research or for clinicians using recommendations in patient care. Record what was reviewed and any source/version that could not be verified; do not treat index text alone as an issuing body's full guideline.

## Evidence capture

For every recommendation or source-backed statement, capture:

- Stable draft reference ID, exact title, issuing organization, document type, version, publication date, last-reviewed/updated date, status, jurisdiction, URL, and retrieval date.
- Exact population and setting: age range, pregnancy/postpartum stage, symptoms, medical-history factors, medication factors, risk group, and exclusions.
- Recommendation wording in a concise paraphrase; use short quotations only when necessary.
- Recommendation strength, evidence grade, consensus status, and evidence certainty exactly as stated by the source. Write “not stated” when absent; do not invent a grade or consensus.
- The recommendation’s rationale, prerequisites, exceptions, follow-up, safety-net advice, and cited evidence where available.
- Whether the document is current, reaffirmed, superseded, withdrawn, under revision, or part of a living-guideline process.
- Conflicts with other sources, including different jurisdictions, populations, dates, or recommendation strength. Do not silently resolve conflicts; show both sources and explain what the educator must decide.
- Public availability and verification status for the particular source/version reviewed; cite and paraphrase rather than copying substantial text.

Maintain a source ledger and a recommendation-to-source ledger. A search result, abstract, index page, or unverified secondary summary cannot stand in for full-text guidance.

## Research domains

Crosswalk each internal condition/service and applicable visit context to current guidance in these domains:

1. Well-woman and preventive care.
2. Prenatal, intrapartum, postpartum, and pregnancy-loss care.
3. Contraception counseling, initiation, continuation, side effects, emergency contraception, and method-specific care.
4. Gynecologic conditions and symptom-driven evaluation.
5. Emergency and urgent presentations, escalation, and safety-net instructions.
6. Blood, urine, microbiology, pathology, and other laboratory tests.
7. Imaging and radiology, including pregnancy-related considerations.
8. Physical examination and procedures, including intimate examinations.
9. Genetic and DNA-related screening/diagnostic testing, including prenatal testing and invasive sampling such as amniocentesis.
10. Patient education, informed choice, and follow-up.
11. Abortion-related counseling, care, and post-abortion care; distinguish induced abortion, pregnancy loss, and complications where the sources do.
12. Relevant medication, allergy, medical-history, reproductive-history, age, and risk factors.

For tests and procedures, distinguish screening, diagnostic, monitoring, confirmatory, and emergency uses. Do not create a fixed test panel by combining items from unrelated conditions or visit types.

For genetic testing, distinguish screening from diagnostic testing, state consent and counseling requirements when the source specifies them, and do not infer a result from a risk factor.

For emergency pathways, record source-defined red flags, urgency, action, and return precautions. Do not invent thresholds or emergency actions.

## Candidate order, result, exam, and finding records

For each candidate learner action, create a review-only record with:

- Draft ID, display label, action type, source references, jurisdiction, and version.
- Exact case/visit indication and supporting patient facts.
- Applicable age, history, medication, pregnancy, symptom, or risk conditions.
- Contraindications, exclusions, prerequisites, timing, method, specimen, and required consent.
- Whether the source says required, optional/conditional, not routinely indicated, or does not address the item.
- For tests: specimen and collection method, units and reference limits only when source-defined, reflex/confirmatory steps, and allowed scenario-seeded result references.
- For imaging/procedures: modality, indication, sequence, prerequisites, pregnancy considerations, and urgency where stated.
- Result/finding release trigger; learner-visible wording; behavior if no result was authored, the test was not completed, or the result is not ready.
- Explicit “not approved for runtime” status.

Do not invent patient-specific results, reference ranges, order sets, or a source-backed indication where none exists. Preserve uncertainty and “not stated.”

## Examination consent and chaperone review

For every proposed examination, separately record:

- Clinical indication and purpose for this scenario.
- Which parts of the examination are included and who is qualified to perform them.
- How the clinician requests permission, explains the exam, records affirmative consent, and responds to questions.
- Refusal, pause, withdrawal of consent, stop, and incomplete-exam behavior.
- Chaperone offer/requirement, patient choice, and how that choice is recorded, when addressed by applicable guidance.
- Completion criteria and the exact findings available only after an authorized completed examination.
- Findings withheld after refusal, stop, or incomplete examination.

If guidance is silent, mark the policy as an educator decision or local-policy dependency. Do not infer an exam protocol from a diagnostic category or a reference catalog entry.

## Educator rubric candidates

For each scenario-specific rubric proposal, provide:

- Draft rubric ID and scenarios/visit variants covered.
- Observable criteria linked to source-backed recommendations and case evidence.
- Performance anchors for each level; define what the learner must actually say, ask, interpret, or do.
- Weighting proposal or explicitly unweighted method, marked for educator decision.
- Evidence source for each criterion: authored scenario fact, elicited patient fact, authorized action, result, or learner submission.
- “Not observed,” “not applicable,” and unavailable-result handling.
- Critical safety criteria, their evidence anchors, and proposed debrief language, each marked for educator approval.
- Patient-centered communication, informed choice, and fair treatment criteria where supported by applicable guidance.
- Fairness rules: do not score demographic labels, identity, disability, education, culture, socioeconomic status, diagnosis, or disclosure behavior unless the scenario defines observable, relevant evidence and the educator explicitly approves its use.

Do not score a learner for ordering an item unless that action was explicitly included in the approved case catalog and the learner had an authorized opportunity to perform it. Do not convert a general guideline recommendation directly into a rubric criterion without case-specific evidence and educator review.

## First case pack

Prepare the first focused decision pack for the selected family:

“Contraception counseling and management.”

The internal record has multiple distinct visit variants: initiation/method selection; continuation/refill/side-effect/bleeding management; a named method-specific visit; and postpartum contraception. Do not combine them into one scenario or choose a named method without educator input. If the specific visit variant is missing, show the options and mark the case scope as awaiting educator selection.

The existing internal diagnostic example is “Focused history, vital signs, and condition-directed functional testing.” It is illustrative and is not a defined order or test panel. Reconcile it with current method-specific guidance and present candidate test/exam decisions separately for educator review.

## Deliverables

Return:

1. A source inventory with source roles, dates, jurisdiction, access status, and limitations.
2. A complete crosswalk for all 130 disorder records, 8 routine-care service records, modeled visit contexts, and diagnostic examples; report coverage by the 12 disorder packs and 8 service packs, plus unresolved mappings.
3. Twenty family decision-pack shells using the required contents above; preserve distinct service variants and attach applicable cross-cutting overlays.
4. A recommendation matrix grouped by domain, population, visit type, and applicable history/risk factors.
5. Candidate test, imaging, genetic, exam, procedure, emergency, result, and education catalogs with provenance and explicit draft-only status.
6. Scenario-specific educator decision cards listing exact approval questions and unfilled decision fields.
7. A rubric proposal with criteria, anchors, evidence, weights or an explicitly unweighted method, fairness checks, and open educator decisions.
8. A conflict, freshness, and gap register, including outdated, superseded, unavailable, secondary-source-only, and jurisdiction-dependent guidance.
9. A change log so later guideline updates can be detected and reviewed.

End with a concise list of the decisions the educator must make. Do not label any catalog, result rule, exam, or rubric approved.
