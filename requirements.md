> **Current implementation:** The integrated demo uses scoped incident APIs, owner evidence review, an uncalibrated local toy advisory, opt-in PostgreSQL/Kafka audit flow and isolated generated replay. V4 is unapproved; v5 is research-only; blind evaluation remains blocked. Historical plans and test observations below describe their recorded milestones. See [DEMO_RUNBOOK.md](DEMO_RUNBOOK.md) for current launch and verification commands and [SECURITY.md](SECURITY.md) for limits.

# Requirements and Verification Register

**Status:** Initial traceability register, 15 December 2026. This is a paraphrased working index, not a replacement for the source PDFs. Implementation and verification statuses must be updated with actual evidence; no entry below is asserted to have passed.  
**Sources:** [Product Requirements](<Assignment - Product Requirements.pdf>) (PRD), particularly §§6–11, and [Software Assignment](<FlytBase Software Assignment (2).pdf>) (SA), particularly pages 3–7. Also read DecisionsPlanned.md, [DesignDoc.md](DesignDoc.md), and Tasks.md. The PDFs govern assignment interpretation; user-prescribed workspace restrictions also apply. Resolve conflicts explicitly.

## How to use this register

- PRD identifiers are original. `NFR-*`, `SA-*`, and `PD-*` are local traceability IDs, not IDs assigned by FlytBase. One row can summarize several independently testable behaviors; expand into test cases when implementing.
- Each row begins **UNVERIFIED**. Record task ID, build/configuration, test or artifact link, reviewer and result in the execution log. Use `PASS`, `FAIL`, `BLOCKED` or `INCONCLUSIVE` for executed checks; use `NOT STARTED` for unexecuted work. A partial demo does not close a complete row.
- `Tasks.md` P0/P1 are sequencing labels, not a reclassification of assignment obligations. All three testing levels and PRD §§7–8 remain in scope. An incomplete item must be disclosed in the final submission.
- Source references use PDF page numbers; recheck the underlying text and all §6 scenarios during Phase 0. For ambiguity, record interpretation and reviewer in AIdecisions.md, without claiming that an interpretation changes the original requirement.

## Product functional requirements

