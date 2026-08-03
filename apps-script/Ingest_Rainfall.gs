// Migrated from the corresponding WIM DOCX reference file.
// Runtime configuration is supplied by Config.gs via Script Properties.

 // ============================================================
// Ingest_Rainfall.gs  — the first loader into `observations`
//
// Fetches settled rainfall history from data.gov.in for the eight
// KMEA districts, validates, and writes ONLY complete rows to the
// observations table. Stores BOTH daily values and the annual total.
//
// This is the template every future loader follows: fetch slowly,
// validate hard, write complete-only, key by the stable location_id.
//
// Run manually. Completed years never change, so once stored they
// are permanent; only the current year needs re-running periodically.
// ============================================================

var OBS_RAIN_RESOURCE = '6c05cd1b-ed59-40c2-bc31-e314f39c6971';
var OBS_YEARS_BACK = 35;              // how far to reach
var OBS_MIN_DAYS_COMPLETE = 360;      // a year with fewer days is 'partial'
var OBS_RAIN_MIN = 50, OBS_RAIN_MAX = 6000;  // sane annual bounds (mm)

// ---- main entry: ingest all KMEA districts, all years, both agencies ----
function ingestRainfallHistory() {
  var districts = kmeaDistricts_();
  var thisYear = new Date().getFullYear();
  var summary = { complete: 0, partial: 0, skipped: 0 };

  districts.forEach(function (d) {
    ['IMD GRID MODEL', 'NRSC VIC MODEL'].forEach(function (agency) {
      var label = agency === 'IMD GRID MODEL' ? 'IMD gridded' : 'NRSC VIC';
      var conf = agency === 'IMD GRID MODEL' ? 'authoritative' : 'modelled';

      for (var y = thisYear; y >= thisYear - OBS_YEARS_BACK; y--) {
        // skip if we already hold a complete annual for this cell
        if (haveComplete_('rainfall', d.location_id, y + '-01-01', 'annual', label)) {
          summary.skipped++;
          continue;
        }

        var d2;
        try {
          d2 = queryDgi(OBS_RAIN_RESOURCE, {
            State: 'Karnataka', District: d.dgi_name,
            Year: String(y), Agency_name: agency
          }, 2000);
        } catch (e) { Utilities.sleep(2000); continue; }

        var recs = (d2 && d2.records) || [];
        if (!recs.length) { Utilities.sleep(800); continue; }

        // build daily rows + annual sum, validating as we go
        var dailyRows = [], annual = 0, validDays = 0;
        recs.forEach(function (r) {
          var v = parseFloat(r.Avg_rainfall);
          if (isNaN(v) || v < 0) return;
          annual += v; validDays++;
          dailyRows.push({
            quantity: 'rainfall', value: Math.round(v * 100) / 100, unit: 'mm',
            location_name: d.location_name, location_id: d.location_id,
            latitude: d.latitude, longitude: d.longitude, admin_level: 'district',
            period_start: r.Date, period_end: null, granularity: 'daily',
            source: label, method: 'gridded model, district daily mean',
            confidence: conf,
            status: 'complete', raw: null
          });
        });

        var complete = validDays >= OBS_MIN_DAYS_COMPLETE &&
                       annual >= OBS_RAIN_MIN && annual <= OBS_RAIN_MAX;

        // annual row — status reflects completeness
        var annualRow = {
          quantity: 'rainfall', value: Math.round(annual * 10) / 10, unit: 'mm',
          location_name: d.location_name, location_id: d.location_id,
          latitude: d.latitude, longitude: d.longitude, admin_level: 'district',
          period_start: y + '-01-01', period_end: y + '-12-31', granularity: 'annual',
          source: label, method: 'sum of district daily means, ' + validDays + ' days',
          confidence: conf,
          status: complete ? 'complete' : 'partial', raw: null
        };

        // write: daily rows only if the year is complete (else they are
        // a partial year we do not want served), annual always (its
        // status tells the truth).
        var batch = complete ? dailyRows.concat([annualRow]) : [annualRow];
        writeObservations_(batch);

        if (complete) { summary.complete++; Logger.log('  ' + d.dgi_name + ' ' + y + ' ' + label + ': ' + annualRow.value + ' mm (' + validDays + 'd)'); }
        else { summary.partial++; }

        Utilities.sleep(1200);   // gentle on the throttled key
      }
    });
  });

  Logger.log('');
  Logger.log('Rainfall ingest done. Complete years: ' + summary.complete +
    ', partial: ' + summary.partial + ', already had: ' + summary.skipped);
}

// ---- helpers ----
function kmeaDistricts_() {
  // read the reference table via Supabase REST
  var res = supabaseGet_('kmea_districts', 'select=*');
  return res || [];
}

// haveComplete_ is defined once in Ingest_Orchestrator.gs because Apps
// Script combines every .gs file into one global namespace.

// Runtime values are supplied by Config.gs from Script Properties.
function sbUrl_() { return SUPABASE_URL; }
function sbKey_() { return SUPABASE_KEY; }

function writeObservations_(rows) {
  if (!rows.length) return;
  var url = sbUrl_() + '/rest/v1/observations?on_conflict=quantity,location_id,period_start,granularity,source';
  var key = sbKey_();
  UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: {
      apikey: key,
      Authorization: 'Bearer ' + key,
      Prefer: 'resolution=merge-duplicates,return=minimal'
    },
    payload: JSON.stringify(rows),
    muteHttpExceptions: true
  });
}

function supabaseGet_(table, query) {
  var key = sbKey_();
  var url = sbUrl_() + '/rest/v1/' + table + '?' + query;
  var res = UrlFetchApp.fetch(url, {
    headers: { apikey: key, Authorization: 'Bearer ' + key },
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) { Logger.log('supabase get ' + res.getResponseCode() + ': ' + res.getContentText().slice(0,200)); return null; }
  return JSON.parse(res.getContentText());
}

// Run this FIRST to confirm credentials resolve before ingesting.
function checkSupabaseCreds() {
  var p = PropertiesService.getScriptProperties();
  Logger.log('Script Properties present: ' + Object.keys(p.getProperties()).join(', '));
  Logger.log('resolved URL: ' + (sbUrl_() ? 'yes' : 'MISSING'));
  Logger.log('resolved key: ' + (sbKey_() ? 'yes (' + sbKey_().slice(0,6) + '...)' : 'MISSING'));
  var test = supabaseGet_('kmea_districts', 'select=location_id&limit=1');
  Logger.log('read kmea_districts: ' + (test ? 'OK (' + test.length + ' row)' : 'FAILED'));
}

// ---- what do we hold? read the coverage view ----
function showObservationsCoverage() {
  var rows = supabaseGet_('observations_coverage', 'select=*');
  if (!rows) { Logger.log('could not read coverage'); return; }
  rows.forEach(function (r) {
    Logger.log(r.quantity + ' | ' + r.location_name + ' | ' + r.source +
      ' | ' + r.granularity + ' | ' + r.complete_rows + ' complete | ' +
      (r.earliest || '?').slice(0,10) + ' to ' + (r.latest || '?').slice(0,10));
  });
}
