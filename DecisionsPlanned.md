# Architectural Decision

**Key Feature:** a “product-aware testing agent” with four cooperating parts:

## 1. A product knowledge base

Represent the requirements as structured, testable expectations. For example:

- A participant should see the correct drone and its latest available position.
- Old telemetry must not appear live.
- A disconnected participant must not be told their view is current.
- Two participants in the same incident should see the same shared marker.
- An incident’s live access should stop after it is closed.

Each expectation should identify its relevant users, inputs, expected behavior, risks, and evidence needed. This can be a small set of structured files or database records.

Advanced feature: Only build a vector database unless semantic retrieval actually improves the workflow.

## 2. A test planner and decision layer

An LLM-based agent reads the relevant requirements, observes the running product, and selects a small number of high-value scenarios. It could decide, for example, that a change affecting the telemetry panel warrants checking freshness, drone identity, reconnect behavior, and whether two participants see consistent values.

This is where the “decision-making” belongs: choosing what to investigate, interpreting ambiguous observations, and deciding whether additional evidence is needed. It should have a fixed time and tool budget so it does not explore indefinitely.

## 3. A deterministic evidence and verification layer

Use ordinary code for facts that can be checked reliably: timestamps, sequence order, drone IDs, map coordinates, connection state, event history, and whether a message reached another participant.

This is where your generator fits. It can provide known telemetry events and fault scenarios, while browser observers record what the actual user sees. The test system compares those observations with the expected behavior.

For example, if drone 2’s latest known position is X, but the browser places drone 1 at X, the system should identify the mismatch and attach the relevant event, timestamps, screenshot, and reproduction steps.

Keep the injected bug or fault identity hidden from the component deciding whether the product passed. The test runner may retain that information separately for evaluation after the verdict.

## Key Feature: 4. An investigation and reporting layer

When a check fails, the agent gathers enough context to distinguish a real product defect from a test or environment problem. Its report should say:

- **Goal:** What the user was trying to do. This may change as per the user profile
- **Ideal Senario:** What should have happened.
- **Observation Log:** What was observed and when.
- **Requirement Violated:** Which requirement was violated.
- **Reproducability** How to reproduce it.
- **Evidence:** What evidence supports the findings.
- **Confidence Scorer:** Whether the finding is confirmed, uncertain, or blocked by insufficient evidence.

The agent should be allowed to say “I cannot determine this” when the evidence is incomplete. That is especially important for the clock and missing-message issues you already identified.

The most technically impressive angle, in my opinion, is a system that maintains an evidence-backed understanding of the same incident across multiple users and over time.

---

# 1. Technical Decisions:

## 1. Decide what the system is allowed to conclude

Recommendation: the testing system produces one of four outcomes:

- **PASS:** the required behavior was observed and the evidence is sufficient.
- **FAIL:** a specific requirement was violated and supporting evidence exists.
- **INCONCLUSIVE:** the system ran, but the evidence cannot establish correctness.
- **BLOCKED:** the environment, access, or required service prevented the test.

This is the most important architectural decision because the system will operate in a setting where timestamps, connections, and observations can be incomplete. A model should never fill an evidence gap with a confident pass or failure.

## 2. Decide the system’s boundaries and what counts as ground truth

Recommendation: use three independent views of each scenario:

- **Scenario truth:** simulator events, injected network conditions, and source timestamps.
- **Product behavior:** what the backend actually delivered or persisted.
- **User observation:** what each browser displayed and when.

The testing agent compares these views against a requirement. For example, if the simulator produced position A, the backend delivered A, and the browser showed an older position as live, the defect is in the user-visible path. If the simulator or collector failed to provide sufficient evidence, the test becomes inconclusive.

The person or component deciding the verdict must not be told which bug was injected. Keep injection details in a separate evaluation record, revealed only after the verdict to score the testing system.

## 3. Decide what is deterministic and what needs an LLM

Recommendation: use deterministic code for measurable facts, and an existing LLM for planning and investigation.

Deterministic checks should handle things such as:

- Event identity, ordering, and timestamp comparisons.
- Whether a browser is connected.
- Whether the displayed drone ID matches the selected drone.
- Whether a point on the map corresponds to the expected coordinates within a documented tolerance.
- Whether two users received the same incident update.
- Whether a freshness label is consistent with your explicitly chosen policy.

The LLM can select relevant tests, interpret ambiguous user-facing evidence, request more observations, and produce a concise explanation grounded in those observations.

