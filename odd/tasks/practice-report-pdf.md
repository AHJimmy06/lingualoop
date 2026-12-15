# Practice report PDF export
Use the complete saved report; preserve the existing report access boundaries.

## Specs
- S1 — «veras necesito poder exportar en pdf los resultados de la conversacion, ese pdf debe tener toda la informacion. los turno, sugerencias etc. todo lo de la vista de los detalles de el reporte. obviamente lo de la voz creo que no funcionaria pero eso necesito»
- S2 — «aplica los cambios necesito que el docente tambien pueda exportar eso por favor»

## Tasks
- T1 — S1 — Parent: export the complete student report using browser PDF printing. Commit: `8965d80` (student-only slice; do not publish with unrelated earlier commits).
- T2 — S1–S2 — Parent + independent verifier: expose authorized saved details to the teacher and enable the same complete export. Commit: pending.

## Log
- L1 — veras necesito poder exportar en pdf los resultados de la conversacion, ese pdf debe tener toda la informacion. los turno, sugerencias etc. todo lo de la vista de los detalles de el reporte. obviamente lo de la voz creo que no funcionaria pero eso necesito
- L2 — aplica los cambios necesito que el docente tambien pueda exportar eso por favor
- L3 — T1 RED: export action missing. GREEN: focused and full web suites and build; Chrome PDF text verified for all 88 synthetic turns and legacy notes across 24 pages. Native assessment: medium, review not due.
- L4 — T2 RED: the proposed authenticated detail path returned 404 instead of 401 for an unauthenticated request.
