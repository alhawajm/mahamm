# Codex · Review, bug-fix and design-check prompts

## Self-review before you merge (paste on the PR thread)
```
Review your own PR for <ID> as a strict senior reviewer. Check, and report each as PASS/FAIL with evidence:
1. Every acceptance criterion in docs/07 for <ID> is met.
2. Business rules match docs/05 exactly (quote the section for anything rule-related).
3. Permissions: can a member see, count, search or be notified about someone else's private task through anything you changed?
4. Time: any new Date() inside business logic? Any UTC/business-time confusion? Any weekend/holiday case missed?
5. RTL: physical classes, unmirrored directional icons, mirrored things that must not mirror, missing dir="auto" on user content.
6. Design: more than one primary (purple-filled) action on a screen? brand orange used outside the places in docs/04 §2.2? raw colors? missing empty/loading/error states? touch targets < 44px?
7. i18n: hardcoded strings, string concatenation, missing Arabic plural forms.
8. Tests: what important case is NOT tested?
Fix every FAIL, then re-run all gates and update the PR.
```

## Bug report → fix
```
Bug: <what happened>
Expected: <what should happen, with the doc section if known>
Steps: <1, 2, 3> · Language: <ar/en> · Theme: <light/dark> · Device: <phone/desktop>

Do:
- Write a failing test that reproduces the bug first (unit, integration or e2e, whichever is closest).
- Fix the root cause, not the symptom. Explain the cause in two sentences.
- Run all gates. PR title: "fix: <short description>".
```

## Design check against Figma
```
Compare the implemented screen <route> against Figma frame <link> in: en/light, en/dark, ar/light, ar/dark, phone (390) and desktop (1440).
List every difference in spacing, type size/weight, color token, icon, alignment, and mirrored direction. Fix differences where Figma is right; where the docs disagree with Figma, list them for Mohamed and change nothing.
```

## Arabic copy pass (before each phase ships)
```
Export all keys added or changed in messages/ar.json during this phase into a table: key · English · current Arabic. Flag any Arabic string that is a literal translation, too formal, uses the wrong plural form, or would truncate in its UI location. Do not change the JSON; the native-speaker reviewer will edit it.
```
