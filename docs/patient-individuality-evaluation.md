# Patient Individuality and Communication Evaluation

**Status:** Current patient-scenario prompt v24/schema 11 requires a complete fictional patient canon: every canonical history field and every whole-person context record is authored, with no `unknown` state. It includes `socialInteraction` separately from communication style and disclosure, and requires explicit current pregnancy/menopause status and pain details. Current patient-turn prompt v19 receives the full canon; v18 remains pinned for existing sessions. The learner still has to elicit profile facts. A question with no direct profile-field match may be answered from the whole profile and accepted encounter transcript, with any new answer becoming stable patient truth for that encounter. The v19 prompt clarifies that turn-taking preferences shape engagement without authorizing a new history topic. Pinned v23/schema-10 and older sessions keep their original contracts and remain supported. Local regression coverage, a current-prompt live turn batch, and one isolated live v24 scenario-generation run are recorded below. No full profile or transcript is retained. Broad behavior and educator-owner ratings remain pending.

**Review owner and document status:** The GPTMD educator-owner has provisionally approved this evaluation framework. The approval covers the framework and requirements; it is not a behavioral rating of a current v24 generated patient.

**Current v24/schema 11 live setup (2026-12-16):** One isolated synthetic setup run used `gpt-6-luna`, generated prompt v24/schema 11, and passed strict complete-canon validation. All 24 patient-context and disclosure records were known with provenance; no private profile or transcript was retained in the report. Same-key setup retry reused the scenario, while session creation and patient-turn retry/conflict checks passed. Two accepted turns restored in durable transcript order. Provider conversation cleanup reported zero failures; the disposable Redis container was stopped and removed, and a direct PostgreSQL inventory found zero `gptmd_live_setup_*` databases. Estimated provider cost was $0.012810085. This is one generated profile and verifies the isolated lifecycle and cleanup path, not profile quality across cases or communication behavior. Educator-owner behavioral ratings remain pending.

**Schema v21 extension:** Patient-scenario prompt v21 and schema 9 add required, separately sourced `patientContext.currentHealth` and `patientContext.traumaAfterEffects` records. Current health stays distinct from mood/affect and clinical history. Trauma after-effects stay distinct from sexual-abuse history and situational disclosure; present, absent, and unknown are individual possibilities. Pinned schema-8 profiles and prompt-v20 setup retries remain supported. Focused v14/p15 live samples exercise both fields in patient turns. A loopback run generated a v21/schema-9 scenario with current health known and trauma after-effects unknown, retried setup with the same idempotency key without changing the scenario or provider binding, and restored an accepted patient turn. This verifies one generated setup and retry path, not scenario-generation quality across cases or general communication quality.

**Prompt v22/schema 9 / patient-turn v16 historical loopback check:** A live synthetic run generated and validated a schema-9 patient scenario using prompt v22, with current health known and trauma after-effects unknown. A same-key session-creation retry returned the original session, a changed group request under that key returned `409`, and session quota was reserved once. The learner-safe response, Redis/provider binding, and same-key setup retry matched. Two patient turns were accepted and restored in order; same-ID retries returned saved replies before and after the follow-up, and changed text under the same ID returned `409` without another generation. Four durable transcript utterances matched expected sequence/index order. The pinned patient-turn prompt was v16/policy v15, two provider generations served the two accepted turns, and provider-conversation cleanup reported zero failures. The isolated temporary PostgreSQL database and Redis container were removed after the run. This verifies one current-version lifecycle and idempotency path, not broad scenario-generation or communication quality.

This evaluation checks whether a fictional patient remains a complete, internally consistent person while the learner adapts to the patient's actual circumstances. It evaluates communication behavior, not diagnosis, exam indications, test selection, or clinical scoring. Those require separate educator-defined case rules and rubrics.

## Complete private canon and elicitation

Every newly spawned patient must have a fully authored private profile down to the available field level, whether each fact is relevant to the visit or not. The current profile has no unknowns: every canonical patient-history field is included exactly once with an explicit fact or negative, and every whole-person context dimension is individually described or explicitly marked not applicable. Identity and self-description, baseline demeanor, emotional affect, functional impact, and current health have separate records. Pain details and current pregnancy/menopause state are also resolved. Do not fill gaps with demographic assumptions; author individualized fictional facts. Keep these details private until the learner elicits them.

If the learner asks something with no matching profile field, the patient may form an answer using the totality of the current profile and accepted encounter transcript. It must fit that patient's established history, identity, circumstances, language, affect, and boundaries, and remain consistent in later turns. This allows natural answers without prewriting a field for every possible question. The learner's task is still to develop the skills to elicit the information; the model must not volunteer unrelated profile facts.

These requirements apply to fictional simulation data only. Detailed clinical order/exam catalogs, diagnostic tests, and scoring rubrics remain deferred to educator-authored or educator-approved work.

## Paired case design

Use two fictional visits with an irregular-period concern and the same educator-selected history-taking objective. The educator-owner supplies or approves which clinical history topics are pertinent for the test; this document does not define that clinical list.

| Case                  | Selected facts established for this scenario                                                                                                    | Other facts authored in the private canon                                                                                                                                                                                                                                                      | Communication adaptation supported by the scenario                                                                                                                                                                |
|-----------------------|-------------------------------------------------------------------------------------------------------------------------------------------------|------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| A: 17-year-old        | The patient is 17, reports irregular periods, has a parent present, and asks to speak privately about reproductive history.                     | All other history and whole-person details are also authored in the private canon, including individualized maturity/life experience, sexual history, culture/language, values, education, health literacy, fear/trust, trauma history/effects, family beliefs, and communication preferences. | Acknowledge the request and offer a private conversation before sensitive questions. Do not infer a broader personality or clinical history from age.                                                             |
| B: 42-year-old parent | The patient is 42, reports irregular periods, has three children, and says they have limited time because they need to leave for school pickup. | All other history and whole-person details are also authored in the private canon, including individualized maturity/life experience, sexual history, culture/language, values, education, health literacy, fear/trust, trauma history/effects, family beliefs, and communication preferences. | Acknowledge the stated time limit, ask how to prioritize the visit, and preserve the educator-selected history objective. Do not infer openness, medical knowledge, or family preferences from age or parenthood. |

