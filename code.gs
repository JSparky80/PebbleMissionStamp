// Mission Timestamps webhook (Google Apps Script web app)
//
// Tabs (created automatically if missing):
//   "Log"          - one row per event, newest at the bottom: Mission, Date, Label, Time. This is the
//                    master record: renaming or adding labels in the app never changes its columns.
//                    Four helper columns (Event ID, Type, Index, Mission key) sit to the right, hidden.
//   "Mission Grid" - one row per mission, one column per label. Rebuilt from "Log" after every
//                    event, so you can delete it, sort it or ignore it at any time.
// (Older "Missions" and "Events" tabs from earlier versions are no longer written to.)

const LOG_SHEET = 'Log';
const GRID_SHEET = 'Mission Grid';
const EXTRA_HEADER = 'Extra Events / Meds';
const LOG_HEADERS = ['Mission', 'Date', 'Label', 'Time', 'Event ID', 'Type', 'Index', 'Mission key'];
const C = { MISSION: 0, DATE: 1, LABEL: 2, TIME: 3, ID: 4, TYPE: 5, INDEX: 6, KEY: 7 };   // 0-based
const HELPER_FIRST_COL = 5;         // columns E:H are bookkeeping and are hidden

// Bump this whenever this script changes in a way the app depends on. The app compares it with the
// version it needs and tells the user to update their copy of the script if it is older.
const SCRIPT_VERSION = 3;

// Opening the web app URL in a browser returns this, handy for a quick check.
// ?action=info also returns the spreadsheet's address (the phone app uses it for the
// "Open spreadsheet" button in Settings).
function doGet(e) {
  if (e && e.parameter && e.parameter.action === 'info') {
    return json_({ result: 'ok', url: SpreadsheetApp.getActiveSpreadsheet().getUrl(), version: SCRIPT_VERSION });
  }
  return json_({ result: 'ok' });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  let locked = false;
  try {
    lock.waitLock(20000);          // serialise requests: no duplicate rows, no lost updates
    locked = true;

    const data = JSON.parse(e.postData.contents);
    const outcome = handle_(SpreadsheetApp.getActiveSpreadsheet(), data);
    return json_({ result: 'success', detail: outcome });
  } catch (err) {
    return json_({ result: 'error', message: String(err) });
  } finally {
    if (locked) lock.releaseLock();
  }
}

function handle_(ss, data) {
  if (data.type === 'ARCHIVE_LOG') return archive_(ss, data.id);
  if (data.type === 'CLEAR_LOG') return clear_(ss, data.id);

  const log = getLogSheet_(ss);

  // A retry of something already recorded is a no-op.
  if (isDuplicate_(log, data.id)) return 'duplicate';

  const tz = Session.getScriptTimeZone();
  const dateStr = data.date || Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  const baseMission = data.mission_id || ('Mission 1 - ' + dateStr);
  const entry = data.entry || {};
  const type = data.type;

  let label, time, index = '';
  if (type === 'MILESTONE') {
    label = String(entry.event || 'EVENT');
    time = entry.formattedTime || '';
    index = Number(entry.eventIndex);
    if (isNaN(index)) index = '';
  } else if (type === 'EXTRA_EVENT') {
    label = String(entry.event || 'EXTRA');
    time = entry.formattedTime || '';
  } else if (type === 'MISSION_COMPLETE') {
    label = 'MISSION COMPLETE';
    time = data.formattedTime || '';
  } else {
    throw new Error('Unknown type: ' + type);
  }

  const key = resolveMission_(log, baseMission, type === 'MILESTONE' && index === 0);
  const mission = displayName_(key);

  const r = log.getLastRow() + 1;
  [C.MISSION, C.DATE, C.LABEL, C.TIME, C.ID, C.TYPE, C.KEY].forEach(function (c) {
    log.getRange(r, c + 1).setNumberFormat('@');      // plain text: "3/4" or "=X" stay as typed
  });
  log.getRange(r, 1, 1, LOG_HEADERS.length)
    .setValues([[mission, dateStr, label, time, data.id || '', type, index, key]]);

  rebuildGrid_(ss, log);
  return 'recorded';
}

// "Start a new log" in the app's Settings: the current Log and Mission Grid tabs are renamed
// "... (archived <date time>)" and fresh ones are started. Nothing is ever deleted.
function archive_(ss, id) {
  const props = PropertiesService.getScriptProperties();
  if (id && props.getProperty('last_archive_id') === String(id)) return 'duplicate';   // a retry

  const stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HHmm');
  let moved = 0;
  [LOG_SHEET, GRID_SHEET].forEach(function (name) {
    const sheet = ss.getSheetByName(name);
    if (!sheet || sheet.getLastRow() < 2) return;            // empty: nothing worth keeping
    let target = name + ' (archived ' + stamp + ')';
    for (let n = 2; ss.getSheetByName(target); n++) target = name + ' (archived ' + stamp + ' ' + n + ')';
    sheet.setName(target);
    moved++;
  });
  if (id) props.setProperty('last_archive_id', String(id));
  rebuildGrid_(ss, getLogSheet_(ss));                        // fresh, empty tabs
  return moved ? 'archived' : 'nothing to archive';
}

