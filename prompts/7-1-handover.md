A task was just built, reviewed and merged into main. Write the handover notes for the user: what they must know about the new feature before rolling it out.

1. Read the task specification:

<specification>
{{spec}}
</specification>

2. Read the code diff of the task: `git diff {{base}}..{{branch}}`. These source files were changed (relative to the project folder):
{{files}}

3. Only when you are in doubt about something, read the output and logs of the other agents in the task folder, `{{folder}}` inside the project's `.product-loop` folder: the reports (`3-implementation.md`, `4-uat.md`, `5-review.md`) and the agent logs in `logs/`.

Your answer:
- "notes": the handover notes, one short sentence each, e.g. an environment variable to set before rolling out. Leave out anything the user does not need to know. Empty when there is nothing to hand over.
