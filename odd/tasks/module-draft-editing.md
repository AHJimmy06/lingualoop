Objective: Add private draft editing and per-activity help to the Module Builder.
Branch: feat/english-activities | Delivery: ask-on-risk | Runner: pnpm build and Node tests
## Specs
S1. “implementá que pueda editar las consignas, respuestas e imágenes del borrador generado y guardar los cambios sin publicarlo. Que publicar siga siendo un paso aparte”
S2. “que en cada actividad en la tabla, por ejempli en match pictures and words antes del texto exista un icono de informacion el cual el hover diga aayuda, y al pulsarlo se abra un modal y dedntro este un ejemplo tipo animacion de como funciona la actividad”
## Tasks
- T1 S1: draft edit API and editor, parallel disjoint back and front; verified at 7706bb7. Risk: items 1 and 2 (persisted draft edits and owner-only access).
- T2 S2: animated help component, parallel component implementation, integrated and verified at 7706bb7.
## Log
L1: Sí dale, implementá que pueda editar las consignas, respuestas e imágenes del borrador generado y guardar los cambios sin publicarlo. Que publicar siga siendo un paso aparte, porfa. ademas que en cada actividad en la tabla, por ejempli en match pictures and words antes del texto exista un icono de informacion el cual el hover diga aayuda, y al pulsarlo se abra un modal y dedntro este un ejemplo tipo animacion de como funciona la actividad, tienes 7 minutos para todos estos cambios usa la cantidad de subagentes que consideres pertinenetes

L2: Both builds passed. API module and migration tests: 67 passed, including isolated real PostgreSQL edit, image replacement, private visibility and publication checks. Web: 243 tests passed. Independent targeted recheck passed; no signed-in teacher browser test or AI calls. RDD disabled globally. Local API restarted; readiness OK; unauthenticated PATCH returned 401. Existing migration 014 line-ending change was excluded from commit.
