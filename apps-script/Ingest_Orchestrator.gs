// Migrated from the corresponding WIM DOCX reference file.
// Runtime configuration is supplied by Config.gs via Script Properties.

// ============================================================
// Ingest_Orchestrator.gs
//
// The background engine. A time trigger runs processQueue() every
// 2 days at 2am. It:
//   1. tops up every ACTIVE district's current-year rainfall
//   2. works through any jobs the admin panel queued
// gently, within the 6-minute limit, resuming next run.
//
// Uses the same SUPABASE_URL / SUPABASE_KEY globals as Code.gs and
// the same toolRainfall / queryDgi as the rest of the backend.
// ============================================================

var ORCH_TIME_BUDGET_MS = 5 * 60 * 1000;   // stop before the 6-min kill
var ORCH_YEARS_BACK = 35;
var ORCH_MIN_DAYS = 360;
var ORCH_RAIN_MIN = 50, ORCH_RAIN_MAX = 6000;

// ---- INSTALL: run once to schedule the auto-run ----
function installAutoIngest() {
  // clear any existing trigger for this function
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'processQueue') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('processQueue')
    .timeBased().everyDays(2).atHour(2).create();
  Logger.log('Auto-ingest scheduled: processQueue every 2 days at 02:00.');
}

function removeAutoIngest() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'processQueue') ScriptApp.deleteTrigger(t);
  });
  Logger.log('Auto-ingest trigger removed.');
}

// ---- NEW: queue the full 35-year rainfall backfill for every KMEA ----
// district. Safe to run any time, even repeatedly — districts/years
// already complete are skipped fast (one cheap Supabase read each)
// by ingestRainfallForDistrict_, so this never re-does finished work.
// Run this once now to finish the 4 remaining districts; processQueue
// (already trigger-installed) will drain the queue a few minutes at
// a time, or run processQueue() manually several times back-to-back
// to finish sooner.
function queueAllDistrictsForBackfill() {
  var districts = kmeaDistricts_();
  if (!districts || !districts.length) {
    Logger.log('No districts found in kmea_districts — nothing to queue.');
    return;
  }
  var existing = sbGet_('ingest_jobs',
    "status=in.(queued,running)&dataset=eq.rainfall&select=location_id") || [];
  var pending = {};
  existing.forEach(function (j) { pending[j.location_id] = true; });

  var queued = 0, skipped = 0;
  districts.forEach(function (d) {
    if (pending[d.location_id]) { skipped++; return; }
    var job = {
      location_id: d.location_id,
      location_name: d.location_name,
      dataset: 'rainfall',
      status: 'queued',
      created_at: new Date().toISOString()
    };
    var res = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/ingest_jobs', {
      method: 'post',
      contentType: 'application/json',
      headers: {
        apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY,
        Prefer: 'return=minimal'
      },
      payload: JSON.stringify(job),
      muteHttpExceptions: true
    });
    if (res.getResponseCode() >= 200 && res.getResponseCode() < 300) {
      queued++;
    } else {
      Logger.log('  failed to queue ' + d.location_name + ': ' +
        res.getResponseCode() + ' ' + res.getContentText().slice(0, 150));
    }
  });
  Logger.log('Queued ' + queued + ' district(s) for rainfall backfill (' +
    skipped + ' already queued/running). processQueue will work through ' +
    'them within its 5-minute budget per run, resuming automatically.');
}