| ID / source | Required outcome | Suggested verification / task link | Initial status |
| --- | --- | --- | --- |
| FR-1.1 / PRD p.11 | Owner can start an incident. | Create and observe incident lifecycle; T2.1. | PASS (isolated vertical slice; self-reported; ExecutionLog.md 2026-12-15) |
| FR-1.2 / p.11 | Owner can securely share incident access through any channel. | Verify hard-to-guess scoped invitation and transfer; T2.1. | PASS (scoped invite token in isolated slice; self-reported) |
| FR-1.3 / p.11 | Authorized people join without account creation or install. | Test first-time join on mobile; T2.1, T2.5. | PASS (browser join + idempotent retry; self-reported) |
| FR-1.4 / p.11 | Participants see membership and join, leave, connection and disconnection. | Two sessions and connection events; T2.2, T4.1. | PASS (join/connection/reconnect in two-browser slice; self-reported) |
| FR-1.5 / p.11 | Owner can end an incident; live access stops. | Test existing and new sessions after closure; T2.1, T4.2. | PASS (live SSE/API revoked 403; FR-1.5 vs FR-5.2 reviewer policy UNDECIDED) |
| FR-1.6 / p.11 | Access is limited to the one incident. | Cross-incident read, write, subscribe and history denial; T2.1. | PASS (cross-incident read/write/stream denied; self-reported) |
| FR-2.1 / p.11 | Everyone sees incident status and elapsed time. | Observe shared status and elapsed time; T2.2. | UNVERIFIED |
| FR-2.2 / p.11 | Everyone sees participant locations as they change. | Move a synthetic participant and compare sessions; T2.2, T4.3. | PASS (two-browser position + older-position-overwrites-newer check; self-reported) |
| FR-2.3 / p.11 | Everyone sees drone positions and what drones see. | Verify device identity, map and corresponding feed; T2.2, T2.6, T4.3–T4.4. | PARTIAL (opt-in local synthetic fleet position and selection exercised; map tolerance unapproved; selected-drone prerecorded synthetic sample exercised but real simulator Video T2.6/T4.4 BLOCKED — `#video-panel` reports `unavailable`/`unknown` & `evaluateVideoFeedCase` returns `BLOCKED` `media-service-unavailable`) |
| FR-2.4 / p.11 | Everyone sees incident location and changes. | Update incident geometry and compare authorized views; T2.2, T4.3. | UNVERIFIED |
| FR-3.1 / p.12 | One or more simulated drones connect via a common simulator interface. | Exercise one and multiple sources through adapter; T1.2, T2.2. | UNVERIFIED |
| FR-3.2 / p.12 | Each drone's state, telemetry, position, live view, warnings and individual freshness are available together. | Correlate source, selected device, visible state and feed; T2.4, T4.1, T4.4. | UNVERIFIED |
| FR-3.3 / p.12 | Product handles telemetry fields that vary by drone rather than relying on a fixed set. | Exercise extra and missing fields; T1.2, T3.3. | UNVERIFIED |
| FR-4.1 / p.12 | Any participant can share what they see with everyone in the incident. | Share an observation and verify authorized recipients and context; T2.3. | PASS (text-only slice; ExecutionLog.md 2026-12-15) |
| FR-4.2 / p.12 | Participants communicate with everyone or particular people. | Verify broadcast, targeted delivery and audience isolation; T2.3, T4.2. | PASS (broadcast & 1:1 text slice; group presets & receipts incomplete) |
| FR-4.3 / p.12 | Participants can identify a specific place, area or thing for others. | Point and area/geometry cases across sessions; T2.3, T4.2–T4.3. | PARTIAL (shared point markers PASS; area/line geometry INCOMPLETE) |
| FR-4.4 / p.12 | Shared content and communication retain the context needed to understand them later. | Review original source, time, location and associations; T2.3, T2.5. | PARTIAL (source/time/uncertainty retained in events; full UI review INCOMPLETE) |
| FR-5.1 / p.12 | A late joiner can understand what happened so far. | Join after several events; inspect briefing and history; T2.5, T4.2. | PARTIAL (authorized live-incident briefing and paginated timeline exercised; complete context and closed review remain incomplete) |
| FR-5.2 / p.13 | Reviewer can inspect start/end, participation, activity, location and connection changes, shared content and simulator events after closure. | Compare closed record to independently captured events; T2.5, T6.3. | UNVERIFIED (reviewer-access policy UNDECIDED) |
| FR-5.3 / p.13 | Closed history is read-only. | Attempt edits through UI and server APIs; T2.1, T2.5. | PARTIAL (closed live writes denied; separately authorized closed-history review remains unimplemented) |

## Product non-functional and scenario requirements

| Local ID / source | Required outcome | Verification / task link | Initial status |
| --- | --- | --- | --- |
| NFR-01 / PRD §8.1, pp.13–14 | Each live item shows exactly one of live, delayed, stale, disconnected or unavailable, consistently; old/disconnected must not look live. | Exercise each state, policy boundaries, missing evidence and recovery; T2.4, T3.3–T3.4. Thresholds require a documented policy; proposed values are not assignment thresholds. | PARTIAL (5 states + stale-as-live-after-reconnect PASS under synthetic clock fixture; thresholds provisional/unapproved) |
| NFR-02 / §8.2, p.14 | Modern phone, tablet, laptop and desktop browsers; no install; genuinely usable on a phone. | Responsive and task-based mobile/browser checks; T2.5, T4.5. | PARTIAL (responsive viewport/CSS + live Chromium checks; mobile usability/a11y audit INCOMPLETE) |
| NFR-03 / §8.3, p.14 | Remain useful on slow/unstable networks; reconnect automatically; preserve most important information longest when bandwidth is scarce. | Throttle, disconnect and recover; inspect priority/fallback and visible uncertainty; T2.4, T4.1. | PARTIAL (offline/online SSE reconnect + sinceSeq catch-up PASS; bandwidth throttling INCOMPLETE) |
| NFR-04 / §8.4, p.14 | Hard-to-guess access, incident isolation and live access termination on closure. | Server-side authorization and revocation checks, including sockets; T2.1, T4.2. | PASS (Bearer scoping, cross-incident denial, closure revocation; self-reported) |
| NFR-05 / §8.5, p.14 | Timestamped events recorded in order; closed record cannot be edited. | Independent timeline, ordering and write-denial tests; T2.5, T3.1–T3.4. Record uncertainty where order cannot be established. | PARTIAL (ordered events and closed write denial exercised; independently verified immutable closed record remains incomplete) |
| NFR-06 / PRD §6, pp.8–10 | Address the moments involving location, shared places, observations, communication, requests to the drone team, trust, arrival/departure and retrospective review in the same product. | Decompose each §6 moment into a scenario and trace outcome; T0.1, T6.3. Do not imply that the two demo cases cover all moments. | UNVERIFIED |
| NFR-07 / PRD §9–11, pp.14–15 | Common simulated interface and varying telemetry; no real hardware, flight control, native app or permanent organization system required. | Document scope and assumptions; T0.1, T1.2. | UNVERIFIED |

