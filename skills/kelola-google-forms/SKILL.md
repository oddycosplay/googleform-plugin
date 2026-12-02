---
name: kelola-google-forms
description: >
  This skill should be used when the user wants to create, build, edit or manage a
  Google Form or Google Forms quiz — e.g. "buatkan google form", "bikin kuesioner",
  "buat kuis di google forms", "tambah pertanyaan ke form", "ubah pertanyaan nomor 3",
  "hapus pertanyaan", "tutup form", "buka lagi form", "create a google form",
  "turn this list of questions into a form". Covers drafting questions, quiz
  grading, sections, publishing and closing forms with the google-forms connector.
metadata:
  version: "0.1.0"
---

# Kelola Google Forms (buat & edit)

Reply in **Bahasa Indonesia**. Form content (titles, questions, options) follows the language the user writes the form in — default Bahasa Indonesia.

If any tool returns a credentials / not-signed-in / 401 error, switch to the `setup-google-forms` skill, then resume.

## Identify the form

- Accept a form edit link (`…/forms/d/<ID>/edit`) or an ID.
- A responder link (`…/forms/d/e/…/viewform`) cannot be used — ask for the edit link, or call `list_forms` with `name_contains` to find it by name.
- Before editing, call `get_form` to see current items and their **index** (0-based). Show the user question numbers as index + 1.

## Creating a new form

1. Gather what is needed: purpose, audience, title, whether it is a **quiz**, and the questions. If the user already supplied questions (pasted text, a document, a list), convert them directly — don't re-ask.
2. If the user only gave a topic ("buatkan kuesioner kepuasan pelanggan"), draft a sensible question set (usually 5–12 items) and show it as a numbered list with type and options. Ask for a quick OK or changes before creating — creating is cheap to fix, but the user should recognise the content.
3. Call `create_form` with all questions in one call. Choose types carefully (see `references/question-types.md`):
   - Single answer from a list → `multiple_choice` (≤ ~7 options) or `dropdown` (long lists).
   - Several answers → `checkboxes`.
   - Agreement / satisfaction → `linear_scale` (1–5) with low/high labels, or a `multiple_choice_grid` when several statements share the same scale.
   - Name/ID/short facts → `short_text`; opinions → `paragraph`.
   - Use `section_header` to group, `page_break` to split long forms into pages.
   - Mark identity and key questions `required: true`.
4. Quizzes: set `is_quiz: true`, give each gradable question `points` and `correct_answers` (exact option text). Text questions can also have `correct_answers` for auto-grading of exact matches.
5. Leave `publish` true unless the user wants a draft.
6. Report back: title, number of questions, the **responder link** (to share) and the **edit link**. Mention that email collection can be turned on if they need to know who answered.

## Editing an existing form

| Request | Tool |
|---|---|
| Add questions | `add_questions` (optionally `at_index`) |
| Change a question's text, options, required, type | `update_question` with the full new definition |
| Reorder | `move_item` |
| Delete | `delete_items` — **confirm first**, listing the exact questions to be removed, and warn that answers already collected for them will no longer show in the form |
| Rename, description, quiz on/off, collect emails | `update_form_settings` |
| Close / reopen for responses | `update_form_settings` with `accepting_responses` false/true |
| Unpublish (hide entirely) | `update_form_settings` with `published: false` |
| Images, videos, "go to section based on answer", other advanced edits | `batch_update_raw` with Forms API requests (check `get_form` with `raw: true` first) |

After any edit, call `get_form` and summarise the change briefly (e.g. "Pertanyaan 4 sekarang wajib diisi").

## Limits to tell the user about when relevant

- File-upload questions cannot be created through the API (they can be read in responses).
- Form theme/colours, response-destination spreadsheet linking and sharing collaborators must be done in the Google Forms web UI.
- Forms owned by someone else can be edited only if the signed-in account is an editor.

See `references/question-types.md` for the exact field list for each question type.
