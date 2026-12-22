Objective: Improve teacher generation settings and student activity interactions.
Branch: feat/english-activities | Delivery: ask-on-risk | Runner: pnpm build and Node tests
## Specs
S1. “A nivel de configuraciones generales, necesito un selector del nivel de dificultad de actividades y el nivel de ingles para el que estan destinados y eso tambien se debera tomar en cuenta para la generacion de actividades.”
S2. “Match each life experience to the picture that shows it.” / “Choose a word, then choose its picture. You can also drag words onto pictures.” Remove the intervening hero image; mark correct/incorrect matches green/red on Check; placed words live with their picture and can move.
S3. “Move earlierMove laterRemove word” Remove the three visible action controls from Build the sentence.
S4. “Del Listen and decide por favor ayudame revisando que el modelo que deberia decir el audio funcione.”
S5. “La actividad de reveal the card no aporta nada, eliminala, hay un modulo en la bdd que ya tiene una actividad de ese tipo, eliminala por favor.”
S6. “El Look and Write, deberia tener palabras tipo pistas para indicar la oracion no solo a que estructura pertenece sino que palabras deberian estar”
S7. “A nivel general en todas las actividades necesito que me ayudes con un botn de un foquito que lo que indique es la respuesta correcta en cada una de las actividades por favor.”
S8. “En la creacion de las actividades tenemos el icono que se supone que tipo animacion muestra como es cada actividad te paso el video de ejemplo de la actividad de relacionar, bueno asi necesito la animacion.”
## Tasks
- T1 S1/S5/S6/S7: generation settings, legacy type retirement and learner APIs (delegated API; risk 2/3). Verified.
- T2 S2/S3/S4/S6/S7: learner interactions and Piper integration (delegated, risk 2/3). Verified.
- T3 S1/S5/S8: teacher settings and animated help (delegated). Verified.
- T4 S5: verify legacy row retirement and data preservation (parent). Learner routes verified; physical deletion not performed because it would also remove 2 dependent attempts.
## Log
L1: Ayudame con esto:

1. A nivel de configuraciones generales, necesito un selector del nivel de dificultad de actividades y el nivel de ingles para el que estan destinados y eso tambien se debera tomar en cuenta para la generacion de actividades.
2. En el tema de relacionar una imagen con su actividad necesito que me ayudes primero quitando esta imagen   es la que viene despues de
   ## Match each life experience to the picture that shows it. y antes de Choose a word, then choose its picture. You can also drag words onto pictures. Ademas en esa actividad necesito que cuando pulse checkl las que esten bien esten en verde y las que esten mal se marquen en rojo, ademas necesito que ya cuando pongo una palabra con su imagen se quede con su imagen no quiero que diga placed y siga abajo sino que ya la pongo con su imagen y ahi se queda, obviamente la puedo mover para que se ponga en otra imagen.
3. Build **the sentence**  : Aqui necesito que me ayudes quitando esto : **Move earlierMove laterRemove word**
4. Del Listen and decide por favor ayudame revisando que el modelo que deberia decir el audio funcione.
5. La actividad de reveal the card no aporta nada, eliminala, hay un modulo en la bdd que ya tiene una actividad de ese tipo, eliminala por favor.
6. El Look and Write, deberia tener palabras tipo pistas para indicar la oracion no solo a que estructura pertenece sino que palabras deberian estar
7. A nivel general en todas las actividades necesito que me ayudes con un botn de un foquito que lo que indique es la respuesta correcta en cada una de las actividades por favor.
8. En la creacion de las actividades tenemos el icono que se supone que tipo animacion muestra como es cada actividad te paso el video de ejemplo de la actividad de relacionar, bueno asi necesito la animacion.
L2: Local video review (0–14s): select a word, move it onto its picture, repeat, then check. Demo should show the motion and corrected placed state, not copy the old duplicate bank labels.


L3: Final API module suite 57 passed, web suite 248 passed, both builds passed (existing Vite bundle-size warning); independent verifier rechecked word-boundary audio, asynchronous cancellation, keywords, and retired learner visuals. Native English Piper rendered a valid 91,808-byte WAV locally. Module UNIT 5 real database read-only check: eight sections, six visible activities, reveal hidden and its student visual unavailable; both historical attempts remain. API and web restarted and ready. No OpenAI requests, no signed-in browser end-to-end. Source edits overlap prior uncommitted changes; no commit created to avoid bundling them. RDD off.