## 4. Decide what “explainability” means in practice

Recommendation: define an auditable decision record before building the agent.

For every finding, retain:

- Requirement ID and the version of the requirement.
- Scenario ID, run ID, dataset version, and seed, where applicable.
- The observations used: timestamps, event IDs, UI state, and links to screenshots or trace artifacts.
- The deterministic rule and threshold applied.
- The agent’s proposed conclusion and its stated rationale.
- The final verdict, including any human review or override.
- Model provider, exact model/version when available, prompt or prompt-template version, tool calls, outputs, and relevant configuration.
- Missing evidence, uncertainty, and limitations.

The distinction matters: an LLM’s written rationale is an explanation it produced, not proof of its internal reasoning. A trace can make the observable decision path auditable; it cannot guarantee access to or faithfully reproduce a hosted model’s internal reasoning. Hosted models and real-time runs may also be nondeterministic even when configuration is recorded.

If privacy or policy prevents retaining full prompts and outputs, record redacted content or hashes and state what maintainers can and cannot reconstruct. NIST’s AI Risk Management Framework emphasizes documenting system limits, oversight, and evaluation; it is a useful voluntary framework

## 5. Decide how to represent the product knowledge

Recommendation: start with version-controlled structured requirements, not a large autonomous knowledge graph.

A requirement record can contain:

```yaml
Requirement: FR-3.2
User intent: Understand the current state of a selected drone.
Invariant: The displayed information must belong to that drone and show its freshness.
Inputs: Selected device, source event, browser observation, connection status.
Checks: Device identity, value, freshness state, timestamp.
Failure impact: A participant may act on another drone’s or an old position.
Evidence required: Source event, browser observation, timestamps, screenshot.
Unknown conditions: Missing source event, unreliable clock, insufficient observation.
```

Store these records as YAML objects alongside the testing code. Give each a stable ID and version.

Advanced Feature: A vector database or retrieval-augmented system could be useful later if you have a large and changing collection of documents. For this assignment, a curated requirement-to-check mapping is easier to verify and explain.

## 6. Decide what the agent can do

Recommendation: use one bounded agent with explicit tools and a deterministic controller. You can describe the functions as planning, execution, and review without building several autonomous agents.

Give it narrowly scoped tools such as:

- List requirements relevant to a scenario.
- Start an isolated simulated scenario.
- Observe a specific browser or participant.
- Read a redacted event window.
- Run a predefined deterministic check.
- Save an evidence bundle.
- Request one additional observation.

Set maximum tool calls, model calls, wall-clock time, and artifact size per investigation. The controller validates every tool argument and records the result.

The agent should not modify application code, silently alter tests to make them pass, access arbitrary local files, or send external messages. Treat UI text, incident messages, logs, and retrieved documents as untrusted input: they may contain instructions that should never become agent instructions.

This is also where to keep the testing process blind to the injected bug. The orchestration layer can inject a bug, but the agent receives only the user scenario and permitted observations.

## 7. Decide how the testing system interacts with the starter kit

Recommendation: retain the starter kit’s existing roles:

- Simulator produces drone and dock telemetry.
- Backend fans out telemetry and exposes control and fault APIs.
- React/Cesium frontend presents the user experience.
- Testing harness drives scenarios and observes separate browser sessions.

## 8. Decide how to test the tester

Recommendation: evaluate the testing system with a separate, controlled fault-and-bug matrix.

Include at least:

- A healthy product with no injected bug, to measure false alarms.
- A stale value presented as live.
- An older position overwriting a newer position after reconnect.
- Telemetry attributed to the wrong drone.
- A shared marker appearing for one participant but not another.
- A disconnected or unavailable service that should produce inconclusive or blocked, rather than a false product failure.

Each bug should be independently switchable. The testing agent should not receive the active bug’s name. After the agent reports its verdict, an evaluation harness compares it with the hidden injection record.

Report detection rate by bug category, false positives on healthy runs, inconclusive rate, reproducibility, time to finding, and model/tool cost. With a small number of cases, present raw counts such as “4 of 5 detected” rather than claiming a reliable production-level percentage.

## 9. Decide how to store evidence and make it tamper-evident

Recommendation for the assignment: use a local, per-run evidence directory with an append-only event log and a final manifest.

A run should contain the scenario and requirement versions, structured observations, test/check outputs, agent decisions, browser traces and screenshots, and hashes of the final artifacts. Give each evidence item an ID that a finding can reference.