## Testing system and submission obligations

| Local ID / source | Assignment obligation | Verification / task link | Initial status |
| --- | --- | --- | --- |
| SA-01 / SA p.3 | Test the running product from the user's perspective and return reproducible evidence; source inspection and unit tests alone are insufficient. | Isolated browser evidence and reproducible report; T3.1–T3.5, T4.1–T4.2. | PASS (live Chromium 160.0.8195.19 marker/stale/position/map/closure/messaging checks; self-reported) |
| SA-02 / SA p.4 | Introduce independently switchable realistic product bugs, detect them without telling the tester the active bug, and show healthy behavior without a bug. Include environment-fault scenarios. | Hidden bug matrix, isolated control, healthy/bug/fault runs and enforced separation; T5.3, T5.5, T6.1–T6.2. | PARTIAL (3 switchable defects caught deterministically; T5.3 OS blind boundary BLOCKED; GPT-OSS live pair ran read-only without deterministic check) |
| SA-03 / SA pp.4–5 | Cover all three levels: user interface/workflow; API/data/map/video/telemetry; and multi-user, state, network, performance, long-running use, usability, accessibility, security and history. | Category-level coverage matrix with evidence or gaps; T4.1–T4.5, T6.3. | PARTIAL (UI/API/map/multi-user/state/reconnect/security covered; video, soak, load, full a11y INCOMPLETE) |
| SA-04 / SA pp.5–6 | Demonstrate judgment, agent direction, understanding of the architecture, effective testing, realistic bugs and clear communication. | Capture decisions, handoffs, coverage and honest results; T0.4, T6.3–T6.4. | PARTIAL (ExecutionLog.md & AIdecisions.md updated; human review pending) |
| SA-05 / SA p.6 | Submit a design document of at most two pages as PDF or an accessible link, covering build/agent direction, product and testing architecture, simplifications, categories, bugs, cost/flakiness, tools/models and next two weeks. | Create and check separate concise submission; T6.4. The detailed design is context, not the final two-page deliverable. | PARTIAL (DesignDoc_2Page.pdf rendered & verified <= 2 pages; human review pending) |
| SA-06 / SA p.7 | Submit an accessible video of at most ten minutes, including roughly one minute demonstrating one or two injected bugs caught by the tester; explain architecture, orchestration and testing in the submitter's own voice. | Record, check duration/access and verify demonstration; T6.4. | NOT STARTED |
| SA-07 / SA p.7 | Submission must be the user's own work. | Human reviews and can explain results and decisions; T6.4. | UNVERIFIED |

## Project decisions and additional controls

These are user/design decisions, not additional PDF language: **PD-01** preserve the protected reference checkout and use separate root-level development; **PD-02** enforce server-side access before need-to-know presentation; **PD-03** use deterministic checks and evidence-backed four-state verdicts; **PD-04** keep injection metadata outside the investigation boundary until the verdict; **PD-05** treat model/provider choice as open and lightweight decision models as optional; **PD-06** do not call the current v4 research dataset certified. See `DesignDoc.md` and `Tasks.md` for acceptance details. Record implementation decisions in `AIdecisions.md`.

