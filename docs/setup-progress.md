# Mahamm setup progress · 11 November 2026

Verified handoff for the authorized design, infrastructure preparation and initial implementation. This is a checkpoint, not a claim that the application, deployment, or full design deliverables are complete. Confirmed product choices are recorded in `08-decisions-log.md`; remaining behavior questions stay open in `readiness-review.md`.

## Implementation checkpoint

The active project folder is now **`C:\Project\Mahamm`**. On 10 November the user requested copying the original Desktop checkout into the open workspace and continuing here. Git history and all 135 tracked/untracked project paths were copied and SHA-256 checked; the original folder remains intact as a point-in-time copy. Dependencies and generated output are rebuilt in this workspace. Local PostgreSQL continues using the same named Docker volume and loopback port 5433.

P0-01 through P0-05 are implemented. The [development guide](development.md) covers the scaffold, database, calendar, authentication/permissions and presentation preferences. Real company Microsoft sign-in and the approved ADMIN bootstrap are verified locally. The branded scaffold now includes reusable language/appearance controls with profile persistence, device-only anonymous choices, immediate RTL/theme changes, local fonts and brand icons. [P0-05 validation](p0-05-validation.md) records 640 unit/database tests, 53 browser/auth checks, eight visual combinations and zero Lighthouse layout shift. Task lifecycle screens and production services remain their build-plan work.

P0-06 adds the token-based 16-family UI kit and development-only My Day/gallery views; see [validation](p0-06-validation.md). Synthetic tasks and temporary preview choices never call a task API or update a profile. Figma remains capped and unfinished; D-43 explicitly records the local review path. The next implementation boundary is P0-07, the responsive application shell and entry screens.

P0-07 adds the authenticated shell, custom company sign-in, Welcome and route foundations; see [validation](p0-07-validation.md). Native preferences live in the sign-in language choice, Welcome steps and account menu. New accounts take device defaults once; existing profiles are preserved. A self-only idempotent completion marker prevents repeat setup. The next implementation boundary is P0-08: deployment, job heartbeat and proven backup restoration.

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

Real Raedat Microsoft sign-in was verified locally on 10 November. The user applied the prepared manifest correction, completed a fresh Microsoft login and confirmed their user appears at `/api/auth/session`. A read-only database check independently confirms the approved Microsoft object ID now resolves to an active **ADMIN** identity. The existing tenant/member checks remain enforced.

| Item | Recorded state |
|---|---|
| Microsoft tenant domain | `raedat.online`; the brand website remains `raedat.bh` |
| Directory (tenant) ID | `83699bad-90b4-492d-ae12-5b104a808c98` |
| Application (client) ID | `f8a5a9bc-c5da-49db-a9d6-42dc385b0052` |
| Application object ID | `c1cd67bf-92d5-4739-bc6a-f76a8951adaa` |
| Local configuration | Real credentials stored privately in ignored `.env`; fixture sign-in is off |
| Development secret | Verified expiry **9 May 2027**; the value is not recorded here |
| Verified saved settings | `AzureADMyOrg` and exact Web callback `http://localhost:3000/api/auth/callback/microsoft-entra-id`; one existing credential |
| Applied correction | The user saved the corrected manifest with ID-token `acct` and delegated `openid`, `profile`, `email`, `User.Read`; all unrelated fields were preserved |
| Real Microsoft sign-in | **Verified locally**: a fresh company login establishes a user session |
| Initial administrator | Approved immutable Microsoft object ID resolves to active `ADMIN`; email and object ID bootstrap checks both passed |

The actual downloaded manifest confirmed the app identifiers, single-tenant audience, callback and credential metadata, but had null optional claims and only `User.Read` declared. This explained the earlier Access Denied response. A corrected private file was independently reviewed and deep-compared with the original: only ID-token `acct` and the three OIDC scope declarations changed. The user confirmed saving the correction and signing in successfully. Acceptance by the unchanged identity resolver verifies the fresh token passed the tenant/issuer/object-ID and member (`acct=0`) checks.

The outgoing sign-in request was checked for the expected tenant/client, callback, four scopes and S256 PKCE, with only the Microsoft provider enabled. Live session evidence comes from the user's local browser and the persisted identity; automated fixture tests remain separate evidence. Production sign-in and real guest-account testing are not claimed here.

Temporary diagnostics used during the repair recorded validation booleans only and were removed. No missing-claim bypass or guest access was introduced. Private manifest copies and credentials remain ignored; no application source or access-policy change was needed to resolve this configuration defect.

Entra lets staff sign in using their company Microsoft accounts. The separate, mailbox-restricted mailer registration for Outlook notifications remains unconfigured P1-11 work. Production redirects and real-account deployment verification remain P0-08. No credentials, authentication codes or temporary setup links are stored in this document.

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
- Keep unresolved product behavior separate from the design preparation, including member visibility of workload numbers. Executive assignment is recorded in D-40.
- Continue the build plan from the verified scaffold and database foundation; full design dependencies and product behavior questions remain for their affected tasks.
- Keep the verified local Entra setup; configure production redirects/sign-in in P0-08 and the separate Graph mailer when implementing Outlook delivery.
- Provision Railway services and prove backups/restoration in the deployment task, rather than treating the empty project as deployed infrastructure.

Temporary sign-in links, browser profile identifiers, credentials, private keys, and client secrets are intentionally absent from this handoff.
