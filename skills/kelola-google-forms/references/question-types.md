# Question definition reference (google-forms connector)

Every question passed to `create_form`, `add_questions` or `update_question` is an object:

| Field | Applies to | Notes |
|---|---|---|
| `type` | all | One of the types below |
| `title` | all | Question text / section title |
| `description` | all | Help text under the question |
| `required` | questions | Default false |
| `options` | multiple_choice, checkboxes, dropdown, grids | Choice texts; for grids these are the **columns** |
| `allow_other` | multiple_choice, checkboxes | Adds "Lainnya/Other:" free-text choice |
| `shuffle` | choice types | Randomise option order |
| `rows` | grids | Row labels (each row is graded/answered separately) |
| `low`, `high` | linear_scale | low 0 or 1 (default 1), high 2–10 (default 5) |
| `low_label`, `high_label` | linear_scale | e.g. "Sangat tidak setuju" / "Sangat setuju" |
| `high` | rating | Number of stars 3–10 (default 5) |
| `include_time` | date | Also ask for time |
| `points` | quiz questions | Integer points |
| `correct_answers` | quiz questions | Must exactly match option text |
| `feedback_correct`, `feedback_incorrect` | quiz questions | Shown after submission |

## Types

| `type` | What respondents see |
|---|---|
| `short_text` | One-line answer |
| `paragraph` | Long answer |
| `multiple_choice` | Radio buttons, one answer |
| `checkboxes` | Several answers |
| `dropdown` | Select one from a dropdown |
| `linear_scale` | 1–5 (or custom) scale |
| `rating` | Star rating |
| `date` | Date picker |
| `time` | Time of day |
| `multiple_choice_grid` | Rows × columns, one column per row |
| `checkbox_grid` | Rows × columns, several columns per row |
| `section_header` | Title + description block, no answer |
| `page_break` | Starts a new page/section |

## Example: Likert block

```json
{
  "type": "multiple_choice_grid",
  "title": "Seberapa setuju Anda dengan pernyataan berikut?",
  "rows": ["Materi mudah dipahami", "Dosen tepat waktu", "Tugas relevan"],
  "options": ["Sangat tidak setuju", "Tidak setuju", "Netral", "Setuju", "Sangat setuju"],
  "required": true
}
```

## Example: quiz question

```json
{
  "type": "multiple_choice",
  "title": "Apa kepanjangan CRM?",
  "options": ["Customer Relationship Management", "Customer Resource Management", "Client Retention Method"],
  "required": true,
  "points": 2,
  "correct_answers": ["Customer Relationship Management"],
  "feedback_incorrect": "CRM = Customer Relationship Management."
}
```

## Raw API (batch_update_raw)

For anything not covered, send Google Forms API `batchUpdate` requests, e.g. adding an image:

```json
[{ "createItem": { "item": { "title": "Logo", "imageItem": { "image": { "sourceUri": "https://…/logo.png" } } }, "location": { "index": 0 } } }]
```

Reference: https://developers.google.com/forms/api/reference/rest/v1/forms/batchUpdate
