// MODIFIED: backend/src/config/googleAuth.js
// Adds getDriveClient() so the backend can download template files from
// Drive for placeholder detection and preview generation.
//
// IMPORTANT: share the Drive folder that contains your templates with the
// service account email (GOOGLE_SERVICE_ACCOUNT_EMAIL) as Viewer, or every
// download will fail with 404/403.

const { google } = require("googleapis");
require("dotenv").config();

function buildAuth(scopes) {
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const key = process.env.GOOGLE_PRIVATE_KEY;

  if (!email || !key) {
    throw new Error("Missing GOOGLE_SERVICE_ACCOUNT_EMAIL or GOOGLE_PRIVATE_KEY in .env");
  }

  return new google.auth.GoogleAuth({
    credentials: {
      client_email: email,
      private_key: key.replace(/\\n/g, "\n"),
    },
    scopes,
  });
}

function getSheetsClient() {
  const auth = buildAuth(["https://www.googleapis.com/auth/spreadsheets.readonly"]);
  return google.sheets({ version: "v4", auth });
}

function getDriveClient() {
  const auth = buildAuth(["https://www.googleapis.com/auth/drive.readonly"]);
  return google.drive({ version: "v3", auth });
}

module.exports = { getSheetsClient, getDriveClient };
