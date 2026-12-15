# Requirements and Verification Register

**Status:** Initial traceability register, 15 December 2026. This is a paraphrased working index, not a replacement for the source PDFs. Implementation and verification statuses must be updated with actual evidence; no entry below is asserted to have passed.  
**Sources:** [Product Requirements](<Assignment - Product Requirements.pdf>) (PRD), particularly §§6–11, and [Software Assignment](<FlytBase Software Assignment (2).pdf>) (SA), particularly pages 3–7. Also read [DecisionsPlanned.md](DecisionsPlanned.md), [DesignDoc.md](DesignDoc.md), and [Tasks.md](Tasks.md). The PDFs govern assignment interpretation; user-prescribed workspace restrictions also apply. Resolve conflicts explicitly.

## How to use this register

- PRD identifiers are original. `NFR-*`, `SA-*`, and `PD-*` are local traceability IDs, not IDs assigned by FlytBase. One row can summarize several independently testable behaviors; expand into test cases when implementing.
- Each row begins **UNVERIFIED**. Record task ID, build/configuration, test or artifact link, reviewer and result in the execution log. Use `PASS`, `FAIL`, `BLOCKED` or `INCONCLUSIVE` for executed checks; use `NOT STARTED` for unexecuted work. A partial demo does not close a complete row.
- `Tasks.md` P0/P1 are sequencing labels, not a reclassification of assignment obligations. All three testing levels and PRD §§7–8 remain in scope. An incomplete item must be disclosed in the final submission.
- Source references use PDF page numbers; recheck the underlying text and all §6 scenarios during Phase 0. For ambiguity, record interpretation and reviewer in [AIdecisions.md](AIdecisions.md), without claiming that an interpretation changes the original requirement.

## Product functional requirements

| ID / source | Required outcome | Suggested verification / task link | Initial status |
| --- | --- | --- | --- |
| FR-1.1 / PRD p.11 | Owner can start an incident. | Create and observe incident lifecycle; T2.1. | UNVERIFIED |
| FR-1.2 / p.11 | Owner can securely share incident access through any channel. | Verify hard-to-guess scoped invitation and transfer; T2.1. | UNVERIFIED |
| FR-1.3 / p.11 | Authorized people join without account creation or install. | Test first-time join on mobile; T2.1, T2.5. | UNVERIFIED |
| FR-1.4 / p.11 | Participants see membership and join, leave, connection and disconnection. | Two sessions and connection events; T2.2, T4.1. | UNVERIFIED |
| FR-1.5 / p.11 | Owner can end an incident; live access stops. | Test existing and new sessions after closure; T2.1, T4.2. | UNVERIFIED |
| FR-1.6 / p.11 | Access is limited to the one incident. | Cross-incident read, write, subscribe and history denial; T2.1. | UNVERIFIED |
| FR-2.1 / p.11 | Everyone sees incident status and elapsed time. | Observe shared status and elapsed time; T2.2. | UNVERIFIED |
| FR-2.2 / p.11 | Everyone sees participant locations as they change. | Move a synthetic participant and compare sessions; T2.2, T4.3. | UNVERIFIED |
| FR-2.3 / p.11 | Everyone sees drone positions and what drones see. | Verify device identity, map and corresponding feed; T2.2, T2.6, T4.3–T4.4. | UNVERIFIED |
| FR-2.4 / p.11 | Everyone sees incident location and changes. | Update incident geometry and compare authorized views; T2.2, T4.3. | UNVERIFIED |
| FR-3.1 / p.12 | One or more simulated drones connect via a common simulator interface. | Exercise one and multiple sources through adapter; T1.2, T2.2. | UNVERIFIED |
| FR-3.2 / p.12 | Each drone's state, telemetry, position, live view, warnings and individual freshness are available together. | Correlate source, selected device, visible state and feed; T2.4, T4.1, T4.4. | UNVERIFIED |
| FR-3.3 / p.12 | Product handles telemetry fields that vary by drone rather than relying on a fixed set. | Exercise extra and missing fields; T1.2, T3.3. | UNVERIFIED |
| FR-4.1 / p.12 | Any participant can share what they see with everyone in the incident. | Share an observation and verify authorized recipients and context; T2.3. | UNVERIFIED |
| FR-4.2 / p.12 | Participants communicate with everyone or particular people. | Verify broadcast, targeted delivery and audience isolation; T2.3, T4.2. | UNVERIFIED |
| FR-4.3 / p.12 | Participants can identify a specific place, area or thing for others. | Point and area/geometry cases across sessions; T2.3, T4.2–T4.3. | UNVERIFIED |
| FR-4.4 / p.12 | Shared content and communication retain the context needed to understand them later. | Review original source, time, location and associations; T2.3, T2.5. | UNVERIFIED |
| FR-5.1 / p.12 | A late joiner can understand what happened so far. | Join after several events; inspect briefing and history; T2.5, T4.2. | UNVERIFIED |
| FR-5.2 / p.13 | Reviewer can inspect start/end, participation, activity, location and connection changes, shared content and simulator events after closure. | Compare closed record to independently captured events; T2.5, T6.3. | UNVERIFIED |
| FR-5.3 / p.13 | Closed history is read-only. | Attempt edits through UI and server APIs; T2.1, T2.5. | UNVERIFIED |

