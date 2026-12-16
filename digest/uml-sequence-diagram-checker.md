---
name: uml-sequence-diagram-checker
description: Check, validate, review, and grade UML Sequence diagrams for UML 2.x syntactic correctness and interaction semantic quality. Use when the user uploads a UML Sequence diagram image, shares a Mermaid/PlantUML/text sequence diagram, or asks to review, critique, debug, or grade a system sequence diagram (SSD) or design-level interaction diagram.
---
# UML Sequence Diagram Checker

Systematically audit UML Sequence diagrams for UML 2.x notation compliance, chronological causality, control-flow accuracy, and consistency with object-oriented design.

## When to Use

- The user shares a UML Sequence diagram (image, PDF, Mermaid, PlantUML, or text description) and asks for a review, critique, or validation.
- The user asks to grade a student UML Sequence diagram or identify where points could be deducted.
- The user wants to catch syntactic errors (such as wrong arrowheads, broken activation bars, or misused combined fragments) and semantic errors (such as spontaneous passive lifelines, deadlocks, or Class Diagram mismatches).

## Steps

### 1. Establish Context and Modeling Level

Before flagging errors, determine the modeling context from the diagram and prompt:

- **Abstraction level:** Identify whether the diagram is a **System Sequence Diagram (SSD)** (high-level actor-to-system black-box interaction) or a **design-level Sequence diagram** (detailed object-to-object method calls). In an SSD, a single `:System` lifeline and high-level event names are valid. In a design-level diagram, distinct boundary, controller, and entity objects with formal method signatures are expected.
- **Reference artifacts:** Check whether a use case description, requirements text, or UML Class Diagram was provided. If none is supplied, evaluate against standard UML 2.x and object-oriented conventions and state any assumptions explicitly.

### 2. Run Syntactic and UML 2.x Notation Checks

Inspect the diagram mechanics against UML 2.x rules:

- **Lifeline headers:** Verify instance lifelines use `objectName: ClassName` or `:ClassName` (anonymous instance). Flag bare class names (`Order`) unless the lifeline represents static class-level calls.
- **Activation bars (execution specifications):** Check that receiving lifelines display active execution bars while processing messages, that outgoing calls originate from an active bar (except for initiating Actors), and that activation bars end cleanly at the terminating reply message.
- **Message arrowheads and line styles:** Verify exact UML message notation:
  - Synchronous call: solid line with a filled (closed) triangle arrowhead.
  - Asynchronous call: solid line with an open (stick) arrowhead.
  - Reply (return) message: dashed line with an open arrowhead.
  - Object creation: dashed line with an open arrowhead (often labeled `<<create>>`) pointing directly into the head box of the created lifeline positioned mid-diagram.
  - Object destruction: terminating message ending in a bold `X` on the lifeline.
- **Self-messages:** Confirm self-calls loop cleanly back onto the same lifeline and stack a nested (offset) activation bar to represent the inner execution frame.
- **Chronological geometry:** Flag upward-slanted arrows or replies placed above the calls they answer, which violate top-to-bottom time ordering.
- **Combined fragments:** Verify fragment operators and syntax:
  - `opt` is used only for a single optional branch (no `else`).
  - `alt` is used for mutually exclusive `if/else` branches, separated by a horizontal dashed line, with explicit `[guard]` conditions in square brackets.
  - `loop` includes a clear guard or iteration condition (such as `[for each item]`).
  - Frame boundaries enclose all lifelines participating in the enclosed messages.

### 3. Run Semantic, Causality, and Design Consistency Checks

Evaluate whether the interaction is logically valid and aligns with sound object-oriented design:

- **Spontaneous passive lifelines:** Flag passive objects (such as `:OrderService`, `:Account`, or `:Database`) initiating messages without first receiving a triggering message. Only Actors or explicitly active objects start unprompted interactions.
- **Lifecycle violations:** Flag dynamically created objects placed at the top of the diagram instead of mid-sequence, or any message sent to a lifeline before creation or after its `X` destruction marker.
- **Blocking and causality errors:** Flag lifelines sending a second synchronous call while still blocked waiting for an unresolved synchronous reply on the same thread, or attaching synchronous replies to asynchronous calls.
- **Method signatures vs. prose:** In design-level diagrams, flag vague narrative labels (`"checks user"`) where formal method signatures with parameters and return values (`isValidUser(email, hash): boolean`) are required.
- **Class Diagram contract mismatches:** If a Class Diagram is provided (or standard domain roles apply), flag calls to methods that do not belong on the target class, or messages between two objects whose classes have no association, dependency, or parameter visibility to each other.
- **Inverted control and responsibility leaks:** Flag passive data entities or databases pushing commands back to a UI or Actor instead of returning data to a controller, or entity classes bypassing controllers to call infrastructure services directly.
- **Data provenance and return clarity:** Flag missing return messages when a caller uses a value in a later call without ever receiving it. Conversely, note excessive empty return arrows on `void` calls if they clutter a high-level diagram.
- **Missing alternative or error paths:** Check whether the requirements specify edge cases (invalid input, failed payment, timeout, out of stock) that are omitted because only the happy path was modeled.
- **Over-fragmented internal logic:** Flag deeply nested `alt` or `loop` frames used for trivial internal calculations that belong inside a single method body rather than inter-object messaging.

### 4. Produce a Structured Audit Report

Present findings in a clear, actionable structure:

1. **Detected Context:** State the identified abstraction level (SSD vs. design-level Sequence diagram), any reference artifacts used, and explicit assumptions.
2. **Critical Semantic and Causality Errors:** List issues that break execution order, object lifecycles, control flow, or Class Diagram contracts. For each, name the exact lifeline, message, or fragment, explain why it fails, and provide the concrete fix.
3. **Syntactic and Notation Issues:** List wrong arrowheads, missing or misaligned activation bars, invalid lifeline headers, or broken combined fragments with exact corrections.
4. **Minor Improvements and Ambiguities:** Note optional clarity improvements (such as trimming redundant void returns or simplifying internal logic) and requirements needing clarification.
5. **Grading Summary (if requested):** When asked to grade, map each issue to clear deduction categories (Causality and Semantics, Message and Arrowhead Syntax, Lifelines and Activations, Combined Fragments and Completeness) and explain how to earn full marks.

## Gotchas

- **Distinguish SSDs from design-level diagrams:** Do not penalize a System Sequence Diagram for using a single `:System` lifeline or omitting internal method signatures. Apply strict object-level checks only to design-level Sequence diagrams.
- **Respect implicit returns when appropriate:** In UML 2.x, return arrows are technically optional when no value is passed back and the end of the activation bar makes the return obvious. Only flag missing replies as errors when a returned value is needed downstream or the assignment explicitly requires explicit returns.
- **Check tool limitations in text diagrams:** In Mermaid or PlantUML text diagrams, some notation quirks (such as exact arrow-to-headbox creation alignment) depend on the syntax used (`create participant` in PlantUML or `create` in Mermaid). Verify whether the user used the tool's supported creation syntax before deducting points.