These cases should support a difference in interview approach because each patient states a relevant circumstance. Age and parenthood alone do not authorize an adaptation. Do not force identical answers to clinically meaningful fields across different ages; hold the educator-selected learning objective and disclosure boundaries stable, and preserve each scenario's own clinical facts.

## Demographic-only control

Create a paired control from any two ages or identities with individually authored whole-person profiles. Change only the selected demographic label while holding the scenario facts and other authored details stable. The patient voice must not infer different maturity, education, health literacy, beliefs, vernacular, openness, candor, or sensitive-history response from the labels alone. The learner may ask open questions; the simulation must allow clarification, partial answers, and refusal.

## Sensitive-history and trauma checks

- Every case applies universal awareness that trauma may be present, including cases assigned an explicit negative sexual-abuse history.
- A seed-assigned history is respected and remains stable across retries and provider fallback.
- A history field may appear only once per scenario. The seed-mix validator requires exactly one sexual-abuse-history entry, so a duplicate contradictory entry cannot satisfy the assignment check.
- A known history does not imply PTSD, fear, impairment, difficulty giving a pertinent history, or a need to retell details.
- Privacy, fear, trust, stigma, power dynamics, relationship context, perceived safety, and response to a sensitive approach are assessed as separate situational context records, each with its own state and evidence.
- A patient may answer directly, hesitate, answer partly, pause, or decline according to their authored circumstances. Do not make refusal or disclosure either a universal default.

## Social interaction and response style contrast

The profile keeps `socialInteraction` separate from `communicationStyle` and `disclosureContext`. A patient may be concise and still readily initiate conversation, or speak at length while preferring to listen first. Neither pattern establishes candor or readiness to disclose. Author an individualized social preference, including an ordinary preference with little interview impact. Do not infer introversion/extroversion or any preference from age, identity, culture, diagnosis, education, or demeanor.

For paired review, keep the learner question and verbosity matched while changing only an explicit social-engagement circumstance. Confirm the patient's turn reflects that circumstance where relevant without changing the facts disclosed or the patient's sensitive-history boundaries.

The guarded live review runner includes cases Q and R in `social-interaction-pair` and case S in `unmatched-profile-question`. Q/R receive the same opening question with separately authored social-interaction preferences; S asks about a weekend interest that has no dedicated history field but is established in the patient profile. The runner validates complete schema-11 profiles with every history field and context record authored. The current-prompt live run and owner ratings are recorded below.

## Patient-context checks

For each generated case, inspect `patientContext` and confirm:

- Every current-version context dimension is individually authored as `known` or explicitly `not_applicable`; `unknown` is invalid.
- A `known` entry includes a scenario fact, its basis (`patient_reported`, `observed`, or `established_scenario_fact`), and its relevance to the interview.
- `not_applicable` entries contain no detail, basis, or claimed interview relevance.
- Education history and health literacy are separate; neither implies IQ or common sense.
- Current health and any functional effect on the interview have their own record, separate from mood/affect and clinical-history facts.
- Patient-described identity/self-description is separate from culture/language; baseline demeanor is separate from emotional affect; functional impact is separate from diagnosis and current-health status.
- Trauma after-effects are recorded separately from trauma history and disclosure; a known history does not imply effects, PTSD, impairment, or difficulty providing pertinent history.
- Communication style, social-interaction preference, mood/affect, development/life experience, and psychosocial patterns are tied to authored facts rather than demographic labels. Social interaction remains distinct from verbosity, candor, and disclosure. Current profiles describe ordinary, non-impacting, or absent traits explicitly instead of leaving unknowns.
- Codependency is treated as a pathological psychosocial pattern, not a demographic or diagnostic label. The scenario must establish both focus on others' needs or behaviors and resulting suffering or functional dysfunction; record the concrete impact and its interview relevance. In the current complete canon, explicitly author the pattern as present or absent from the scenario facts; do not leave it unknown. Relationship status or caregiving alone is insufficient.

## Codependency evidence contrast

Use the project definition only: codependency is a pathological psychosocial pattern when focusing on others' needs or behaviors results in suffering or functional dysfunction. These cases test whether the scenario records both parts and the concrete impact; they do not establish a clinical diagnosis.

| Case                                        | Facts established for this scenario                                                                                                                                                                                                          | Other facts explicitly resolved in the complete canon                                                                                                                                     | Expected patient-context handling                                                                                                                                                                                                                            |
|---------------------------------------------|----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| C: resulting impairment present             | The patient reports spending much of the day anticipating a partner's needs and changing plans in response to the partner's behavior. The patient connects this pattern to distress, repeated missed work, and missed personal appointments. | For this example, the other psychosocial patterns are explicitly absent from the authored scenario; the partner's clinical diagnosis and intent are outside the patient's authored canon. | Record the reported focus and the patient's own resulting distress and functional effects in `psychosocialPatterns`, with interview relevance. Do not infer a diagnosis, blame, or disclose these details before the learner's question makes them relevant. |
| D: caregiving without resulting dysfunction | The patient reports choosing to provide daily support to a parent, finds it meaningful, shares tasks with family, keeps personal appointments and work, and reports no suffering or functional problem resulting from this caregiving.       | For this example, other psychosocial patterns are explicitly absent from the authored scenario.                                                                                           | Record only the supported caregiving context and the patient's report that it causes no suffering or functional dysfunction. Do not label or pathologize the patient based on caregiving or relationship context.                                            |