## PRD §6 Moments that matter — scenario expansion

Expanded during T0.1 from PRD pp. 8–10 (34 distinct moments); all scenarios retain **UNVERIFIED** status. The **Source-stated user need** column captures what the PRD states; the **Proposed verification / task link** column records local, non-normative test ideas and task references.

| Scenario ID / PRD ref | Source-stated user need (PRD) | Proposed verification / task link | Initial status |
| --- | --- | --- | --- |
| M-6.1a / §6.1, p.8 | **Pilot can't see the crews:** drone operator needs to know whether crews are in an area and which way they are heading before moving the drone. | Proposed: multi-session map/position + heading sync check; T2.2, T4.1. | UNVERIFIED |
| M-6.1b / §6.1, p.8 | **Commander is counting heads:** commander needs to confirm all deployed crews are where they should be and none drifted toward hazards, without calling each. | Proposed: multi-participant roster/map + boundary proximity view; T2.2, T4.3. | UNVERIFIED |
| M-6.1c / §6.1, p.8 | **Searcher stops moving:** coordinator needs to notice when a participant's position has not changed for ten minutes and to know where they were last. | Proposed: test with **fresh stationary updates** (position unchanged while updates remain `live`) as a proposed condition distinct from missing/stale updates (`M-6.6d`); T2.2, T2.4, T4.1. | UNVERIFIED |
| M-6.1d / §6.1, p.8 | **Where is the drone looking?:** ground crew seeing a drone overhead needs to know which side/target the drone is watching. | Proposed: drone position, live view, and orientation/FOV context; T2.2, T2.6. | UNVERIFIED |
| M-6.2a / §6.2, p.9 | **"Which tank?":** commander needs everyone to identify the exact same structure/object rather than ambiguous verbal descriptions. | Proposed: shared point marker across two browser contexts; T2.3, T4.2. | UNVERIFIED |
| M-6.2b / §6.2, p.9 | **"Nobody past this line":** commander defines a boundary line/no-go limit that every crew, perimeter police, and drone operator sees identically. | Proposed: shared line/zone geometry sync across sessions; T2.3, T4.3. | UNVERIFIED |
| M-6.2c / §6.2, p.9 | **The area changes:** when a no-go area grows, everyone sees the new boundary and knows the old one no longer applies. | Proposed: geometry update + superseded-state check across sessions; T2.3, T4.3. | UNVERIFIED |
| M-6.2d / §6.2, p.9 | **Where to set up:** chosen staging point is visible so everyone arriving can find it and reach it. | Proposed: shared staging marker + late-join visibility check; T2.3, T2.5. | UNVERIFIED |
| M-6.2e / §6.2, p.9 | **"Search here next":** coordinator splits ground into sections and assigns each team its own so teams do not overlap. | Proposed: multi-zone partition labels/ownership sync; T2.3, T4.3. | UNVERIFIED |
| M-6.3a / §6.3, p.9 | **Firefighter sees something the drone can't:** ground crew shares an unseen hazard (e.g., venting gas cylinder) immediately with commander and incoming hazmat team. | Proposed: participant observation with location/time context; T2.3, T4.2. | UNVERIFIED |
| M-6.3b / §6.3, p.9 | **The drone spots a person:** thermal/drone sighting of a person (e.g., on a roof) gives paramedics exact location and how to reach them. | Proposed: drone-linked location pin + context check; T2.3, T2.6. | UNVERIFIED |
| M-6.3c / §6.3, p.9 | **Site staff know the building:** site engineer shares building hazard knowledge (e.g., solvent store behind east wall) before crews breach it. | Proposed: location-linked hazard note visible to all responders; T2.3, T4.2. | UNVERIFIED |
| M-6.3d / §6.3, p.9 | **A view from inside:** responder at a doorway shares what they see inside so commander sees it directly rather than hearing a description. | Proposed: participant visual/media observation with context; T2.3, T2.6. | UNVERIFIED |
| M-6.3e / §6.3, p.9 | **The water is rising:** utility worker shares an on-site visual observation (e.g., rising water near substation equipment) with decision-makers. | Proposed: field observation/media sync to remote participants; T2.3, T2.6. | UNVERIFIED |
| M-6.4a / §6.4, p.9 | **One to everyone:** urgent broadcast (e.g., pull-back order) reaches everyone at once and sender knows it has been received. | Proposed: broadcast + per-recipient receipt/acknowledgement check; T2.3, T4.2. | PARTIAL (client-reported receipts and explicit participant acknowledgements for send-time recipients exercised; identity assurance and broader delivery guarantees remain incomplete) |
| M-6.4b / §6.4, p.9 | **One to one:** pilot asks a single crew leader a question without interrupting everyone else. | Proposed: 1:1 audience isolation test across 3+ sessions; T2.3, T4.2. | PASS (two-browser & 3-actor service isolation; ExecutionLog.md) |
| M-6.4c / §6.4, p.9 | **One to a group:** hazmat lead messages only the people working near a specific area/group. | Proposed: group audience isolation test; T2.3, T4.2. | UNVERIFIED |
| M-6.4d / §6.4, p.9 | **Hands full, eyes busy:** field responder who cannot type or read long text receives short, impossible-to-miss urgent messages. | Proposed: mobile layout + high-salience alert check; T2.5, T4.5. | UNVERIFIED |
| M-6.4e / §6.4, p.9 | **Did it land?:** sender knows whether a message sent while a crew was in a dead spot actually reached them. | Proposed: offline/dead-spot delivery-status & reconnect check; T2.3, T4.1. | PARTIAL (sender sees client receipt and explicit participant acknowledgement after reconnect; neither proves comprehension or action) |
| M-6.5a / §6.5, p.10 | **"Can you look behind building C?":** ground crew sends a direct request to the drone operator making clear which spot they mean. | Proposed: location-linked request to drone operator; T2.3, T4.2. | UNVERIFIED |
| M-6.5b / §6.5, p.10 | **"Stay on us":** crew entering an area asks the drone to keep watching them so the commander sees changes around them. | Proposed: crew/target-linked watch request to drone operator; T2.3, T4.2. | UNVERIFIED |
| M-6.5c / §6.5, p.10 | **Two drones, one question:** responder asks to see a target/person again without knowing or caring which of multiple drones can see it. | Proposed: target-based aerial view request across multi-drone feed; T2.3, T4.2. | UNVERIFIED |
| M-6.6a / §6.6, p.10 | **"Is that still true?":** participant on an unstable connection is warned that what they are seeing may be old before acting on it. | Proposed: freshness transitions (`delayed`/`stale`/`disconnected`) under throttle; T2.4, T3.3, T4.1. | UNVERIFIED |
| M-6.6b / §6.6, p.10 | **The frozen picture:** drone view that stopped updating 30 s ago does not still look like a normal live picture. | Proposed: decoded-frame progress + frozen-video detection; T2.6, T4.4. | UNVERIFIED |
| M-6.6c / §6.6, p.10 | **The drone's battery is low:** people relying on a drone's view are warned before it returns to dock and disappears. | Proposed: low-battery / impending-RTH warning visibility; T2.2, T2.4. | UNVERIFIED |
| M-6.6d / §6.6, p.10 | **A participant goes silent:** when a participant's position updates stop arriving, the UI distinguishes missing/stale/disconnected updates (uncertain cause: dead phone, lost signal, or emergency) from a fresh stationary position. | Proposed: missing-update freshness progression (`delayed`/`stale`/`disconnected`) distinct from `M-6.1c`; T2.4, T4.1. | UNVERIFIED |
| M-6.7a / §6.7, p.10 | **Bringing in the gas company:** an external responder unfamiliar with FlytBase joins the live incident within minutes without onboarding. | Proposed: invite-link join on mobile without account creation; T2.1, T2.5. | UNVERIFIED |
| M-6.7b / §6.7, p.10 | **The hazmat lead arrives:** late-arriving responder understands what is happening and how it got there without anyone stopping to brief them. | Proposed: late-join briefing + timeline catch-up check; T2.5, T4.2. | PARTIAL (authorized snapshot briefing and paginated active-incident timeline exercised; complete context and closed review remain incomplete) |
| M-6.7c / §6.7, p.10 | **Shift change:** outgoing commander hands over to incoming commander without losing context or state. | Proposed: handover continuity + active-state/history check; T2.5, T4.2. | UNVERIFIED |
| M-6.7d / §6.7, p.10 | **Someone leaves:** when a participant leaves the scene/incident, everyone sees they are no longer there. | Proposed: leave event + roster update across sessions; T2.2, T4.1. | UNVERIFIED |
| M-6.7e / §6.7, p.10 | **It's over:** the incident is closed, and no one outside the operator should be able to see anything from it any more (unresolved conflict with `FR-5.2` external reviewer access). | Proposed: post-closure HTTP/socket access denial; reviewer-access rule pending decision; T2.1, T4.2. | UNVERIFIED |
| M-6.8a / §6.8, p.10 | **One week later:** reviewer establishes when a sighting (e.g., person on roof) was first seen, who knew, and when help reached them. | Proposed: closed-record timestamped timeline & provenance audit; T2.5, T3.3, T6.3. | UNVERIFIED |
| M-6.8b / §6.8, p.10 | **The disputed order:** closed record settles chronological order between competing events (e.g., pull-back order vs tank failure). | Proposed: causal/timestamp ordering + uncertainty audit; T2.5, T3.3, T6.3. | UNVERIFIED |
| M-6.8c / §6.8, p.10 | **Learning from it:** trainer walks a crew through the first 30 minutes showing what was known at each point and who knew it. | Proposed: read-only chronological replay/state-at-time inspection; T2.5, T6.3. | UNVERIFIED |

