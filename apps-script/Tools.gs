// Migrated from the corresponding WIM DOCX reference file.
// Runtime configuration is supplied by Config.gs via Script Properties.

// ============================================================
// TOOLS.gs  — the platform's numeric backbone
//
// The founding rule of WIM-as-platform: the assistant RETRIEVES
// numbers, it never estimates them. Every quantitative answer comes
// through a tool here, and every tool returns a value WITH its
// source, its method, its uncertainty, and — where several sources
// exist for the same quantity — ALL of them, primary first.
//
// A tool result is always this shape:
// {
//   quantity: 'annual_rainfall',
//   location: 'Hassan, Karnataka',
//   primary: { value: 1486, unit: 'mm', source: 'IMD gridded',
//              method: 'gridded model, district mean', year: 2024,
//              confidence: 'authoritative' },
//   alternatives: [ { value: 1502, source: 'NRSC VIC', ... }, ... ],
//   note: 'Sources differ by 1%; IMD is the citable national figure.'
// }
//
// Add this file to the backend. It calls existing DataConnectors
// functions; it does not duplicate them.
// ============================================================

// Ranking of sources by authority, for choosing the primary.
// Lower rank = more authoritative for that quantity.
var SOURCE_RANK = {
  'IMD gridded': 1,
  'IMD': 1,
  'CWC': 1,
  'CGWB': 1,
  'NRSC VIC': 2,
  'ERA5 reanalysis': 3,
  'Open-Meteo': 4,
  'community report': 9,
};

function rankOf_(src) {
  return SOURCE_RANK[src] || 5;
}

// Assemble a multi-source result from a list of {value, unit, source,
// method, confidence, ...}. Picks the most authoritative as primary,
// lists the rest, and writes an honest note about their spread.
function multiSource_(quantity, location, candidates) {
  var valid = (candidates || []).filter(function (c) {
    return c && c.value != null && !isNaN(c.value);
  });
  if (!valid.length) {
    return { quantity: quantity, location: location, primary: null,
             alternatives: [], note: 'No source has this value.' };
  }
  valid.sort(function (a, b) { return rankOf_(a.source) - rankOf_(b.source); });

  var primary = valid[0];
  var alternatives = valid.slice(1);

  // spread note — only quote a % difference when sources cover the
  // SAME year, otherwise the difference conflates year-to-year
  // variability with source disagreement.
  var note = '';
  if (alternatives.length) {
    var sameYear = valid.every(function (c) { return c.year === primary.year; });
    if (sameYear) {
      var vals = valid.map(function (c) { return c.value; });
      var min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
      var spreadPct = primary.value ? Math.round(100 * (max - min) / primary.value) : 0;
      note = valid.length + ' sources for ' + primary.year +
        '; they differ by about ' + spreadPct + '%. ' + primary.source +
        ' is shown as primary, being the most authoritative.';
    } else {
      note = valid.length + ' sources, but for different years (' +
        valid.map(function (c) { return c.source + ' ' + c.year; }).join(', ') +
        '). They are not directly comparable; rainfall varies year to ' +
        'year. ' + primary.source + ' is the most authoritative source.';
    }
  }

  return {
    quantity: quantity,
    location: location,
    primary: primary,
    alternatives: alternatives,
    note: note,
  };
}

// ---- TOOL: district rainfall, all available sources ----
// Both agency series (IMD GRID, NRSC VIC) are probed, and for each we
// find its most recent COMPLETE year rather than assuming last year.
// IMD coverage ends earlier than NRSC, so a fixed "last year" returns
// a partial stub or nothing. A year with under 360 days is reported
// as partial, never as an annual total.
function toolRainfall(state, district) {
  var RES = '6c05cd1b-ed59-40c2-bc31-e314f39c6971';
  var thisYear = new Date().getFullYear();
  var candidates = [];

  [['IMD GRID MODEL', 'IMD gridded', 'authoritative'],
   ['NRSC VIC MODEL', 'NRSC VIC', 'modelled']].forEach(function (ag) {
    var agency = ag[0], label = ag[1], conf = ag[2];
    // walk back up to 4 years to find this agency's latest complete year
    for (var back = 1; back <= 4; back++) {
      var year = String(thisYear - back);
      var d;
      try {
        d = queryDgi(RES, {
          State: state, District: district, Year: year, Agency_name: agency
        }, 2000);
      } catch (e) { continue; }
      var recs = (d && d.records) || [];
      if (!recs.length) continue;

      var annual = 0;
      recs.forEach(function (r) {
        var v = parseFloat(r.Avg_rainfall);
        if (!isNaN(v)) annual += v;
      });
      var complete = recs.length >= 360;
      candidates.push({
        value: Math.round(annual * 10) / 10,
        unit: 'mm',
        source: label,
        method: 'gridded model, district-mean daily summed to annual',
        year: year,
        days: recs.length,
        confidence: complete ? conf : 'partial year (' + recs.length + ' days)',
      });
      if (complete) break;   // got a full year for this agency, stop walking back
    }
  });

  // prefer complete years over partial when both a full and stub exist
  var complete = candidates.filter(function (c) {
    return c.confidence.indexOf('partial') === -1;
  });
  return multiSource_('annual_rainfall', district + ', ' + state,
    complete.length ? complete : candidates);
}