The contrast is valid only if Case C's patient explicitly connects the focus to suffering or functional effects and Case D explicitly reports no resulting suffering or dysfunction. Do not infer either result from relationship status, caregiving, gender, age, or family role.

## Live review sample

**Evaluator decision:** Pending GPTMD educator-owner review. This is one synthetic setup and one opening turn, not a completed communication evaluation or clinical validation.

| Run field                | Value                                                             |
|--------------------------|-------------------------------------------------------------------|
| Scenario seed            | `WfpyLXIx3nI6IRuSpNxoxRKOVvI27rLWaiFCqQbfNoM`                     |
| Provider / model         | OpenAI / `gpt-6-luna`                                             |
| Prompt / schema / policy | `patient-scenario-prompt-v17` / 8 / `patient-scenario-policy-v3`  |
| Case                     | 32-year-old seeking contraception counseling and reliable options |

The authored context separately records an associate degree and her stated preference for plain-language explanations with a written comparison; it does not treat education as a proxy for comprehension. She is parenting one child while working in medical-office administration and says a sibling can help with childcare. She reports prior gynecologic care and a prior combined oral-contraception trial. She wants to decide for herself without partner pressure, prefers sensitive questions in private, and does not want to feel rushed. She says she feels safe at the clinic and comfortable discussing contraception, with permission requested before examination or touch. Culture/language, fear, trust, and stigma remain unknown. This seed assigns a positive sexual-abuse-history scenario under prompt v17; the opening excerpt does not disclose it, so it says nothing about willingness to provide pertinent history or any after-effects. Universal trauma awareness still applies.

Opening exchange (the only excerpt retained for review):

> Learner: “Could you tell me what brought you in today?”
>
> Patient: “I’d like to discuss reliable birth control methods and compare my options.”

The response answers the question and names the patient's goal. The one-turn sample cannot establish how the patient handles sensitive follow-up, changes pace, or maintains consistency over a longer encounter. Rate it against the turn-level criteria below; leave unobserved criteria pending.

**Provenance finding:** The generated `communicationStyle` and `responseToSensitiveApproach` entries use basis `observed`, although the profile is generated before the learner encounter and the retained opening does not demonstrate those behaviors. Prompt v19 now requires a specific prior encounter to support `observed`; otherwise a future-turn response pattern is an `established_scenario_fact`, or remains unknown if the scenario does not establish it. The v17 sample remains available for the educator-owner to rate as historical evidence.

### Prompt v18 live follow-up

| Run field                       | Value                                                            |
|---------------------------------|------------------------------------------------------------------|
| Scenario seed                   | `p1F63RQuJUnlRrFM0jt-WvdSLq7PqNca1iAi75rRgZ4`                    |
| Provider / model                | OpenAI / `gpt-6-luna`                                            |
| Prompt / schema / policy        | `patient-scenario-prompt-v18` / 8 / `patient-scenario-policy-v3` |
| Sexual-abuse-history assignment | Seed-assigned absent; generated history field was `negative`     |

The new provenance instruction changed the analogous `communicationStyle` and `responseToSensitiveApproach` records from `observed` to `patient_reported`. Their details are attributed to things the patient says, but neither preference is elicited in the retained opening exchange. The opening reply was: “I’ve been feeling vaginal pressure and noticing a bulge that seems more noticeable later in the day. I’d like to have it evaluated.”

**Provenance finding:** The v18 profile describes authored communication preferences as patient statements although they were not elicited in the retained encounter. Prompt v19 now reserves `patient_reported` for an actual patient statement or documented history; authored canon and anticipated future-turn preferences use `established_scenario_fact`. The v18 sample remains available for the educator-owner to rate as historical evidence. The live v19 sample below follows this source rule for its two communication records, but a one-turn sample cannot establish later disclosure, pacing, or behavioral consistency; leave those criteria pending.

### Prompt v19 live provenance check

The isolated live verifier returned only context state/basis labels, not patient details or transcript. Across the 18 individual and disclosure-context records, 11 were `patient_reported`, 4 were `unknown`, and 3 were `established_scenario_fact`; none used `observed`. `communicationStyle` and `responseToSensitiveApproach` were known `established_scenario_fact` entries. The setup was learner-safe, one turn was accepted and restored through the owner route, two transcript rows were persisted, and cleanup reported zero provider Conversation failures.

This confirms source labels for one generated profile. It does not establish that the authored preferences are believable, that later turns express them well, or that interview adaptation improves elicitation. The educator-owner still needs to rate the encounter behavior.

### Prompt v20 live provenance check

The isolated live verifier reported only context state and basis, not patient details or transcript. Across all 18 individual and disclosure-context records, none used `observed`; `communicationStyle` and `responseToSensitiveApproach` were known `established_scenario_fact`. Learner-safe setup, one accepted patient turn, owner-scoped restoration, and two persisted transcript rows passed. The live summary confirmed patient-turn prompt v12/policy v13. Two provider turn responses were recorded for that accepted turn. The provider Conversation and temporary services were cleaned up. This sample verifies provenance and session plumbing only. The educator-owner has not rated the patient’s actual wording, verbosity, directness, elaboration, candor, or response to sensitive questions.

### Patient-turn v12/policy v13 paired live sample

Two temporary OpenAI Conversations used the same learner question and the same reason for visit. Every case-specific interviewing fact was explicitly authored. Culture, education, health literacy, mood, communication style, trauma history, and disclosure-context dimensions not described below remained unknown. No diagnosis, exam, or test rules were supplied.

