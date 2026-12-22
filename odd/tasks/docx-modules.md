# DOCX modules
Worktree: `feat/english-activities`; baseline `97c5ecf`.
Canvas reference: `design/english-activities/`; code stays isolated from the primary worktree.

## Specs
- S1: “las actividades se generan apartir del docx con IA verda?? y que son parametrizables.”
- S2: “el maestro carga el archivo y de ahi se van generando la cantidad de actividades esto sera parametrizable es decir la cantidad de un tipo de actividad que tengamos y querramos genenrar”
- S3: “por ejemplo cargo el archivo del 5 , de ahi dice lecciones 5.1 .... detectadas y de ahi por cada subleccion elijo la cantidad de actividades que quiero que se construyan por subleccion”
- S4: “esto seria un tipo aparte de los que tenemos de que conversacion o leccion este seria modulo”
- S5: “ese my progress deberia ser por subleccion de esto por ejemplo de la 5 salen las 5.1 y sobre ese tiene el my progress serian como que dos unop or leccion 5 y otro popr sublecciones de la leccion con las actividades correspondiente”
- S6: “bro toda la interfaz debe estar en ingles”
- S7: “en todas las actividades , pon la imagen como lo principal, grande”

## Tasks
- T1 | S2–S3 | Worker: safe DOCX section parser and fixtures | commit: `98a4e3f`
- T2 | S1–S3, S7 | Worker: structured AI activity and illustration generators | commits: `dc4efcc`, `2ee7af6`
- T3 | S1–S5, S7 | Guarded routes, owned drafts/images, publication and durable attempts | commit: `f7c324e`
- T4 | S1–S4, S6 | Teacher Module Builder and entry point | commits: `7a6a901`, `e96ad7a`
- T5 | S4–S7 | Learner activities, unit progress and section progress | commits: `d838d77`, `e96ad7a`
- T6 | S1–S7 | Integrated verification, configuration guide and independent review | evidence commits: `f7c324e`, `e96ad7a`

## Log
- L1: “si dale asi implementemoslo, so te dije que las actividades se generan apartir del docx con IA verda?? y que son parametrizables.”
- L2: Read-only code exploration found previous practice and AI injection patterns, but no DOCX importer, module schema, or compatible attempts model. Fast-forwarded the isolated worktree to the local remote-tracking head `97c5ecf`, including the current teacher creation wizard; primary checkout unchanged.
- L3: The real `UNIT 5.docx` has eight unique sections from `5.1` through `5.8`; each numbered heading appears first in an overview and again in the detailed content. Keep section IDs distinct even when names match. The DOCX remains local for verification; never send the real attachment to an AI provider during testing. Tests use in-memory/synthetic sources and an injected model double.
- L4: Preserve existing Conversation and Lesson endpoints/workflows. Use the approved seven activity types. No final-grade formula, external publishing, deployment, or Cambridge activity attempts are part of this work. Verification must distinguish simulated-provider tests from a real provider call.
- L5: Isolated web baseline build passed. DOCX parsing dependencies installed with scripts disabled and exact pins (`yauzl@3.4.0`, `saxes@6.0.0`, `@types/yauzl@3.4.0`); official README API checked because Context7 was unavailable. No configured database or provider accessed.
- L6: Technical boundary: inspect returns title/section metadata only; generate reparses the selected DOCX and sends only bounded selected section text to the configured model after explicit teacher action. Store generated draft, not DOCX/source text. Keep draft owner-only and make learner access require explicit in-app publication. No automatic publication.
- L7: Independent probes caught lower-case styled headings merging sections and explicit reveal answers reaching learner prompts. Both probes passed after corrections; the learner projection also substitutes a fixed reveal prompt. Local `UNIT 5.docx` still detects precisely `5.1`–`5.8`; it was never sent to a provider.
- L8: Storing illustrations atomically and serving them through authenticated, cache-disabled routes keeps draft assets owner-only and learner assets published-only. The isolated PostgreSQL test verifies a synthetic DOCX, exact counts, draft images, explicit publication, and private scores with two provider doubles.
- L9: Independent access review passed 29 tests and found one 90-second frontend timeout that could strand drafts. Only multipart draft generation now gets a 210-second client timeout; existing turns, inspect and other posts keep their original timeouts. The targeted timeout test reproduced RED before the fix, then passed with the full web suite. Independent fake-clock recheck on `e96ad7a` passed: the client received the draft after the old cutoff, exactly one save occurred, and sibling timeout checks passed.
- L10: API build passed. Module plus related API regression checks: 69 passed. Full API: 758 passed, 6 failures in signing-key file checks, coach/report adapter config, and Piper path checks. All six failures reproduced on `97c5ecf` in a separate temporary checkout. Web build and full suite: 242 passed. A differential probe matched 720 existing route decisions against base. No real provider calls, production database changes, deployment or external publish. Native RDD switch was already off.
- L11: Keep `98a4e3f` → `dc4efcc` → `2ee7af6` → `f7c324e` → `d838d77` → `7a6a901` → `659d73a` → `e96ad7a` as ordered review boundaries (parser, activity generator, image generator, API/storage, learner, teacher, approved design references, app wiring/docs). Several work units exceed the preferred review size; no PR or delivery strategy was selected.