// ---- THE ENGINE: run by trigger, or manually to catch up ----
function processQueue() {
  var deadline = Date.now() + ORCH_TIME_BUDGET_MS;

  // A hard Apps Script timeout can leave a job marked running. Return any
  // such job to the queue so the idempotent loader can safely resume it.
  recoverStaleJobs_();

  // 1. explicit jobs first (admin-queued), oldest first
  var jobs = sbGet_('ingest_jobs', 'status=eq.queued&order=created_at.asc&limit=20');
  for (var i = 0; jobs && i < jobs.length; i++) {
    if (Date.now() > deadline) { Logger.log('time budget reached, resuming next run'); return; }
    runJob_(jobs[i], deadline);
  }

  // 2. routine top-up: current + last year for every active district
  if (Date.now() < deadline) {
    var districts = sbGet_('ingest_districts', 'active=eq.true&select=*');
    var thisYear = new Date().getFullYear();
    for (var j = 0; districts && j < districts.length; j++) {
      if (Date.now() > deadline) return;
      ingestRainfallForDistrict_(districts[j], thisYear, thisYear - 1, deadline);
    }
  }

  Logger.log('processQueue cycle complete.');
}

function recoverStaleJobs_() {
  var cutoff = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  var stale = sbGet_('ingest_jobs',
    'status=eq.running&started_at=lt.' + encodeURIComponent(cutoff) + '&select=id') || [];
  stale.forEach(function (job) {
    sbPatch_('ingest_jobs', 'id=eq.' + job.id, {
      status: 'queued',
      started_at: null,
      note: 'Automatically re-queued after an interrupted run.'
    });
  });
  if (stale.length) Logger.log('Recovered ' + stale.length + ' interrupted job(s).');
}

function runJob_(job, deadline) {
  sbPatch_('ingest_jobs', 'id=eq.' + job.id,
    { status: 'running', started_at: new Date().toISOString() });

  var district = sbGet_('ingest_districts', 'location_id=eq.' + job.location_id + '&select=*');
  district = district && district[0];
  if (!district) {
    sbPatch_('ingest_jobs', 'id=eq.' + job.id, { status: 'error', note: 'district not in registry' });
    return;
  }

  try {
    var result;
    if (job.dataset === 'rainfall') {
      var thisYear = new Date().getFullYear();
      result = ingestRainfallForDistrict_(
        district, thisYear, thisYear - ORCH_YEARS_BACK, deadline
      );
    } else {
      sbPatch_('ingest_jobs', 'id=eq.' + job.id,
        { status: 'error', note: 'dataset ' + job.dataset + ' has no loader yet' });
      return;
    }

    var totalWritten = (Number(job.rows_written) || 0) + result.written;
    if (!result.complete) {
      sbPatch_('ingest_jobs', 'id=eq.' + job.id, {
        status: 'queued',
        started_at: null,
        rows_written: totalWritten,
        note: 'Time budget reached; the next run will resume idempotently.'
      });
      Logger.log('job ' + job.id + ' paused after ' + result.written + ' rows');
      return;
    }

    sbPatch_('ingest_jobs', 'id=eq.' + job.id, {
      status: 'done',
      finished_at: new Date().toISOString(),
      rows_written: totalWritten,
      note: null
    });
    Logger.log('job ' + job.id + ' (' + job.location_name + '): ' +
      totalWritten + ' rows total');
  } catch (err) {
    sbPatch_('ingest_jobs', 'id=eq.' + job.id, {
      status: 'error',
      finished_at: new Date().toISOString(),
      note: String(err).slice(0, 400)
    });
    Logger.log('job ' + job.id + ' failed: ' + err);
  }
}