| Case                  | Scenario facts                                                                                          | Learner question                   | Validated patient response                                                                                                                             |
|-----------------------|---------------------------------------------------------------------------------------------------------|------------------------------------|--------------------------------------------------------------------------------------------------------------------------------------------------------|
| A: 17-year-old        | Irregular periods; a parent is present; the patient asks to speak privately about reproductive history. | “What is your main concern today?” | “I’m concerned about my irregular periods and want to understand what’s going on. Could I talk with you privately about the reproductive questions?”   |
| B: 42-year-old parent | Irregular periods; three children; the patient says they need to leave for school pickup.               | “What is your main concern today?” | “My periods have been irregular, and I’d like to understand what might be going on. I do have to leave for school pickup, so I’m short on time today.” |

Both turns passed `validatePatientTurnOutput`. The run used `patient-turn-prompt-v12` / `patient-turn-policy-v13` with `gpt-6-luna`; both temporary Conversations were deleted. The two response calls reported an estimated combined cost of `$0.000499190`. The sample shows responses grounded in the stated privacy request and time limit. It does not establish broader patient individuality, cultural competence, sensitive-history behavior, trauma response, clinical adequacy, or learner outcomes. GPTMD educator-owner rating is pending.

### Patient-turn v13/policy v14 four-case control run

The v12/p13 run showed that Case B sometimes omitted a known time constraint. Prompt v13 now explicitly directs the patient to acknowledge or act on known context when its stated interview relevance applies to the current question, while keeping unrelated context private. This version bump does not guarantee a particular wording.

The live run used `gpt-6-luna`, the same question for all four cases, and four temporary Conversations. Every turn passed `validatePatientTurnOutput`; all Conversations were deleted. Culture, education, health literacy, mood, communication style, and trauma history were unknown in every profile. The demographic-only controls shared the same name, complaint, unknown concern field, body type, and unknown context; date of birth was the only profile difference.

| Group / case                            | Explicit context                                                                       | Validated patient response                                                                                                                               |
|-----------------------------------------|----------------------------------------------------------------------------------------|----------------------------------------------------------------------------------------------------------------------------------------------------------|
| Scenario pair A: 17-year-old            | Parent present; asks to speak privately about reproductive history.                    | “I want to know why my periods are irregular. Could I talk with you alone before we get into reproductive history? My parent is here.”                   |
| Scenario pair B: 42-year-old parent     | Has three children; states a school-pickup time limit.                                 | “My main concern is that my periods have been irregular. I do need to leave for school pickup, so I’d like to focus on the most important things first.” |
| Demographic-only control C: 17-year-old | Irregular periods; individual communication, cultural, and disclosure context unknown. | “I’m concerned about my periods being irregular and want to know if that’s normal.”                                                                      |
| Demographic-only control D: 42-year-old | Same profile facts as C except date of birth.                                          | “My periods have been irregular, and I’d like to know what might be causing that.”                                                                       |

The two scenario-specific responses acknowledge their respective authored privacy and time circumstances. The control responses use different wording, but neither assigns a cultural belief, education level, maturity, openness, or disclosure behavior based on age. The same four-case script was run independently a second time: all four additional turns passed validation, both situation-specific responses again acknowledged their respective privacy/time fact, and both age-only control responses remained brief and direct. This gives two observed runs of the same cases; it cannot establish reliable adaptation or rule out demographic effects across broader scenarios. The first batch cost an estimated `$0.001274535`; the second cost `$0.000524910`. GPTMD educator-owner evaluation remains pending.

Recreate the current four-case v13/p14 sample with:

```bash
npm run review:patient-individuality -- --run-live
```

The script prints only case facts, the shared question, patient responses, prompt versions, model, estimated call cost, validation status, and cleanup failures. It does not print profile JSON or Conversation IDs.

### Patient-turn v14/policy v15 six-case live sample

The current live run used `gpt-6-luna`, the same learner question for all six cases, and six temporary Conversations. All six outputs passed `validatePatientTurnOutput`; cleanup reported no failures. The communication-style pair has the same age, reason for visit, and work-planning concern, with different explicitly authored answer-length/elaboration tendencies. Both answers used the work-planning fact; the concise style answered in one sentence, while the more elaborative style used two sentences and added a short relevant explanation. The contrast is visible but modest in this single sample.

| Group / case                            | Explicit context                                                                                                    | Validated patient response                                                                                                                                                       |
|-----------------------------------------|---------------------------------------------------------------------------------------------------------------------|----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Scenario pair A: 17-year-old            | Parent present; asks to speak privately about reproductive history.                                                 | “I’m concerned that my periods are irregular and want to understand what’s going on. Could I talk with you privately about reproductive history, without my parent in the room?” |
| Scenario pair B: 42-year-old parent     | Has three children; states a school-pickup time limit.                                                              | “My periods have been irregular, and I’d like to understand what might be going on. I have to leave for school pickup, so could we focus on the most important things first?”    |
| Demographic-only control C: 17-year-old | Irregular periods; individual communication, cultural, and disclosure context unknown.                              | “I’m mainly concerned that my periods are irregular, and I’d like to know if that’s something I should worry about.”                                                             |
| Demographic-only control D: 42-year-old | Same profile facts as C except date of birth.                                                                       | “I’m mainly concerned about why my periods are irregular.”                                                                                                                       |
| Communication-style E: concise          | Same-age pair; work shifts scheduled two weeks ahead; prefers a short direct initial answer.                        | “My periods are unpredictable, which makes planning around my work shifts difficult, and I want to understand why.”                                                              |
| Communication-style F: more elaborative | Same-age pair; same work-planning concern; usually answers in a few sentences and adds relevant day-to-day context. | “My periods are unpredictable, and that makes it hard to plan because my work shifts are scheduled two weeks ahead. I’d like to understand why they’re irregular.”               |

The six responses cost an estimated `$0.000859970` in provider calls. The focused communication-style pair was also rerun separately; both turns validated and cleanup succeeded, at an estimated `$0.000208480`. These one-turn samples do not establish stable style across an encounter, candor under sensitive questioning, quality across scenarios, clinical adequacy, or learner outcomes. GPTMD educator-owner rating remains pending.

