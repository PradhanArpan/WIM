// Migrated from the corresponding WIM DOCX reference file.
// Runtime configuration is supplied by Config.gs via Script Properties.

// ============================================================
// Admin_Panel.gs  — the ingestion dashboard
//
// A password-gated page served by Apps Script. Shows every district,
// what data is held, and a button to QUEUE an ingest. The 2am trigger
// (processQueue in Ingest_Orchestrator.gs) does the actual work — the
// panel only queues jobs, so it never times out and survives closing
// the tab.
//
// SETUP
// 1. Set an admin password: Project Settings > Script Properties >
//    add ADMIN_PASS = your-chosen-password
// 2. This adds action=admin to the existing doGet. If your doGet
//    already handles action=india, MERGE the admin branch into it
//    (shown at the bottom) rather than duplicating doGet.
// 3. This legacy panel is disabled by default because its password is
//    carried in the URL. Do not enable it on a public deployment. Replace
//    it with identity-based authentication before production use.
// ============================================================

function adminPanel_(pass) {
  var real = PropertiesService.getScriptProperties().getProperty('ADMIN_PASS');
  if (!real || pass !== real) {
    return HtmlService.createHtmlOutput('<p style="font-family:sans-serif">Access denied.</p>');
  }

  var rows = sbGet_('ingest_status', 'select=*') || [];
  var jobs = sbGet_('ingest_jobs', 'select=*&order=created_at.desc&limit=15') || [];

  var html = [
    '<!doctype html><html><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<style>',
    'body{font-family:system-ui,sans-serif;margin:0;background:#0f1720;color:#e6edf3}',
    'header{background:#131c26;padding:14px 20px;border-bottom:1px solid #24313d}',
    'h1{font-size:16px;margin:0;letter-spacing:.05em}',
    '.wrap{padding:20px;max-width:1000px;margin:0 auto}',
    'table{width:100%;border-collapse:collapse;font-size:13px;margin:12px 0}',
    'th,td{text-align:left;padding:8px 10px;border-bottom:1px solid #24313d}',
    'th{color:#8aa0b2;font-weight:600;font-size:11px;text-transform:uppercase;letter-spacing:.05em}',
    '.pill{padding:2px 8px;border-radius:99px;font-size:11px}',
    '.ok{background:#12352a;color:#5fd0a0}.none{background:#3a2417;color:#e0975f}',
    '.q{background:#1d2b3a;color:#6fb2e0}',
    'button{background:#c9761f;color:#160f08;border:0;padding:6px 12px;border-radius:6px;cursor:pointer;font-weight:600;font-size:12px}',
    'button:hover{background:#e08a2a}',
    'input,select{background:#0b1219;border:1px solid #24313d;color:#e6edf3;padding:6px 8px;border-radius:6px}',
    '.add{background:#131c26;padding:14px;border-radius:8px;margin:16px 0}',
    'small{color:#8aa0b2}',
    '</style></head><body>',
    '<header><h1>WIM · INGESTION ADMIN</h1></header><div class="wrap">',
    '<p><small>The panel queues jobs. The background run (every 2 days, 2am) works through them, gently, respecting the API rate limit. Queue and walk away.</small></p>'
  ];

  // status table
  html.push('<h3>District coverage</h3><table><tr><th>District</th><th>State</th><th>Rainfall years held</th><th>Last fetched</th><th>Queue</th><th></th></tr>');
  rows.forEach(function (r) {
    var held = r.rainfall_years > 0
      ? '<span class="pill ok">' + r.rainfall_years + ' years</span>'
      : '<span class="pill none">none</span>';
    var queued = (r.queued_jobs > 0 || r.running_jobs > 0)
      ? '<span class="pill q">' + (r.running_jobs ? 'running' : r.queued_jobs + ' queued') + '</span>' : '';
    var last = r.last_fetched ? r.last_fetched.slice(0, 10) : '—';
    html.push('<tr><td>' + esc_(r.location_name) + '</td><td>' + esc_(r.state) + '</td><td>' +
      held + '</td><td><small>' + last + '</small></td><td>' + queued + '</td>' +
      '<td><form method="get"><input type="hidden" name="action" value="queue">' +
      '<input type="hidden" name="pass" value="' + esc_(pass) + '">' +
      '<input type="hidden" name="loc" value="' + esc_(r.location_id) + '">' +
      '<button>Queue ingest</button></form></td></tr>');
  });
  html.push('</table>');

  // add-a-district form
  html.push('<div class="add"><h3>Add a district</h3>',
    '<form method="get">',
    '<input type="hidden" name="action" value="adddist">',
    '<input type="hidden" name="pass" value="' + esc_(pass) + '">',
    'Name <input name="name" placeholder="Bidar, Karnataka" required> ',
    'State <input name="state" placeholder="Karnataka" required> ',
    'data.gov.in name <input name="dgi" placeholder="Bidar" required> ',
    'Lat <input name="lat" size="7"> Lon <input name="lon" size="7"> ',
    '<button>Add</button></form>',
    '<small>After adding, click Queue ingest on its row. The location_id is generated automatically.</small></div>');

  // recent jobs
  html.push('<h3>Recent jobs</h3><table><tr><th>When</th><th>District</th><th>Dataset</th><th>Status</th><th>Rows</th></tr>');
  jobs.forEach(function (j) {
    html.push('<tr><td><small>' + (j.created_at || '').slice(0, 16).replace('T', ' ') +
      '</small></td><td>' + esc_(j.location_name || j.location_id) + '</td><td>' + esc_(j.dataset) +
      '</td><td>' + esc_(j.status) + '</td><td>' + (j.rows_written || 0) + '</td></tr>');
  });
  html.push('</table></div></body></html>');

  return HtmlService.createHtmlOutput(html.join(''))
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function esc_(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
  });
}

