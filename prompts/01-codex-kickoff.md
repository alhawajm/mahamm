# Codex · Kickoff prompt (use once, at the very start)

**Before using it:** create an empty GitHub repository, copy this whole package into it (`AGENTS.md`, `docs/`, `design/`, `prompts/`, `tools/`), commit, and connect the repository to Codex.

Paste this as the first task:

```
You are joining the Mahamm project. Before writing any code:

1. Read AGENTS.md completely, then every file in docs/ in order (01 → 08), plus design/tokens.css and the two scripts in tools/.
2. Reply with:
   a) A 10-line summary of the product, its core loop, and its non-goals, in your own words.
   b) Any contradictions or ambiguities you found between documents (quote file + section). Do not resolve them yourself.
   c) Any library in docs/06-architecture.md §1 you believe is a poor fit, with a reason and an alternative (do not switch; just flag).
   d) Your plan for task P0-01 from docs/07-build-plan.md: the files you will create, the commands you will run, and how you will prove each acceptance criterion.

Do not write code in this first reply. Wait for approval.
```

After you (Mohamed) answer the flagged questions and approve the plan, continue with the task template in `02-codex-task-template.md`, one task ID at a time.