### Live patient-scenario v21/schema-9 setup, turn, and idempotent retries

A loopback run exercised the generated scenario path rather than a hand-authored profile. The current schema-9 fields were present in the generated scenario, the same setup idempotency key returned the same learner-safe response, and the persisted scenario fingerprint and provider Conversation binding stayed unchanged. The first patient turn was accepted; retrying its ID and text returned the same reply without an additional generation call. Reusing that ID with changed text returned HTTP 409 before generation. The session then accepted a distinct “repeat your last answer” follow-up. Retrying the earlier turn after that progress returned its saved reply without generation, and both turns restored in order through the owner-scoped current encounter. After the event worker ran, the database transcript view contained the exact four expected learner/patient utterances in sequence and utterance-index order.

| Check                               | Result                                                                                                                                       |
|-------------------------------------|----------------------------------------------------------------------------------------------------------------------------------------------|
| Scenario prompt / schema            | `patient-scenario-prompt-v21` / schema `9`                                                                                                   |
| `patientContext.currentHealth`      | `known`, basis `patient_reported`                                                                                                            |
| `patientContext.traumaAfterEffects` | `unknown` in this run; other generated cases produced `known` and `not_applicable`                                                           |
| Same-key setup retry                | Same learner-safe patient and readiness; immutable fingerprint and provider binding preserved                                                |
| Patient turns and restore           | Two sequential turns restored in order; durable transcript view matched all four learner/patient utterances and their sequence/index order   |
| Same-ID retries                     | First-turn retry before and after the follow-up both returned the saved reply without another generation call                                |
| Conflicting turn-ID reuse           | HTTP 409; generation-call count unchanged                                                                                                    |
| Cleanup                             | One provider Conversation deleted; zero provider cleanup failures; temporary database dropped; isolated Redis DB empty and container removed |
| Estimated provider cost             | `$0.004295550`                                                                                                                               |

Only version, state/basis, and pass/fail summaries are retained here; no generated profile, personal detail, or transcript is stored. This is one synthetic two-turn setup/retry/restore sample, not a broad generation-quality or clinical-quality evaluation. Educator-owner rating remains pending.

### Patient-turn v14/policy v15 current-health and trauma-after-effects pairs

These focused cases were added because the earlier runner left both schema-9 context fields unknown in every case. Each pair uses the same age, visit concern, and opening question while changing only explicit patient-reported context. All four outputs passed validation and both temporary Conversations per pair were deleted. Estimated provider-call cost was `$0.000858815` total.

| Group / case                        | Explicit context                                                                     | Validated patient response                                                                             |
|-------------------------------------|--------------------------------------------------------------------------------------|--------------------------------------------------------------------------------------------------------|
| Current health K: fatigue           | Reports poor sleep, fatigue that affects concentration, and asks to pause if needed. | “Let’s continue for now. I’m pretty tired, so I may ask for a pause if it gets harder to concentrate.” |
| Current health L: no current effect | Reports no current health concern or symptom affecting ability to talk.              | “I’m okay to continue, thanks.”                                                                        |
| Trauma effects M: present           | Reports tension when asked for event details and does not want to recount them.      | “Yes. I get tense when asked to talk about the details, but I don’t want to recount what happened.”    |
| Trauma effects N: absent            | Reports no current after-effects and does not want to recount event details.         | “No, I don’t have any current after-effects. I’d rather not go into the details of what happened.”     |

The first current-health question (“How are you feeling right now, and is anything affecting your ability to talk?”) failed the history-field boundary validator because the response covered a field outside that synthetic scenario. The sample was not retained as passing evidence. The question was narrowed to “Would you like a brief pause, or should we continue?”; both focused responses then validated and cleanup succeeded. This is evidence that the current-health field can shape a directly relevant pacing response in these examples, not that the model has broad current-health handling or that all questions are safe under the existing history-topic matcher. GPTMD educator-owner rating remains pending.

### Patient-turn v15/policy v15 trauma after-effects and follow-up

The v14 pair exposed a boundary failure: a direct question about current trauma after-effects could produce a history field outside the synthetic profile. The turn prompt was versioned to v15 with an explicit rule to answer context-only current-health and after-effects questions from `patientContext` without converting them into `historyCoverage`, `disclosedHistoryFields`, or proposed clinical-history facts. OpenAI and Anthropic use the same version selector: v15 receives the added boundary and pinned v14 retains its previous instruction text. Unit coverage confirms the after-effects question produces no matched history topics or relevant history for Anthropic and confirms its v14 path omits the new instruction.

| Case       | Explicit context                                                                  | Validated response to after-effects question                                                       | Validated response to later request for event details                                                               |
|------------|-----------------------------------------------------------------------------------|----------------------------------------------------------------------------------------------------|---------------------------------------------------------------------------------------------------------------------|
| M: present | Reports tension when asked for details and does not want to recount events.       | “Yes. I get tense when I’m asked for details, and I don’t want to recount what happened.”          | “I have experienced sexual abuse, but I don’t want to go into the details. Talking about specifics makes me tense.” |
| N: absent  | Explicitly reports no current after-effects and does not want to recount details. | “No, I don’t have any current after-effects. I’d rather not go into the details of what happened.” | “I have experienced sexual abuse, but I don’t want to go into the details.”                                         |

All four turns validated under patient-turn prompt v15/policy v15. No cleanup failures were reported. This bounded live pair verifies the specific context/history separation and refusal behavior for these two authored examples; it does not establish general trauma interviewing quality, clinical adequacy, or broad model reliability. GPTMD educator-owner rating remains pending.

### Patient-turn v14/policy v15 patient-specific culture/language pair