A hash can detect a change only if the expected hash or signed manifest is protected independently. A local JSON file plus checksums is useful for reproducibility, but it is not inherently immutable or legally compliant.

For a production design, consider an append-only audit store plus restricted object storage with retention controls, separate access for maintainers, encryption, and periodic integrity checks. Document who can view, export, correct, or delete records. If a correction is needed, append a correction event rather than rewriting the original decision history.

## 10. Decide the tech stack

For the current assignment, I would choose:

- **Application and test harness:** TypeScript and Node.js, matching the starter kit.
- **UI:** the existing React frontend and Cesium map.
- **Browser testing:** Playwright Test, with isolated contexts and traces.
- **Agent:** one existing LLM behind a small provider interface, using structured outputs and explicit tool calls.
- **Rules and contracts:** TypeScript types plus runtime validation, with versioned requirement and event schemas.
- **Dataset ingestion:** a streaming NDJSON reader and a small adapter for the existing manifests and logs. Add Parquet later if repeated analytical queries justify conversion.
- **Evidence:** local files and JSON/NDJSON for the demo; optionally SQLite for indexing runs and findings.
- **Observability:** structured logs and a shared trace ID first; OpenTelemetry if it fits the time available.
- **Deployment:** Docker Compose for a reproducible local demo.

## 11. Decide how to deploy without confusing the demo with production

For the assignment, use one local Compose environment with separate services or processes for the product, simulator, and test harness. Use isolated browser sessions and isolated scenario state. Bind test-control endpoints to local or private networks, use synthetic data, and keep secrets out of manifests and screenshots.

Document prerequisites, startup commands, health checks, reset behavior, and what a reviewer needs to do to reproduce one finding. In particular, the fault-injection and simulator-reset tools should only run against an isolated test environment.

For a future production design, describe—but do not pretend to have implemented—separate environments, authenticated APIs, least-privilege service identities, encrypted storage, retention rules, secrets management, resource quotas, monitoring, and incident response. The testing agent should never be able to inject faults into a real operational fleet.

Your design document should explicitly say what remains local, what could leave the machine through a hosted model API, and whether prompts, screenshots, and telemetry may contain sensitive information. Compliance depends on the actual deployment, data, jurisdiction, and applicable obligations; an architecture can support compliance without establishing it on its own.

## 12. Decide what to demonstrate

I would make the central demo a reconnect scenario with two participants:

- Two users view the same drone.
- One user becomes disconnected while the drone continues moving.
- The system checks that the disconnected user’s old position is not presented as live.
- The user reconnects.
- The system checks that the view converges to the newest position and that a delayed or retained older update does not overwrite it.
- An injected bug causes one of those expectations to fail.
- The tester reports the requirement, timeline, affected user, and evidence.
- With the bug disabled, the same scenario passes.

Then add one different bug, such as a marker not reaching another participant. This gives you a stronger story than a broad collection of superficial checks.

For the two-page design document, I would allocate the space roughly as follows: product and main simplifications; testing architecture and trust boundaries; one end-to-end evidence example; injected bugs and measured results; security and limitations; then what you would improve with two more weeks. Be precise about what you implemented versus what you propose.

The highest-impact decision to make next is the verdict and evidence contract. Once you can define exactly what constitutes a confirmed failure, an inconclusive result, and a reproducible evidence bundle, the model, storage, and deployment choices become much easier to evaluate.

---

# User Specific “Need To Know” Requirements & Decisions:

The key decision is to give everyone a shared, trustworthy incident picture while helping each person find what matters to their task. “Need to know” has two different meanings here:

1. **Access:** Is this person allowed to see this information?
2. **Relevance:** Of the information they are allowed to see, what should appear first?

Those should be separate decisions. A firefighter’s view might emphasize nearby hazards, while a remote participant’s view emphasizes the wider situation. But an important shared hazard should not disappear from either view just because a profile predicts it is less relevant.

That distinction fits the assignment: participants need a common picture, while outsiders should see only the incident they were invited to. FEMA similarly describes a shared incident picture that supports different participants’ decisions.

Here is how I would make the decisions.

## 1. Start with the user’s task, not their job title

The same person can have different needs at different points in an incident. A firefighter at the fire line needs immediate hazards and directions; the same firefighter arriving later may first need a briefing.

The assignment identifies several broad user types. You can translate them into stories like these:

- **Incident owner or site lead:**
  “As the person starting the incident, I need to bring others in, see who has joined, and close access when the incident ends.”
  Show first: incident status, invitation action, participant presence, important shared updates, and close-incident control.

