// Migrated from the corresponding WIM DOCX reference file.
// Runtime configuration is supplied by Config.gs via Script Properties.

// ============================================================
// WIM-Assistant — Supabase helpers (Supabase.gs)
// Add as a NEW file in the Apps Script project.
//
// Requires Script Properties:
//   SUPABASE_URL          Supabase project URL
//   SUPABASE_SERVICE_KEY  service_role key (NOT anon)
//
// Verified against data.gov.in resource 6c05cd1b-... on 2026-07-21:
//   Date field is ISO 'YYYY-MM-DD' — safe to assign directly.
// ============================================================

var BATCH_SIZE = 500;
var MAX_RUNTIME_MS = 5 * 60 * 1000;   // 5 min; Apps Script hard limit is 6

// ------------------------------------------------------------
// Config
// ------------------------------------------------------------
function sbConfig_() {
  var p = PropertiesService.getScriptProperties();
  var url = p.getProperty('SUPABASE_URL');
  var key = p.getProperty('SUPABASE_SERVICE_KEY');
  if (!url || !key) {
    throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_KEY in ' +
                    'Project Settings > Script Properties.');
  }
  return { url: url.replace(/\/$/, ''), key: key };
}

function sbHeaders_() {
  var cfg = sbConfig_();
  return {
    'apikey': cfg.key,
    'Authorization': 'Bearer ' + cfg.key,
    'Content-Type': 'application/json'
  };
}

