---
name: analisis-respons-google-forms
description: >
  This skill should be used when the user wants to see, summarise, analyse or export
  the responses of a Google Form — e.g. "lihat respons form", "berapa yang sudah
  mengisi", "rangkum hasil kuesioner", "analisis jawaban google form", "buat laporan
  hasil survei", "nilai kuis siswa", "ekspor respons ke excel/csv", "download
  jawaban form", "summarize my google form responses". Uses the google-forms
  connector to pull responses, compute statistics, and produce reports or files.
metadata:
  version: "0.1.0"
---

# Analisis & ekspor respons Google Forms

Reply in **Bahasa Indonesia**. If a tool returns a credentials / not-signed-in / 401 error, switch to the `setup-google-forms` skill, then resume.

## Find the form

Accept an edit link or ID. If the user names the form instead, call `list_forms` with `name_contains`. A `/viewform` link cannot be used — ask for the edit link or search by name.

## Pick the right tool

| Need | Tool |
|---|---|
| Quick count / "how many responded" / overview / statistics / report | `summarize_responses` (counts, %, mean/median for scales, quiz scores, text samples) |
| Look at individual answers, filter people, check specific respondents | `get_responses` (use `since` and `limit` to keep it small) |
| A file for Excel / Google Sheets / submission | `export_responses_csv` |

Prefer `summarize_responses` for analysis — do not pull every row into the conversation and count by hand. For "since last week" style requests pass `since` as an ISO date.

## Writing the analysis

1. Lead with the headline: total responses and the time range (first → last submission).
2. For each question, report the key finding in one line (top option with %, average score, notable split). Percentages from the tool are of *all responses*; for checkboxes they can sum above 100% — say so.
3. For open-text questions, group the sample answers into 3–5 themes with a rough count and one short representative quote each. Say clearly that themes come from the sample if `answered` exceeds the sample size (raise `text_sample` up to 200 for better coverage).
4. For quizzes, give average/min/max score and which questions most people got wrong (compare chosen options with the correct answer from `get_form`).
5. End with 2–3 actionable takeaways if the user asked for a report or recommendations.
6. When a chart helps (distribution of a choice or scale question), draw one.

If the user wants a report they will keep or submit (e.g. laporan tugas), produce it as a document rather than only a chat reply.

## Exporting

- Ask where to save only if the user cares; otherwise save to their Downloads folder, e.g. `~/Downloads/<form-title>-respons.csv` (slugify the title), via `output_path`. The CSV is UTF-8 with BOM, so it opens correctly in Excel.
- Columns: responseId, submittedAt, respondentEmail, totalScore (quizzes), then one column per question (grid rows become `Question [Row]`; multiple answers are joined with `; `).
- If the user wants an Excel workbook with formatting or charts instead, fetch data with `get_responses` and build the spreadsheet.

## Privacy

Responses may contain personal data (names, NIM, emails, phone numbers). Only show individual rows when the user asks for them; summaries should not list personal identifiers unless needed.
