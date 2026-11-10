# Mahamm setup progress · 10 November 2026

Verified handoff for the authorized design, infrastructure preparation and initial implementation. This is a checkpoint, not a claim that the application, deployment, or full design deliverables are complete. Confirmed product choices are recorded in `08-decisions-log.md`; remaining behavior questions stay open in `readiness-review.md`.

## Implementation checkpoint

The active project folder is now **`C:\Project\Mahamm`**. On 10 November the user requested copying the original Desktop checkout into the open workspace and continuing here. Git history and all 135 tracked/untracked project paths were copied and SHA-256 checked; the original folder remains intact as a point-in-time copy. Dependencies and generated output are rebuilt in this workspace. Local PostgreSQL continues using the same named Docker volume and loopback port 5433.

P0-01 through P0-03 are merged with green scaffold/database/calendar CI. The [development guide](development.md) also covers the P0-04 authentication and permission foundation, verified by local fixture sign-in and isolated privacy tests. The application route remains a branded scaffold; no task lifecycle API, production service or real staff data has been introduced. See the task-specific validation notes for the current checks.

## GitHub

| Item | Verified state |
|---|---|
| Repository | [alhawajm/mahamm](https://github.com/alhawajm/mahamm) |
| Repository ID | `1451272153` |
| Visibility | Private |
| Access | Admin and push access verified through the connected GitHub account |
| Local checkout | Git initialized on `main` in the specified project folder; `origin` points to `https://github.com/alhawajm/mahamm.git` |
| Source publication | Initial preparation package published on [`main`](https://github.com/alhawajm/mahamm/tree/main): specifications, brand/design assets, focused interactive preview, and validation notes. This baseline does not claim completion of P0-01 or the production application. |

`.gitignore` excludes dependencies, generated build/test output, local environment secrets, logs, and `design/.local/`; `.env.example` remains trackable.

## Railway

| Item | Verified state |
|---|---|
| Project | [Mahamm Railway project](https://railway.com/project/b5f55c1b-70d3-42b0-87f8-e1da4fda8c36) |
| Project ID | `b5f55c1b-70d3-42b0-87f8-e1da4fda8c36` |
| Workspace | Markos AI's Projects |
| Environment | `production` |
| Environment ID | `c191d502-7bd2-4fa6-ae1d-a4b0f23992de` |
| Services and deployment | Empty project; no web service, database, cron, bucket, or application deployment created |
| Mahamm resources | $0 at this checkpoint; no services deployed |

An empty Railway project does not establish a production URL, Microsoft sign-in, working backups, or a completed Phase 0 deployment gate.

## Microsoft Entra and Outlook

No Mahamm Entra application registration has been created yet. On 10 November the P0-04 application code/local tests are ready; a fresh check found no usable saved Microsoft session. Secure manual profile setup has been requested so the authorized company admin can sign in. Registration and live company-login verification remain pending that step. No credentials or temporary setup links are stored in this document.

The user asked why Microsoft setup is needed: Entra will let staff sign in using their company Microsoft accounts. A separate, mailbox-restricted mailer registration will later support Outlook notifications through Microsoft Graph. These are separate implementation steps; neither is configured at this checkpoint.

## Figma

| Item | Verified state |
|---|---|
| Design file | [Mahamm design preparation](https://www.figma.com/design/OgDLLHBcSXIKa8SjV7NhuP) |
| Selected team | Mohammed Alhawaj's team |
| Theme organization | Separate Light and Dark variable collections, accommodating the verified Starter limit of one mode per collection |
| Local variables | 184 total: 54 primitives, 92 semantic variables, and 38 metrics |
| Text styles | 20 |
| Core components | 20 component sets with 188 variants, covering five families across two locales and two themes |
| Additional reusable assets | 24 official Lucide icon components, two brand components, four neutral avatar components, and 16 daily-flow compositions |
| Visual review | Foundation and component screenshots reviewed |
| Screen creation | Full-screen composition call rejected because the Starter MCP tool allowance was reached; sixteen full screens were not created in Figma |

The design uses the confirmed Mahamm · مهام name, Tajawal Arabic, Montserrat English/digits, and Raedat's visual identity. The direction prioritizes clear everyday actions and a simple, uncluttered experience for staff with little technical experience.

**Design-track D-01 and D-02 have started and are not complete.** The current core components do not constitute the entire required library, every component/state, or all specified screens. The later asset/composition additions were structurally created but their final Figma screenshot check was prevented by the tool cap.

The [local interactive preview](../design/preview/README.md) continues the My Day/Capture screen review across English/Arabic, light/dark, phone/desktop. It uses the same tokens and brand assets, self-hosted fonts, temporary fixture data, and native dialog interactions. It is a design artifact, not the production application. Other navigation destinations remain disabled for this focused review; the complete parser, persistence, authentication, notifications, and jobs remain build-plan work.

[Final preview validation](design-review-validation.md): 224 checks across eight locale/theme/viewport combinations passed, including 16 axe scans with zero violations, capture/Undo, keyboard focus, native modal behavior, and daily planning. No horizontal overflow or console/network errors were found. This is scoped preview evidence, not production application CI.

Official Lucide SVG sources used for local design preparation are recorded under ignored `design/.local/icons/source.json`, with the package version, integrity metadata, selected-file hashes, and license alongside the SVGs. No application dependency was added for this preparation.

## Remaining handoff

- Complete the required design foundations, component states, and screen concepts; review both locales, both themes, phone and desktop layouts, and interaction targets.
- Keep unresolved product behavior separate from the design preparation, especially executive assignment and member visibility of workload numbers.
- Continue the build plan from the verified scaffold and database foundation; full design dependencies and product behavior questions remain for their affected tasks.
- Configure Entra when implementing company login, and the separate Graph mailer when implementing Outlook delivery.
- Provision Railway services and prove backups/restoration in the deployment task, rather than treating the empty project as deployed infrastructure.

Temporary sign-in links, browser profile identifiers, credentials, private keys, and client secrets are intentionally absent from this handoff.
