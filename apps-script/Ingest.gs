// Migrated from the corresponding WIM DOCX reference file.
// Runtime configuration is supplied by Config.gs via Script Properties.

// ============================================================
// WIM-Assistant — Ingest jobs (Ingest.gs)
// Add as a NEW file. Requires Supabase.gs.
//
// VERIFIED 2026-07-21 against data.gov.in 6c05cd1b-...:
//   fields  : State, District, Date, Year, Month, Avg_rainfall, Agency_name
//   Date    : ISO 'YYYY-MM-DD' — assign directly, no parsing
//   types   : Avg_rainfall is numeric; Year and Month are STRINGS
//   total   : 3,449,903 records (all-India, ~2 decades)
//   agencies: 'IMD GRID MODEL' and 'NRSC VIC MODEL', one row each
//             per district-date. NEVER sum across agencies.
// ============================================================

var RAINFALL_RESOURCE = '6c05cd1b-ed59-40c2-bc31-e314f39c6971';

// Start narrow. Extend to all-India only after KMEA verifies.
var INGEST_DISTRICTS = [
  'Hassan', 'Tumakuru', 'Mandya', 'Mysuru',
  'Chikkamagaluru', 'Shivamogga', 'Haveri', 'Yadgir'
];
var INGEST_STATE = 'Karnataka';
var INGEST_YEARS = ['2021', '2022', '2023', '2024', '2025'];

// Both agencies are ingested, tagged separately. The UI decides
// which to show; the database keeps them distinct.
var INGEST_AGENCIES = [
  { name: 'IMD GRID MODEL',  source_code: 'DGI_IMD'  },
  { name: 'NRSC VIC MODEL',  source_code: 'DGI_NRSC' }
];

// ------------------------------------------------------------
// Main job. Cursor: "districtIndex|yearIndex|agencyIndex"
// One API call + one upsert per step, so each step is small
// and the 6-minute ceiling is never close.
// ------------------------------------------------------------
function ingestDistrictRainfall() {
  runIngestJob('district_rainfall', 'DGI_IMD', function (cursor, ingestId) {

    var p = cursor ? cursor.split('|') : ['0', '0', '0'];
    var di = parseInt(p[0], 10);
    var yi = parseInt(p[1], 10);
    var ai = parseInt(p[2], 10);

    if (di >= INGEST_DISTRICTS.length) {
      return { done: true, nextCursor: cursor, rowsUpserted: 0 };
    }

    var district = INGEST_DISTRICTS[di];
    var year     = INGEST_YEARS[yi];
    var agency   = INGEST_AGENCIES[ai];

    var r = fetchDistrictRainfall(INGEST_STATE, district, year, 2000, agency.name);

    var n = 0;
    var uniqueDates = 0;

    if (r && r.records && r.records.length) {
      var stationId = ensureStation_({
        source_code:    agency.source_code,
        external_id:    INGEST_STATE + '/' + district,
        name:           district,
        station_type:   'admin_unit',
        admin_state:    INGEST_STATE,
        admin_district: district
      });

      var paramId = getParameterId_('rainfall_mm');
      var seen = {};
      var rows = [];

      r.records.forEach(function (rec) {
        // Guard: the API can return rows for other agencies if the
        // filter is ignored. Drop anything that isn't what we asked for.
        if (rec.Agency_name !== agency.name) return;

        var v = parseFloat(rec.Avg_rainfall);
        if (isNaN(v)) return;
        if (!rec.Date) return;
        if (seen[rec.Date]) return;        // de-dupe within the response
        seen[rec.Date] = true;

        rows.push({
          station_id:   stationId,
          parameter_id: paramId,
          observed_at:  rec.Date,          // ISO, verified
          value:        v,
          qualifier:    'modelled',        // gridded / VIC output, not a gauge
          ingest_id:    ingestId
        });
      });

      uniqueDates = rows.length;
      n = sbUpsert_('observation', rows,
                    'station_id,parameter_id,observed_at');
    }

    recordCoverage_(agency.source_code, 'rainfall_mm',
                    INGEST_STATE, district, year, uniqueDates);

    Logger.log(district + ' ' + year + ' ' + agency.name +
               ': ' + uniqueDates + ' dates');

    // advance: agency -> year -> district
    ai++;
    if (ai >= INGEST_AGENCIES.length) { ai = 0; yi++; }
    if (yi >= INGEST_YEARS.length)    { yi = 0; di++; }

    var done = di >= INGEST_DISTRICTS.length;
    Utilities.sleep(300);   // be polite to data.gov.in

    return {
      rowsUpserted: n,
      nextCursor: di + '|' + yi + '|' + ai,
      done: done
    };
  });
}

// ------------------------------------------------------------
// Trigger installer. Runs every 10 minutes until the job
// completes, then you delete the trigger.
// ------------------------------------------------------------
function installRainfallTrigger() {
  ScriptApp.newTrigger('ingestDistrictRainfall')
    .timeBased()
    .everyMinutes(10)
    .create();
  Logger.log('Trigger installed: every 10 min. ' +
             'Delete it from the Triggers page once complete.');
}

function removeAllTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    ScriptApp.deleteTrigger(t);
  });
  Logger.log('All triggers removed.');
}

// ------------------------------------------------------------
// VERIFICATION — run after the job finishes.
// Compares Supabase totals against buildKmeaRainfallSheet()
// output. Two independent paths to the same numbers.
// ------------------------------------------------------------
function verifyRainfallIngest() {
  Logger.log('--- Ingest verification ---');

  var cov = sbSelect_('coverage',
    'select=admin_district,year,days_present,status,source_id' +
    '&admin_state=eq.' + INGEST_STATE + '&order=admin_district,year', 500);

  Logger.log('Coverage rows: ' + cov.length +
             ' (expect ' + (INGEST_DISTRICTS.length * INGEST_YEARS.length *
                            INGEST_AGENCIES.length) + ')');

  var byStatus = {};
  cov.forEach(function (c) {
    byStatus[c.status] = (byStatus[c.status] || 0) + 1;
  });
  Logger.log('By status: ' + JSON.stringify(byStatus));

  var partial = cov.filter(function (c) { return c.status !== 'complete'; });
  if (partial.length) {
    Logger.log('--- Non-complete district-years ---');
    partial.slice(0, 30).forEach(function (c) {
      Logger.log('  ' + c.admin_district + ' ' + c.year +
                 ' — ' + c.days_present + ' days (' + c.status + ')');
    });
  }

  Logger.log('');
  Logger.log('Now run this in the Supabase SQL Editor and compare with');
  Logger.log('the Sheet from buildKmeaRainfallSheet():');
  Logger.log('');
  Logger.log("  SELECT s.admin_district, src.code,");
  Logger.log("         EXTRACT(YEAR FROM o.observed_at)::int AS yr,");
  Logger.log("         ROUND(SUM(o.value)::numeric, 1) AS total_mm,");
  Logger.log("         COUNT(*) AS days");
  Logger.log("  FROM observation o");
  Logger.log("  JOIN station s  ON s.station_id = o.station_id");
  Logger.log("  JOIN source src ON src.source_id = s.source_id");
  Logger.log("  WHERE s.admin_state = 'Karnataka'");
  Logger.log("  GROUP BY 1,2,3 ORDER BY 1,2,3;");
}