// ---- TOOL: current conditions at a point (browser passes these) ----
// The browser already fetches Open-Meteo; this tool is for the
// assistant to state them WITH provenance rather than inventing.
function toolCurrentState(lat, lon) {
  var candidates = [];
  try {
    var url = 'https://api.open-meteo.com/v1/forecast?latitude=' + lat +
      '&longitude=' + lon + '&daily=precipitation_sum&forecast_days=7&timezone=UTC';
    var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    if (res.getResponseCode() === 200) {
      var d = JSON.parse(res.getContentText());
      var next7 = (d.daily.precipitation_sum || []).reduce(function (a, b) {
        return a + (b || 0);
      }, 0);
      candidates.push({
        value: Math.round(next7 * 10) / 10, unit: 'mm',
        source: 'Open-Meteo', method: 'forecast model, next 7 days',
        confidence: 'forecast',
      });
    }
  } catch (e) { Logger.log('current state: ' + e); }
  return multiSource_('rainfall_next_7d', lat.toFixed(3) + ', ' + lon.toFixed(3), candidates);
}

// ---- The router: doPost calls this for numeric intents ----
// Returns null if the question is not numeric — the caller then
// falls through to normal corpus retrieval.
function routeNumericQuery(question, context) {
  var q = (question || '').toLowerCase();

  // rainfall for a district
  if (/rain|rainfall|precipitation/.test(q) && context && context.district) {
    return cachedRainfall(context.state, context.district);
  }
  // current conditions at a pinned point
  if (/rain|forecast|next.*(day|week)/.test(q) && context && context.lat) {
    return toolCurrentState(context.lat, context.lon);
  }
  return null; // not a numeric-tool question
}

// Render a tool result into the grounded text the model composes from.
// This is what enforces "cite, do not estimate": the model is handed
// the numbers and their sources, and told to use only these.
function toolResultToContext(result) {
  if (!result || !result.primary) {
    return 'NO_TOOL_DATA: no measured value is available for this ' +
      'quantity. Say so plainly; do not estimate a number.';
  }
  var p = result.primary;
  var lines = ['MEASURED DATA — use these exact figures, cite the source, ' +
    'do not alter or estimate:'];
  lines.push('- ' + result.quantity + ' at ' + result.location + ': ' +
    p.value + ' ' + p.unit + ' (source: ' + p.source + ', ' +
    p.method + (p.year ? ', ' + p.year : '') + ', ' + p.confidence + ')');
  result.alternatives.forEach(function (a) {
    lines.push('- alternative: ' + a.value + ' ' + a.unit +
      ' (source: ' + a.source + ', ' + a.confidence + ')');
  });
  if (result.note) lines.push('Provenance note: ' + result.note);
  return lines.join('\n');
}

// ---- Test ----
function testTools() {
  var r = toolRainfall('Karnataka', 'Hassan');
  Logger.log('PRIMARY: ' + JSON.stringify(r.primary));
  Logger.log('ALTERNATIVES: ' + JSON.stringify(r.alternatives));
  Logger.log('NOTE: ' + r.note);
  Logger.log('--- as model context ---');
  Logger.log(toolResultToContext(r));
}

// ============================================================
// RAINFALL CACHE
// District rainfall for a completed year never changes, so it is
// fetched once and stored. The assistant reads the cache, not
// data.gov.in, so a busy day does not exhaust the API key. Cache
// lives in Script Properties; a Supabase table is the later home
// when volume grows.
// ============================================================
function cachedRainfall(state, district) {
  var key = 'rain_' + state + '_' + district;
  var props = PropertiesService.getScriptProperties();
  var hit = props.getProperty(key);
  if (hit) {
    try {
      var parsed = JSON.parse(hit);
      if (parsed._cachedAt && (Date.now() - parsed._cachedAt) < 30 * 864e5) {
        return parsed.result;
      }
    } catch (e) { /* refetch */ }
  }
  var result = toolRainfall(state, district);
  if (result && result.primary) {
    props.setProperty(key, JSON.stringify({ _cachedAt: Date.now(), result: result }));
  }
  return result;
}

function clearRainfallCache() {
  var props = PropertiesService.getScriptProperties();
  var all = props.getProperties();
  var n = 0;
  Object.keys(all).forEach(function (k) {
    if (k.indexOf('rain_') === 0) { props.deleteProperty(k); n++; }
  });
  Logger.log('Cleared ' + n + ' cached rainfall entries.');
}