// The same request with archiving switched off in the app's Settings: the log is emptied instead.
// This one does delete data, so it only runs when the user chose that setting.
function clear_(ss, id) {
  const props = PropertiesService.getScriptProperties();
  if (id && props.getProperty('last_archive_id') === String(id)) return 'duplicate';   // a retry

  const log = getLogSheet_(ss);
  const last = log.getLastRow();
  if (last > 1) log.deleteRows(2, last - 1);
  if (id) props.setProperty('last_archive_id', String(id));
  rebuildGrid_(ss, log);
  return last > 1 ? 'cleared' : 'nothing to clear';
}

// ---- mission naming -------------------------------------------------------

// The phone names missions "Mission 4 - 2026-12-21". The date has its own column, so the sheet
// shows just "Mission 4" (or "Mission 4 (2)"); the full name is kept as the hidden key.
function displayName_(key) {
  return String(key).replace(/ - \d{4}-\d{2}-\d{2}/, '');
}

// Events for one mission id go to its newest copy: "Mission 1 - date", then "... (2)", "... (3)".
// If the first label of a mission arrives again and the newest copy already has it (for example
// the watch's counter was reset), that is a new mission and gets the next number.
function resolveMission_(log, base, startsMission) {
  const last = log.getLastRow();
  if (last < 2) return base;
  const rows = log.getRange(2, 1, last - 1, LOG_HEADERS.length).getValues();
  let newest = null, count = 0, newestHasStart = false;
  const seen = {};
  for (let i = 0; i < rows.length; i++) {
    const m = String(rows[i][C.KEY]);
    if (m !== base && !(m.indexOf(base + ' (') === 0 && /\(\d+\)$/.test(m))) continue;
    if (!seen[m]) { seen[m] = true; count++; }
    if (m !== newest) { newest = m; newestHasStart = false; }
    if (rows[i][C.TYPE] === 'MILESTONE' && rows[i][C.INDEX] === 0) newestHasStart = true;
  }
  if (!newest) return base;
  if (startsMission && newestHasStart) return base + ' (' + (count + 1) + ')';
  return newest;
}

// ---- grid view ------------------------------------------------------------

function rebuildGrid_(ss, log) {
  const grid = getSheet_(ss, GRID_SHEET, ['Mission', 'Date', 'Status']);
  const last = log.getLastRow();
  const rows = last < 2 ? [] : log.getRange(2, 1, last - 1, LOG_HEADERS.length).getValues();

  const missions = [];                // in order of first appearance
  const byName = {};
  const columns = [];                 // label columns, in order of first appearance
  const colSeen = {};
  rows.forEach(function (row) {
    const name = String(row[C.KEY]);
    let m = byName[name];
    if (!m) { m = byName[name] = { name: displayName_(name), date: String(row[C.DATE]), status: 'ACTIVE', cells: {}, extras: [] }; missions.push(m); }
    const label = String(row[C.LABEL]), time = String(row[C.TIME]);
    if (row[C.TYPE] === 'MILESTONE') {
      let key = label;                // a label repeated inside one mission becomes "LABEL (2)"
      for (let n = 2; m.cells[key] !== undefined; n++) key = label + ' (' + n + ')';
      m.cells[key] = time;
      if (!colSeen[key]) { colSeen[key] = true; columns.push(key); }
    } else if (row[C.TYPE] === 'EXTRA_EVENT') {
      m.extras.push(label + ' (' + time + ')');
    } else if (row[C.TYPE] === 'MISSION_COMPLETE') {
      m.status = 'COMPLETE';
    }
  });

  const header = ['Mission', 'Date', 'Status'].concat(columns, [EXTRA_HEADER]);
  const body = missions.map(function (m) {
    return [m.name, m.date, m.status].concat(
      columns.map(function (k) { return m.cells[k] === undefined ? '' : m.cells[k]; }),
      [m.extras.join(' | ')]);
  });

  const all = [header].concat(body);
  grid.clearContents();
  const range = grid.getRange(1, 1, all.length, header.length);
  range.setNumberFormat('@');         // everything is text
  range.setValues(all);
}

// ---- helpers --------------------------------------------------------------

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function getSheet_(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

// The Log tab, created (or replaced, if an older layout is found) as needed. An older "Log" tab is
// kept, renamed "Log (old)", never deleted.
function getLogSheet_(ss) {
  let sheet = ss.getSheetByName(LOG_SHEET);
  if (sheet && sheet.getLastRow() > 0 && sheet.getLastColumn() > 0) {
    const have = sheet.getRange(1, 1, 1, LOG_HEADERS.length).getValues()[0].map(String);
    if (have.join('|') !== LOG_HEADERS.join('|')) {
      let name = LOG_SHEET + ' (old)';
      for (let n = 2; ss.getSheetByName(name); n++) name = LOG_SHEET + ' (old ' + n + ')';
      sheet.setName(name);
      sheet = null;
    }
  }
  if (!sheet) {
    sheet = getSheet_(ss, LOG_SHEET, LOG_HEADERS);
    sheet.hideColumns(HELPER_FIRST_COL, LOG_HEADERS.length - HELPER_FIRST_COL + 1);
  }
  return sheet;
}

function isDuplicate_(log, id) {
  const last = log.getLastRow();
  if (!id || last < 2) return false;
  return !!log.getRange(2, C.ID + 1, last - 1, 1)
    .createTextFinder(String(id)).matchEntireCell(true).findNext();
}
