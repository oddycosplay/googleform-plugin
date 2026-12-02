#!/usr/bin/env node
// Google Forms MCP server (stdio) — bundled into server/index.js by esbuild.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { OAuth2Client } from "google-auth-library";
import { forms as formsApi } from "@googleapis/forms";
import { drive as driveApi } from "@googleapis/drive";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";

const VERSION = "0.1.0";
const CONFIG_DIR =
  process.env.GOOGLE_FORMS_CONFIG_DIR || path.join(os.homedir(), ".google-forms-mcp");
const CREDS_FILE = path.join(CONFIG_DIR, "credentials.json");
const TOKEN_FILE = path.join(CONFIG_DIR, "token.json");
const SCOPES = [
  "https://www.googleapis.com/auth/forms.body",
  "https://www.googleapis.com/auth/forms.responses.readonly",
  "https://www.googleapis.com/auth/drive.metadata.readonly",
  "https://www.googleapis.com/auth/userinfo.email",
  "openid",
];

// ---------------------------------------------------------------- helpers

const ok = (data) => ({
  content: [{ type: "text", text: typeof data === "string" ? data : JSON.stringify(data, null, 2) }],
});
const fail = (msg) => ({ content: [{ type: "text", text: msg }], isError: true });

function wrap(fn) {
  return async (args) => {
    try {
      return await fn(args ?? {});
    } catch (e) {
      const apiMsg = e?.response?.data?.error?.message || e?.errors?.[0]?.message;
      const status = e?.response?.status || e?.code;
      let hint = "";
      if (status === 401 || /invalid_grant|No refresh token|not signed in/i.test(String(e?.message)))
        hint = "\nHint: run the auth_login tool to sign in again.";
      else if (status === 403)
        hint =
          "\nHint: check that the Google Forms API and Google Drive API are enabled in your Google Cloud project, and that your account can edit this form.";
      else if (status === 404) hint = "\nHint: check the form ID/URL (use the edit link, not the /e/…/viewform link).";
      return fail(`Error${status ? ` (${status})` : ""}: ${apiMsg || e?.message || String(e)}${hint}`);
    }
  };
}