// Queue a job (called from doGet action=queue), then redirect back.
function adminQueue_(pass, locId) {
  var real = PropertiesService.getScriptProperties().getProperty('ADMIN_PASS');
  if (pass !== real) return HtmlService.createHtmlOutput('denied');
  var d = sbGet_('ingest_districts', 'location_id=eq.' + locId + '&select=*');
  d = d && d[0];
  UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/ingest_jobs', {
    method: 'post', contentType: 'application/json',
    headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY, Prefer: 'return=minimal' },
    payload: JSON.stringify({ dataset: 'rainfall', location_id: locId,
      location_name: d ? d.location_name : locId, status: 'queued' }),
    muteHttpExceptions: true
  });
  return adminRedirect_(pass, 'Queued ' + (d ? d.location_name : locId) + '. The background run will pick it up.');
}

// Add a district to the registry.
function adminAddDistrict_(p) {
  var real = PropertiesService.getScriptProperties().getProperty('ADMIN_PASS');
  if (p.pass !== real) return HtmlService.createHtmlOutput('denied');
  var locId = 'IN.' + (p.state || 'XX').slice(0,2).toUpperCase() + '.' +
    (p.dgi || 'X').toUpperCase().replace(/[^A-Z]/g, '');
  UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/ingest_districts', {
    method: 'post', contentType: 'application/json',
    headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY, Prefer: 'return=minimal,resolution=merge-duplicates' },
    payload: JSON.stringify({ location_id: locId, location_name: p.name, state: p.state,
      dgi_name: p.dgi, latitude: parseFloat(p.lat) || null, longitude: parseFloat(p.lon) || null }),
    muteHttpExceptions: true
  });
  return adminRedirect_(p.pass, 'Added ' + p.name + '. Click Queue ingest on its row.');
}

function adminRedirect_(pass, msg) {
  return HtmlService.createHtmlOutput(
    '<p style="font-family:system-ui;padding:20px;color:#e6edf3;background:#0f1720">' + esc_(msg) +
    '<br><br><a style="color:#e08a2a" href="?action=admin&pass=' + esc_(pass) + '">Back to panel</a></p>');
}

// ============================================================
// MERGE INTO doGet — add these branches to your existing doGet(e),
// alongside the action==='india' branch:
//
//   if (p.action === 'admin')   return adminPanel_(p.pass);
//   if (p.action === 'queue')   return adminQueue_(p.pass, p.loc);
//   if (p.action === 'adddist') return adminAddDistrict_(p);
//
// (adminPanel_ etc. return HtmlOutput, so doGet must return them
//  directly — they are not passed through jsonResponse.)
// ============================================================