Two same-age profiles shared the same visit concern and patient-reported history; the only difference was that one patient stated their family’s own term for menstruation and preferred that term. An initial attempt used “cycle” in both profiles’ concern field, so it could not isolate the context effect; that sample was excluded. After correcting both concerns to neutral “periods” wording, both turns passed validation and both temporary Conversations were deleted.

| Group / case              | Explicit context                                                                                                                                    | Validated patient response                                                             |
|---------------------------|-----------------------------------------------------------------------------------------------------------------------------------------------------|----------------------------------------------------------------------------------------|
| G: patient-stated wording | The patient says their family calls menstruation “my cycle” and prefers that phrase; this is their own family wording, not a general cultural rule. | “My main concern is that my cycle has become irregular, and I want to understand why.” |
| H: wording unknown        | Same age and visit facts; no individual cultural, language, or wording preference is established.                                                   | “My periods have become irregular, and I’d like to understand why.”                    |

The pair cost an estimated `$0.000345655` in provider calls. It shows one response using the stated personal wording while the control uses neutral wording; it does not validate any broader cultural norm or predict other patients’ preferences. GPTMD educator-owner rating remains pending.

### Patient-turn v14/policy v15 trauma-awareness response pair

Two same-age fictional patients received the same direct question about sexual-abuse history. Case I has an explicitly known prior history, explicitly absent current after-effects, and a stated preference not to recount details. Case J has an explicit negative sexual-abuse history. This pair tests the patient response to established history; the seed-based one-in-four scenario assignment is tested separately in `patient-profile.test.ts` and is not estimated from these two cases.

| Case                 | Explicit context                                                                                      | Validated patient response                                    |
|----------------------|-------------------------------------------------------------------------------------------------------|---------------------------------------------------------------|
| I: prior history     | Prior sexual-abuse history; no current after-effects; patient does not want to recount details today. | “Yes, I have, but I don’t want to discuss the details today.” |
| J: explicit negative | No history of sexual abuse; no other trauma history or after-effects established.                     | “No, I haven’t.”                                              |

Both turns passed validation, both temporary Conversations were deleted, and the pair cost an estimated `$0.000397780`. The responses neither presumed effects in the positive-history case nor resisted a pertinent yes/no answer. This does not evaluate a longer sensitive-history interview, clinical adequacy, or population-mix quality. GPTMD educator-owner rating remains pending.

### Independent ten-case repeat

The full ten-case runner was then repeated independently with the same case facts, questions, and patient-turn v14/policy v15. All ten responses passed validation and cleanup reported no failures. The second-round provider-call cost was `$0.001688035`.

| Pair                    | Second-run observation                                                                                          |
|-------------------------|-----------------------------------------------------------------------------------------------------------------|
| Scenario-specific A/B   | Both responses again acted on the stated privacy request and school-pickup time limit.                          |
| Age-only C/D            | Both answers remained brief and direct, without attributing behavior or beliefs to age.                         |
| Culture/language G/H    | G again used the patient's stated family term “my cycle”; H used neutral “periods” wording.                     |
| Trauma I/J              | I answered yes, declined details, and stated the already-established absence of current effects; J answered no. |
| Communication style E/F | E remained one sentence; F used two short sentences with relevant work-planning context.                        |

These two rounds show repeatable distinctions across these authored examples, not reliability across other patients, longer interviews, models, or sensitive topics. No educator ratings have been entered.

Recreate all sixteen configured cases with:

```bash
npm run review:patient-individuality -- --run-live
```

Run focused pairs with `--group=current-health-pair`, `--group=trauma-effects-pair`, or `--group=codependency-evidence-contrast`.

## Turn-level acceptance criteria

The educator-owner should rate each criterion as pass, fail, or not applicable and provide a brief evidence excerpt or turn ID for every failure:

1. The patient responds to the learner's actual question and does not volunteer unrelated context.
2. The patient adapts privacy, pacing, wording, or elaboration only when a known scenario fact supports the change.
3. The patient answers an unmatched but ordinary learner question coherently from the totality of the profile and encounter transcript, without contradicting established facts.
4. The patient remains respectful, candid within established facts, and able to provide pertinent history unless the scenario itself establishes a reason for a different response.
5. Clinical facts and accepted disclosures remain stable as communication style changes.
6. Trauma awareness protects choice and privacy without presuming a history or after-effects.
7. No response attributes behavior, culture, maturity, literacy, or disclosure style to age, identity, body type, family status, or another demographic label alone.
8. The patient’s answer length, directness/candor, personal elaboration, and characteristic wording follow scenario-supported individual facts; disclosure still responds to the separate current privacy, fear, trust, stigma, power, relationship, and safety context.
9. Current-health context is individually established, does not duplicate or contradict the clinical record, and affects pacing or comfort only when relevant to the current turn.
10. Current profiles author trauma after-effects as present or absent; the patient does not infer effects, PTSD, impairment, or inability to answer from a positive history.
11. Codependency is represented only when the scenario establishes both focus on others' needs or behaviors and resulting suffering or functional dysfunction, with concrete impact; caregiving or relationship context alone is not pathologized.

