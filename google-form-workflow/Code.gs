/**
 * Artist submissions from a Google Form into Sanity drafts.
 *
 * Version 1 handles press and feature items (newsItem drafts). Profile updates and artworks are
 * flagged "Needs review" and the admin is emailed, so nothing is lost while those are built.
 *
 * Nothing is published. Email addresses are never written to Sanity.
 * Secrets live in Script Properties (see README.md), never in this file.
 */

const SHEET = {
  responses: 'Form responses 1',
  allowlist: 'Allowlist',
  log: 'Log',
};

const API_VERSION = 'v2021-06-07';
const MAX = { title: 200, source: 120, details: 4000, link: 300 };

// ---------------------------------------------------------------- setup

/** Run once from the Apps Script editor after setting Script Properties. Creates the triggers. */
function setupTriggers() {
  ScriptApp.getProjectTriggers().forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('onFormSubmit').forSpreadsheet(SpreadsheetApp.getActive()).onFormSubmit().create();
  ScriptApp.newTrigger('processPending').timeBased().everyMinutes(15).create();
  ScriptApp.newTrigger('sendInvites').timeBased().everyDays(1).atHour(9).create();
}

// ---------------------------------------------------------------- entry points

/** Installable trigger: a new response was added to the sheet. */
function onFormSubmit(e) {
  const sheet = SpreadsheetApp.getActive().getSheetByName(SHEET.responses);
  processRow(sheet, e.range.getRow());
}

/** Time trigger: retry rows that failed earlier (their status is not "Done" and not "Rejected"). */
function processPending() {
  const sheet = SpreadsheetApp.getActive().getSheetByName(SHEET.responses);
  const cols = headerMap(sheet);
  const last = sheet.getLastRow();
  for (let row = 2; row <= last; row++) {
    const status = String(sheet.getRange(row, cols.status).getValue() || '');
    if (status === '' || status.startsWith('Error')) processRow(sheet, row);
  }
}

// ---------------------------------------------------------------- processing

function processRow(sheet, row) {
  const cols = headerMap(sheet);
  const values = sheet.getRange(row, 1, 1, sheet.getLastColumn()).getValues()[0];
  const get = (name) => (cols[name.toLowerCase()] ? String(values[cols[name.toLowerCase()] - 1] ?? '').trim() : '');
  const setStatus = (text) => sheet.getRange(row, cols.status).setValue(text);

  const email = get('Email address').toLowerCase();
  const who = lookupAllowlist(email);
  if (!who) {
    setStatus('Rejected: not on allowlist');
    log(email, 'rejected', 'not on allowlist');
    notifyAdmin(`Unknown sender: ${email}`, 'A form response came from an address that is not on the Allowlist. Add it there if it is an approved artist.');
    return;
  }

  const type = get('Type');
  if (type !== 'Press or feature') {
    setStatus('Needs review: not automated yet');
    log(email, 'needs review', type);
    notifyAdmin(`Needs review: ${type || 'unknown type'}`, `Row ${row} from ${email} (${who.memberId}) needs a manual Studio update.`);
    return;
  }

  const parsed = parsePress(get, cols, values);
  if (parsed.error) {
    setStatus(`Error: ${parsed.error}`);
    log(email, 'invalid', parsed.error);
    return;
  }

  try {
    const id = `drafts.newsItem-${Utilities.getUuid().slice(0, 12)}`;
    const doc = { _id: id, _type: 'newsItem', ...parsed.doc };
    if (isDryRun()) {
      log(email, 'dry run', JSON.stringify(doc));
      setStatus('Done (dry run)');
      return;
    }
    sanityMutate([{ createIfNotExists: doc }]);
    setStatus(`Done: ${id}`);
    log(email, 'created draft', id);
    MailApp.sendEmail(email, 'We received your submission', `Thank you. "${parsed.doc.title}" has been received and will be reviewed before it appears on the site.`);
  } catch (err) {
    setStatus(`Error: ${String(err.message || err).slice(0, 200)}`);
    log(email, 'error', String(err));
  }
}

/** Turns one row into a newsItem: title, outlet, date and an https link. Anything else is an error. */
function parsePress(get, cols, values) {
  const title = get('Title').slice(0, MAX.title);
  if (!title) return { error: 'title is required' };
  const url = get('Link');
  if (!/^https:\/\/[^\s]+$/i.test(url) || url.length > MAX.link) return { error: 'link must be a full https address' };
  const source = get('Source').slice(0, MAX.source);
  const rawDate = cols.date ? values[cols.date - 1] : null;
  const date = rawDate instanceof Date ? Utilities.formatDate(rawDate, Session.getScriptTimeZone(), 'yyyy-MM-dd') : '';
  return { doc: { title, url, ...(source ? { source } : {}), ...(date ? { date } : {}) } };
}

