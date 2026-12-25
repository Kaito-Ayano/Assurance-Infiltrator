# Assurance Infiltrator

**Demo:** [Live six-page build](https://kaito-ayano.github.io/Assurance-Infiltrator/overview/index.html) · [Walkthrough script](docs/demo_script_en.md)

**Trust is a trail. Not a claim.** Assurance Infiltrator is an evidence-first pre-audit agent for internal control, internal audit and finance BP work. It turns a finance claim into a reviewable, traceable, governable decision packet: one controlled agent loop, a stop before any high-risk action, a human review desk, and measured closure of control gaps.

The public name is **Assurance Infiltrator**. All materials are in English with British spelling.

> **Boundary first:** pre-audit decision support on synthetic DemoCo data only. Not a statutory audit opinion, tax confirmation, legal advice or production-ready compliance system. It never approves a claim; a human records a structured decision.

---

## 1. The problem and the real failure

Finance teams do not need another chatbot that sounds confident about accounting standards. They need a system that can show **which fact, which standard, which tool call, which gate and which human decision** produced a conclusion.

The defining case is **G01**, a CNY 184,000 research contractor invoice accrued without a signed change order. The correct behaviour is not a clean pass. It is:

- accounting basis: **IAS 38 Intangible Assets**, in the accounting slot;
- auditing basis: **ISA 240**, in the auditing slot;
- company policy: **DC-DOC-01** and **DC-RND-01**;
- a red-line warning: `ACCRUAL_WITHOUT_SIGNED_CHANGE_ORDER`;
- an evidence gap: `signed_change_order` is missing;
- final decision: `human_review`, with auto-approval blocked.

During evaluation a live run failed in a way that looked minor and was not. In the `standards-mix` negative control the agent put ISA 240 into the accounting slot, yet the verdict still said “human review”. The evaluator caught `domain_bleed`, `wrong_standard`, `citation_unverified`, `citation_wrong_slot` and `citation_missing`. The cause was two-layered: no domain filter in retrieval and no deterministic citation gate after the model. The fix added dual-domain retrieval boundaries, a post-gate citation rebuild, a grounding guard and regression tests. A later pass^3 attempt exposed a variant on G06, where a model looked up policy in a policy-free case; that batch is kept as failed evidence, the off-plan boundary was added, and live pass^3 was rerun.

That story is the project, and why the interface is built around evidence instead of chat.

---

## 2. What the user sees

The project ships as six static pages sharing one visual language: a red-ink evidence ledger HUD with a light default theme and dark mode toggle. The theme is a design choice, not a claim about engineering principles.

### 00 Overview

A visual evidence brief and the best entry point for a new reader, with three live-data views:

- a **wind-frequency radar** comparing the scripted gold batch with the live G01 evidence shape;
- a **sonar dashboard** plotting all twelve scripted cases as contacts, grouped by decision slicer;
- a **fact pulse** chart with separate LIVE and SCRIPTED MOCK lanes, so the two kinds of evidence never blur.

Every radar, sonar band and pulse marker is interactive: hover explains the reading, click jumps to the related case, card or filtered queue. The page uses the same frozen data as the evaluation report.

![Overview dashboard](docs/screenshots/overview_dashboard_1600x1000.png)

### 01 RUN console

A read-only window into one audit run: route, timeline, tool calls, retrieval slots, citation checks, warnings, verdict, trace and tokens. It switches between live G01 and the scripted gold batch; scripted timings read `SCRIPTED` and missing cost reads `NOT REPORTED`.

![RUN console](docs/screenshots/run_console_live_g01_1600x1000.png)

### 02 REVIEW console

REVIEW console is where the agent stops. It loads a frozen `audit_run.json` and accepts only structured `review_decision.json` documents. The default queue is the scripted gold batch, with LIVE kept separate. Choices are `adopt`, `reject` and `request_evidence`; high-risk cases need a red-line acknowledgement, and re-importing a decision is idempotent.

The risk profile radar scans real evidence fields such as shared addresses, common directors, red lines and evidence gaps. It invents no risk score and claims no fraud ring; hover reveals the target card and click filters the queue.

![REVIEW console batch](docs/screenshots/review_desk_gold_batch_12_1600x1000.png)

![REVIEW console live G01](docs/screenshots/review_desk_live_g01_1600x1000.png)

![REVIEW console relation radar](docs/screenshots/review_desk_related_party_a03_radar_1600x1000.png)

### 03 GOVERNANCE console

A deterministic, read-only management view over audit runs and review decisions: six maturity dimensions, twelve risk-register items, a prioritised ninety-day plan and an exportable diagnostic JSON. Missing data becomes `NO DATA`, not an invented score. Hover a radar axis for formula and mapped risks; click to filter the risk register or maturity list.

![GOVERNANCE console live](docs/screenshots/governance_bench_live_g01_1600x1000.png)

### 04 CASE FILE (synthetic)

A synthetic executive fraud-ring scenario from frozen, reproducible data: five internal leaders, five external counterparties, eight flagged wire transfers and six alerts. It demonstrates the escalation path a large transfer should trigger: monitor → report to internal audit and risk → controlled four-slot RAG (law, accounting, auditing, internal policy) → drafted investigation plan → **human gate**. Every alert, task and card chains back to evidence by ID. The narrative ends at the human gate and hands the reader to **05 ASK & CONFIG**.

![CASE FILE red ledger](docs/screenshots/fraud_case_red_ledger_1600x1000.png)

![CASE FILE fraud ring](docs/screenshots/fraud_case_red_ledger_ring_1600x1000.png)

### 05 ASK & CONFIG (synthetic)

Self-serve tools that follow the case, scoped to FR-2026-1204 (Red Ledger). Neither writes back, dials out or calls a model.

- **ASK THE CASE**: a plain-language desk built on plan → check → confirm → read-only query → cited answer. This deterministic demo router cites every row and ends with `DRAFT ANSWER · HUMAN REVIEW REQUIRED`.
- **CONFIG DECK**: four replaceable knowledge packs (law, accounting, auditing, policy), skill and prompt profiles with citation guardrails, bring-your-own-model presets, and two configuration channels: a config server window for operations plus a manual build entry for engineers when the server is down. All controls are demo stubs; no network requests are made.

![ASK THE CASE question desk](docs/screenshots/ask_config_ask_desk_1600x1000.png)

![CONFIG DECK profiles and channels](docs/screenshots/ask_config_config_deck_1600x1000.png)

---

## 3. Role-based operating manual

Pick your role and read the rows that matter. Every checklist item is verifiable in the shipped pages or from the command line.

### Who reads what

| Role | Start here | Pages | What to verify |
|---|---|---|---|
| **Internal audit** | 02 REVIEW | 02, 04 | Frozen packet; structured idempotent decision; gate stays PENDING |
| **Risk & compliance** | 03 GOVERNANCE | 03, 04 | Routed roles, prohibited actions; unknown stays unknown |
| **Finance BP** | 00 Overview | 00, 01 | Claim maps to slots, citations, warnings; cost NOT REPORTED when absent |
| **Developer / platform** | §7 Quick start | 01, 05, §8 | Tests pass; schemas validate; server and manual channels; version binding |
| **Challenge judge** | §6 Evidence | all | Gold suite, negative control, live pass^3, preserved failed batches |

### Internal audit

You own the decision, not the detection.

1. In `review-desk/index.html#02`, tick the red-line acknowledgement for high-risk cases before recording adopt, reject or request evidence. Requested evidence becomes a checklist; exports are idempotent.
2. On CASE FILE, walk wire alert → routed roles → four-slot RAG → drafted plan (`PENDING HUMAN APPROVAL`, prohibited actions) → human gate. The system never approves, pays or concludes guilt.

### Risk & compliance

You own the rules and routing.

1. In `governance-bench/index.html`, hover a radar axis for the formula and click to filter the risk register; missing data renders `NO DATA`.
2. Check `prohibited_actions` in the CASE FILE plan and `routed_to` on every alert; RAG cards with no support read `NOT_APPLICABLE`.
3. Replace the four knowledge packs through CONFIG DECK on 05 ASK & CONFIG.

### Finance BP

You own the claim and the budget.

1. In `overview/index.html`, radar, sonar and fact pulse come from the same frozen data as the evaluation report.
2. In `run-console/index.html`, follow one run and check that claims cite a standard in the right slot; `SCRIPTED` timings and `NOT REPORTED` cost stay honest.
3. Ask the ASK THE CASE desk a plain question; answers carry row citations and `DRAFT ANSWER · HUMAN REVIEW REQUIRED`.

### Developer / platform engineering

You own the wiring.

1. The six pages are static; smoke tests use headless Chrome. Configuration has two channels: a config server (URL, poll interval, token from an environment variable) and a manual build editing the same-shaped config.
2. Replace the knowledge packs with your own `index.json` and shards; skill profiles must declare a citation guardrail.
3. Run `npm test` and `npm run validate:schemas`; changes to `src/**`, `data/**`, `eval/**` or `package.json` change the version hash and need fresh pass^3.

### Challenge judge

You own the verdict.

1. Check §6 for the frozen report and binding, and §1 for the preserved failure batch.
2. Confirm LIVE / SCRIPTED MOCK separation, and that radar, sonar and pulse controls land on related evidence, not dead ends.

---

## 4. How a run works

Every stage has a deterministic fallback.

| Stage | What happens | Deterministic control |
|---|---|---|
| Scope check | Claim is in or out of scope | Out-of-scope stops before the tool loop |
| Pre-check | Three fixed tools run before model judgement | `get_claim`, `check_scope_boundary`, `evaluate_expense_rules` |
| Plan | Allowed accounting, auditing and policy slots | Empty slots are enforced boundaries |
| Tool loop | Six tools under a six-step ceiling | Schemas, structured errors, retrieval gates |
| Post-gate | Citations rebuilt and verified | Red lines, wrong slot, missing citation, gaps block auto-pass |
| Hand-off | Frozen `audit_run.json` with review token | Model cannot approve; review needs structured decision |
| Review | Human records adopt, reject or request evidence | Red-line acknowledgement, role, idempotent decision ID |
| Governance | Runs and decisions feed metrics and risks | Unknown stays unknown; no hand-dragged sliders |

The six tools are listed in the pre-check and loop rows above, plus `retrieve_standard`, `lookup_company_policy` and `verify_citations`. Standards live in separate accounting and auditing namespaces; retrieval outside a planned slot, including a policy lookup with no policy topic, returns an explicit boundary result. Each standard card lists `applied_to` topics; a standard in the wrong subject returns `NOT_APPLICABLE` and blocks auto-pass.

The live provider retries only transient failures (network errors, 429, 500, 502, 503, 504), at most twice with backoff, recording `retry_count`. Tool arguments get one bounded JSON repair attempt; unrepaired text is kept as `__parse_error`. Every CLI run writes `result.json` and `state.json` under `runs/<run_id>/`.

---

## 5. Design basis and honest boundaries

| Principle | What it changed here |
|---|---|
| Controlled loop with structured tool errors | Pre-check plus six-step loop; readable errors |
| Retrieval boundaries and citation verification | Separate namespaces; `insufficient_basis` when a standard is absent |
| Frozen state, idempotency, bounded retries | Frozen snapshot, review token, idempotent decisions |
| Trace and deterministic evaluation | Spans; fixed datasets, deterministic evaluator, version binding |
| One agent, clear responsibilities | Core agent plus deterministic review and governance desks |
| Human approval and resumable flow | Agent recommends; only a human adopts; duplicates do not apply twice |
| Failure attribution and cost discipline | Evidence reconciliation, before/after traces, honest NOT REPORTED |
| Closure discipline | Non-goals, demo script, submission checks, honest limitations |

Project-specific choices include the twelve gold cases, four pass^3 cases, the risk register, the fraud-ring scenario and the visual style. Palette, logo and animations are design decisions, not engineering conclusions.

---

## 6. Evaluation and evidence

The frozen report is `artifacts/evaluation/eval_report_v1.json`, also copied to the workspace evaluation evidence folder.

| Check | Result |
|---|---|
| Scripted gold suite | 12 / 12 passed, 0 failed |
| Legacy sixty-case regression | detection 30/30, false positive 0/30, red-line 4/4, RAG recall@3 30/30 |
| Negative control | `standards-mix` caught by six failure categories |
| Live G01 after fix | passed; Qianfan `ernie-5.5-flash-preview`; 8.89 s; 8,607 tokens; Sentry trace `2f92adc8e4d842929cccfa292547a3e8` |
| Live pass^3 | G01, G06, P02, B01, three attempts each: 12 / 12 passed, 4/4 cases pass^3 |
| Conditions | 6 / 6 met, `all_conditions_met: true` |
| Version binding | `assurance-infiltrator@0.2.0+src.84a5b5a4e935`, evaluator `eval-v1+e5f81df8c4c0`, dataset `eval-datasets-v1+605985520525` |

Live pass^3 uses the real model provider; archived live G01 also exports to Sentry. A failed intermediate batch, `pass3_attempts_batch4_g06_offplan_policy_failure.json`, is preserved, and the later clean batch is the release batch. Scripted data is always labelled MOCK.

```bash
npm test                 # 63 / 63 automated tests
npm run demo             # G01, G06, B01 deterministic demo cases (MOCK)
npm run trace:before     # G01 standards-mix failure injection trace
npm run trace:after      # G01 clean guarded trace
npm run eval             # rebuild the frozen evaluation report
npm run validate:schemas # standards, hand-offs, decisions, report, diagnostics
npm run gov:smoke        # GOVERNANCE console browser flow
npm run review:smoke     # REVIEW console browser flow
```

Navigation labels are `00 OVERVIEW`, `01 RUN`, `02 REVIEW`, `03 GOVERNANCE`, `04 CASE FILE` and `05 ASK & CONFIG`. Screenshots are mirrored under `docs/screenshots/`.

---

## 7. Quick start

Requires Node.js 22+ and a modern browser. Headless Chrome runs smoke tests and screenshot scripts. No server or build step is needed.

```bash
overview/index.html
run-console/index.html
review-desk/index.html#02
governance-bench/index.html
fraud-case/index.html
ask-config/index.html
```

Offline work needs no credentials. For live runs, copy `.env.example` to `.env` and fill your own values (`LLM_PROVIDER`, `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`, `SENTRY_DSN`, `SENTRY_ORG_SLUG`, `SENTRY_PROJECT_SLUG`). Never commit `.env` or enable raw GenAI capture; the Sentry adapter disables automatic input/output capture and exports no hidden reasoning or credentials.

```bash
node src/cli.js run G01 --live --require-sentry
npm run review:handoff
npm run review:handoff:a03
npm run gov:evidence
```

The live hand-off is bound to the exact run ID, review token and code version. Any change to `src/**`, `data/**`, `eval/**`, `package.json`, the evaluation builder or the pass^3 runner changes the version hash and requires a fresh pass^3.

---

## 8. Repository map

| Path | Purpose |
|---|---|
| `overview/` | 00 Overview visual evidence brief |
| `run-console/` | 01 RUN console |
| `review-desk/` | 02 REVIEW console page, data library and bridge samples |
| `governance-bench/` | 03 GOVERNANCE console page, metrics, risks and plan |
| `fraud-case/` | 04 CASE FILE: alerts, ring graph, route, four-slot RAG, draft plan, human gate |
| `ask-config/` | 05 ASK & CONFIG: ASK THE CASE desk and CONFIG DECK |
| `src/` | Core agent, provider, tools, verifier, telemetry, CLI |
| `data/` | Standards cards with `applied_to`, policies, gold cases, frozen legacy data |
| `eval/` | Evaluator, case contract and version computation |
| `scripts/` | Demo, traces, evaluation builders, UI audits, schema validation, packaging |
| `artifacts/` | Runs, evaluation reports, governance diagnostics, traces, frozen pass^3 evidence |
| `test/` | Tests for provider, pipeline, evaluation, governance, review, observation and Sentry |

---

## 9. Limitations and non-goals

- Synthetic DemoCo data only; no live ERP, OCR, bank feeds or real client records.
- Not a statutory audit, tax or legal opinion; outputs assist a human reviewer.
- `cost_estimate` is `not_reported` unless a real price source exists.
- Sonar and radar views visualise evidence fields, not predictive scoring or guilt detection.
- The fraud-ring scenario is synthetic and scripted, not a real case or claim about any person.
- One core agent is intentional; multi-agent decomposition, vector databases, RAG fusion and RLHF are out of scope.
- Browser flows use local files and explicit imports; there is no chat approval or hidden write-back.

---

## 10. Credits

Built for the Sentry Agent Tracing Challenge by **Kaito Ayano (Арсений Влас)**. The public credit uses the pen name.