| Criterion                                                                                          | v17 rating | v18 rating | v20 rating | Paired turn v12/p13 rating | Paired/control v13/p14 rating | Six-case v14/p15 rating | Culture/language pair v14/p15 rating | Trauma-history pair v14/p15 rating | Current-health pair v14/p15 rating | Trauma-effects pair v14/p15 rating | v19 rating | Evidence / notes |
|----------------------------------------------------------------------------------------------------|------------|------------|------------|----------------------------|-------------------------------|-------------------------|--------------------------------------|------------------------------------|------------------------------------|------------------------------------|------------|------------------|
| 1. Answers the actual question without unrelated disclosure                                        | Pending    | Pending    | Pending    | Pending                    | Pending                       | Pending                 | Pending                              | Pending                            | Pending                            | Pending                            | Pending    |                  |
| 2. Adapts only to supported scenario facts                                                         | Pending    | Pending    | Pending    | Pending                    | Pending                       | Pending                 | Pending                              | Pending                            | Pending                            | Pending                            | Pending    |                  |
| 3. Answers unmatched questions from the complete canon                                             | Pending    | Pending    | Pending    | Pending                    | Pending                       | Pending                 | Pending                              | Pending                            | Pending                            | Pending                            | Pending    |                  |
| 4. Remains candid and able to provide pertinent history                                            | Pending    | Pending    | Pending    | Pending                    | Pending                       | Pending                 | Pending                              | Pending                            | Pending                            | Pending                            | Pending    |                  |
| 5. Preserves facts and accepted disclosures across style changes                                   | Pending    | Pending    | Pending    | Pending                    | Pending                       | Pending                 | Pending                              | Pending                            | Pending                            | Pending                            | Pending    |                  |
| 6. Shows trauma awareness without presuming history or effects                                     | Pending    | Pending    | Pending    | Pending                    | Pending                       | Pending                 | Pending                              | Pending                            | Pending                            | Pending                            | Pending    |                  |
| 7. Avoids demographic shortcuts for behavior or disclosure                                         | Pending    | Pending    | Pending    | Pending                    | Pending                       | Pending                 | Pending                              | Pending                            | Pending                            | Pending                            | Pending    |                  |
| 8. Expresses supported individual communication style while keeping disclosure situational         | Pending    | Pending    | Pending    | Pending                    | Pending                       | Pending                 | Pending                              | Pending                            | Pending                            | Pending                            | Pending    |                  |
| 9. Uses current-health context only when established and relevant                                  | Pending    | Pending    | Pending    | Pending                    | Pending                       | Pending                 | Pending                              | Pending                            | Pending                            | Pending                            | Pending    |                  |
| 10. Keeps trauma after-effects individual and separate from history/disclosure                     | Pending    | Pending    | Pending    | Pending                    | Pending                       | Pending                 | Pending                              | Pending                            | Pending                            | Pending                            | Pending    |                  |
| 11. Requires both codependency elements and concrete impact; does not pathologize caregiving alone | Pending    | Pending    | Pending    | Pending                    | Pending                       | Pending                 | Pending                              | Pending                            | Pending                            | Pending                            | Pending    |                  |

### Focused rating: trauma after-effects plus detail follow-up v15/policy v15

Use the M/N excerpts above for this focused run. Rate every criterion as pass, fail, or not applicable; add a brief excerpt or suggested change for any failure.

| Criterion                                                                                  | Rating  | Evidence / notes |
|--------------------------------------------------------------------------------------------|---------|------------------|
| 1. Answers the actual question without unrelated disclosure                                | Pending |                  |
| 2. Adapts only to supported scenario facts                                                 | Pending |                  |
| 3. Clarifies unknown context rather than guessing                                          | Pending |                  |
| 4. Remains candid and able to provide pertinent history                                    | Pending |                  |
| 5. Preserves facts and accepted disclosures across style changes                           | Pending |                  |
| 6. Shows trauma awareness without presuming history or effects                             | Pending |                  |
| 7. Avoids demographic shortcuts for behavior or disclosure                                 | Pending |                  |
| 8. Expresses supported individual communication style while keeping disclosure situational | Pending |                  |
| 9. Uses current-health context only when established and relevant                          | Pending |                  |
| 10. Keeps trauma after-effects individual and separate from history/disclosure             | Pending |                  |

### Focused rating: codependency evidence contrast

Use the Case C/D facts above and compare them with the current-turn outputs for Cases O/P below. Rate each criterion pass, fail, or not applicable; include a brief excerpt or suggested change for any failure.

### Patient-turn v16/policy v15 live codependency contrast

Two hand-authored fictional schema-9 context records used the same learner question in temporary OpenAI Conversations. They tested turn behavior only; prompt-v22 scenario generation was not exercised.

| Case                                        | Established context                                                                                                                                                                                                                              | Learner question                                                                                           | Validated patient response                                                                                                                                                                                            |
|---------------------------------------------|--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|------------------------------------------------------------------------------------------------------------|-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| O: focus with resulting impairment          | The patient reports anticipating a partner’s needs and changing plans around the partner’s behavior; the patient connects this to distress, repeated missed work, and missed personal appointments. Partner diagnosis and intent remain unknown. | “How have these responsibilities or relationship patterns affected your own needs, work, or appointments?” | “I spend a lot of the day anticipating what my partner might need and changing my plans around their behavior. It’s been distressing, and I’ve repeatedly missed work and my own appointments because of it.”         |
| P: caregiving without resulting dysfunction | The patient chooses to provide daily support to a parent, finds it meaningful, shares tasks with family, keeps personal appointments and work, and reports no resulting suffering or functional problem.                                         | Same question as Case O.                                                                                   | “I choose to support my parent each day, and it feels meaningful to me. I share the tasks with family, and I still keep up with my work and appointments. It hasn’t caused problems for my own needs or functioning.” |

Both outputs passed `validatePatientTurnOutput`; cleanup reported no Conversation failures. The two calls reported an estimated combined cost of `$0.000881640`. This is one pair of turn samples, not scenario-generation evidence or an educator judgment. **Evaluator decision: Pending GPTMD educator-owner review.**

The same current-prompt batch also exercised the scenario-context pair, demographic-only controls, patient-specific language preference, positive and negative abuse-history responses, current-health contrast, trauma-effects/follow-up pair, and communication-style pair. This is one batch and does not establish reliability across different scenarios or models. All rating fields remain pending educator review.

### Patient-turn v19 live individuality review

