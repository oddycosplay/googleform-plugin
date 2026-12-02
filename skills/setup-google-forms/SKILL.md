---
name: setup-google-forms
description: >
  This skill should be used when the user wants to connect or set up Google Forms
  ("setup google forms", "hubungkan google forms", "login google forms",
  "sambungkan akun google ke forms"), or when any Google Forms tool fails with a
  missing-credentials, not-signed-in, 401 or 403 error. Guides the one-time
  Google Cloud OAuth setup and sign-in for the bundled google-forms connector.
metadata:
  version: "0.1.0"
---

# Setup Google Forms connector

Reply to the user in **Bahasa Indonesia**, plain and friendly. Never ask the user to paste a client secret or token into the chat.

## 1. Check current state

Call `auth_status` (google-forms connector) first.

- `credentialsFound: true` and `signedIn: true` → tell the user which account is connected and stop.
- `credentialsFound: true`, `signedIn: false` → go to step 3.
- `credentialsFound: false` → go to step 2.
- If the google-forms tools are not available at all, tell the user the plugin's server needs **Node.js 18+** installed on their computer (https://nodejs.org), then restart the Claude desktop app.

## 2. Create an OAuth client (one time, ~5 minutes)

Walk the user through these steps one block at a time, waiting for confirmation between blocks:

1. Open https://console.cloud.google.com/projectcreate → create a project (e.g. "Claude Google Forms").
2. Enable both APIs for that project:
   - https://console.cloud.google.com/apis/library/forms.googleapis.com → **Enable**
   - https://console.cloud.google.com/apis/library/drive.googleapis.com → **Enable**
3. Open **Google Auth Platform → Branding / OAuth consent screen** (https://console.cloud.google.com/auth/overview) → **Get started**: app name, support email, audience **External**, contact email → Create.
4. **Audience** page → under *Test users* click **Add users** and add their own Gmail address. (Optional, to avoid re-login every 7 days: click **Publish app** to move it to *In production*; Google will then show an "unverified app" warning at login, which is safe to bypass for their own app via *Advanced → Go to …*.)
5. **Clients** page → **Create client** → Application type **Desktop app** → Create → **Download JSON**.

Then ask where the downloaded file is (usually `Downloads/client_secret_….json`) and call `auth_import_credentials` with its full path. If that fails because the path is wrong, ask the user to check the file name. If the error says it is a "Web application" client, have them create a **Desktop app** client instead.

Alternative if the import tool cannot read the path: the user can save the file manually as `credentials.json` inside the folder `.google-forms-mcp` in their home folder (shown as `configDir` by `auth_status`).

## 3. Sign in

Call `auth_login`. It opens Google's sign-in page in the browser and returns the URL. Tell the user:

- Choose the same Google account added as a test user.
- If Google warns "Google hasn't verified this app", click **Advanced → Go to (app name) (unsafe)** — it is their own app.
- Tick all requested permissions, then come back to the chat.

If the browser did not open, give them the URL from the tool result. After they say they are done, call `auth_status` and confirm the connected account email. If `loginInProgress` is still true and `signedIn` false, ask whether they finished the Google page.

## 4. Confirm

Call `list_forms` with `limit: 5` to prove the connection works, show the form names, and suggest next steps: create a form, or analyze responses of an existing form.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `access_denied` / "app is being tested" | Account not added as a test user (step 2.4). |
| 403 "API has not been used / is disabled" | Enable Forms API and Drive API (step 2.2) in the same project as the client. |
| `invalid_grant` after some days | App is in *Testing* mode (tokens expire after 7 days). Run `auth_login` again, or publish the app. |
| 403 on a specific form | The signed-in account can't edit that form; ask the owner to add it as an editor. |
| Want to switch account | `auth_logout`, then `auth_login`. |
