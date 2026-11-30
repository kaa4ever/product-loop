## 1\. High-Level Description

We a task is submitted to Claude, and Claude accept the task specification (either directly or after a few back and forth) (Ready: saved to .product-loop/tasks/ready/1-test-task/1-specification.md) it should replace the Submit button below the editor with a "Save and close" button. This will make sure the latest changes are saved (also changes the user just did) and then close the editor.

After the editor closes, the user sees an empty content window, just like when opening the app for the first time.

Clicking save and close will also remove the input and send components from the agent chat - these should only be visible when an agent is running in editor mode. The chat history with Claude stays visible.

## 2\. Design Reference

No real changes to the visuals - reuse what we have.

## 3\. In-depth Description

High level description should be sufficient here.

## 4\. User Flow / Happy Path

The user fills out the task description, clicks submit. Claude considers the task and if every is good, the submit button is changed to Save and Close. When clicked, it will save unsaved changes and close the editor

The user fills out the task description, clicks submit. Claude considers the task and have a few questions. User submits the questions and send them to Claude. Claude updates the description, user reads through this and when happy clicks submits. Claude considers the task again and if every is good, the submit button is changed to Save and Close. When clicked, it will save unsaved changes and close the editor

## 5\. Edge Cases

-   The user edits the specification after Claude has accepted it: the button goes back to Submit, so Claude can review the changes.
-   The user reopens a task that is already Ready: the button shows Save and close, and the chat and its input are visible. If the user makes changes, the button changes to Submit.
-   The user leaves the editor without clicking Save and close, for example by navigating away or closing the app: unsaved changes are handled the same way they are today.

## 6\. What is being replaced (if anything)

The behavior of the bottom button in the editor.

## 7\. Out of Scope

-   Changing how unsaved changes are handled when the user leaves the editor without clicking Save and close. This will be changed later.