## Product non-functional and scenario requirements

| Local ID / source | Required outcome | Verification / task link | Initial status |
| --- | --- | --- | --- |
| NFR-01 / PRD §8.1, pp.13–14 | Each live item shows exactly one of live, delayed, stale, disconnected or unavailable, consistently; old/disconnected must not look live. | Exercise each state, policy boundaries, missing evidence and recovery; T2.4, T3.3–T3.4. Thresholds require a documented policy; proposed values are not assignment thresholds. | UNVERIFIED |
| NFR-02 / §8.2, p.14 | Modern phone, tablet, laptop and desktop browsers; no install; genuinely usable on a phone. | Responsive and task-based mobile/browser checks; T2.5, T4.5. | UNVERIFIED |
| NFR-03 / §8.3, p.14 | Remain useful on slow/unstable networks; reconnect automatically; preserve most important information longest when bandwidth is scarce. | Throttle, disconnect and recover; inspect priority/fallback and visible uncertainty; T2.4, T4.1. | UNVERIFIED |
| NFR-04 / §8.4, p.14 | Hard-to-guess access, incident isolation and live access termination on closure. | Server-side authorization and revocation checks, including sockets; T2.1, T4.2. | UNVERIFIED |
| NFR-05 / §8.5, p.14 | Timestamped events recorded in order; closed record cannot be edited. | Independent timeline, ordering and write-denial tests; T2.5, T3.1–T3.4. Record uncertainty where order cannot be established. | UNVERIFIED |
| NFR-06 / PRD §6, pp.8–10 | Address the moments involving location, shared places, observations, communication, requests to the drone team, trust, arrival/departure and retrospective review in the same product. | Decompose each §6 moment into a scenario and trace outcome; T0.1, T6.3. Do not imply that the two demo cases cover all moments. | UNVERIFIED |
| NFR-07 / PRD §9–11, pp.14–15 | Common simulated interface and varying telemetry; no real hardware, flight control, native app or permanent organization system required. | Document scope and assumptions; T0.1, T1.2. | UNVERIFIED |

## Testing system and submission obligations

| Local ID / source | Assignment obligation | Verification / task link | Initial status |
| --- | --- | --- | --- |
| SA-01 / SA p.3 | Test the running product from the user's perspective and return reproducible evidence; source inspection and unit tests alone are insufficient. | Isolated browser evidence and reproducible report; T3.1–T3.5, T4.1–T4.2. | UNVERIFIED |
| SA-02 / SA p.4 | Introduce independently switchable realistic product bugs, detect them without telling the tester the active bug, and show healthy behavior without a bug. Include environment-fault scenarios. | Hidden bug matrix, isolated control, healthy/bug/fault runs and enforced separation; T5.3, T5.5, T6.1–T6.2. | UNVERIFIED |
| SA-03 / SA pp.4–5 | Cover all three levels: user interface/workflow; API/data/map/video/telemetry; and multi-user, state, network, performance, long-running use, usability, accessibility, security and history. | Category-level coverage matrix with evidence or gaps; T4.1–T4.5, T6.3. | UNVERIFIED |
| SA-04 / SA pp.5–6 | Demonstrate judgment, agent direction, understanding of the architecture, effective testing, realistic bugs and clear communication. | Capture decisions, handoffs, coverage and honest results; T0.4, T6.3–T6.4. | UNVERIFIED |
| SA-05 / SA p.6 | Submit a design document of at most two pages as PDF or an accessible link, covering build/agent direction, product and testing architecture, simplifications, categories, bugs, cost/flakiness, tools/models and next two weeks. | Create and check separate concise submission; T6.4. The detailed design is context, not the final two-page deliverable. | NOT STARTED |
| SA-06 / SA p.7 | Submit an accessible video of at most ten minutes, including roughly one minute demonstrating one or two injected bugs caught by the tester; explain architecture, orchestration and testing in the submitter's own voice. | Record, check duration/access and verify demonstration; T6.4. | NOT STARTED |
| SA-07 / SA p.7 | Submission must be the user's own work. | Human reviews and can explain results and decisions; T6.4. | UNVERIFIED |

## Project decisions and additional controls

These are user/design decisions, not additional PDF language: **PD-01** preserve the protected reference checkout and use separate root-level development; **PD-02** enforce server-side access before need-to-know presentation; **PD-03** use deterministic checks and evidence-backed four-state verdicts; **PD-04** keep injection metadata outside the investigation boundary until the verdict; **PD-05** treat model/provider choice as open and lightweight decision models as optional; **PD-06** do not call the current v4 research dataset certified. See `DesignDoc.md` and `Tasks.md` for acceptance details. Record implementation decisions in `AIdecisions.md`.

## Coverage and change procedure

For each executable case add an entry to the phase evidence log: requirement/local ID, scenario, expected behavior and evidence, build and configuration, actual observations, result, artifact paths, reviewer, date and open gaps. Expand §6 into named cases and the SA-03 level/category matrix during Phase 0. When a requirement interpretation or scope changes, append a decision, update affected tests and preserve earlier outcomes. Never expose private injection data to the investigator through the traceability log during a blind run.
