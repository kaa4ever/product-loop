## 1\. High-Level Description

We need to add the next phase to the task process which is Implementation. This will look at the task specification and go and implement the task.

## 2\. Design Reference

It should follow the same look and feel as the previous processes in the main content area. Just like the test phase list the test suites its running, this container will first list "Writing source code". Then when running the test (see below) it will add an item saying "Running tests" and then if it needs to go back to implement, it will add a new item saying "Fixing failing tests" and then back to "Running tests" until the feature is done.

Each item in the list shows only one status line, with no further details. All the details go into the agent chat window, and only as high-level details.

## 3\. In-depth Description

First it need to read and understand the task specification. It shouldn't ask the user any questions, as the task creator agent should already have gathered all the necessary information.

When the task is read and understood, it should move directly to implementing the necessary code.

When the code needed for the task has been implemented, it should run the testing agent as a sub-agent to confirm that the test passes. If this fails, it must go back to implementation and try to fix it. When ready, rerun the tests and so on.

Both the existing tests and the new tests added for the task must pass.

The implementation agent is not allowed to change any test file. This is a very strict limitation: it may only change source code.

When all tests pass, the step is marked as done. Nothing more is done.

## 4\. User Flow / Happy Path

The user opens up a task, click "play" in the title, the agent starts by running the existing tests (already working), then adding a failing test (already working) and then implementing the source code.

## 5\. Edge Cases

If it can't succeed in doing the implementation, it will fail the step and wait for user input. It will have same look and feel as if the test suite in the first testing step fails.

- The agent tries up to 10 rounds of "Fixing failing tests" and "Running tests" before it gives up and fails the step.
- When the step has failed, the user cannot do anything in this feature. What the user can do will be figured out in a future feature request.
- If the user stops the implementation while it runs, the code the agent has already written is rolled back.

## 6\. What is being replaced (if anything)

New functionality.

## 7\. Out of Scope

Changing anything before the implementation step, and anything after.

- What the user can do when the implementation step has failed (a future feature request).
