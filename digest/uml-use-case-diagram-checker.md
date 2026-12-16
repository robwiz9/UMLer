---
name: uml-use-case-diagram-checker
description: Check, validate, review, and grade UML Use Case diagrams for UML 2.x syntactic correctness and functional semantic quality. Use when the user uploads a UML Use Case diagram image, shares a PlantUML/Mermaid/text use case diagram, or asks to review, critique, debug, or grade a system scope or requirements use case model.
---
# UML Use Case Diagram Checker

Systematically audit UML Use Case diagrams for UML 2.x notation compliance, actor and boundary accuracy, relationship direction, and user-goal semantics.

## When to Use

- The user shares a UML Use Case diagram (image, PDF, PlantUML, Mermaid, or text description) and asks for a review, critique, or validation.
- The user asks to grade a student UML Use Case diagram or identify where points could be deducted.
- The user wants to catch syntactic errors (such as reversed extend arrows, solid dependency lines, or directed actor associations) and semantic errors (such as flowcharting, internal databases modeled as actors, or include/extend confusion).

## Steps

### 1. Establish Context and Scope

Before flagging errors, determine the modeling context from the diagram and prompt:

- **System under design (subject):** Identify the system name and scope from the boundary box or problem statement so you can separate internal system functionality from external actors.
- **Reference artifacts:** Check whether a requirements specification, user stories, or narrative description was provided. If none is supplied, evaluate against standard UML 2.x and domain modeling conventions and state any assumptions explicitly.

### 2. Run Syntactic and UML 2.x Notation Checks

Inspect the diagram mechanics against UML 2.x rules:

- **System boundary (subject):** Verify that use cases sit inside a labeled rectangular system boundary and all actors sit outside it.
- **Actor notation:** Confirm human roles use stick figures (or valid `<<actor>>` boxes for external systems) and represent roles rather than specific individuals.
- **Use case naming:** Verify use cases are rendered as ovals with active verb-noun phrases describing a measurable user goal (for example, `Place Order`, `Cancel Reservation`), not bare nouns (`Order`, `Database`) or vague phrases (`Handle Data`).
- **Actor-to-Use-Case associations:** Confirm connections between actors and use cases are plain solid undirected lines. Flag arrowheads added to actor associations to imply data flow or initiation order.
- **Include and extend syntax:** Verify both `<<include>>` and `<<extend>>` use dashed lines with open arrowheads and explicit guillemet stereotype labels:
  - `<<include>>` points from the base use case to the included sub-use-case.
  - `<<extend>>` points from the optional extending use case to the base use case.
- **Generalization syntax:** Confirm Actor Generalization and Use Case Generalization use a solid line with a closed hollow triangle pointing from the specialized element to the general element.
- **Illegal connections:** Flag plain solid association lines directly connecting two actors or directly connecting two use cases without a valid stereotype or generalization.
- **Extension points and conditions:** When the rubric requires them, check that `<<extend>>` relationships specify the triggering condition or extension point.

### 3. Run Semantic and Scope Checks

Evaluate whether the diagram accurately models external user goals without slipping into internal implementation or process modeling:

- **Internal components modeled as actors:** Flag the system itself (`System`, `App`) or internal components (`Database`, `Server`, `AuthModule`) drawn as actors. Only external human roles and external third-party systems (such as `Payment Gateway` or `Email Service`) qualify as actors.
- **Missing secondary actors:** Check whether required external third-party systems mentioned in the domain are omitted.
- **Flowcharting (functional decomposition):** Flag sequential UI or workflow steps (`Enter Username`, `Click Login`, `Validate Password`, `Show Dashboard`) chained together as separate use cases instead of a single cohesive goal (`Log In` or `Place Order`).
- **Granularity and CRUD fragmentation:** Flag trivial UI clicks (`Open Menu`, `Scroll List`) or unnecessarily split CRUD ovals (`Create User`, `Read User`, `Update User`, `Delete User`) when a single goal (`Manage Users`) is appropriate, as well as purely internal technical tasks (`Hash Password`, `Write Audit Log`) that deliver no direct value to an actor.
- **Confusing include, extend, and generalization:**
  - Flag `<<include>>` used for optional or conditional behavior instead of `<<extend>>`.
  - Flag `<<extend>>` used for mandatory shared behavior instead of `<<include>>`.
  - Flag `<<extend>>` used for alternative specialized ways to achieve the same goal (such as `Pay by Card` and `Pay by PayPal` specializing `Pay for Order`) where Use Case Generalization is required.
  - Flag unnecessary single-use `<<include>>` ovals extracted from only one base use case when they add clutter without reuse or standalone value.
- **Implied temporal ordering:** Flag diagrams structured as top-to-bottom or arrow-chained execution sequences. Execution order belongs in textual use case specifications, Activity diagrams, or Sequence diagrams.
- **Orphans and duplicate roles:** Flag orphan use cases unreachable from any actor, orphan actors with no connected use cases, or duplicate actors with identical interactions that should be merged or related via Actor Generalization.
- **Completeness against requirements:** Check whether required administrative, cancellation, secondary, or error-recovery goals from the specification are missing.

### 4. Produce a Structured Audit Report

Present findings in a clear, actionable structure:

1. **Detected Context:** State the identified system boundary, external actors, reference artifacts used, and explicit assumptions.
2. **Critical Semantic and Scope Errors:** List issues that break use case modeling principles (flowcharting, internal components as actors, include vs. extend misuse, missing required goals). For each, name the exact actor, oval, or connector, explain why it fails, and provide the concrete fix.
3. **Syntactic and Notation Issues:** List reversed extend arrows, solid dependency lines, missing stereotypes, directed actor associations, illegal actor-to-actor links, or noun-based names with exact corrections.
4. **Minor Improvements and Ambiguities:** Note optional refinements (such as consolidating CRUD ovals, adding extension point conditions, or removing single-use includes) and requirements needing clarification.
5. **Grading Summary (if requested):** When asked to grade, map each issue to clear deduction categories (Actors and System Boundary, Use Case Scope and Granularity, Relationship Syntax and Direction, Completeness and Clarity) and explain how to earn full marks.

## Gotchas

- **Verify extend arrow direction carefully:** Reversed `<<extend>>` arrows are the most frequent student mistake. Double-check which oval is optional and confirm the dashed arrow points from the extension back to the base use case.
- **Distinguish legitimate secondary actors from internal modules:** External services outside the team's control (such as Stripe, an external SMTP server, or a government registry) are valid secondary actors. The application's own database or backend service is not.
- **Respect rubric flexibility on actor association arrowheads:** Some legacy textbooks use open arrowheads on actor associations to show who initiates the interaction, even though strict UML 2.x prefers undirected solid lines. Note this as a minor or rubric-dependent item if the rest of the diagram is sound, while strictly flagging arrowheads used to imply data flow.