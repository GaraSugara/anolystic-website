/**
 * Backend voting Anolystic Design DAO (gratis, Google Sheets)
 * ------------------------------------------------------------
 * Tempel seluruh isi file ini ke Google Apps Script yang terhubung
 * dengan Google Sheet voting. Panduan lengkap: PANDUAN_VOTING.txt
 *
 * Script ini hanya MENYIMPAN suara. Pengecekan tanda tangan dan
 * penghitungan hak suara dilakukan oleh voting.html langsung dari
 * blockchain, jadi baris palsu yang masuk ke sheet tidak akan dihitung.
 */

const SHEET_NAME = 'Votes';
const MESSAGE_PREFIX = 'Anolystic Design DAO - suara\n';

function sheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME);
    sh.appendRow(['receivedAt', 'proposal', 'address', 'choice', 'message', 'signature']);
    sh.setFrozenRows(1);
  }
  return sh;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// Menerima suara dari voting.html
function doPost(e) {
  let d;
  try { d = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: 'format tidak valid' }); }

  const valid = d
    && typeof d.proposal === 'string' && /^[a-z0-9-]{1,64}$/.test(d.proposal)
    && typeof d.address === 'string' && /^0x[0-9a-fA-F]{40}$/.test(d.address)
    && typeof d.signature === 'string' && /^0x[0-9a-fA-F]{130}$/.test(d.signature)
    && Number.isInteger(d.choice) && d.choice >= 1 && d.choice <= 50
    && typeof d.message === 'string' && d.message.length <= 1000 && d.message.indexOf(MESSAGE_PREFIX) === 0;
  if (!valid) return json_({ ok: false, error: 'data suara tidak valid' });

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    sheet_().appendRow([new Date().toISOString(), d.proposal, d.address.toLowerCase(), d.choice, d.message, d.signature]);
  } finally {
    lock.releaseLock();
  }
  return json_({ ok: true });
}

// Memberikan daftar suara (publik): ?proposal=<id>
function doGet(e) {
  const proposal = String((e.parameter && e.parameter.proposal) || '').trim();
  const rows = sheet_().getDataRange().getValues().slice(1);
  const votes = rows
    .filter(r => !proposal || r[1] === proposal)
    .map(r => ({
      receivedAt: r[0] instanceof Date ? r[0].toISOString() : String(r[0]),
      proposal: String(r[1]),
      address: String(r[2]),
      choice: Number(r[3]),
      message: String(r[4]),
      signature: String(r[5]),
    }));
  return json_({ ok: true, proposal: proposal || null, count: votes.length, votes: votes });
}
