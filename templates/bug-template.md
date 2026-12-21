## 1. High-Level Description

One or two plain sentences: what is broken, for whom, and where in the app.

> *"A second click on the login button does nothing after a failed login."*

## 2. Steps to Reproduce

The exact steps, input and starting state that make the bug happen, numbered. A test writer turns these into a failing test, and the UA tester repeats them once the bug is fixed.

1. *Open the sign-in dialog.*
2. *Log in with a wrong password.*
3. *Click "Log in" again.*

## 3. Expected Behaviour

What should happen instead, written as clear rules the fix must meet. Each sentence must be checkable on its own: the UA tester quotes these sentences word for word when it checks the fix.

> *"After a failed login, the login button can be clicked again, and each click sends a new login request."*

## 4. Actual Behaviour

What happens now: the wrong result, error messages, log lines or stack traces the bug produces.

## 5. Cause

Where the bug is and why it happens: the files, functions and lines involved, and the reason the code behaves wrongly. Point to the code; do not write the fix.

## 6. Scope of the Fix

What the fix must change, and what it must leave alone: the behaviour around the bug that must keep working as it does today.

## 7. Edge Cases

Related situations the fix must also handle, or must not break: other inputs, states and paths that run through the same code.