function ensureDir() {
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function writeSecret(file, obj) {
  ensureDir();
  fs.writeFileSync(file, JSON.stringify(obj, null, 2), { mode: 0o600 });
  try {
    fs.chmodSync(file, 0o600);
  } catch {}
}

function loadClientCredentials() {
  if (process.env.GOOGLE_FORMS_CLIENT_ID && process.env.GOOGLE_FORMS_CLIENT_SECRET) {
    return {
      source: "environment variables",
      client_id: process.env.GOOGLE_FORMS_CLIENT_ID,
      client_secret: process.env.GOOGLE_FORMS_CLIENT_SECRET,
    };
  }
  const file = process.env.GOOGLE_FORMS_CREDENTIALS || CREDS_FILE;
  const j = readJson(file);
  const c = j?.installed || j?.web || j;
  if (c?.client_id && c?.client_secret) return { source: file, client_id: c.client_id, client_secret: c.client_secret };
  return null;
}

let cachedClient = null;
function getAuthClient() {
  const creds = loadClientCredentials();
  if (!creds)
    throw new Error(
      `No OAuth client credentials found. Save the OAuth "Desktop app" client JSON from Google Cloud to ${CREDS_FILE} (or use the auth_import_credentials tool).`
    );
  const token = readJson(TOKEN_FILE);
  if (!token?.refresh_token && !token?.access_token)
    throw new Error("Not signed in to Google yet. Run the auth_login tool first.");
  if (!cachedClient) {
    cachedClient = new OAuth2Client(creds.client_id, creds.client_secret);
    cachedClient.on("tokens", (t) => {
      const cur = readJson(TOKEN_FILE) || {};
      writeSecret(TOKEN_FILE, { ...cur, ...t });
    });
  }
  cachedClient.setCredentials(token);
  return cachedClient;
}

// GOOGLE_FORMS_API_ROOT is only for local testing against a mock server.
const apiRoot = process.env.GOOGLE_FORMS_API_ROOT ? { rootUrl: process.env.GOOGLE_FORMS_API_ROOT } : {};
const formsClient = () => formsApi({ version: "v1", auth: getAuthClient(), ...apiRoot });
const driveClient = () => driveApi({ version: "v3", auth: getAuthClient(), ...apiRoot });

function parseFormId(input) {
  const s = String(input || "").trim();
  if (/\/forms\/d\/e\//.test(s))
    throw new Error(
      "That is a responder (viewform) link. Please give the form's edit link (…/forms/d/<ID>/edit) or its ID."
    );
  const m = s.match(/\/forms\/d\/([a-zA-Z0-9_-]{20,})/);
  if (m) return m[1];
  if (/^[a-zA-Z0-9_-]{20,}$/.test(s)) return s;
  throw new Error(`Could not read a form ID from "${s}".`);
}

function openBrowser(url) {
  try {
    const p = process.platform;
    const child =
      p === "win32"
        ? spawn("cmd", ["/c", "start", '""', url.replace(/&/g, "^&")], { detached: true, stdio: "ignore", windowsVerbatimArguments: true })
        : spawn(p === "darwin" ? "open" : "xdg-open", [url], { detached: true, stdio: "ignore" });
    child.on("error", () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- question model

const QUESTION_TYPES = [
  "short_text",
  "paragraph",
  "multiple_choice",
  "checkboxes",
  "dropdown",
  "linear_scale",
  "rating",
  "date",
  "time",
  "multiple_choice_grid",
  "checkbox_grid",
  "section_header",
  "page_break",
];

const questionSchema = z.object({
  type: z.enum(QUESTION_TYPES).describe("Question/item type"),
  title: z.string().describe("Question text or section title"),
  description: z.string().optional().describe("Help text shown under the question"),
  required: z.boolean().optional().describe("Whether an answer is required"),
  options: z.array(z.string()).optional().describe("Choices for multiple_choice / checkboxes / dropdown; columns for grids"),
  allow_other: z.boolean().optional().describe('Add an "Other:" free-text choice (multiple_choice/checkboxes)'),
  shuffle: z.boolean().optional().describe("Shuffle choice order"),
  rows: z.array(z.string()).optional().describe("Row labels for grid questions"),
  low: z.number().int().optional().describe("linear_scale low value (0 or 1, default 1)"),
  high: z.number().int().optional().describe("linear_scale high value (2-10, default 5); rating max (3-10)"),
  low_label: z.string().optional(),
  high_label: z.string().optional(),
  include_time: z.boolean().optional().describe("date: also ask for time"),
  points: z.number().int().optional().describe("Quiz points (quiz forms only)"),
  correct_answers: z.array(z.string()).optional().describe("Quiz correct answers (must match option text for choice questions)"),
  feedback_correct: z.string().optional(),
  feedback_incorrect: z.string().optional(),
});

function buildItem(q) {
  const item = { title: q.title };
  if (q.description) item.description = q.description;
  const choiceTypes = { multiple_choice: "RADIO", checkboxes: "CHECKBOX", dropdown: "DROP_DOWN" };
  let question = null;

  switch (q.type) {
    case "section_header":
      item.textItem = {};
      return item;
    case "page_break":
      item.pageBreakItem = {};
      return item;
    case "short_text":
    case "paragraph":
      question = { textQuestion: { paragraph: q.type === "paragraph" } };
      break;
    case "multiple_choice":
    case "checkboxes":
    case "dropdown": {
      if (!q.options?.length) throw new Error(`Question "${q.title}" (${q.type}) needs options.`);
      const options = q.options.map((value) => ({ value }));
      if (q.allow_other && q.type !== "dropdown") options.push({ isOther: true });
      question = { choiceQuestion: { type: choiceTypes[q.type], options, shuffle: !!q.shuffle } };
      break;
    }
    case "linear_scale":
      question = {
        scaleQuestion: {
          low: q.low ?? 1,
          high: q.high ?? 5,
          ...(q.low_label ? { lowLabel: q.low_label } : {}),
          ...(q.high_label ? { highLabel: q.high_label } : {}),
        },
      };
      break;
    case "rating":
      question = { ratingQuestion: { ratingScaleLevel: q.high ?? 5, iconType: "STAR" } };
      break;
    case "date":
      question = { dateQuestion: { includeTime: !!q.include_time, includeYear: true } };
      break;
    case "time":
      question = { timeQuestion: { duration: false } };
      break;
    case "multiple_choice_grid":
    case "checkbox_grid": {
      if (!q.rows?.length || !q.options?.length)
        throw new Error(`Grid question "${q.title}" needs rows and options (columns).`);
      item.questionGroupItem = {
        questions: q.rows.map((title) => ({ required: !!q.required, rowQuestion: { title } })),
        grid: {
          columns: {
            type: q.type === "checkbox_grid" ? "CHECKBOX" : "RADIO",
            options: q.options.map((value) => ({ value })),
          },
        },
      };
      return item;
    }
    default:
      throw new Error(`Unknown question type: ${q.type}`);
  }

  question.required = !!q.required;
  if (q.points != null || q.correct_answers?.length) {
    question.grading = {
      pointValue: q.points ?? 1,
      ...(q.correct_answers?.length
        ? { correctAnswers: { answers: q.correct_answers.map((value) => ({ value })) } }
        : {}),
      ...(q.feedback_correct ? { whenRight: { text: q.feedback_correct } } : {}),
      ...(q.feedback_incorrect ? { whenWrong: { text: q.feedback_incorrect } } : {}),
    };
  }
  item.questionItem = { question };
  return item;
}

function describeItem(it, index) {
  const out = { index, itemId: it.itemId, title: it.title ?? "" };
  if (it.description) out.description = it.description;
  const q = it.questionItem?.question;
  if (q) {
    out.questionId = q.questionId;
    out.required = !!q.required;
    if (q.textQuestion) out.type = q.textQuestion.paragraph ? "paragraph" : "short_text";
    else if (q.choiceQuestion) {
      out.type = { RADIO: "multiple_choice", CHECKBOX: "checkboxes", DROP_DOWN: "dropdown" }[q.choiceQuestion.type];
      out.options = (q.choiceQuestion.options || []).map((o) => (o.isOther ? "(Other)" : o.value));
    } else if (q.scaleQuestion) {
      out.type = "linear_scale";
      Object.assign(out, { low: q.scaleQuestion.low, high: q.scaleQuestion.high });
    } else if (q.ratingQuestion) out.type = "rating";
    else if (q.dateQuestion) out.type = "date";
    else if (q.timeQuestion) out.type = "time";
    else if (q.fileUploadQuestion) out.type = "file_upload";
    if (q.grading) out.grading = q.grading;
  } else if (it.questionGroupItem) {
    const g = it.questionGroupItem;
    out.type = g.grid?.columns?.type === "CHECKBOX" ? "checkbox_grid" : "multiple_choice_grid";
    out.rows = (g.questions || []).map((r) => ({ questionId: r.questionId, title: r.rowQuestion?.title }));
    out.options = (g.grid?.columns?.options || []).map((o) => o.value);
  } else if (it.pageBreakItem) out.type = "page_break";
  else if (it.textItem) out.type = "section_header";
  else if (it.imageItem) out.type = "image";
  else if (it.videoItem) out.type = "video";
  return out;
}

function summarizeForm(f) {
  return {
    formId: f.formId,
    title: f.info?.title,
    documentTitle: f.info?.documentTitle,
    description: f.info?.description,
    editUrl: `https://docs.google.com/forms/d/${f.formId}/edit`,
    responderUrl: f.responderUri,
    isQuiz: !!f.settings?.quizSettings?.isQuiz,
    publishState: f.publishSettings?.publishState,
    linkedSheetId: f.linkedSheetId,
    revisionId: f.revisionId,
    items: (f.items || []).map(describeItem),
  };
}

// Map questionId -> column label for responses
function questionColumns(form) {
  const cols = [];
  for (const it of form.items || []) {
    const q = it.questionItem?.question;
    if (q?.questionId) cols.push({ id: q.questionId, label: it.title || q.questionId });
    for (const r of it.questionGroupItem?.questions || [])
      cols.push({ id: r.questionId, label: `${it.title || ""} [${r.rowQuestion?.title || r.questionId}]` });
  }
  return cols;
}

function answerToText(a) {
  if (!a) return "";
  if (a.textAnswers?.answers) return a.textAnswers.answers.map((x) => x.value).join("; ");
  if (a.fileUploadAnswers?.answers)
    return a.fileUploadAnswers.answers.map((x) => `${x.fileName} (https://drive.google.com/open?id=${x.fileId})`).join("; ");
  return "";
}

async function fetchAllResponses(formId, since) {
  const fc = formsClient();
  const all = [];
  let pageToken;
  do {
    const { data } = await fc.forms.responses.list({
      formId,
      pageSize: 5000,
      pageToken,
      ...(since ? { filter: `timestamp >= ${new Date(since).toISOString()}` } : {}),
    });
    all.push(...(data.responses || []));
    pageToken = data.nextPageToken;
  } while (pageToken);
  all.sort((a, b) => String(a.lastSubmittedTime).localeCompare(String(b.lastSubmittedTime)));
  return all;
}

function flattenResponses(form, responses) {
  const cols = questionColumns(form);
  const isQuiz = !!form.settings?.quizSettings?.isQuiz;
  return {
    columns: ["responseId", "submittedAt", "respondentEmail", ...(isQuiz ? ["totalScore"] : []), ...cols.map((c) => c.label)],
    rows: responses.map((r) => ({
      responseId: r.responseId,
      submittedAt: r.lastSubmittedTime,
      respondentEmail: r.respondentEmail || "",
      ...(isQuiz ? { totalScore: r.totalScore ?? "" } : {}),
      ...Object.fromEntries(cols.map((c) => [c.label, answerToText(r.answers?.[c.id])])),
    })),
  };
}

function toCsv(columns, rows) {
  const esc = (v) => {
    const s = v == null ? "" : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "﻿" + [columns.map(esc).join(","), ...rows.map((r) => columns.map((c) => esc(r[c])).join(","))].join("\r\n");
}

async function itemCount(formId) {
  const { data } = await formsClient().forms.get({ formId });
  return (data.items || []).length;
}

// ---------------------------------------------------------------- server

const server = new McpServer({ name: "google-forms", version: VERSION });

// ---- auth

let pendingLogin = null;

server.registerTool(
  "auth_status",
  {
    title: "Check Google sign-in status",
    description:
      "Report whether OAuth client credentials are configured and whether the user is signed in to Google. Call this first when anything fails or before setup.",
    inputSchema: {},
  },
  wrap(async () => {
    const creds = loadClientCredentials();
    const token = readJson(TOKEN_FILE);
    const status = {
      configDir: CONFIG_DIR,
      credentialsFound: !!creds,
      credentialsSource: creds?.source || `missing — expected at ${CREDS_FILE}`,
      signedIn: !!(token?.refresh_token || token?.access_token),
      loginInProgress: !!pendingLogin,
    };
    if (status.signedIn && creds) {
      try {
        const client = getAuthClient();
        const { token: at } = await client.getAccessToken();
        const info = await client.getTokenInfo(at);
        status.account = info.email;
        status.grantedScopes = info.scopes;
      } catch (e) {
        status.signedIn = false;
        status.problem = `Saved sign-in no longer works (${e.message}). Run auth_login again.`;
      }
    }
    return ok(status);
  })
);

server.registerTool(
  "auth_import_credentials",
  {
    title: "Import OAuth client JSON",
    description:
      "Copy the OAuth 'Desktop app' client JSON file downloaded from Google Cloud Console (e.g. client_secret_xxx.json in the Downloads folder) into the connector's config folder. Pass the file's full path on this computer.",
    inputSchema: { path: z.string().describe("Full path to the downloaded client_secret_*.json file") },
  },
  wrap(async ({ path: p }) => {
    const src = p.replace(/^~(?=$|[\\/])/, os.homedir());
    const j = readJson(src);
    const c = j?.installed || j?.web;
    if (!c?.client_id || !c?.client_secret)
      return fail("That file is not a Google OAuth client JSON (no client_id/client_secret found).");
    if (j.web && !j.installed)
      return fail('This is a "Web application" client. Create an OAuth client of type "Desktop app" instead and download that JSON.');
    writeSecret(CREDS_FILE, j);
    cachedClient = null;
    return ok(`Saved credentials to ${CREDS_FILE}. Next: run auth_login.`);
  })
);

server.registerTool(
  "auth_login",
  {
    title: "Sign in to Google",
    description:
      "Start the Google sign-in flow. Opens the browser to Google's consent page and listens on a local loopback port for the redirect (up to 10 minutes). Returns the sign-in URL immediately; give it to the user if the browser didn't open, then call auth_status after they finish.",
    inputSchema: {},
  },
  wrap(async () => {
    const creds = loadClientCredentials();
    if (!creds) return fail(`No OAuth client credentials. Save the Desktop-app client JSON to ${CREDS_FILE} or call auth_import_credentials.`);
    if (pendingLogin) {
      return ok({ message: "A sign-in is already waiting. Open this URL to finish it.", url: pendingLogin.url });
    }

    const srv = http.createServer();
    await new Promise((res, rej) => srv.listen(0, "127.0.0.1", res).on("error", rej));
    const port = srv.address().port;
    const redirectUri = `http://127.0.0.1:${port}`;
    const client = new OAuth2Client(creds.client_id, creds.client_secret, redirectUri);
    const state = Math.random().toString(36).slice(2);
    const url = client.generateAuthUrl({ access_type: "offline", prompt: "consent", scope: SCOPES, state });

    const finish = () => {
      clearTimeout(timer);
      srv.close();
      pendingLogin = null;
    };
    const timer = setTimeout(finish, 10 * 60 * 1000);
    srv.on("request", async (req, res) => {
      const u = new URL(req.url, redirectUri);
      if (u.pathname !== "/") {
        res.writeHead(404).end();
        return;
      }
      const page = (msg) => {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(`<html><body style="font-family:sans-serif;padding:40px"><h2>${msg}</h2><p>Kamu bisa menutup tab ini dan kembali ke Claude.</p></body></html>`);
      };
      if (u.searchParams.get("state") !== state) return page("Sign-in gagal: state tidak cocok.");
      if (u.searchParams.get("error")) {
        page(`Sign-in dibatalkan: ${u.searchParams.get("error")}`);
        return finish();
      }
      try {
        const { tokens } = await client.getToken(u.searchParams.get("code"));
        const prev = readJson(TOKEN_FILE) || {};
        writeSecret(TOKEN_FILE, { ...tokens, refresh_token: tokens.refresh_token || prev.refresh_token });
        cachedClient = null;
        page("✅ Berhasil masuk ke Google Forms connector.");
      } catch (e) {
        page(`Sign-in gagal: ${e.message}`);
      }
      finish();
    });

    pendingLogin = { url };
    const opened = openBrowser(url);
    return ok({
      message: opened
        ? "Opened the Google sign-in page in the browser. After the user approves, call auth_status to confirm."
        : "Could not open a browser automatically. Ask the user to open this URL, approve, then call auth_status.",
      url,
    });
  })
);

server.registerTool(
  "auth_logout",
  {
    title: "Sign out of Google",
    description: "Revoke and delete the saved Google sign-in token.",
    inputSchema: {},
  },
  wrap(async () => {
    const token = readJson(TOKEN_FILE);
    if (token) {
      try {
        const creds = loadClientCredentials();
        if (creds) await new OAuth2Client(creds.client_id, creds.client_secret).revokeToken(token.refresh_token || token.access_token);
      } catch {}
      fs.rmSync(TOKEN_FILE, { force: true });
    }
    cachedClient = null;
    return ok("Signed out.");
  })
);

// ---- forms: read

server.registerTool(
  "list_forms",
  {
    title: "List Google Forms",
    description: "List Google Forms in the user's Drive, newest first. Optionally filter by name.",
    inputSchema: {
      name_contains: z.string().optional().describe("Only forms whose name contains this text"),
      limit: z.number().int().min(1).max(200).optional().describe("Max results (default 25)"),
    },
    annotations: { readOnlyHint: true },
  },
  wrap(async ({ name_contains, limit }) => {
    let q = "mimeType='application/vnd.google-apps.form' and trashed=false";
    if (name_contains) q += ` and name contains '${name_contains.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
    const { data } = await driveClient().files.list({
      q,
      pageSize: limit ?? 25,
      orderBy: "modifiedTime desc",
      fields: "files(id,name,modifiedTime,createdTime,owners(emailAddress))",
      includeItemsFromAllDrives: true,
      supportsAllDrives: true,
    });
    return ok(
      (data.files || []).map((f) => ({
        formId: f.id,
        name: f.name,
        modified: f.modifiedTime,
        owner: f.owners?.[0]?.emailAddress,
        editUrl: `https://docs.google.com/forms/d/${f.id}/edit`,
      }))
    );
  })
);

server.registerTool(
  "get_form",
  {
    title: "Get form structure",
    description:
      "Get a form's title, settings, links and every item with its index, itemId, type, options and questionId. Accepts a form ID or edit URL.",
    inputSchema: {
      form: z.string().describe("Form ID or edit URL"),
      raw: z.boolean().optional().describe("Return the raw Forms API object instead of the simplified view"),
    },
    annotations: { readOnlyHint: true },
  },
  wrap(async ({ form, raw }) => {
    const { data } = await formsClient().forms.get({ formId: parseFormId(form) });
    return ok(raw ? data : summarizeForm(data));
  })
);

// ---- forms: write

server.registerTool(
  "create_form",
  {
    title: "Create a Google Form",
    description:
      "Create a new Google Form (or quiz) with an optional description and questions. The form is published and accepting responses unless publish=false.",
    inputSchema: {
      title: z.string().describe("Form title shown to respondents"),
      document_title: z.string().optional().describe("File name in Drive (defaults to title)"),
      description: z.string().optional(),
      is_quiz: z.boolean().optional().describe("Make it a quiz (enables points and correct answers)"),
      questions: z.array(questionSchema).optional(),
      publish: z.boolean().optional().describe("Publish and accept responses (default true)"),
    },
  },
  wrap(async ({ title, document_title, description, is_quiz, questions = [], publish = true }) => {
    const fc = formsClient();
    const { data: created } = await fc.forms.create({
      unpublished: true,
      requestBody: { info: { title, documentTitle: document_title || title } },
    });
    const formId = created.formId;
    const requests = [];
    if (description) requests.push({ updateFormInfo: { info: { description }, updateMask: "description" } });
    if (is_quiz) requests.push({ updateSettings: { settings: { quizSettings: { isQuiz: true } }, updateMask: "quizSettings.isQuiz" } });
    questions.forEach((q, i) => requests.push({ createItem: { item: buildItem(q), location: { index: i } } }));
    if (requests.length) await fc.forms.batchUpdate({ formId, requestBody: { requests } });
    if (publish)
      await fc.forms.setPublishSettings({
        formId,
        requestBody: { publishSettings: { publishState: { isPublished: true, isAcceptingResponses: true } }, updateMask: "publishState" },
      });
    const { data } = await fc.forms.get({ formId });
    const s = summarizeForm(data);
    return ok({ ...s, items: undefined, questionCount: s.items.length });
  })
);

server.registerTool(
  "add_questions",
  {
    title: "Add questions",
    description: "Add one or more questions/sections to an existing form, at the end or starting at a given index.",
    inputSchema: {
      form: z.string().describe("Form ID or edit URL"),
      questions: z.array(questionSchema).min(1),
      at_index: z.number().int().min(0).optional().describe("Insert starting at this position (default: end)"),
    },
  },
  wrap(async ({ form, questions, at_index }) => {
    const formId = parseFormId(form);
    const start = at_index ?? (await itemCount(formId));
    const requests = questions.map((q, i) => ({ createItem: { item: buildItem(q), location: { index: start + i } } }));
    await formsClient().forms.batchUpdate({ formId, requestBody: { requests } });
    return ok(`Added ${questions.length} item(s) starting at index ${start}.`);
  })
);

server.registerTool(
  "update_question",
  {
    title: "Replace a question",
    description:
      "Replace the item at a given index with a new definition (use get_form first to find the index). Existing responses to the old question stay in the response history.",
    inputSchema: {
      form: z.string().describe("Form ID or edit URL"),
      index: z.number().int().min(0),
      question: questionSchema,
    },
  },
  wrap(async ({ form, index, question }) => {
    const formId = parseFormId(form);
    const { data } = await formsClient().forms.get({ formId });
    const existing = data.items?.[index];
    if (!existing) return fail(`No item at index ${index}.`);
    const item = { ...buildItem(question), itemId: existing.itemId };
    // keep questionId when type family is unchanged so response history lines up
    const oldQ = existing.questionItem?.question;
    if (oldQ && item.questionItem) item.questionItem.question.questionId = oldQ.questionId;
    try {
      await formsClient().forms.batchUpdate({
        formId,
        requestBody: { requests: [{ updateItem: { item, location: { index }, updateMask: "*" } }] },
      });
    } catch (e) {
      // type change not allowed in place → delete and recreate
      await formsClient().forms.batchUpdate({
        formId,
        requestBody: {
          requests: [
            { deleteItem: { location: { index } } },
            { createItem: { item: buildItem(question), location: { index } } },
          ],
        },
      });
      return ok(`Replaced item ${index} (recreated because the type changed: ${e.message}).`);
    }
    return ok(`Updated item ${index}.`);
  })
);

server.registerTool(
  "move_item",
  {
    title: "Move a question",
    description: "Move an item from one index to another.",
    inputSchema: { form: z.string(), from_index: z.number().int().min(0), to_index: z.number().int().min(0) },
  },
  wrap(async ({ form, from_index, to_index }) => {
    await formsClient().forms.batchUpdate({
      formId: parseFormId(form),
      requestBody: { requests: [{ moveItem: { originalLocation: { index: from_index }, newLocation: { index: to_index } } }] },
    });
    return ok(`Moved item ${from_index} → ${to_index}.`);
  })
);

server.registerTool(
  "delete_items",
  {
    title: "Delete questions",
    description: "Delete one or more items by index (use get_form first). Destructive: confirm with the user before calling.",
    inputSchema: { form: z.string(), indexes: z.array(z.number().int().min(0)).min(1) },
    annotations: { destructiveHint: true },
  },
  wrap(async ({ form, indexes }) => {
    const sorted = [...new Set(indexes)].sort((a, b) => b - a); // delete from the end so indexes stay valid
    await formsClient().forms.batchUpdate({
      formId: parseFormId(form),
      requestBody: { requests: sorted.map((index) => ({ deleteItem: { location: { index } } })) },
    });
    return ok(`Deleted item(s) at index ${sorted.reverse().join(", ")}.`);
  })
);

server.registerTool(
  "update_form_settings",
  {
    title: "Update form info & settings",
    description:
      "Change the title, description, quiz mode, email collection, or whether the form is published / accepting responses.",
    inputSchema: {
      form: z.string(),
      title: z.string().optional(),
      description: z.string().optional(),
      is_quiz: z.boolean().optional(),
      email_collection: z
        .enum(["DO_NOT_COLLECT", "VERIFIED", "RESPONDER_INPUT"])
        .optional()
        .describe("Collect respondent emails"),
      published: z.boolean().optional().describe("Publish/unpublish the form"),
      accepting_responses: z.boolean().optional().describe("Open or close the form for responses"),
    },
  },
  wrap(async ({ form, title, description, is_quiz, email_collection, published, accepting_responses }) => {
    const formId = parseFormId(form);
    const fc = formsClient();
    const requests = [];
    const infoMask = [];
    const info = {};
    if (title != null) (info.title = title), infoMask.push("title");
    if (description != null) (info.description = description), infoMask.push("description");
    if (infoMask.length) requests.push({ updateFormInfo: { info, updateMask: infoMask.join(",") } });
    const settingsMask = [];
    const settings = {};
    if (is_quiz != null) (settings.quizSettings = { isQuiz: is_quiz }), settingsMask.push("quizSettings.isQuiz");
    if (email_collection) (settings.emailCollectionType = email_collection), settingsMask.push("emailCollectionType");
    if (settingsMask.length) requests.push({ updateSettings: { settings, updateMask: settingsMask.join(",") } });
    if (requests.length) await fc.forms.batchUpdate({ formId, requestBody: { requests } });
    if (published != null || accepting_responses != null) {
      const publishState = {
        isPublished: published ?? true,
        isAcceptingResponses: published === false ? false : accepting_responses ?? true,
      };
      await fc.forms.setPublishSettings({
        formId,
        requestBody: { publishSettings: { publishState }, updateMask: "publishState" },
      });
    }
    const { data } = await fc.forms.get({ formId });
    const s = summarizeForm(data);
    return ok({ ...s, items: undefined });
  })
);

server.registerTool(
  "batch_update_raw",
  {
    title: "Advanced: raw batchUpdate",
    description:
      "Send raw Google Forms API batchUpdate requests for edits the simpler tools don't cover (images, videos, choice navigation, etc.). See https://developers.google.com/forms/api/reference/rest/v1/forms/batchUpdate",
    inputSchema: {
      form: z.string(),
      requests: z.array(z.record(z.string(), z.any())).min(1),
    },
  },
  wrap(async ({ form, requests }) => {
    const { data } = await formsClient().forms.batchUpdate({
      formId: parseFormId(form),
      requestBody: { requests, includeFormInResponse: false },
    });
    return ok(data);
  })
);

// ---- responses

server.registerTool(
  "get_responses",
  {
    title: "Get form responses",
    description:
      "Fetch responses as a table: one row per submission, one column per question (labelled with the question title). Supports a 'since' date filter and a row limit. For large forms prefer export_responses_csv.",
    inputSchema: {
      form: z.string().describe("Form ID or edit URL"),
      since: z.string().optional().describe("Only responses submitted at/after this date-time (ISO or YYYY-MM-DD)"),
      limit: z.number().int().min(1).max(5000).optional().describe("Return at most this many (latest) rows; default 500"),
    },
    annotations: { readOnlyHint: true },
  },
  wrap(async ({ form, since, limit }) => {
    const formId = parseFormId(form);
    const { data: f } = await formsClient().forms.get({ formId });
    const responses = await fetchAllResponses(formId, since);
    const table = flattenResponses(f, responses);
    const max = limit ?? 500;
    return ok({
      formTitle: f.info?.title,
      totalResponses: table.rows.length,
      returned: Math.min(max, table.rows.length),
      truncated: table.rows.length > max,
      columns: table.columns,
      rows: table.rows.slice(-max),
    });
  })
);

server.registerTool(
  "summarize_responses",
  {
    title: "Summarize responses",
    description:
      "Compute per-question statistics: counts and percentages per option for choice/grid questions, min/max/mean/median for scales and ratings, and a sample of text answers. Use this for analysis instead of pulling every row.",
    inputSchema: {
      form: z.string(),
      since: z.string().optional(),
      text_sample: z.number().int().min(0).max(200).optional().describe("How many text answers to include per open question (default 30)"),
    },
    annotations: { readOnlyHint: true },
  },
  wrap(async ({ form, since, text_sample }) => {
    const formId = parseFormId(form);
    const { data: f } = await formsClient().forms.get({ formId });
    const responses = await fetchAllResponses(formId, since);
    const n = responses.length;
    const sampleN = text_sample ?? 30;
    const pct = (c) => (n ? Math.round((c / n) * 1000) / 10 : 0);
    const values = (qid) =>
      responses.map((r) => r.answers?.[qid]?.textAnswers?.answers?.map((a) => a.value) || []);

    const countOptions = (qid, options) => {
      const counts = Object.fromEntries((options || []).map((o) => [o, 0]));
      let answered = 0;
      for (const vs of values(qid)) {
        if (vs.length) answered++;
        for (const v of vs) counts[v] = (counts[v] || 0) + 1;
      }
      return {
        answered,
        skipped: n - answered,
        counts: Object.entries(counts)
          .map(([option, count]) => ({ option, count, percentOfResponses: pct(count) }))
          .sort((a, b) => b.count - a.count),
      };
    };

    const questions = [];
    for (const it of f.items || []) {
      const q = it.questionItem?.question;
      if (q) {
        const base = { title: it.title, questionId: q.questionId };
        if (q.choiceQuestion) {
          questions.push({
            ...base,
            type: "choice",
            ...countOptions(q.questionId, q.choiceQuestion.options?.filter((o) => !o.isOther).map((o) => o.value)),
          });
        } else if (q.scaleQuestion || q.ratingQuestion) {
          const nums = values(q.questionId).flat().map(Number).filter((x) => !Number.isNaN(x)).sort((a, b) => a - b);
          const mean = nums.length ? nums.reduce((s, x) => s + x, 0) / nums.length : null;
          const mid = Math.floor(nums.length / 2);
          questions.push({
            ...base,
            type: q.scaleQuestion ? "linear_scale" : "rating",
            range: q.scaleQuestion ? [q.scaleQuestion.low, q.scaleQuestion.high] : [1, q.ratingQuestion.ratingScaleLevel],
            answered: nums.length,
            mean: mean == null ? null : Math.round(mean * 100) / 100,
            median: nums.length ? (nums.length % 2 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2) : null,
            min: nums[0] ?? null,
            max: nums.at(-1) ?? null,
            distribution: countOptions(q.questionId).counts.sort((a, b) => Number(a.option) - Number(b.option)),
          });
        } else {
          const vs = values(q.questionId).filter((v) => v.length).map((v) => v.join("; "));
          questions.push({
            ...base,
            type: q.textQuestion ? (q.textQuestion.paragraph ? "paragraph" : "short_text") : q.dateQuestion ? "date" : q.timeQuestion ? "time" : "other",
            answered: vs.length,
            skipped: n - vs.length,
            sample: vs.slice(-sampleN),
          });
        }
      } else if (it.questionGroupItem) {
        const cols = it.questionGroupItem.grid?.columns?.options?.map((o) => o.value);
        questions.push({
          title: it.title,
          type: "grid",
          rows: it.questionGroupItem.questions.map((r) => ({ row: r.rowQuestion?.title, ...countOptions(r.questionId, cols) })),
        });
      }
    }

    const out = {
      formTitle: f.info?.title,
      totalResponses: n,
      firstResponse: responses[0]?.lastSubmittedTime ?? null,
      lastResponse: responses.at(-1)?.lastSubmittedTime ?? null,
      questions,
    };
    if (f.settings?.quizSettings?.isQuiz) {
      const scores = responses.map((r) => r.totalScore).filter((x) => x != null);
      out.quiz = {
        graded: scores.length,
        averageScore: scores.length ? Math.round((scores.reduce((s, x) => s + x, 0) / scores.length) * 100) / 100 : null,
        maxScore: scores.length ? Math.max(...scores) : null,
        minScore: scores.length ? Math.min(...scores) : null,
      };
    }
    return ok(out);
  })
);

server.registerTool(
  "export_responses_csv",
  {
    title: "Export responses to CSV",
    description:
      "Export all responses to a CSV file (UTF-8, opens in Excel/Google Sheets). Writes to output_path on this computer if given; otherwise returns the CSV text.",
    inputSchema: {
      form: z.string(),
      output_path: z.string().optional().describe("Where to save the .csv on this computer, e.g. ~/Downloads/responses.csv"),
      since: z.string().optional(),
    },
  },
  wrap(async ({ form, output_path, since }) => {
    const formId = parseFormId(form);
    const { data: f } = await formsClient().forms.get({ formId });
    const responses = await fetchAllResponses(formId, since);
    const { columns, rows } = flattenResponses(f, responses);
    const csv = toCsv(columns, rows);
    if (output_path) {
      const p = path.resolve(output_path.replace(/^~(?=$|[\\/])/, os.homedir()));
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, csv, "utf8");
      return ok({ savedTo: p, rows: rows.length, columns: columns.length });
    }
    return ok(csv);
  })
);

// ---------------------------------------------------------------- start

const transport = new StdioServerTransport();
await server.connect(transport);