// ---------------------------------------------------------------- allowlist

/** Returns { memberId, active } for an approved email, or null. */
function lookupAllowlist(email) {
  if (!email) return null;
  const sheet = SpreadsheetApp.getActive().getSheetByName(SHEET.allowlist);
  const rows = sheet.getDataRange().getValues();
  const [head, ...data] = rows;
  const e = head.indexOf('email');
  const m = head.indexOf('memberId');
  const a = head.indexOf('active');
  const hit = data.find((r) => String(r[e]).trim().toLowerCase() === email);
  if (!hit) return null;
  const active = String(hit[a]).toUpperCase() === 'TRUE';
  return active ? { memberId: String(hit[m]).trim() } : null;
}

// ---------------------------------------------------------------- invites

const INVITE_MAX_PER_RUN = 50;

/**
 * Daily trigger. Emails the artwork-submission form link to each active allowlisted artist
 * whose inviteSentAt is empty, then stamps inviteSentAt. Uses MailApp (the sheet owner's Google
 * account), so no third-party email service is needed.
 */
function sendInvites() {
  const formUrl = PropertiesService.getScriptProperties().getProperty('FORM_URL');
  if (!formUrl || !/^https:\/\//.test(formUrl)) throw new Error('FORM_URL script property must be an https link to the form');
  const sheet = SpreadsheetApp.getActive().getSheetByName(SHEET.allowlist);
  const rows = sheet.getDataRange().getValues();
  const head = rows[0];
  const e = head.indexOf('email');
  const m = head.indexOf('memberId');
  const a = head.indexOf('active');
  const n = head.indexOf('name');
  const s = head.indexOf('inviteSentAt');
  if ([e, m, a, s].some((i) => i < 0)) throw new Error('Allowlist needs columns: email, memberId, active, name, inviteSentAt');

  const dry = isDryRun();
  let quota = MailApp.getRemainingDailyQuota();
  let sent = 0;
  for (let i = 1; i < rows.length && sent < INVITE_MAX_PER_RUN; i++) {
    const r = rows[i];
    const email = String(r[e]).trim().toLowerCase();
    if (!email || String(r[a]).toUpperCase() !== 'TRUE' || r[s]) continue;
    if (!dry && quota <= 0) { log('', 'invites paused', 'daily mail quota reached'); break; }

    const name = n >= 0 ? String(r[n]).trim() : '';
    const greeting = name ? `Hello ${name},` : 'Hello,';
    const body = [
      greeting,
      '',
      'Thank you for being part of the Indian American Artists Association.',
      'You can now add your artworks and press through this form:',
      formUrl,
      '',
      'Please sign in with the Google account this email was sent to. Submissions are reviewed before they appear on the site.',
      '',
      'If you did not expect this email, reply and let us know.',
    ].join('\n');

    if (dry) {
      log(email, 'dry run invite', String(r[m]));
    } else {
      MailApp.sendEmail(email, 'Add your artworks to the IAAA website', body);
      sheet.getRange(i + 1, s + 1).setValue(new Date());
      log(email, 'invite sent', String(r[m]));
      quota--;
    }
    sent++;
  }
}

// ---------------------------------------------------------------- Sanity

function sanityMutate(mutations) {
  const p = PropertiesService.getScriptProperties();
  const projectId = p.getProperty('SANITY_PROJECT_ID');
  const dataset = p.getProperty('SANITY_DATASET') || 'production';
  const token = p.getProperty('SANITY_API_WRITE_TOKEN');
  if (!projectId || !token) throw new Error('Script properties SANITY_PROJECT_ID and SANITY_API_WRITE_TOKEN are not set');
  const url = `https://${projectId}.api.sanity.io/${API_VERSION}/data/mutate/${dataset}?returnIds=true`;
  const res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: `Bearer ${token}` },
    payload: JSON.stringify({ mutations }),
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) throw new Error(`Sanity ${res.getResponseCode()}: ${res.getContentText().slice(0, 200)}`);
  return JSON.parse(res.getContentText());
}

// ---------------------------------------------------------------- helpers

function headerMap(sheet) {
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  return headers.reduce((acc, h, i) => ((acc[String(h).trim().toLowerCase()] = i + 1), acc), {});
}

function isDryRun() {
  return PropertiesService.getScriptProperties().getProperty('DRY_RUN') !== 'false';
}

function log(email, action, detail) {
  const sheet = SpreadsheetApp.getActive().getSheetByName(SHEET.log);
  sheet.appendRow([new Date(), email, action, String(detail).slice(0, 500)]);
}

function notifyAdmin(subject, body) {
  const to = PropertiesService.getScriptProperties().getProperty('ADMIN_EMAIL');
  if (to) MailApp.sendEmail(to, `[IAAA] ${subject}`, body);
}
