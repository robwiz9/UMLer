---
name: uml-state-diagram-checker
description: Check, validate, review, and grade UML State Machine diagrams (State diagrams) for UML 2.x syntactic correctness and behavioral semantic quality. Use when the user uploads a UML State diagram image, shares a PlantUML/Mermaid/text state machine, or asks to review, critique, debug, or grade an object lifecycle or state transition model.
---
# UML State Diagram Checker

Systematically audit UML State Machine diagrams for UML 2.x notation compliance, deterministic transitions, reachability, and lifecycle fidelity for a single modeled class or object.

## When to Use

- The user shares a UML State Machine diagram (image, PDF, PlantUML, Mermaid, or text description) and asks for a review, critique, or validation.
- The user asks to grade a student UML State diagram or identify where points could be deducted.
- The user wants to catch syntactic errors (such as broken `trigger [guard] / effect` syntax, triggers on initial transitions, or missing inner initial pseudostates) and semantic errors (such as flowcharting, deadlock states, overlapping guards, or self-transition vs. internal transition confusion).

## Steps

### 1. Establish Context and Modeled Subject

Before flagging errors, determine the modeling context from the diagram and prompt:

- **Modeled subject:** Identify the single class or object whose lifecycle is being modeled. If the diagram mixes multiple objects, note this immediately as a core semantic error.
- **Lifecycle type:** Determine whether the modeled object terminates (such as an `Order` or `SupportTicket`) or runs perpetually (such as a `TrafficLight` or `Thermostat`), as perpetual objects legitimately omit a Final pseudostate.
- **Reference artifacts:** Check whether a problem statement, UML Class Diagram, or Sequence Diagram was provided. If none is supplied, evaluate against standard UML 2.x and domain conventions and state any assumptions explicitly.

### 2. Run Syntactic and UML 2.x Notation Checks

Inspect the diagram mechanics against UML 2.x rules:

- **State box notation:** Verify states are drawn as rounded rectangles, with a horizontal compartment divider when internal behaviors (`entry /`, `do /`, `exit /`, or internal transitions) are listed. Flag sharp-cornered rectangles that resemble class or object boxes.
- **Initial and Final pseudostates:** Confirm each region has at most one solid filled-circle Initial pseudostate with no incoming transitions, and that any bull's-eye Final pseudostate has no outgoing transitions.
- **Transition label syntax:** Verify labels follow `trigger [guard] / effect` order strictly, with square brackets around guards and a forward slash (`/`) before effects.
- **Initial transition rules:** Confirm the transition leaving an Initial pseudostate has no event trigger (it fires automatically on creation; an `/ effect` is allowed, a trigger is not).
- **Time and change event syntax:** Check that time-based and condition-based triggers use UML syntax (`after(15 min)`, `at(midnight)`, `when(batteryEmpty)`) rather than conversational prose.
- **Composite states, history, and orthogonal regions:** Verify composite states include an inner Initial pseudostate unless incoming transitions target a specific substate directly. Confirm history pseudostates use `H` (shallow) or `H*` (deep) properly, and that fork/join bars pair with dashed orthogonal regions inside a composite state.
- **No Activity diagram bleed:** Flag swimlanes, object flow pins, or action nodes mixed into a State Machine diagram.

### 3. Run Semantic, Reachability, and Behavioral Checks

Evaluate whether the state machine accurately and deterministically models the object's lifecycle:

- **Action-named states (flowcharting):** Flag states named with active verbs (`Validate Payment`, `Send Email`, `Check Stock`) instead of stable conditions or situations (`Pending`, `Validating`, `Paid`, `Shipped`).
- **Multiple objects in one diagram:** Flag diagrams combining the lifecycles of separate classes (such as `Customer`, `Order`, and `Warehouse`) into a single state machine.
- **Unlabeled transitions between wait states:** Flag bare arrows between passive states that have no triggering event. Triggerless (completion) transitions are only valid when leaving a state whose `do /` activity or nested composite submachine finishes automatically.
- **Non-deterministic and incomplete guards:** Flag outgoing transitions for the same event whose guards overlap (such as `[score >= 50]` and `[score <= 50]`), and flag guarded transitions missing an `[else]` or complementary branch when the domain requires handling the false case.
- **Deadlock (sink) and unreachable (orphan) states:** Trace reachability from the Initial pseudostate. Flag any non-final state with incoming transitions but zero outgoing transitions (deadlock), and flag any state with no valid path from the Initial pseudostate (orphan).
- **Internal behavior (`entry /`, `do /`, `exit /`) misuse:** Flag long-running, interruptible activities placed inside `entry /` (which must be instantaneous and non-interruptible), or one-time setup actions placed inside `do /`.
- **Self-transition vs. internal transition confusion:** Flag external self-loop arrows when the state has `entry /` or `exit /` actions that should not re-execute on that event; recommend an internal transition inside the state compartment instead.
- **Composite state and history semantics:** Check that outgoing transitions from a composite state border intentionally interrupt all enclosed substates, and flag shallow history (`H`) when restoring nested substate memory requires deep history (`H*`).
- **Consistency and error-path completeness:** If a Class or Sequence Diagram is provided, verify that triggers, guards, and effects match actual operations, events, and attributes of the modeled class. Check for missing cancellation, rejection, error, or timeout (`after(...)`) paths required by the specification.

### 4. Produce a Structured Audit Report

Present findings in a clear, actionable structure:

1. **Detected Context:** State the modeled class/object, whether the lifecycle is terminating or perpetual, any reference artifacts used, and explicit assumptions.
2. **Critical Semantic and Lifecycle Errors:** List issues that break determinism, reachability, or state-machine semantics (flowcharting, deadlocks, overlapping guards, wrong self-transitions, multi-object mixing). For each, name the exact state or transition, explain why it fails, and provide the concrete fix.
3. **Syntactic and Notation Issues:** List broken `trigger [guard] / effect` syntax, triggers on initial transitions, invalid pseudostates, missing inner initial pseudostates, or prose event labels with exact corrections.
4. **Minor Improvements and Ambiguities:** Note optional refinements (such as factoring shared transitions into a composite superstate or clarifying guard edge cases) and requirements needing clarification.
5. **Grading Summary (if requested):** When asked to grade, map each issue to clear deduction categories (State Semantics and Single-Object Scope, Transition Syntax and Determinism, Reachability and Lifecycle Completeness, Composite/Internal Behavior Notation) and explain how to earn full marks.

## Gotchas

- **Allow valid completion transitions:** Do not flag an unlabeled outgoing arrow as an error if the source state contains a `do /` activity or is a composite state with an inner Final pseudostate, since completion transitions fire automatically when internal execution finishes.
- **Do not force a Final pseudostate on perpetual systems:** Reactive or continuous systems (such as a traffic light, elevator controller, or network listener) intentionally loop forever without a Final pseudostate.
- **Respect text-diagram tool syntax:** Mermaid (`stateDiagram-v2`) and PlantUML use tool-specific conventions (such as `[*]` for initial and final pseudostates). Verify whether the user followed the tool's valid state-machine syntax before deducting notation points.