Objective: Make module creation a sequential wizard, streamline draft editing, and animate meaningful student state changes.
Branch: feat/english-activities | Delivery: ask-on-risk | Runner: pnpm build and Node tests
## Specs
S1. “dandole igual animaciones al tema del progreso de modulos, al tema de siguiente actividad, a toda accion porfa.” Animate actionable feedback and meaningful screen/progress changes; keep reduced-motion equivalence.
S2. “respecto al tema de la creacion, considero pertinente separar en pantallas asi como la creacion de las demas actividades de que paso 1 paso 2, pase 3 asi porfa porque sino uno esta debajo de oto” Keep one step visible, preserve state on Back, and keep generation/publication explicit.
S3. “adema la edicion de borradoras tambien esta muy fea hazla maz intuitiva” Review one clear activity at a time; save private changes separately from publishing. Avoid losing unsaved edits silently.
## Tasks
- T1 S1: student state transitions, progress and action feedback (delegated with parent fixes); verified.
- T2 S2/S3: teacher wizard and draft navigation (delegated then parent handoff repair); verified.
- T3 S3: streamline activity edit form and state feedback (delegated with parent fixes); verified. Risk: item 4 (async save/selection).
## Log
L1: Cierto ayudame dandole igual animaciones al tema del progreso de modulos, al tema de siguiente actividad, a toda accion porfa.  Otra cosa ,respecto al tema de la creacion, considero pertinente separar en pantallas asi como la creacion de las demas actividades de que paso 1 paso 2, pase 3 asi porfa porque sino uno esta debajo de oto, etc, adema la edicion de borradoras tambien esta muy fea hazla maz intuitiva
L2: Preserve the established UI and English copy. Motion should communicate state, not add delays. Three teacher steps: Source, Review & plan, Edit draft. Do not generate or publish automatically. No API contract changes intended.


L3: Final web build and 16 focused tests passed; full web suite 252 passed before the final feedback-border-only adjustment. Independent recheck closed render-loop, stale-image decoding and reduced-motion issues. Browser tested with mock file/AI/save/attempt providers: three wizard steps, dirty lock, private save, Next activity, 50% progress and reduced-motion behavior. No real OpenAI calls, database changes, or API changes. Existing dirty edits overlap; no commit created to avoid bundling them. Preview and verifier scratch removed.
