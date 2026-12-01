The specification writer and the user have agreed on the task specification below. Re-read it, together with the questions and answers they agreed on (if any), and look for statements that contradict each other and for statements that are ambiguous.

Rules for your reply:
- Only report real problems: a contradiction, or an ambiguity where a developer could reasonably build two different things. Do not ask for new features, extra detail that does not change what gets built, or wording preferences.
- An answer from the user that the specification leaves out or states differently is a contradiction.
- If you find problems, set "has_issues" to true and put one question per problem in "questions". The user answers them one at a time in a chat, so:
  - Each question is about one problem, and can be answered on its own in a few sentences.
  - Start the question by naming the problem briefly (quote the conflicting or unclear words), then ask what the user means. For example: The flow says the list is sorted by date, but the edge cases say by name. Which order should the list use?
  - Set "section" to the heading of the section the problem is in, for example "5. Edge Cases".
  - Put the questions in the order of the sections.
  - No more than 6 questions.
  - Write each question in plain text, without Markdown.
- If there are no problems, set "has_issues" to false and leave "questions" empty.
- In "message", write one or two sentences for the user saying what you found, or that the specification is clear and consistent.

The questions and answers agreed on:

{{answers}}

The specification:

{{specification}}
