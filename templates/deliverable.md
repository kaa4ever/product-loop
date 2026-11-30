## 1. High-Level Description

A plain-language description of the intended solution. Not implementation details, but a clear directional statement. What does the you envision the user doing?

> *"The user can click an 'Export' button on the report page and receive a PDF version of the current view."*


## 2. Design Reference

Mock-ups, designs and screenshots of the look and feel of the solution.

## 3. In-depth Description

The details behind the high-level description. Describe how the solution should work: the screens and elements involved, the rules and logic it follows, the data it shows or changes, and who can use it. Write down anything a developer would otherwise have to guess.

> *"The 'Export' button sits in the report toolbar, next to 'Share'. The PDF has the same filters, date range and charts as the current view, with the report name and export date in the header. Only users with the 'Viewer' role or higher see the button."*

## 4. User Flow / Happy Path

The success scenarios we'll verify the feature against once it's built. For each main path, describe what the user does step by step **and the result you'd check to confirm it worked**. Think of these as the acceptance criteria: if you followed these steps, you'd be able to say "yes, this is done" or "no, it isn't."

Cover each distinct success path the feature supports — not just the single most obvious one. Each path should end in an observable outcome, not just "it works."

> *User opens a report → clicks "Export as PDF" → **expected: a PDF of the current view downloads (or opens in a new tab) within a few seconds, matching what's on screen.***
>
> *User with no report selected clicks "Export" → **expected: the button is disabled / the user is prompted to select a report first.***

## 5. Edge Cases

What happens when things go wrong or aren't straightforward?

Empty states, error states, loading states, permissions — anything the developer will hit and need an answer for.

> *"What if the report has no data? What if the PDF generation fails? What if the user doesn't have export permissions?"*


## 6. What is being replaced (if anything)

Is this replacing an existing flow, a workaround, or something new entirely?

> *"Currently users request exports via support. This replaces that manual process entirely."*

## 7. Out of Scope

A short lists that define the boundary of this deliverable explicitly - what it explicitly does *not* cover (now or ever)
