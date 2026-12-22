# Module canvas
Feature worktree: `feat/english-activities`.
Scope: design prototype, not production import, generation, or grading.

## Specs
- S1: “ese my progress deberia ser por subleccion de esto por ejemplo de la 5 salen las 5.1 y sobre ese tiene el my progress serian como que dos unop or leccion 5 y otro popr sublecciones de la leccion con las actividades correspondiente”
- S2: “el maestro carga el archivo y de ahi se van generando la cantidad de actividades esto sera parametrizable es decir la cantidad de un tipo de actividad que tengamos y querramos genenrar”
- S3: “por ejemplo cargo el archivo del 5 , de ahi dice lecciones 5.1 .... detectadas y de ahi por cada subleccion elijo la cantidad de actividades que quiero que se construyan por subleccion”
- S4: “esto seria un tipo aparte de los que tenemos de que conversacion o leccion este seria modulo”
- S5: “bro toda la interfaz debe estar en ingles”

## Tasks
- T1 | S1, S5 | Writer: learner hierarchy artboard | verified | commit: — (prototype)
- T2 | S2–S5 | Writer: teacher module configuration artboard | verified | commit: — (prototype)
- T3 | S1–S5 | Parent: integrate manifest, test and open native canvas | verified | commit: — (prototype)

## Log
- L1: “bien, pero ese my progress deberia ser por subleccion de esto por ejemplo de la 5 salen las 5.1 y sobre ese tiene el my progress serian como que dos unop or leccion 5 y otro popr sublecciones de la leccion con las actividades correspondiente no se si entiendes los niveles y subniveles pero asi deberia estar . otra cosa esto va a funcionar asi. el maestro carga el archivo y de ahi se van generando la cantidad de actividades esto sera parametrizable es decir la cantidad de un tipo de actividad que tengamos y querramos genenrar, por ejemplo cargo el archivo del 5 , de ahi dice lecciones 5.1 .... detectadas y de ahi por cada subleccion elijo la cantidad de actividades que quiero que se construyan por subleccion. asi quedaria el formulario del maestro, cierto esto seria un tipo aparte de los que tenemos de que conversacion o leccion este seria modulo” Attachment: `UNIT 5.docx`.
- L2: Local document inspection found eight unique sections, repeated in the unit overview and the detailed content. Only titles/objective cues are used in the mockups; no upload or generation service is connected. UI labels: Module (type) → Unit 5 → sections → activities. Existing Activity Lab stays intact.
- L3: T1 passed 21 worker DOM/markup checks and parent browser checks: Unit 5 roll-up (10 of 17), eight section links, 5.1 attempt history, distinct 5.4/5.8 and 320 px layout.
- L4: T2 passed eight headless Chrome scenarios. Parent browser confirmed eight distinct IDs, separate 5.4/5.8 type counts, total and grouped preview, and detection of a stale preview after editing counts.
- L5: T3 manifest, English document language and inline script syntax passed for all three boards. Refreshed Gentle Design and verified three loaded artboard frames; unchanged Activity Lab bytes matched the worktree and its canvas copy.
