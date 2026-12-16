---
name: uml-communication-diagram-checker
description: Check, validate, review, and grade UML Communication diagrams (formerly Collaboration diagrams) for UML 2.x syntactic correctness and interaction semantic quality. Use when the user uploads a UML Communication diagram image, shares a PlantUML/Mermaid/text communication diagram, or asks to review, critique, debug, or grade an object-link interaction diagram.
---
# UML Communication Diagram Checker

Systematically audit UML Communication diagrams for UML 2.x notation compliance, Dewey decimal sequence numbering, call-stack causality, and consistency with object-oriented design.

## When to Use

- The user shares a UML Communication diagram (image, PDF, PlantUML, Mermaid, or text description) and asks for a review, critique, or validation.
- The user asks to grade a student UML Communication diagram or identify where points could be deducted.
- The user wants to catch syntactic errors (such as flat numbering, parallel links, missing loop asterisks, or arrows on links) and semantic errors (such as broken causality, spontaneous passive lifelines, or Class Diagram contract mismatches).

## Steps

### 1. Establish Context and Modeling Level

Before flagging errors, determine the modeling context from the diagram and prompt:

- **Abstraction level:** Identify whether the diagram is a high-level conceptual interaction or a design-level Communication diagram. High-level diagrams may omit parameter types and return assignments, while design-level diagrams require formal method signatures, explicit return variables where needed, and alignment with class responsibilities.
- **Reference artifacts:** Check whether a use case description, requirements text, Sequence Diagram, or UML Class Diagram was provided. If none is supplied, evaluate against standard UML 2.x and object-oriented conventions and state any assumptions explicitly.

### 2. Run Syntactic and UML 2.x Notation Checks

Inspect the diagram mechanics against UML 2.x rules:

- **Lifeline headers:** Verify instance lifelines use `objectName: ClassName` or `:ClassName` (anonymous instance). Flag bare class names (`Order`) unless the lifeline represents static class-level calls.
- **Links and self-links:** Confirm that at most one plain solid link connects any two lifelines, with all messages stacked alongside that single link. Flag multiple parallel lines drawn for separate messages, arrowheads placed directly on the link line itself, or self-calls missing a self-link loop.
- **No Sequence diagram bleed:** Flag vertical dashed lifelines, activation bars, or `alt`/`loop` combined fragment boxes mixed into a Communication diagram.
- **Interaction frame:** Check for an enclosing frame labeled `sd InteractionName` if strict UML 2.x framing is expected by the rubric.
- **Directional message arrows:** Confirm every numbered message has a small standalone directional arrow placed beside the link pointing from sender to receiver.
- **Dewey decimal sequence numbering:** Verify nested calls use hierarchical dot notation (`1`, `1.1`, `1.2`, `1.2.1`) to reflect the call stack rather than flat numbering (`1`, `2`, `3`). Check for skipped, duplicated, or unreset sequence numbers.
- **Iteration, guard, and concurrency syntax:**
  - Loops must include an asterisk (`*`) before the iteration clause (for example, `1.1 *[for each item]: getSubtotal()`). Flag missing asterisks that turn a loop into a single conditional guard.
  - Guards must appear in square brackets (`[valid]`). Mutually exclusive `if/else` branches should share the same sequence number with mutually exclusive guards (`1.2 [valid]: confirm()` and `1.2 [not valid]: reject()`).
  - Concurrent (parallel) execution uses letter suffixes (`1.1a`, `1.1b`). Flag letter suffixes misused for sequential steps or mutually exclusive branches.
- **Return values and method signatures:** Check that return data is shown cleanly via inline assignment (`total := calculateTotal()`) rather than cluttering the diagram with unnecessary dashed reply arrows. In design-level diagrams, flag prose labels (`"checks stock"`) where formal method signatures are required.

### 3. Run Semantic, Causality, and Design Consistency Checks

Evaluate whether the interaction is logically valid and consistent with the underlying system design:

- **Call-stack causality:** Trace the sequence tree from message `1` onward. Flag any object that sends message `1.1` before receiving `1`, or sends `2.1` when it never received `2`.
- **Spontaneous passive lifelines and orphans:** Flag passive entities or databases (`:Account`, `:Database`) initiating message `1` without a triggering Actor or active object. Flag orphan lifelines with no links or messages.
- **Lifecycle order:** Verify no message is sent to an object with a lower sequence number than its `<<create>>` message, and no message targets an object after its `<<destroy>>` message.
- **Loop nesting accuracy:** Check that the `*` iteration marker sits on the message level that actually repeats (for example, on `1.1` rather than mistakenly on an inner call `1.1.1`, or vice versa).
- **Guard completeness and exclusivity:** Flag overlapping guards (such as `[x >= 0]` and `[x <= 0]`) or missing alternative and error paths required by the problem specification.
- **Class Diagram contract mismatches:** If a Class Diagram is provided (or standard domain roles apply), flag links between objects whose classes have no association, dependency, parameter, or local visibility path, or calls to operations that do not belong on the receiving class.
- **Data provenance and control flow:** Flag messages that pass a variable as an argument without any prior message returning or supplying that value. Flag inverted control where passive data entities push commands back to Actors instead of returning data to a controller.

### 4. Produce a Structured Audit Report

Present findings in a clear, actionable structure:

1. **Detected Context:** State the identified abstraction level, any reference artifacts used, and explicit assumptions.
2. **Critical Semantic and Causality Errors:** List issues that break the call stack, object lifecycles, control flow, or Class Diagram contracts. For each, name the exact lifeline, link, or sequence number, explain why it fails, and give the concrete fix.
3. **Syntactic and Notation Issues:** List flat numbering, parallel links, link arrowheads, missing loop asterisks, malformed guards, or invalid lifeline headers with exact corrections.
4. **Minor Improvements and Ambiguities:** Note optional clarity refinements (such as using inline return assignments or adding an `sd` frame) and requirements needing clarification.
5. **Grading Summary (if requested):** When asked to grade, map each issue to clear deduction categories (Causality and Call-Stack Semantics, Sequence Numbering and Control Syntax, Links and Lifelines, Class Contract and Completeness) and explain how to earn full marks.

## Gotchas

- **Do not confuse flat numbering with top-level sequential triggers:** Multiple top-level numbers (`1`, `2`) are valid when an Actor initiates two independent sequential requests. Flag flat numbering only when a child call triggered inside `1` is numbered `2` instead of `1.1`.
- **Check both link direction and arrow direction:** Because links are undirected spatial lines, carefully inspect the small arrow beside each message label before declaring a message reversed.
- **Separate strict UML violations from rubric preferences:** Items like enclosing `sd` frames or explicit dashed return arrows vary by textbook and instructor rubric. Mark strict UML violations clearly as errors and note convention-dependent items as minor or rubric-dependent.