## Testing levels and categories (SA-03, SA pp. 4–5)

| Level / SA ref | Category (SA) | Source-stated scope / example problems (SA) | Proposed verification / task link | Initial status |
| --- | --- | --- | --- | --- |
| Level 1 / p.4 | Visual UI | What one user sees and does in the product (layout, visual state). | Proposed: visible freshness/status indicators, screenshot review; T2.5, T4.5. | UNVERIFIED |
| Level 1 / p.4 | Responsive UI | What one user sees and does across devices/viewports. | Proposed: phone, tablet, desktop viewport checks; T2.5, T4.5. | UNVERIFIED |
| Level 1 / p.4–5 | Functional UI | Action shows success but does not produce the expected result (e.g., double-click join duplicate). | Proposed: join debounce, marker creation, state mutation checks; T2.1–T2.5, T4.1–T4.2. | UNVERIFIED |
| Level 1 / p.4–5 | End-to-end workflow | Each screen works, but the complete user journey cannot be finished. | Proposed: start → join → share → close → review journey; T4.1–T4.2. | UNVERIFIED |
| Level 2 / p.4 | API and data | Whether what is shown matches the live data behind it. | Proposed: schema validation, authorization, API-to-UI consistency; T1.5, T2.1–T2.2. | UNVERIFIED |
| Level 2 / p.4–5 | Map and geospatial | A live object is in the wrong place, or an old position looks current. | Proposed: coordinate/projection check, selected-device attribution, geometry sync; T4.3. | UNVERIFIED |
| Level 2 / p.4–5 | Video and media | Switching drones changes the label but not the video, or a dropped stream still looks live. | Proposed: feed identity, decoded-frame progress, frozen-video check; T2.6, T4.4. | UNVERIFIED |
| Level 2 / p.4–5 | Telemetry | Data belongs to the wrong drone, arrives out of order, or looks current when stale. | Proposed: dynamic fields (FR-3.3), ordering, replay rejection, freshness; T3.3, T4.1. | UNVERIFIED |
| Level 3 / p.4–5 | Real-time and multi-user | A marker one person places reaches others late, twice, or not at all. | Proposed: two-context sync, audience isolation, shared markers; T2.2–T2.3, T4.1–T4.2. | UNVERIFIED |
| Level 3 / p.4 | State and persistence | Behaviour across time and state transitions/persistence. | Proposed: restart recovery, deduplication, closed-record immutability; T2.2, T2.5. | UNVERIFIED |
| Level 3 / p.4–5 | Network and recovery | A brief interruption causes lost work, duplicate entries or incorrect recovery. | Proposed: throttle, disconnect, reconnect convergence, bandwidth priority; T2.4, T4.1. | UNVERIFIED |
| Level 3 / p.4 | Performance | Behaviour under load and timing pressure. | Proposed: latency/render responsiveness under multi-drone/multi-user load; T4.1, T6.2. | UNVERIFIED |
| Level 3 / p.5 | Long-running use | Behaviour over extended operation. | Proposed: extended session stability without memory/state drift; T6.3. | UNVERIFIED |
| Level 3 / p.5 | Usability | Field usability across devices and high-stress conditions. | Proposed: mobile field-use clarity, urgent alert salience, onboarding speed; T2.5, T4.5. | UNVERIFIED |
| Level 3 / p.5 | Accessibility | Accessible controls and status communication. | Proposed: keyboard navigation, accessible status text/labels; T2.5, T4.5. | UNVERIFIED |
| Level 3 / p.5 | Security and permissions | Access isolation, scoping and revocation. | Proposed: hard-to-guess tokens, incident isolation, revocation, blind-eval boundary; T2.1, T5.3, T5.5. | UNVERIFIED |
| Level 3 / p.5 | Audit and history | Event in the closed record is missing, out of order or attributed to the wrong person. | Proposed: complete ordered event record, read-only enforcement; T2.5, T3.3, T6.3. | UNVERIFIED |

