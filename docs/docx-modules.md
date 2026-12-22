# Create a module from a DOCX

A **Module** is separate from a Conversation or Lesson. A teacher chooses what to generate from each numbered section, reviews the illustrated draft, and publishes it explicitly. Students see only published modules.

## Teacher workflow

1. **Source:** Sign in as a teacher and select **Create a module from DOCX**. Attach a `.docx` with numbered section headings such as `5.1` and `5.2`. Inspection returns the title, headings, and extracted section text without calling AI.
2. **Review and plan:** Choose a difficulty and an English proficiency level (CEFR A1–C2). Open a section to review its extracted text and any recognized learning objective on the left, and set its activity counts on the right. **Save section** updates the count shown on the section card; **Cancel** leaves the plan unchanged. Zero skips that type. **Generate draft** sends only requested sections and uses the reviewed text. Corrections do not modify the uploaded DOCX.
3. **Edit the draft:** Pick a section and activity to edit its learner-style layout directly. Edit picture labels below their images, reorder sentence tiles, change a blank and its accepted answers, edit a reading passage and its choices, or update a listening transcript, statement and correct decision. Choose a replacement image where the learner will see it. Save changes to the private draft or discard unsaved edits. **Publish module** is a separate action that makes the module available to students.

Use the **Help** icon beside an activity type in the generation plan to see an animated example before choosing a count.

To change an existing module, open **Your modules**, load the list, and choose **Open draft** or **Edit published**. Editing a published module creates or reopens a private revision. In the draft, remove an activity or use **Add from DOCX** to reattach the original file and generate additional activities for existing sections. The learner catalogue keeps showing the published edition until the teacher explicitly publishes the revision. Prior editions and their attempts are retained.

When inspection recognizes a speaking or writing objective, the activity-count table offers a **Conversation** or **Writing** switch after **Listen and decide**. The switch starts inactive. Activate it and save the section plan to generate one objective practice, even if all standard counts are zero. The selected level, difficulty, and reviewed section text are used for this practice. Reattaching a file can add a missing objective practice to an existing draft without replacing one already there. The draft review shows the prompt and its vocabulary or writing requirements before publishing.

Speaking practice shows a glossary and opens the existing voice coach with the selected section's scenario and vocabulary. Writing practice shows requirements and asks the configured AI provider for English feedback on syntax, coherence, and a next step. The student's submission and feedback are not saved by the modules feature. Only the derived prompt, vocabulary or requirements, and generation settings are stored with the section.

In **Language Practice**, published modules appear inside the **Practices** panel, above the conversation topics. Students choose a module card to open the unit. The unit overview shows completion; each section shows its own activities and progress. First score, best score, and attempt count are separate from completion. An ungraded reveal or an activity not yet attempted is not a score of zero. There is no final grade calculation.

In matching, words remain on their picture until moved, and each pair is marked correct or incorrect after checking. Each picture is generated individually; matching has no aggregate collage. **Listen and decide** uses the local English Piper voice. **Look and write** and **Reveal the card** are no longer offered or shown in student modules. The retirement migration removes unused Look and write activities and archives attempted ones in place so historical attempts retain their activity IDs.

Use **Show hint** or **Hide hint** to toggle the answer. In matching, the hint shows the correct word under each picture without replacing the learner’s placements. After seeing the matching solution, use **Reset answer** to try again.
In **Build the sentence**, all words start in a shuffled row. Reorder the tiles in place. The hint puts the same tiles in the correct order; hiding it restores the learner’s arrangement, but **Reset answer** is required to try again.

## Local configuration

Use a disposable database for verification. The API needs the existing account and database configuration and module migrations `019_modules.sql` through `022_retire_module_look_write.sql`, registered with the normal migration runner. Do not run test migrations on a production database.

| Setting | Purpose |
| --- | --- |
| `LINGUALOOP_OPENAI_COACH_ENABLED=true` | Enables the Responses API configuration used for generating activity text. |
| `LANGUAGE_PRACTICE_OPENAI_MODEL` | Use a model accepted by the existing coach configuration (`gpt-5.6-luna` or `gpt-6-luna`). |
| `LINGUALOOP_MODULE_IMAGES_ENABLED=true` | Enables the illustration provider. Without it, the app can inspect a file but cannot save a generated module draft. |
| `LINGUALOOP_MODULE_IMAGES_MODEL` | Optional override: `gpt-image-2.6-flare` (default, faster iteration) or `gpt-image-2.6-sunburst` (detailed visual work). Replace explicit overrides using retired GPT Image 1 models. |

Both providers use the existing OpenAI credential configuration (`OPENAI_API_KEY` or `LINGUALOOP_OPENAI_API_KEY_FILE`). Do not check credentials or source documents into the repository.

The DOCX upload limit is 16 MiB. A plan can request up to five activities per type per section, 12 activities per section, and 48 per draft. The illustration provider allows up to 24 distinct concepts per generation, including individual matching pictures. If a plan produces too many distinct concepts, reduce the counts and try again. No draft is saved unless the exact plan and all images validate. The app does not persist the file or extracted text as source material; it stores generated activity content and normalized JPEGs. Keep uploads and generated material within the organization’s content policy.

## Verify without provider calls

```sh
pnpm --dir api build
(cd api && node --test test/modules/*.spec.cjs test/db/migrate.spec.cjs)
pnpm --dir web build
(cd web && node --test test/*.spec.cjs)
```

The module tests use synthetic DOCX files and injected provider doubles. The PostgreSQL integration test uses a local disposable `postgres:16-alpine` Docker image and reports a skip when it is unavailable. These checks verify application behavior; they do not establish real provider acceptance, generation latency, or illustration quality.
