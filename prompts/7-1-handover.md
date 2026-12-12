A task was just built and reviewed, and a pull request into main was opened for it. Write the handover notes for the user: the things they must do to release the new feature.

1. Read the task specification:

<specification>
{{spec}}
</specification>

2. Read the code diff of the task: `git diff {{base}}..{{branch}}`. These source files were changed (relative to the project folder):
{{files}}

3. Only when you are in doubt about something, read the output and logs of the other agents in the task folder, `{{folder}}` inside the project's `.product-loop` folder: the reports (`3-implementation.md`, `4-uat.md`, `5-review.md`) and the agent logs in `logs/`.

Your answer:
- "notes": the handover notes, one short instruction each, e.g. "Set the GREETING_LOCALE environment variable before deploying." Only steps the user must take; no summary of the change and no warnings that need no action. The app adds the link to the pull request itself: do not add a note to review or merge it. Empty when there is nothing to do.