## Ambiguities and omissions flagged for decision (T0.1)

1. **Post-closure reviewer access (`FR-1.5` & `§6.7` vs `FR-5.2`):** `§6.7` ("It's over", PRD p. 10) states no one outside the operator should see anything after closure, whereas `FR-5.2` (p. 13) requires reviewers (`§2.4`/`§5`, pp. 4, 8, which include management, insurer, regulator) to inspect closed history. *Needs decision:* restrict closed history to operator/owner by default, or issue separate explicit read-only reviewer links.
2. **Freshness numeric thresholds (`NFR-01` / PRD §8.1, pp. 13–14):** PRD requires defined, consistent thresholds for `live`/`delayed`/`stale`, without prescribing numbers. The `1,000 ms` / 3-interval policy in `DesignDoc.md` is a proposed implementation threshold pending owner review.
3. **Stationary-participant dwell threshold (`M-6.1c`, PRD p. 8):** PRD gives "ten minutes" as an example for a searcher stopping movement; confirm whether stationary-dwell alerting is configurable and what threshold applies, separate from `delayed`/`stale` missing-update thresholds (`M-6.6d`).
4. **Map & video tolerances (`FR-2.3`, `NFR-01`):** No coordinate error budget or video-freeze sampling window is specified in the PDFs; `DesignDoc.md §11.4` keeps both pending measurement.
5. **Group messaging, delivery receipts & drone-team requests (`FR-4.2`, `§6.4`, `§6.5`, pp. 9–10):** Initially omitted from the `FR-*` summary rows in this register; now tracked explicitly under `M-6.4a/c/e` and `M-6.5a/b/c`.
6. **Drone camera orientation & field media upload (`FR-2.3`, `§6.1`, `§6.3`, pp. 8–9):** Starter simulator provides position/telemetry/looping video without camera gimbal FOV or mobile photo upload; clarify whether simulated/stubbed FOV and image attachment are in P0 or P1 scope.
7. **Low-battery / impending disconnect warning (`§6.6`, p. 10):** Requires surfacing low-battery / return-to-dock warnings before feed loss; depends on simulator telemetry fields (`FR-3.3`).

## Coverage and change procedure

For each executable case add an entry to the phase evidence log: requirement/local ID, scenario, expected behavior and evidence, build and configuration, actual observations, result, artifact paths, reviewer, date and open gaps. Expand §6 into named cases and the SA-03 level/category matrix during Phase 0. When a requirement interpretation or scope changes, append a decision, update affected tests and preserve earlier outcomes. Never expose private injection data to the investigator through the traceability log during a blind run.
