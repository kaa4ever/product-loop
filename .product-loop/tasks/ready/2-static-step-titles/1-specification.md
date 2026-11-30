## 1\. High-Level Description

For all steps in the task process

![](images/17b62e42-9522-4b05-a301-663c64f25a7d.png)

The title of the step should stay the same.

## 2\. Design Reference

No new designs, use what we have.

## 3\. In-depth Description

When a step is active, the title will always stay the same, except the "dot" animation (going from one dot to three dots).

Currently some of the steps update the step title to show the progress. Instead of doing this, these updates should be added as list items (currently where the test suites being run or failing tests being implemented sits). For the steps that already have list items below the title, these list items will be moved into sub-list items under the new list item.

-   The new progress list items have a status icon like the current list items: a running spinner while in progress, a check when done, and a cross when failed.
-   The result of a step (for example "Test completed", "Test failed" or "Implementation failed") is added as the last list item, and the step icon is updated to match the result.
-   In "Write failing tests", the tests are shown as sub-items under both "Writing failing tests" and "Checking that the new tests fail".
-   In "Implement", the list stays as it is: one list item per round ("Writing source code", "Running tests", "Fixing failing tests").

Expanding and collapsing:

-   The active step is always expanded, so its progress items can be seen without clicking.
-   When the step completes successfully, it collapses.
-   Inactive steps are only expanded if the user expands them.

## 4\. User Flow / Happy Path

No changes, only visuals.

## 5\. Edge Cases

-   When a step is run again (for example after "Run test" failed), the earlier progress items are cleared.

## 6\. What is being replaced (if anything)

The current implementation of the title and description of the steps.

## 7\. Out of Scope

Changing any actual implementation of the steps (what they are doing when running).