// ---- rainfall for one district across a year range, complete-only ----
function ingestRainfallForDistrict_(d, yFrom, yTo, deadline) {
  var written = 0;
  var agencies = ['IMD GRID MODEL', 'NRSC VIC MODEL'];
  for (var a = 0; a < agencies.length; a++) {
    var agency = agencies[a];
    var label = agency === 'IMD GRID MODEL' ? 'IMD gridded' : 'NRSC VIC';
    var conf = agency === 'IMD GRID MODEL' ? 'authoritative' : 'modelled';

    for (var y = yFrom; y >= yTo; y--) {
      if (Date.now() > deadline) return { written: written, complete: false };

      // skip complete years we already hold (but always refresh current year)
      if (y < new Date().getFullYear() &&
          haveComplete_('rainfall', d.location_id, y + '-01-01', 'annual', label)) continue;

      var res;
      try {
        res = queryDgi('6c05cd1b-ed59-40c2-bc31-e314f39c6971', {
          State: d.state, District: d.dgi_name, Year: String(y), Agency_name: agency
        }, 2000);
      } catch (e) { Utilities.sleep(2000); continue; }

      var recs = (res && res.records) || [];
      if (!recs.length) { Utilities.sleep(700); continue; }

      var daily = [], annual = 0, days = 0;
      recs.forEach(function (r) {
        var v = parseFloat(r.Avg_rainfall);
        if (isNaN(v) || v < 0) return;
        annual += v; days++;
        daily.push(obsRow_('rainfall', Math.round(v * 100) / 100, 'mm', d,
          r.Date, null, 'daily', label, 'gridded model, district daily mean', conf, 'complete'));
      });

      var complete = days >= ORCH_MIN_DAYS && annual >= ORCH_RAIN_MIN && annual <= ORCH_RAIN_MAX;
      var annualRow = obsRow_('rainfall', Math.round(annual * 10) / 10, 'mm', d,
        y + '-01-01', y + '-12-31', 'annual', label,
        'sum of ' + days + ' daily means', conf, complete ? 'complete' : 'partial');

      var batch = complete ? daily.concat([annualRow]) : [annualRow];
      written += writeObs_(batch);

      Utilities.sleep(1200);
    }
  }
  return { written: written, complete: true };
}

// ---- row builder ----
function obsRow_(q, val, unit, d, ps, pe, gran, src, method, conf, status) {
  return {
    quantity: q, value: val, unit: unit,
    location_name: d.location_name, location_id: d.location_id,
    latitude: d.latitude, longitude: d.longitude, admin_level: 'district',
    period_start: ps, period_end: pe, granularity: gran,
    source: src, method: method, confidence: conf, status: status, raw: null
  };
}

// ---- Supabase REST helpers (use Code.gs globals) ----
function sbGet_(table, query) {
  var res = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/' + table + '?' + query, {
    headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY },
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) {
    Logger.log('sbGet ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 150));
    return null;
  }
  return JSON.parse(res.getContentText());
}

function writeObs_(rows) {
  if (!rows.length) return 0;
  var res = UrlFetchApp.fetch(SUPABASE_URL +
    '/rest/v1/observations?on_conflict=quantity,location_id,period_start,granularity,source', {
    method: 'post', contentType: 'application/json',
    headers: {
      apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY,
      Prefer: 'resolution=merge-duplicates,return=minimal'
    },
    payload: JSON.stringify(rows), muteHttpExceptions: true
  });
  if (res.getResponseCode() < 200 || res.getResponseCode() >= 300) {
    throw new Error('Observation upsert ' + res.getResponseCode() + ': ' +
      res.getContentText().slice(0, 300));
  }
  return rows.length;
}

function sbPatch_(table, query, obj) {
  var res = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/' + table + '?' + query, {
    method: 'patch', contentType: 'application/json',
    headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY, Prefer: 'return=minimal' },
    payload: JSON.stringify(obj), muteHttpExceptions: true
  });
  if (res.getResponseCode() < 200 || res.getResponseCode() >= 300) {
    throw new Error('Supabase PATCH ' + table + ' ' + res.getResponseCode() + ': ' +
      res.getContentText().slice(0, 300));
  }
  return true;
}

function haveComplete_(quantity, locId, periodStart, gran, source) {
  var r = sbGet_('observations', 'select=id&quantity=eq.' + quantity +
    '&location_id=eq.' + locId + '&period_start=eq.' + periodStart +
    '&granularity=eq.' + gran + '&source=eq.' + encodeURIComponent(source) +
    '&status=eq.complete&limit=1');
  return r && r.length > 0;
}
