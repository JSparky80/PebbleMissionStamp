# MissionStamp

A Pebble watch app for timestamping the steps of a task: a flight leg, a shift, a patient transport, a
run. Press a button (or tap the screen) to stamp each step. The times sync to a Google Sheet that lives in
**your own** Google account, so nobody else sees your data.

- Edit the step names, the quick-log buttons and what you call one run ("Mission", "Leg", "Shift"...) in the
  app's Settings.
- Hold SELECT on the watch for the menu (view log, reset the count, reset the log).
- Works offline: entries wait on the watch and send when the phone is back in range.

## Set up your spreadsheet

Do this **once, on a computer**. The Google Sheets phone app cannot set up scripts. (A phone browser in
"Desktop site" mode can, but it is fiddly.)

1. **Make your own copy of the template:** [Make a copy of the MissionStamp template](https://docs.google.com/spreadsheets/d/13fUldUAqf0YhvZMaEyBZSW7VO29Bc27lVhHQ_qK9eGc/copy)
   Sign in to Google if asked, then choose **Make a copy**.
2. In your copy, open **Extensions → Apps Script**.
3. Click **Deploy → New deployment**.
   - Click the gear next to "Select type" and choose **Web app**.
   - **Execute as:** Me
   - **Who has access:** Anyone
   - Click **Deploy**.
4. Google asks you to approve permissions. It may say *"Google hasn't verified this app"*. That is normal for
   a script you copied yourself: click **Advanced**, then **Go to (project name) (unsafe)**, then **Allow**.
5. Copy the **Web app URL** (it ends in `/exec`).
6. On your phone, open the Pebble app → MissionStamp → **Settings**, paste the URL into **Webhook URL**
   and tap **Save**.
7. Start the watch app and stamp a step. A **Log** tab and a **Mission Grid** tab appear in your sheet.

> **The web app URL works like a password.** Anyone who has it can add rows to your sheet. Do not post it
> or share it.

### Setting up without the template

1. Create a new Google Sheet.
2. Open **Extensions → Apps Script**, delete the code that is there and paste in the contents of
   [`Code.gs`](Code.gs).
3. Continue from step 3 above (Deploy → New deployment).

### What the sheet contains

- **Log**: one row per stamp (Mission, Date, Label, Time). Renaming labels never changes these columns.
- **Mission Grid**: one row per run, one column per label. It is rebuilt from the Log after every stamp, so
  you can delete it and it comes back.
- Use **Start a new log** in Settings, or **Reset log** in the watch menu, to start fresh. Switch
  **Archive the old log** on to keep the old tabs (renamed "archived"), or off to empty them for good.

## Updating the script

When the app needs a newer script, Settings shows a red notice. Your copy does not update by itself:

1. Open your spreadsheet → **Extensions → Apps Script**.
2. Select all the code, delete it and paste in the latest [`Code.gs`](Code.gs).
3. Click **Deploy → Manage deployments**, click the pencil, set **Version** to **New version**, then **Deploy**.

Your web app URL stays the same, so nothing changes in the app.

## Troubleshooting

- **Nothing reaches the sheet.** Check Settings shows your URL, it ends in `/exec`, and *Who has access* is
  **Anyone**. Opening the URL in a browser should show `{"result":"ok"}`.
- **"Open spreadsheet" is missing in Settings.** It appears after the phone has contacted your script once.
  Start the watch app with the phone connected, then reopen Settings.
- **Entries say UNSENT.** They send by themselves once the phone is in range and online.

## Privacy

MissionStamp has no server. The watch talks to your phone, and your phone talks to the script in your own
Google account. Your timestamps go nowhere else.