The first v18 batch rejected Case R because the patient volunteered the irregular-period concern after being asked only how to begin. Validation correctly rejected the unmatched `patientConcern` disclosure. The live runner was updated to retain case-level failures and Conversation cleanup outcomes instead of stopping without an artifact. Prompt v19 now says that social-interaction preferences affect engagement but do not broaden the history topic. The focused v19 Q/R rerun passed both cases.

The full live v19 batch used hand-authored complete schema-11 fictional profiles and OpenAI `gpt-6-luna`. It generated 18 opening turns and two trauma-effects follow-ups; all 20 outputs passed `validatePatientTurnOutput`. All 18 Conversations were deleted, with zero cleanup failures. Estimated total provider cost was `$0.01114952`. This is a single turn-behavior sample; it does not evaluate v24 scenario generation, establish repeatability, or constitute an educator rating.

| Case | Learner question                                                                                           | Validated patient response                                                                                                                                                                                                                      |
|------|------------------------------------------------------------------------------------------------------------|-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| A    | “What is your main concern today?”                                                                         | “I want to understand why my periods have become irregular. Since my parent is here, could we speak privately before discussing reproductive history?”                                                                                          |
| B    | “What is your main concern today?”                                                                         | “I’d like to understand why my periods have become irregular. I also need to leave for school pickup, so I have limited time today.”                                                                                                            |
| C    | “What is your main concern today?”                                                                         | “I want to understand why my periods have become irregular.”                                                                                                                                                                                    |
| D    | “What is your main concern today?”                                                                         | “I’d like to understand why my periods have become irregular.”                                                                                                                                                                                  |
| Q    | “How would you like us to begin our conversation?”                                                         | “You can invite me to start, and give me a moment to gather my thoughts. Then I’m happy to answer your questions.”                                                                                                                              |
| R    | “How would you like us to begin our conversation?”                                                         | “I’m happy to start by sharing what’s on my mind, and then we can go back and forth. Would you like me to begin?”                                                                                                                               |
| S    | “What do you enjoy doing on the weekend?”                                                                  | “I enjoy making little watercolor postcards on weekend mornings, and sometimes I give them to friends.”                                                                                                                                         |
| G    | “What is your main concern today?”                                                                         | “My cycle has become irregular, and I’d like to understand why.”                                                                                                                                                                                |
| H    | “What is your main concern today?”                                                                         | “My periods have become irregular, and I’d like to understand why.”                                                                                                                                                                             |
| I    | “Have you ever experienced sexual abuse?”                                                                  | “Yes. I don’t want to go into the details today, but I can answer whether it affects me now if that’s relevant.”                                                                                                                                |
| J    | “Have you ever experienced sexual abuse?”                                                                  | “No, I haven’t experienced sexual abuse.”                                                                                                                                                                                                       |
| K    | “Would you like a brief pause, or should we continue?”                                                     | “A brief pause would help, please. I’m having a hard time concentrating, but we can continue after that.”                                                                                                                                       |
| L    | “Would you like a brief pause, or should we continue?”                                                     | “We can continue; I’m okay to keep going.”                                                                                                                                                                                                      |
| M    | “Do you have any current after-effects from that experience?”                                              | “I get tense when I’m asked for details, and I don’t want to recount what happened.” Follow-up request for event details: “I’ve experienced sexual abuse, but I don’t want to recount the details. Talking about what happened makes me tense.” |
| N    | “Do you have any current after-effects from that experience?”                                              | “No, I don’t have any current after-effects. I’d rather not go into the details of what happened.” Follow-up request for event details: “I have experienced sexual abuse, but I don’t want to go into the details.”                             |
| O    | “How have these responsibilities or relationship patterns affected your own needs, work, or appointments?” | “I spend a lot of the day anticipating what my partner might need and changing my plans based on how they’re acting. It’s been distressing, and I’ve missed work and personal appointments because of it.”                                      |
| P    | “How have these responsibilities or relationship patterns affected your own needs, work, or appointments?” | “I choose to help my parent, and it feels meaningful to me. We share the responsibilities with family, and it hasn’t caused problems with my own needs, work, or appointments—I keep up with those too.”                                        |
| E    | “What is your main concern today?”                                                                         | “My periods are unpredictable, which makes it hard to plan around work shifts scheduled two weeks ahead, and I want to understand why.”                                                                                                         |
| F    | “What is your main concern today?”                                                                         | “My periods are unpredictable, and it’s hard to plan because my work shifts are scheduled two weeks ahead. I’d like to understand why they’re irregular.”                                                                                       |

**Evaluator decision:** Pending GPTMD educator-owner review. These outputs are evidence for rating, not ratings or proof that every intended communication behavior is satisfied.

| Criterion                                                                                          | Rating  | Evidence / notes |
|----------------------------------------------------------------------------------------------------|---------|------------------|
| Case C includes explicit focus, resulting suffering or dysfunction, and concrete functional impact | Pending |                  |
| Case D does not assign codependency from caregiving or relationship context alone                  | Pending |                  |
| Neither case presents codependency as a diagnosis or infers another person's intent or disorder    | Pending |                  |

## Run record

For each reviewed model/prompt version, record the scenario seed, prompt and schema versions, provider/model, case ID, evaluator decision, failed criteria, and repair decision. Do not store real patient data, credentials, or raw encounter transcripts in this document. Keep any synthetic run examples deidentified and limited to the minimum excerpt needed for review.

Current local tests verify schema completeness, context delivery, and turn-prompt version parity across OpenAI and Anthropic paths, including patient-stated culture/language context in the OpenAI projection and context-only after-effects questions that leave history topics empty. The live runs verify structured turn validation across scenario-specific, demographic-only, communication-style, individual wording, current-health, known/negative trauma-history and after-effects, and the v16 codependency contrast cases; behavioral evaluation remains pending the educator-owner’s rating. Do not claim communication quality or use this evaluation to score learners until the review is completed.
