# Conversation voice flow
Scope: live conversation. Preserve manual single-response assessments and saved report behavior.

## Specs
- S1 — «Cuando la persona deje de hablar se detenga automaticamente y se realize el envio,»
- S2 — «Se envia verdad, cuando se termine de procesar el texto se muestre en el chat ya el texto esto con animacion y lo de que la IA te esta respondiendo tambien en animacion que quede como que la ia esta escribiendo y ya cuando termina salga la animacion asi tipo chat con el mensaje y la voz.»
- S3 — «Necesito que revises bien los modelos pues no es justo que en plena demo se caiga whisper o que el intento se pause namasa porque si.»
- S4 — «El contador debe empezar desde que se pulsa en empezar a hablar por primera vez.»
- S5 — «algo mas y es que si el timepo ya se acaba estaria bien darle como que un color al timepo asi tipo rojo desde que ya falten 20 segundos para indicar que ya termina.»

## Tasks
- T1 — S1 — Implement end-of-speech auto-submit for conversation only. Commit: pending.
- T2 — S2 — Show real STT and coach phases and final reply/audio. Commit: pending.
- T3 — S3 — Diagnose pause/Whisper lifecycle, verify demo failure/recovery behavior. Commit: pending.
- T4 — S4–S5 — Start the countdown on first Speak (once); warn when 20 seconds remain. Commit: pending.

## Log
- L1 — Tambien necesitamos esto en la conversacion:
  1. Cuando la persona deje de hablar se detenga automaticamente y se realize el envio,
  2. Se envia verdad, cuando se termine de procesar el texto se muestre en el chat ya el texto esto con animacion y lo de que la IA te esta respondiendo tambien en animacion que quede como que la ia esta escribiendo y ya cuando termina salga la animacion asi tipo chat con el mensaje y la voz.
  3. Necesito que revises bien los modelos pues no es justo que en plena demo se caiga whisper o que el intento se pause namasa porque si.
  4. El contador debe empezar desde que se pulsa en empezar a hablar por primera vez.
- L2 — algo mas y es que si el timepo ya se acaba estaria bien darle como que un color al timepo asi tipo rojo desde que ya falten 20 segundos para indicar que ya termina.