// ------------------------------------------------------------
// Generic SELECT. filterStr is a PostgREST query string,
// e.g. "code=eq.DGI_IMD" or "source_id=eq.9&external_id=eq.KA/Hassan"
// ------------------------------------------------------------
function sbSelect_(table, filterStr, limit) {
  var cfg = sbConfig_();
  var url = cfg.url + '/rest/v1/' + table + '?' + (filterStr || '') +
            '&limit=' + (limit || 1000);
  var res = UrlFetchApp.fetch(url, {
    method: 'get',
    headers: sbHeaders_(),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() >= 300) {
    throw new Error('Supabase SELECT ' + res.getResponseCode() + ': ' +
                    res.getContentText().slice(0, 300));
  }
  return JSON.parse(res.getContentText());
}

// ------------------------------------------------------------
// INSERT returning the created row(s)
// ------------------------------------------------------------
function sbInsert_(table, rows) {
  var cfg = sbConfig_();
  var h = sbHeaders_();
  h['Prefer'] = 'return=representation';
  var res = UrlFetchApp.fetch(cfg.url + '/rest/v1/' + table, {
    method: 'post',
    headers: h,
    payload: JSON.stringify(rows),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() >= 300) {
    throw new Error('Supabase INSERT ' + res.getResponseCode() + ': ' +
                    res.getContentText().slice(0, 300));
  }
  return JSON.parse(res.getContentText());
}

// ------------------------------------------------------------
// PATCH (update) rows matching a filter
// ------------------------------------------------------------
function sbUpdate_(table, filterStr, patch) {
  var cfg = sbConfig_();
  var h = sbHeaders_();
  h['Prefer'] = 'return=minimal';
  var res = UrlFetchApp.fetch(cfg.url + '/rest/v1/' + table + '?' + filterStr, {
    method: 'patch',
    headers: h,
    payload: JSON.stringify(patch),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() >= 300) {
    throw new Error('Supabase PATCH ' + res.getResponseCode() + ': ' +
                    res.getContentText().slice(0, 300));
  }
  return true;
}

// ------------------------------------------------------------
// Batched UPSERT. Idempotent against the UNIQUE constraint,
// so re-running a failed job creates no duplicates.
// ------------------------------------------------------------
function sbUpsert_(table, rows, onConflict) {
  if (!rows || !rows.length) return 0;
  var cfg = sbConfig_();
  var total = 0;

  for (var i = 0; i < rows.length; i += BATCH_SIZE) {
    var batch = rows.slice(i, i + BATCH_SIZE);
    var h = sbHeaders_();
    h['Prefer'] = 'resolution=merge-duplicates,return=minimal';
    var url = cfg.url + '/rest/v1/' + table +
              '?on_conflict=' + encodeURIComponent(onConflict);
    var res = UrlFetchApp.fetch(url, {
      method: 'post',
      headers: h,
      payload: JSON.stringify(batch),
      muteHttpExceptions: true
    });
    if (res.getResponseCode() >= 300) {
      throw new Error('Supabase UPSERT ' + res.getResponseCode() + ': ' +
                      res.getContentText().slice(0, 300));
    }
    total += batch.length;
    Utilities.sleep(100);
  }
  return total;
}

// ============================================================
// LOOKUP CACHES
// source and parameter tables are small and static. Cache their
// id maps in script cache to avoid a round trip per ingest step.
// ============================================================

function getSourceId_(code) {
  var map = getLookupMap_('source', 'code', 'source_id', 'src_map');
  if (!map[code]) throw new Error('Unknown source code: ' + code);
  return map[code];
}

function getParameterId_(code) {
  var map = getLookupMap_('parameter', 'code', 'parameter_id', 'par_map');
  if (!map[code]) throw new Error('Unknown parameter code: ' + code);
  return map[code];
}

function getLookupMap_(table, keyCol, valCol, cacheKey) {
  var cache = CacheService.getScriptCache();
  var hit = cache.get(cacheKey);
  if (hit) return JSON.parse(hit);

  var rows = sbSelect_(table, 'select=' + keyCol + ',' + valCol, 1000);
  var map = {};
  rows.forEach(function (r) { map[r[keyCol]] = r[valCol]; });
  cache.put(cacheKey, JSON.stringify(map), 21600);   // 6h
  return map;
}

// Clear caches after seeding new sources or parameters.
function clearLookupCaches() {
  CacheService.getScriptCache().removeAll(['src_map', 'par_map']);
  Logger.log('Lookup caches cleared.');
}

// ============================================================
// HELPER 1 — ensureStation_
// Find or create a station row. Returns station_id.
// Uses an in-memory map within a single execution to avoid
// repeated lookups for the same station.
// ============================================================

var _stationCache = {};

function ensureStation_(spec) {
  // spec: { source_code, external_id, name, station_type,
  //         latitude, longitude, admin_state, admin_district,
  //         admin_block, major_basin, tributary, elevation_m,
  //         well_type, well_depth_m, aquifer_type }

  var sourceId = getSourceId_(spec.source_code);
  var memKey = sourceId + '::' + spec.external_id;
  if (_stationCache[memKey]) return _stationCache[memKey];

  var filter = 'source_id=eq.' + sourceId +
               '&external_id=eq.' + encodeURIComponent(spec.external_id) +
               '&select=station_id';
  var found = sbSelect_('station', filter, 1);

  var id;
  if (found.length) {
    id = found[0].station_id;
  } else {
    var row = {
      source_id:      sourceId,
      external_id:    spec.external_id,
      name:           spec.name || null,
      station_type:   spec.station_type || 'admin_unit',
      latitude:       spec.latitude != null ? spec.latitude : null,
      longitude:      spec.longitude != null ? spec.longitude : null,
      admin_state:    spec.admin_state || null,
      admin_district: spec.admin_district || null,
      admin_block:    spec.admin_block || null,
      major_basin:    spec.major_basin || null,
      tributary:      spec.tributary || null,
      elevation_m:    spec.elevation_m != null ? spec.elevation_m : null,
      well_type:      spec.well_type || null,
      well_depth_m:   spec.well_depth_m != null ? spec.well_depth_m : null,
      aquifer_type:   spec.aquifer_type || null
    };
    var created = sbInsert_('station', [row]);
    id = created[0].station_id;
  }

  _stationCache[memKey] = id;
  return id;
}

// ============================================================
// HELPER 2 — startIngestRun_
// Opens a provenance row. Returns ingest_id.
// ============================================================

function startIngestRun_(jobName, sourceCode, cursorStart) {
  var row = {
    source_id:    getSourceId_(sourceCode),
    job_name:     jobName,
    cursor_start: cursorStart || null,
    status:       'running'
  };
  var created = sbInsert_('ingest_run', [row]);
  return created[0].ingest_id;
}

// ============================================================
// HELPER 3 — finishIngestRun_
// Closes the provenance row.
// ============================================================

function finishIngestRun_(ingestId, status, rowsUpserted, cursorEnd, notes) {
  return sbUpdate_('ingest_run', 'ingest_id=eq.' + ingestId, {
    finished_at:   new Date().toISOString(),
    status:        status,
    rows_upserted: rowsUpserted || 0,
    cursor_end:    cursorEnd || null,
    notes:         notes || null
  });
}

// ============================================================
// HELPER 4 — recordCoverage_
// Records what was actually found for a district-year, so the
// map can distinguish "no data" from "zero rainfall".
//
// daysPresent counts UNIQUE dates, not rows — the rainfall
// resource carries two agency series per date and counting rows
// would overstate coverage.
// ============================================================

function recordCoverage_(sourceCode, paramCode, state, district,
                         year, daysPresent, daysExpected) {
  var expected = daysExpected || (isLeapYear_(year) ? 366 : 365);
  var status;
  if (daysPresent === 0)            status = 'absent';
  else if (daysPresent >= expected - 5) status = 'complete';
  else                              status = 'partial';

  var row = {
    source_id:     getSourceId_(sourceCode),
    parameter_id:  getParameterId_(paramCode),
    admin_state:   state,
    admin_district: district,
    year:          parseInt(year, 10),
    days_expected: expected,
    days_present:  daysPresent,
    status:        status,
    checked_at:    new Date().toISOString()
  };

  return sbUpsert_('coverage', [row],
    'source_id,parameter_id,admin_state,admin_district,year');
}

function isLeapYear_(y) {
  y = parseInt(y, 10);
  return (y % 4 === 0 && y % 100 !== 0) || (y % 400 === 0);
}

// ============================================================
// JOB RUNNER — checkpointed, resumable
// ============================================================

function runIngestJob(jobName, sourceCode, workFn) {
  var start = Date.now();
  var props = PropertiesService.getScriptProperties();
  var cursorKey = 'cursor_' + jobName;
  var cursor = props.getProperty(cursorKey);

  var ingestId = startIngestRun_(jobName, sourceCode, cursor);
  var rows = 0;
  _stationCache = {};   // reset per execution

  try {
    while (Date.now() - start < MAX_RUNTIME_MS) {
      var result = workFn(cursor, ingestId);
      if (!result) break;

      rows += result.rowsUpserted || 0;
      cursor = result.nextCursor;

      if (result.done) {
        props.deleteProperty(cursorKey);
        finishIngestRun_(ingestId, 'success', rows, cursor);
        Logger.log(jobName + ': COMPLETE, ' + rows + ' rows this run.');
        return;
      }
      props.setProperty(cursorKey, cursor);
    }
    finishIngestRun_(ingestId, 'partial', rows, cursor);
    Logger.log(jobName + ': paused at ' + cursor + ', ' + rows + ' rows this run.');
  } catch (e) {
    finishIngestRun_(ingestId, 'failed', rows, cursor, String(e));
    Logger.log(jobName + ': FAILED at ' + cursor + ' — ' + e);
    throw e;
  }
}

// Reset a job to start from the beginning.
function resetIngestCursor(jobName) {
  PropertiesService.getScriptProperties().deleteProperty('cursor_' + jobName);
  Logger.log('Cursor cleared for ' + jobName);
}

// ============================================================
// SMOKE TEST — run this FIRST, before any ingest.
// Verifies config, connectivity, lookups, and station creation.
// Creates one throwaway station row you can delete afterwards.
// ============================================================

function testSupabaseHelpers() {
  Logger.log('--- Supabase helper smoke test ---');

  try {
    var cfg = sbConfig_();
    Logger.log('1. Config OK — ' + cfg.url);
  } catch (e) {
    Logger.log('1. FAILED: ' + e);
    return;
  }

  try {
    var srcs = sbSelect_('source', 'select=code,source_id', 50);
    Logger.log('2. SELECT OK — ' + srcs.length + ' sources found');
    if (srcs.length !== 12) {
      Logger.log('   WARNING: expected 12 sources, got ' + srcs.length);
    }
  } catch (e) {
    Logger.log('2. FAILED: ' + e);
    return;
  }

  try {
    Logger.log('3. getSourceId_(DGI_IMD) = ' + getSourceId_('DGI_IMD'));
    Logger.log('   getParameterId_(rainfall_mm) = ' + getParameterId_('rainfall_mm'));
  } catch (e) {
    Logger.log('3. FAILED: ' + e);
    return;
  }

  try {
    var sid = ensureStation_({
      source_code: 'DGI_IMD',
      external_id: 'TEST/SmokeTest',
      name: 'Smoke Test',
      station_type: 'admin_unit',
      admin_state: 'TEST',
      admin_district: 'SmokeTest'
    });
    Logger.log('4. ensureStation_ OK — station_id ' + sid);
    var again = ensureStation_({
      source_code: 'DGI_IMD',
      external_id: 'TEST/SmokeTest',
      station_type: 'admin_unit'
    });
    Logger.log('   idempotent: ' + (again === sid ? 'YES' : 'NO — BUG'));
  } catch (e) {
    Logger.log('4. FAILED: ' + e);
    return;
  }

  try {
    var iid = startIngestRun_('smoke_test', 'DGI_IMD', 'start');
    finishIngestRun_(iid, 'success', 0, 'end', 'smoke test');
    Logger.log('5. ingest_run OK — id ' + iid);
  } catch (e) {
    Logger.log('5. FAILED: ' + e);
    return;
  }

  try {
    recordCoverage_('DGI_IMD', 'rainfall_mm', 'TEST', 'SmokeTest', 2024, 300);
    Logger.log('6. recordCoverage_ OK (should be status=partial)');
  } catch (e) {
    Logger.log('6. FAILED: ' + e);
    return;
  }

  Logger.log('--- ALL PASSED ---');
  Logger.log('Clean up with:  DELETE FROM station WHERE admin_state = \'TEST\';');
  Logger.log('                DELETE FROM coverage WHERE admin_state = \'TEST\';');
}

function whatPropertiesExist() {
  var p = PropertiesService.getScriptProperties().getProperties();
  var keys = Object.keys(p);
  Logger.log('Count: ' + keys.length);
  keys.forEach(function (k) {
    Logger.log('  [' + k + '] = ' + String(p[k]).slice(0, 12) + '...');
  });
}
