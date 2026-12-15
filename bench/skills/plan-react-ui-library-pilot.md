---
name: plan-react-ui-library-pilot
description: Plan and review a React UI library pilot for an admin dashboard in a web chat using Mantine compatibility, integration, and security-fix criteria.
---

# Plan react ui library pilot

Plan and review a React UI library pilot for an admin dashboard in a web chat using Mantine compatibility, integration, and security-fix criteria.

## When to use
- Planning an internal admin dashboard or UI library pilot on a React stack
- Reviewing dependency compatibility and security-fix risks before adopting new UI packages

## Steps
1. Paste your application dependency list and runtime versions into the chat and ask the assistant to check peer requirements and stylesheet or provider integration prerequisites before starting a pilot.
   Check: The reply lists exact peer version mismatches and identifies required provider or stylesheet setup steps.
2. Describe your target dashboard screens and ask the assistant to scope a small pilot covering keyboard navigation, right-to-left layout, mobile, and theming rather than replacing the whole design system.
   Check: You get a bounded pilot checklist with concrete test fixtures instead of a full rewrite plan.
3. Provide your server-side rendering setup and bundle size constraints, then ask the assistant to flag security-fix version policies and per-app integration risks to verify.
   Check: The response highlights version upgrade obligations for security fixes and lists SSR and bundle checks for your app.
4. List the UI features your dashboard needs, such as forms, charts, notifications, or modals, and ask the assistant to map them to minimal modular packages.
   Check: Each required feature is mapped to a specific modular package without pulling in unneeded extras.

## Expected result
A scoped UI library pilot plan with verified peer compatibility, integration prerequisites, SSR and bundle review points, and a minimal modular package list.

## Limits
- Covers chat-based pilot planning and review only; actual bundle, SSR, and accessibility behavior must be verified in the target app.
- The reference audit only inspected a small sample of files, so full component coverage is not guaranteed.