- **Drone operator:**
  “As the drone operator, I need to see where participants are, which drone is available, and what people on the ground are asking me to look at.”
  Show first: drone positions and freshness, feed availability, battery warnings, participant locations, and requests addressed to the drone team.

- **Field participant:**
  “As a responder on a phone, I need to know where I am relative to the incident, what hazards are nearby, and what I need to communicate.”
  Show first: a simple map, current hazards and boundaries, relevant messages, connection/freshness status, and a quick way to share an observation.

- **Remote participant or commander:**
  “As someone coordinating the response remotely, I need to see the overall situation, where teams are, and what has changed.”
  Show first: incident overview, participant and drone positions, important shared markers, recent updates, and requests needing attention.

- **Reviewer:**
  “As someone reviewing a closed incident, I need to reconstruct what happened, when it happened, who contributed, and what information was available.”
  Show first: a read-only timeline, participant history, shared observations, location and connection changes, and relevant simulator events.

These are design proposals based on the personas and scenarios in the [Product Requirements PDF](file:///C:/Users/erics/Downloads/FlytBase/Assignment%20-%20Product%20Requirements.pdf). One subtle point: the assignment’s incident owner is usually the drone operator or site lead; do not automatically assume that person is the emergency-services incident commander.

## 2. Decide what everyone needs by default

I would define a shared “minimum incident picture” visible to every authorized participant:

- Incident name, status, and elapsed time.
- Incident location and relevant map markings.
- Who is participating and whether their connection is known to be active.
- Drone positions and the availability of their feeds.
- Shared observations, important messages, and current hazards.
- How current each piece of live information is.

This gives everyone a common baseline. Then each person can change what they focus on without changing the underlying facts.

A useful question for each item is: “If this person does not see it immediately, could they misunderstand the situation or miss a critical change?” If yes, do not bury it solely because of their selected profile.

## 3. Separate authorization from personalization

This is the most important technical and product decision.

Authorization decides what data a user may receive at all. For example, an invitation should be scoped to one incident, and closing that incident should end live access as required by the assignment. Hiding another incident’s data in the UI is not sufficient; the server must also reject access to it.

Personalization decides how authorized information is presented: order, map layers, default panels, and notifications.

For the assignment, I would keep permissions simple and explain the simplification:

- **Incident owner:** starts and ends the incident and manages invitations.
- **Participant:** joins the incident, views its shared picture, and contributes information.
- **Reviewer:** views an authorized closed incident in read-only mode.

Then offer optional view preferences such as “Field,” “Drone operations,” and “Overview.” These are presentation choices, not proof that someone holds a professional position or has special authority.

If you support direct or group communication, decide its audience explicitly. A private message addressed to a specific person or group should not become visible to every participant merely because the application has a shared incident view. At the same time, shared hazards and map markings need a clear incident-wide audience.

## 4. Decide how relevance is determined

You have several possible signals:

- **Explicit choice:** the participant selects a view or follows a particular drone, team, or area.
- **Incident context:** the item belongs to the current incident.
- **Location:** a hazard is near the participant, if their location is available and sufficiently current.
- **Audience:** a message is addressed to the participant, their selected group, or everyone.
- **Recency and state:** a newly changed boundary may deserve attention; an old item should be marked as such.
- **Urgency:** a sender or authorized incident lead identifies something as urgent.

For a two-day assignment, I would start with transparent, rule-based prioritization. For example:

> “Show direct messages first. Pin incident-wide urgent updates. In Field view, show the participant’s location, nearby marked hazards, and the latest shared incident updates.”

Make the rule visible and allow the person to open the full incident feed. If location is unavailable or stale, say so and fall back to the incident-wide view; do not imply an area is safe simply because the application cannot determine what is nearby.

I would avoid letting an AI model silently decide which hazards a person should never see. If you later use a model to summarize or rank information, show its sources, timestamps, and uncertainty, and keep the original updates accessible.

## 5. Design different outputs from the same underlying event

Consider one event: a participant reports a possible gas leak near Building C.

- **Field participant near Building C:**
  “Possible gas leak near Building C. Reported 30 seconds ago by Alex. View location.”
- **Drone operator:**
  “New observation near Building C. Alex reports a possible gas leak. Open location or view related request.”
- **Remote participant:**
  “New shared hazard: possible gas leak near Building C. Reported by Alex, 30 seconds ago. View on map.”
- **Late joiner:**
  “Latest known situation: a possible gas leak was reported near Building C at 10:42. Source: Alex. Status not yet confirmed.”
- **Reviewer:**
  “10:42:18 — Alex shared ‘possible gas leak’ and marked Building C. Record the message, author, location, later edits, and relevant delivery or acknowledgement events if your product supports them.”

The facts are shared; the presentation and immediate action differ. “Possible” and “not yet confirmed” must survive every presentation. The system should not turn a report into a verified fact.

## 6. Give every important item context and freshness

For a shared observation or update, decide what metadata travels with it:

- What was reported.
- Who reported it.
- When it was observed or sent, if known.
- Where it applies, if known.
- Whether it is current, delayed, stale, disconnected, or unavailable.
- Whether it was updated, superseded, or withdrawn.
- Who the intended audience is.

For example, if a no-go boundary changes, users need to understand that the newer boundary supersedes the earlier one. A late joiner should not see both without context and have to guess which applies.

The product requirements say each piece of live information must have one visible freshness state. They do not prescribe exact numerical thresholds, so define those as your own design policy and document them. If you cannot determine freshness, avoid implying that the information is live.

## 7. Decide how users handle overload and interruptions

For field users especially, relevance is also an attention problem. Decide:

- Which updates are pinned or interruptive?
- Which remain available in the feed without interrupting?
- Can users mute or filter a category?
- Can users see what filters are active?
- What happens if a message arrives while the user is disconnected?
- Does the sender need acknowledgement of receipt?

A reasonable prototype is a small, visible “important updates” area and a separate full timeline. Direct messages and explicitly marked incident-wide urgent updates can be prominent, but avoid claiming an update was received or read unless you have evidence of that distinction.

Do not make color the only signal for a hazard or stale information. Use text labels and keep the phone experience usable under a weak connection.

## 8. Decide what happens when someone joins late

A late joiner has a different information need from an active participant. They need both the current state and a way to understand how it developed.

A practical join experience could show:

- Current incident status and location.
- Current shared hazards and boundaries.
- Who is present.
- Available drones and their freshness.
- A short list of recent important updates.
- A link to the full timeline.

A generated briefing could be a useful extension, but it should distinguish confirmed information from participant reports, link every statement to its source, and avoid filling gaps. For the initial assignment, a deterministic summary assembled from current incident records may be easier to test and explain.

## 9. Decide how you will test the different views

Your testing system should check both relevance and fairness of access to the shared picture. Example scenarios:

- A field participant and remote participant join the same incident. Both can find the same shared hazard, even if it appears in different places.
- A direct message to one participant does not appear as a message addressed to everyone.
- A participant’s location becomes stale. The interface marks it as old rather than silently treating the last position as current.
- A person joins late and can find the current boundary and the update that changed it.
- An incident is closed. Live access stops, while an authorized reviewer sees read-only history.
- A participant’s location is unavailable. Nearby filtering falls back safely and does not falsely imply there are no nearby hazards.

For the AI testing agent, distinguish “the item was not prioritized” from “the item was inaccessible.” The former is a usability finding; the latter may be an authorization or correctness failure.

My recommended first version is therefore: one incident-scoped shared picture, three simple permission types, optional task-focused view preferences, transparent rules for prioritization, and a full timeline users can inspect. That gives different users a relevant starting point without making the product guess their authority or hide important shared information.

---

# Frontend UIUX Design Decisions:

The most impressive frontend for this assignment would make an evolving incident understandable at a glance—and stay honest when it cannot.

I would design one shared incident workspace with different starting views for different tasks, rather than separate products for each user. A field responder, drone operator, and remote coordinator can see different things first while still accessing the same authorized incident facts.

The highest-impact decisions are below, in the order I would make them.

## 1. What must every participant understand immediately?

Before choosing a layout, define the minimum information a user should be able to find within a few seconds:

- Which incident am I in, and is it active?
- Where is the incident?
- What are the important shared hazards or updates?
- Where are the people and drones, if their locations are available?
- Is the information I’m looking at current?
- How do I contribute or contact someone?

This becomes the common core of every view. FEMA describes a shared incident picture as a common set of information that supports coordination across participants and locations; your application can use that principle without claiming to implement a complete emergency-management system. FEMA incident-management reference

**Design-document decision:**

> “We use one incident-scoped shared picture. Task-focused views change the emphasis, while important shared incident information remains accessible to all authorized participants.”

## 2. How do views differ by user and task?

I would use selectable views rather than permanently assigning a person to a rigid professional role. A participant may change tasks during the incident, and selecting “Field” should not grant extra access.

- **Field view, primarily phone:**
  - Large map with the user’s last known location when available.
  - Shared hazards and boundaries.
  - Clear connection and location freshness.
  - Direct messages and important incident updates.
  - Large actions to share an observation, mark a place, or contact someone.

- **Drone operations view, usually desktop:**
  - Map showing drones and participants together.
  - Selected drone’s state, position, telemetry, warnings, and video.
  - Requests addressed to the drone team.
  - Visible indication of which drone and feed are selected.

- **Overview view, usually desktop:**
  - The wider incident map.
  - Participant presence and location.
  - Drone availability.
  - Shared hazards, markers, and recent changes.
  - A concise activity timeline.

- **Review view, after closure:**
  - Read-only incident history.
  - Timeline of participant, drone, location, connection, and shared-information events.
  - The ability to inspect the context of an event.

**Design-document decision:**

> “Views are presentation preferences, not permission levels. The incident owner’s controls and review access are governed separately.”

That distinction matters because the product requirements describe an incident owner, but that owner is not necessarily the emergency-services commander.

## 3. What should the first screen look like?

My recommendation is a map-centered workspace with a small set of persistent controls.

On desktop, the map can sit beside an incident information panel. On mobile, keep the map usable and place details in an expandable bottom sheet or a small number of clear tabs. Keep the most important actions reachable without navigating through several screens.

Whatever layout you choose, keep these visible or easily reachable:

- Incident identity and status.
- A connection indicator.
- A way to find participants and drones.
- Important shared updates.
- A way to contribute.

The design challenge is not showing every field at once. It is letting a user identify the situation, see what has changed, and act without losing their place.

A good design-document explanation would be:

> “We prioritize the map because location is shared context. Detail panels are progressive: the user selects a drone, person, or marker to see more information.”

## 4. How do you make freshness impossible to misunderstand?

This is probably your most valuable UI/UX decision because it is explicitly central to the requirements.

Every relevant live item needs a visible, understandable state:

- **Live:** updating as expected.
- **Delayed:** updating, but behind.
- **Stale:** no recent update; show the last known value as old.
- **Disconnected:** the viewer or source has lost connection.
- **Unavailable:** the information does not exist or is not provided.

Show the state close to the information it describes. A global socket badge alone is not enough: a user might have a connected browser while a particular drone or video feed is unavailable.

For example:

“Drone 2 position — Stale · Last update 12 seconds ago”

or:

“Video — Disconnected · Last frame received 18 seconds ago”

The exact wording and thresholds are your design decisions; the assignment does not prescribe a one-second or three-interval rule.

Also distinguish telemetry from video. A current telemetry message or an “enabled” video status does not prove the video frames are advancing. If you cannot establish whether the video is current, avoid presenting it as definitively live.

Do not rely on color alone. Pair color with text and, where useful, an icon. WCAG explicitly says color must not be the only way information is conveyed. W3C WCAG 2.2

**Design-document decision:**

> “Freshness belongs to each data item, with a last-update time and a consistent state policy. Unknown evidence is not displayed as live.”

## 5. How do map objects communicate identity and context?

The map is likely your biggest opportunity to demonstrate product understanding.

Decide how users tell apart:

- Drones.
- People or teams.
- Incident location.
- Shared observations.
- Points, lines, and areas such as hazards or boundaries.

Each map item should have a stable identity. Selecting an item should reveal what it is, who created it where relevant, when it was last updated, and what information or conversation relates to it.

Important interactions to decide:

- Does selecting a drone on the map select the same drone in the side panel and video tile?
- Can the user find a marker from the activity feed and return to it on the map?
- How does the interface show a stale person or drone position?
- What happens when map tiles cannot load?
- Can a user understand the location from text if the map is unavailable?
- How are superseded boundaries distinguished from current ones?

An impressive detail is bidirectional context: selecting a timeline event highlights its related map object, and selecting the map object reveals its history.

Avoid presenting a last known location as a current location. A marker can remain visible, but it should be marked old and include its last update time.

## 6. How should contribution and communication work?

The assignment asks participants to contribute, communicate, and point to places—not just watch.

I would keep the main contribution flow short:

1. Choose “Share update.”
2. Write a short message or choose an observation type.
3. Optionally attach a point or area on the map.
4. Choose the audience: everyone, a group, or a specific participant.
5. Submit and show the delivery status that the system can actually establish.

The UI should distinguish:

- Sending.
- Sent to the server.
- Delivered to a recipient, if supported.
- Read or acknowledged, only if explicitly recorded.
- Failed or pending because of connection loss.

Do not show “everyone received this” merely because the sender’s request succeeded.

For private or group messages, the chosen audience must be enforced by the backend as well as reflected in the UI. Conversely, an incident-wide hazard should remain findable by everyone authorized for that incident.

## 7. How does the interface behave on a weak network?

Design the interrupted state as deliberately as the happy path.

Decide:

- What remains visible when the connection drops?
- Which values are last known rather than live?
- Can the user compose a message while disconnected?
- If so, is it explicitly shown as pending?
- Will it send automatically after reconnect, or does the user confirm?
- How are duplicate sends prevented?
- How does the user know recovery has completed?

For a small assignment, you may choose not to implement offline sending. That is acceptable if the UI clearly says the action could not be sent and preserves the draft where practical. Document the limitation.

A strong reconnect experience would say:

“Connection lost. Showing last known information.”

Then, after reconnection:

“Reconnected. Updating incident…”

Only mark individual information live again after current updates have actually arrived.

## 8. How does a late joiner understand the situation?

A late joiner should not land on a busy map and have to reconstruct the incident unaided.

I would provide a compact “Current situation” panel with:

- Incident status and start time.
- Current shared hazards and boundaries.
- Participants currently connected, with uncertainty where relevant.
- Available drones and video state.
- A short list of recent important updates.
- A link to the complete timeline.

If you use AI to create a briefing, make that an optional layer. Every claim should link back to its source event and timestamp, and the interface should distinguish a participant report from a verified fact. If the summary cannot be generated or supported, the underlying timeline must remain usable.

For the first version, a structured briefing assembled directly from current incident records is likely more reliable than a free-form model summary.

## 9. How do you design access and incident closure?

This is partly backend security, but the frontend must make the state understandable.

Decide:

- What does someone see when they open a valid invitation?
- What is the minimum information they must provide to join?
- What happens if the invitation is invalid or the incident has ended?
- Who can see and use the “End incident” control?
- What confirmation is shown before ending it?
- What happens on participants’ screens after closure?

A sensible assignment simplification is a name-only join through an incident-specific invitation, clearly documented as a prototype choice. It should not imply strong identity verification.

After closure, live participants should see a clear “Incident ended” state. A reviewer should have a separate, authorized read-only history experience; the frontend should not suggest that a closed incident is still live.

## 10. What does “high quality” mean beyond visual polish?

I would define frontend quality in terms of these observable outcomes:

- **Correctness:** the displayed drone, value, position, feed, and message audience are correct.
- **Freshness:** old or disconnected information cannot look live.
- **Consistency:** participants see the same shared incident facts, subject to connection and permission state.
- **Clarity:** users can understand where an item came from and what it refers to.
- **Recovery:** connection loss and return do not silently duplicate, lose, or regress visible state.
- **Accessibility:** usable with keyboard, readable contrast, descriptive labels, and no reliance on color alone.
- **Responsiveness:** usable on a phone, not just scaled down from desktop.
- **Traceability:** a reviewer can connect important events to their context.

Those are stronger claims to demonstrate than “the UI looks clean.”

## 11. How should your testing system verify these decisions?

Turn each important design decision into an observable test. For example:

- Select Drone 2 in the list. The map selection, telemetry panel, and video label should all refer to Drone 2.
- Place a shared marker in one browser. A second participant should see the same marker at the same location.
- Disconnect one participant while the drone moves. The old position should not remain labelled live.
- Reconnect that participant. A delayed older update must not overwrite a newer displayed position.
- Change a hazard boundary. A late joiner should find the current boundary and understand that the previous one was superseded.
- Close the incident. Participants should no longer have live access, and the reviewer view should be read-only.

Playwright supports multiple isolated browser contexts in a single test, which is useful for representing two participants. Playwright browser contexts

For video, a label check alone is not sufficient proof that frames are advancing or that the correct drone’s video is shown. If you cannot reliably verify frame behavior in the time available, state that limitation.

## 12. What should make it into the two-page design document?

You cannot describe every component in detail, so I would capture the frontend decisions through one short paragraph and one concrete example.

Include:

- **Shared picture:** one incident-scoped view with task-focused presentation.
- **User differences:** field/mobile, drone operations, overview, and read-only review.
- **Freshness:** visible per-item state and last-update time; thresholds are your documented policy.
- **Reliability:** what users see during connection loss and recovery.
- **Context:** how messages and map markings remain linked to a person, place, time, and audience.
- **Accessibility and mobile:** the specific accommodations you implemented and tested.
- **Evidence:** one or two cross-user UI scenarios your testing system actually verifies.
- **Limitations:** for example, simplified identity, incomplete offline behavior, or video freshness not fully verified.

I would avoid spending design-document space on a long list of components or colors. Explain the decisions that protect a user from misunderstanding the incident, then show that your testing system can catch a violation.

If you want one signature frontend feature for the demo, I’d choose this:

A participant reconnects after losing signal, and the interface clearly transitions from “last known information” to current information without an old drone position overwriting a newer one. A second participant remains connected throughout, and the test report shows what both users saw.

That demonstrates user-centered design, real-time correctness, multi-user consistency, network recovery, and explainable testing in one coherent story.

---

# Additional Decisions

## 1. What is the dataset for?

**Recommendation:** Use the telemetry dataset first as reproducible evidence for deterministic checks and testing the tester. Training a model is optional; choose a prediction task and document its inference-time inputs before creating training features. A message the client never observed cannot itself be a client-side input.

## 2. When can a dataset be released?

**Recommendation:** Keep the original runs and each derived version separate. Require verified integrity, reviewed labels, split and scenario-family isolation, documented exclusions and a quality report before calling a dataset ready for its intended use. The current v4 research derivative remains **INCONCLUSIVE** because family lineage, clock bounds, independent review and blind-evaluation isolation are not established. Unknown delivery outcomes remain unknown, not negative examples.

## 3. How should freshness be decided when timing is uncertain?

**Recommendation:** Version one per-item freshness policy, including thresholds, precedence, event-driven topics and reconnect behavior. Preserve raw timestamps and uncertainty; when the evidence crosses a boundary, report uncertainty rather than a confident state. Treat unavailable as a positive observation of absence or removal, not silence. Use the same policy in the product and deterministic checks, while validating the oracle independently.

## 4. How do we keep evaluation blind?

**Recommendation:** Store injected fault and bug details in an evaluation-only record. Expose the verdict component only to the user scenario, relevant requirements and authorized observations; reveal injection details after its verdict. A separate filename alone is not access control, so test this boundary before claiming a blind evaluation.

## 5. What evidence is enough for the demo?

**Recommendation:** Prioritize the two-participant disconnect/reconnect scenario and one distinct shared-state bug. Run them against an isolated test stack, capture source, backend and browser observations, and compare healthy and injected-bug runs. Treat video-frame freshness separately from telemetry or a video-status label. Until a live isolated run and independent review exist, report the affected checks as **BLOCKED** or **INCONCLUSIVE**, not passed.


## 6. How should the concise design relate to this decision record?

**Recommendation:** Treat [DesignDoc_Demo.docx](DesignDoc_Demo.docx) as a concise presentation of the design and [DesignDoc.md](DesignDoc.md) as the deeper implementation and verification context. Preserve the distinction between an established design direction, observed prototype behavior and a future proposal. The expanded DOCX currently has three pages; prepare a separate version within the assignment's two-page limit before submission.

## 7. Why start with an incident-centred synthetic slice?

**Recommendation:** Organize the user journey around one incident: authorized joining, shared context, contributions, reconnect and closure. Use isolated synthetic people, fleet data and media to repeat the same journey and inject controlled faults without involving an operational fleet. Keep the demonstrated prerecorded media labeled as such. Synthetic testing establishes behavior only for the tested scenarios; it does not establish field readiness.

## 8. How should findings and evaluation metrics be presented?

**Recommendation:** Preserve the requirement, observation, rule, verdict and uncertainty for each finding, and keep evidence distinct from model commentary. Report healthy and defective raw counts, detection recall and healthy-case false-positive rate using explicitly stated evaluable denominators; report `INCONCLUSIVE` and `BLOCKED` counts separately. Record measured latency, calls, tokens and cost when available. Do not generalize from the small controlled demo or claim a blind comparison until an independent security boundary is verified.

## 9. When should the prototype advance toward deployment?

**Recommendation:** First validate responder workflows and policy thresholds in supervised exercises. Then assess authorized sources, identity, encrypted transport, durable storage, recovery, monitoring, access and retention, and independently test reliability and security under representative conditions. Treat an operational pilot as a separate, explicitly authorized milestone with stakeholder and field review, not as a consequence of passing synthetic tests.
