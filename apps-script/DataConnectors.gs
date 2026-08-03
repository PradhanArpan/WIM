// Migrated from the corresponding WIM DOCX reference file.
// Runtime configuration is supplied by Config.gs via Script Properties.

// ============================================================
// WIM-Assistant — Live Data Connectors (DataConnectors.gs)
// Add as a FOURTH file in the same Apps Script project.
//
// Working connectors to free, no-key water data APIs. These give
// WIM its first LIVE data capability (the Observation/Information
// layers feeding the Intelligence layer).
//
// TEST: run testDataConnectors() from the editor — it exercises
// every connector against a real location (Bengaluru) and logs
// the results. No keys required for any of them.
//
// TWO WAYS TO USE:
//  A) Manual/corpus: run a fetch, read the log, ingest the summary.
//  B) Live answers: doPost in Code.gs can call routeLiveQuery()
//     before corpus search — see the note at the bottom.
// ============================================================

// Default location: Bengaluru (change per query as needed)
var DEFAULT_LAT = 12.97;
var DEFAULT_LON = 77.59;

// ------------------------------------------------------------
// 1. Open-Meteo — rainfall forecast + recent (no key, CC-BY)
// ------------------------------------------------------------
function fetchRainfall(lat, lon) {
  lat = lat || DEFAULT_LAT; lon = lon || DEFAULT_LON;
  var url = 'https://api.open-meteo.com/v1/forecast' +
    '?latitude=' + lat + '&longitude=' + lon +
    '&daily=precipitation_sum,precipitation_probability_max' +
    '&past_days=7&forecast_days=7&timezone=auto';
  var d = fetchJson_(url);
  if (!d || !d.daily) return null;
  return {
    source: 'Open-Meteo.com (CC-BY 4.0)',
    location: { lat: lat, lon: lon },
    dates: d.daily.time,
    rain_mm: d.daily.precipitation_sum,
    rain_prob_pct: d.daily.precipitation_probability_max,
  };
}

// ------------------------------------------------------------
// 2. Open-Meteo Flood API — river discharge forecast from the
//    Copernicus GloFAS model (no key). WIM's first "Predict".
// ------------------------------------------------------------
function fetchRiverDischarge(lat, lon) {
  lat = lat || DEFAULT_LAT; lon = lon || DEFAULT_LON;
  var url = 'https://flood-api.open-meteo.com/v1/flood' +
    '?latitude=' + lat + '&longitude=' + lon +
    '&daily=river_discharge,river_discharge_max' +
    '&past_days=7&forecast_days=30';
  var d = fetchJson_(url);
  if (!d || !d.daily) return null;
  return {
    source: 'Open-Meteo Flood API / Copernicus GloFAS',
    location: { lat: lat, lon: lon },
    dates: d.daily.time,
    discharge_m3s: d.daily.river_discharge,
    discharge_max_m3s: d.daily.river_discharge_max,
  };
}

// ------------------------------------------------------------
// 3. NASA POWER — satellite daily precipitation history
//    (no key; 1981-present; any point)
//    dates: 'YYYYMMDD' strings.
// ------------------------------------------------------------
function fetchNasaPrecipHistory(lat, lon, startYmd, endYmd) {
  lat = lat || DEFAULT_LAT; lon = lon || DEFAULT_LON;
  var url = 'https://power.larc.nasa.gov/api/temporal/daily/point' +
    '?parameters=PRECTOTCORR&community=AG' +
    '&latitude=' + lat + '&longitude=' + lon +
    '&start=' + startYmd + '&end=' + endYmd + '&format=JSON';
  var d = fetchJson_(url);
  try {
    return {
      source: 'NASA POWER Project',
      location: { lat: lat, lon: lon },
      daily_precip_mm: d.properties.parameter.PRECTOTCORR,
    };
  } catch (e) { return null; }
}

// ------------------------------------------------------------
// 4. World Bank — country water indicators (no key)
//    Examples: ER.H2O.FWTL.K3 (renewable freshwater, billion m3)
//              SH.H2O.SMDW.ZS (% pop. safely managed drinking water)
// ------------------------------------------------------------
function fetchWorldBankIndicator(countryIso3, indicatorCode) {
  countryIso3 = countryIso3 || 'IND';
  var url = 'https://api.worldbank.org/v2/country/' + countryIso3 +
    '/indicator/' + indicatorCode + '?format=json&per_page=10';
  var d = fetchJson_(url);
  if (!d || !d[1]) return null;
  var rows = d[1].filter(function (r) { return r.value !== null; });
  if (!rows.length) return null;
  return {
    source: 'World Bank Open Data',
    indicator: rows[0].indicator.value,
    country: rows[0].country.value,
    latest_year: rows[0].date,
    latest_value: rows[0].value,
    recent: rows.slice(0, 5).map(function (r) {
      return { year: r.date, value: r.value };
    }),
  };
}

// ------------------------------------------------------------
// 5. WHO Global Health Observatory — WASH indicators (no key)
//    Example indicator code: WSH_WATER_SAFELY_MANAGED
// ------------------------------------------------------------
function fetchWhoIndicator(indicatorCode, countryIso3) {
  countryIso3 = countryIso3 || 'IND';
  var url = 'https://ghoapi.azureedge.net/api/' + indicatorCode +
    "?$filter=SpatialDim eq '" + countryIso3 + "'";
  var d = fetchJson_(url);
  if (!d || !d.value || !d.value.length) return null;
  var rows = d.value
    .filter(function (r) { return r.NumericValue !== null; })
    .sort(function (a, b) { return b.TimeDim - a.TimeDim; });
  if (!rows.length) return null;
  return {
    source: 'WHO Global Health Observatory',
    indicator: indicatorCode,
    country: countryIso3,
    latest_year: rows[0].TimeDim,
    latest_value: rows[0].NumericValue,
  };
}

// ------------------------------------------------------------
// 6. data.gov.in — TEMPLATE (needs your free API key)
//    Register at data.gov.in > My Account > copy 32-char key.
//    Find a dataset on the portal, copy its resource ID.
// ------------------------------------------------------------

function fetchDataGovIn(resourceId, filters) {
  if (!DATAGOVIN_API_KEY) {
    Logger.log('Set DATAGOVIN_API_KEY first (free at data.gov.in).');
    return null;
  }
  var url = 'https://api.data.gov.in/resource/' + resourceId +
    '?api-key=' + DATAGOVIN_API_KEY + '&format=json&limit=50';
  if (filters) {
    for (var k in filters) {
      url += '&filters[' + encodeURIComponent(k) + ']=' +
        encodeURIComponent(filters[k]);
    }
  }
  return fetchJson_(url);
}

// ------------------------------------------------------------
// Shared fetch helper
// ------------------------------------------------------------
function fetchJson_(url) {
  try {
    var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) {
      Logger.log('HTTP ' + res.getResponseCode() + ' for ' + url);
      return null;
    }
    return JSON.parse(res.getContentText());
  } catch (e) {
    Logger.log('Fetch failed: ' + e + ' — ' + url);
    return null;
  }
}

// ------------------------------------------------------------
// TEST — run me. Exercises every no-key connector for Bengaluru
// and logs a readable report.
// ------------------------------------------------------------
function testDataConnectors() {
  Logger.log('--- WIM live-data connector test (Bengaluru) ---');

  var rain = fetchRainfall();
  Logger.log('Open-Meteo rainfall: ' + (rain
    ? 'OK — next 3 days (mm): ' + rain.rain_mm.slice(7, 10).join(', ')
    : 'FAILED'));

  var flood = fetchRiverDischarge();
  Logger.log('GloFAS river discharge: ' + (flood
    ? 'OK — latest ' + flood.discharge_m3s[6] + ' m3/s'
    : 'FAILED'));

  var wb = fetchWorldBankIndicator('IND', 'SH.H2O.SMDW.ZS');
  Logger.log('World Bank (safely managed drinking water, India): ' + (wb
    ? 'OK — ' + wb.latest_value + '% (' + wb.latest_year + ')'
    : 'FAILED'));

  var who = fetchWhoIndicator('WSH_WATER_SAFELY_MANAGED', 'IND');
  Logger.log('WHO GHO: ' + (who
    ? 'OK — ' + who.latest_value + ' (' + who.latest_year + ')'
    : 'FAILED or indicator code changed'));

  var today = new Date();
  var end = Utilities.formatDate(today, 'GMT', 'yyyyMMdd');
  var startD = new Date(today.getTime() - 6 * 86400000);
  var start = Utilities.formatDate(startD, 'GMT', 'yyyyMMdd');
  var nasa = fetchNasaPrecipHistory(null, null, start, end);
  Logger.log('NASA POWER precip history: ' + (nasa ? 'OK' : 'FAILED'));

  Logger.log('--- test complete ---');
}

// ------------------------------------------------------------
// OPTIONAL LIVE-ANSWER ROUTING
// To let the public site answer live-data questions, add this
// to doPost in Code.gs, right BEFORE the corpus search:
//
//   var live = routeLiveQuery(question);
//   if (live) return jsonResponse(live);
//
// Conservative on purpose: only triggers on clear forecast
// phrasing; everything else still goes to the curated corpus.
// ------------------------------------------------------------
function routeLiveQuery(question) {
  var q = question.toLowerCase();
  var wantsRain = /rain(fall)? (forecast|next|coming|this week|tomorrow)|will it rain/.test(q);
  var wantsFlood = /flood (risk|forecast)|river (discharge|flow) forecast/.test(q);
  if (!wantsRain && !wantsFlood) return null;

  var d = wantsFlood ? fetchRiverDischarge() : fetchRainfall();
  if (!d) return null;

  var text;
  if (wantsFlood) {
    text = 'GloFAS modelled river discharge near Bengaluru (' +
      d.location.lat + ', ' + d.location.lon + '): latest ' +
      d.discharge_m3s[6] + ' m3/s; 30-day forecast max ' +
      Math.max.apply(null, d.discharge_max_m3s.slice(7)) + ' m3/s. ' +
      'Model output, not an official warning — consult CWC/KSNDMC ' +
      'advisories for decisions.';
  } else {
    var next3 = d.rain_mm.slice(7, 10);
    text = 'Rainfall forecast near Bengaluru (' + d.location.lat + ', ' +
      d.location.lon + '): next three days ' + next3.join(' mm, ') +
      ' mm. Source: Open-Meteo.';
  }
  return {
    answer: text,
    tier: 'web_verified',
    category: 'technical',
    source: d.source + ' (live data)',
  };
}

// ============================================================
// v2 ADDITIONS — weather detail, climate history & projections,
// elevation, and OSM water infrastructure. All no-key.
// ============================================================

// ------------------------------------------------------------
// 7. Full weather: temperature, humidity, ET0, soil moisture
//    (Open-Meteo; the water-balance essentials in one call)
// ------------------------------------------------------------
function fetchFullWeather(lat, lon) {
  lat = lat || DEFAULT_LAT; lon = lon || DEFAULT_LON;
  var url = 'https://api.open-meteo.com/v1/forecast' +
    '?latitude=' + lat + '&longitude=' + lon +
    '&daily=temperature_2m_max,temperature_2m_min,' +
    'relative_humidity_2m_mean,et0_fao_evapotranspiration' +
    '&hourly=soil_moisture_3_to_9cm' +
    '&past_days=3&forecast_days=7&timezone=auto';
  var d = fetchJson_(url);
  if (!d || !d.daily) return null;
  var sm = d.hourly && d.hourly.soil_moisture_3_to_9cm
    ? d.hourly.soil_moisture_3_to_9cm.filter(function (v) { return v !== null; })
    : [];
  return {
    source: 'Open-Meteo.com (CC-BY 4.0)',
    location: { lat: lat, lon: lon },
    dates: d.daily.time,
    tmax_c: d.daily.temperature_2m_max,
    tmin_c: d.daily.temperature_2m_min,
    rh_mean_pct: d.daily.relative_humidity_2m_mean,
    et0_mm: d.daily.et0_fao_evapotranspiration,
    latest_soil_moisture_m3m3: sm.length ? sm[sm.length - 1] : null,
  };
}

// ------------------------------------------------------------
// 8. Historical climate (ERA5 reanalysis, daily, back to 1940)
//    dates: 'YYYY-MM-DD'
// ------------------------------------------------------------
function fetchHistoricalClimate(lat, lon, startDate, endDate) {
  lat = lat || DEFAULT_LAT; lon = lon || DEFAULT_LON;
  var url = 'https://archive-api.open-meteo.com/v1/archive' +
    '?latitude=' + lat + '&longitude=' + lon +
    '&start_date=' + startDate + '&end_date=' + endDate +
    '&daily=temperature_2m_mean,precipitation_sum&timezone=auto';
  var d = fetchJson_(url);
  if (!d || !d.daily) return null;
  return {
    source: 'Open-Meteo ERA5 archive',
    dates: d.daily.time,
    tmean_c: d.daily.temperature_2m_mean,
    precip_mm: d.daily.precipitation_sum,
  };
}

// ------------------------------------------------------------
// 9. Climate projections (downscaled CMIP6, to 2050)
// ------------------------------------------------------------
function fetchClimateProjection(lat, lon, startDate, endDate) {
  lat = lat || DEFAULT_LAT; lon = lon || DEFAULT_LON;
  var url = 'https://climate-api.open-meteo.com/v1/climate' +
    '?latitude=' + lat + '&longitude=' + lon +
    '&start_date=' + (startDate || '2045-01-01') +
    '&end_date=' + (endDate || '2045-12-31') +
    '&models=MRI_AGCM3_2_S&daily=temperature_2m_max,precipitation_sum';
  var d = fetchJson_(url);
  if (!d || !d.daily) return null;
  var t = d.daily.temperature_2m_max.filter(function (v) { return v !== null; });
  var p = d.daily.precipitation_sum.filter(function (v) { return v !== null; });
  return {
    source: 'Open-Meteo Climate API (CMIP6 downscaled)',
    model: 'MRI_AGCM3_2_S',
    period: (startDate || '2045-01-01') + ' to ' + (endDate || '2045-12-31'),
    mean_tmax_c: t.length ? +(t.reduce(function (a, b) { return a + b; }) / t.length).toFixed(1) : null,
    total_precip_mm: p.length ? +p.reduce(function (a, b) { return a + b; }).toFixed(0) : null,
  };
}

// ------------------------------------------------------------
// 10. Elevation (for drainage / catchment context)
// ------------------------------------------------------------
function fetchElevation(lat, lon) {
  lat = lat || DEFAULT_LAT; lon = lon || DEFAULT_LON;
  var d = fetchJson_('https://api.open-meteo.com/v1/elevation' +
    '?latitude=' + lat + '&longitude=' + lon);
  return d && d.elevation ? { elevation_m: d.elevation[0] } : null;
}

// ------------------------------------------------------------
// 11. Water infrastructure from OpenStreetMap (Overpass API)
//     Counts mapped canals, drains, reservoirs, dams and water
//     points within ~5km of a location. Community data — verify
//     before decisions; attribute "© OpenStreetMap contributors".
// ------------------------------------------------------------
function fetchWaterInfrastructure(lat, lon, radiusM) {
  lat = lat || DEFAULT_LAT; lon = lon || DEFAULT_LON;
  radiusM = radiusM || 5000;
  var q = '[out:json][timeout:25];(' +
    'way(around:' + radiusM + ',' + lat + ',' + lon + ')[waterway~"canal|drain|ditch"];' +
    'way(around:' + radiusM + ',' + lat + ',' + lon + ')[landuse=reservoir];' +
    'way(around:' + radiusM + ',' + lat + ',' + lon + ')[natural=water];' +
    'node(around:' + radiusM + ',' + lat + ',' + lon + ')[man_made~"water_tower|water_works|wastewater_plant"];' +
    ');out tags;';
  var res = UrlFetchApp.fetch('https://overpass.kumi.systems/api/interpreter', {
    method: 'post',
    payload: 'data=' + encodeURIComponent(q),
    headers: {
      'User-Agent': 'WIM-Assistant/1.0 (CHRIST University water research project)',
      'Accept': '*/*',
    },
    muteHttpExceptions: true,
  });
  var code = res.getResponseCode();
  if (code !== 200) {
    Logger.log('Overpass HTTP ' + code + ': ' + res.getContentText().slice(0, 200));
    return null;
  }
  var els = JSON.parse(res.getContentText()).elements || [];
  var counts = {};
  els.forEach(function (e) {
    var t = e.tags || {};
    var key = t.waterway || t.landuse || t.natural || t.man_made || 'other';
    counts[key] = (counts[key] || 0) + 1;
  });
  return {
    source: '© OpenStreetMap contributors (Overpass API via kumi.systems mirror)',
    radius_m: radiusM,
    feature_counts: counts,
    total: els.length,
  };
}

// ------------------------------------------------------------
// v2 TEST — run me after adding this section.
// ------------------------------------------------------------
function testDataConnectorsV2() {
  Logger.log('--- WIM v2 connector test (Bengaluru) ---');

  var w = fetchFullWeather();
  Logger.log('Full weather: ' + (w
    ? 'OK — today Tmax ' + w.tmax_c[3] + 'C, ET0 ' + w.et0_mm[3] +
      'mm, soil moisture ' + w.latest_soil_moisture_m3m3
    : 'FAILED'));

  var h = fetchHistoricalClimate(null, null, '2019-06-01', '2019-06-30');
  Logger.log('ERA5 history (Jun 2019): ' + (h
    ? 'OK — ' + h.dates.length + ' days, total rain ' +
      h.precip_mm.reduce(function (a, b) { return a + (b || 0); }).toFixed(0) + 'mm'
    : 'FAILED'));

  var c = fetchClimateProjection();
  Logger.log('CMIP6 projection (2045): ' + (c
    ? 'OK — mean Tmax ' + c.mean_tmax_c + 'C, annual precip ' +
      c.total_precip_mm + 'mm'
    : 'FAILED'));

  var e = fetchElevation();
  Logger.log('Elevation: ' + (e ? 'OK — ' + e.elevation_m + ' m' : 'FAILED'));

  var infra = fetchWaterInfrastructure();
  Logger.log('OSM water infrastructure (5km): ' + (infra
    ? 'OK — ' + infra.total + ' features: ' + JSON.stringify(infra.feature_counts)
    : 'FAILED'));

  Logger.log('--- v2 test complete ---');
}

// ------------------------------------------------------------
// data.gov.in — inspect a dataset before wiring it in.
// Paste the RESOURCE ID below (public, safe), keep the key in
// DATAGOVIN_API_KEY above. Run testDataGovIn() and read the log.
// ------------------------------------------------------------
var DATAGOVIN_TEST_RESOURCE = '6c05cd1b-ed59-40c2-bc31-e314f39c6971';

function testDataGovIn() {
  if (!DATAGOVIN_API_KEY) {
    Logger.log('FAILED: DATAGOVIN_API_KEY is empty. Paste your key first.');
    return;
  }
  if (DATAGOVIN_TEST_RESOURCE.indexOf('PASTE') === 0) {
    Logger.log('FAILED: set DATAGOVIN_TEST_RESOURCE to the resource id.');
    return;
  }

  var url = 'https://api.data.gov.in/resource/' + DATAGOVIN_TEST_RESOURCE +
    '?api-key=' + DATAGOVIN_API_KEY + '&format=json&limit=5';
  var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  var code = res.getResponseCode();

  if (code !== 200) {
    Logger.log('HTTP ' + code + ' — ' + res.getContentText().slice(0, 300));
    Logger.log('401/403 usually means a bad key; 404 a bad resource id.');
    return;
  }

  var d = JSON.parse(res.getContentText());
  Logger.log('OK — title: ' + (d.title || '(none)'));
  Logger.log('Total records available: ' + (d.total || 'unknown'));

  var recs = d.records || [];
  if (!recs.length) {
    Logger.log('Connected, but this resource returned no records.');
    return;
  }

  Logger.log('--- FIELDS (use these names in filters) ---');
  Object.keys(recs[0]).forEach(function (k) {
    Logger.log('  ' + k + '  =  ' + recs[0][k]);
  });

  Logger.log('--- SAMPLE ROWS ---');
  recs.forEach(function (r, i) {
    Logger.log((i + 1) + ': ' + JSON.stringify(r));
  });
}

function testDataGovInRaw() {
  var url = 'https://api.data.gov.in/resource/' + DATAGOVIN_TEST_RESOURCE +
    '?api-key=' + DATAGOVIN_API_KEY + '&format=json&limit=5';
  var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  Logger.log('HTTP ' + res.getResponseCode());
  Logger.log('--- RAW RESPONSE (first 1500 chars) ---');
  Logger.log(res.getContentText().slice(0, 1500));
}

// ------------------------------------------------------------
// data.gov.in — Daily District-wise Rainfall Data
// Ministry of Jal Shakti, Department of Water Resources.
// Filters supported by this resource: Year, State, District,
// Agency_name. Field names are case-sensitive; confirm them with
// testDataGovIn() before changing anything here.
// ------------------------------------------------------------
var DGI_RAINFALL_RESOURCE = '6c05cd1b-ed59-40c2-bc31-e314f39c6971';

// ------------------------------------------------------------
// CORRECTED: this resource holds TWO independent products in the
// same table, "IMD GRID MODEL" and "NRSC VIC MODEL", one row each
// per date. Summing without filtering double counts. Always pass
// an agency. Default is IMD GRID MODEL: the national authority,
// gridded from the observation network, complete daily coverage.
// ------------------------------------------------------------
var DGI_RAINFALL_RESOURCE = '6c05cd1b-ed59-40c2-bc31-e314f39c6971';
var DGI_RAINFALL_AGENCY = 'IMD GRID MODEL';   // or 'NRSC VIC MODEL'

function fetchDistrictRainfall(state, district, year, limit, agency) {
  if (!DATAGOVIN_API_KEY) {
    Logger.log('Set DATAGOVIN_API_KEY first (free at data.gov.in).');
    return null;
  }
  var ag = agency || DGI_RAINFALL_AGENCY;
  var url = 'https://api.data.gov.in/resource/' + DGI_RAINFALL_RESOURCE +
    '?api-key=' + DATAGOVIN_API_KEY +
    '&format=json&limit=' + (limit || 2000) +
    '&filters[Agency_name]=' + encodeURIComponent(ag);
  if (state) url += '&filters[State]=' + encodeURIComponent(state);
  if (district) url += '&filters[District]=' + encodeURIComponent(district);
  if (year) url += '&filters[Year]=' + encodeURIComponent(year);

  var d = fetchJson_(url);
  if (!d) return null;
  if (d.status === 'error') {
    Logger.log('data.gov.in error: ' + d.message);
    return null;
  }
  return {
    source: 'data.gov.in, Daily District-wise Rainfall Data (Ministry of Jal Shakti), agency ' + ag,
    agency: ag,
    filters: { state: state, district: district, year: year },
    count: d.count,
    total: d.total,
    records: d.records || [],
  };
}

function buildKmeaRainfallSheet() {
  var years = ['2021', '2022', '2023', '2024', '2025'];
  var agency = DGI_RAINFALL_AGENCY;

  var ss = SpreadsheetApp.create(
    'KMEA District Rainfall (' + agency + ', data.gov.in)');
  var sh = ss.getActiveSheet();
  sh.setName('Monthly totals');

  var header = ['District', 'Nigam', 'Year',
    'Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec',
    'Annual total (mm)', 'Days with data', 'Unique dates', 'Flag'];
  sh.appendRow(header);
  sh.getRange(1, 1, 1, header.length).setFontWeight('bold');
  sh.setFrozenRows(1);

  var nigam = {
    Hassan: 'CNNL', Tumakuru: 'CNNL', Mandya: 'CNNL', Mysuru: 'CNNL',
    Chikkamagaluru: 'VJNL', Shivamogga: 'KNNL', Haveri: 'KNNL',
    Yadgir: 'KBJNL'
  };

  KMEA_DISTRICTS.forEach(function (dist) {
    years.forEach(function (yr) {
      var r = fetchDistrictRainfall('Karnataka', dist, yr, 2000, agency);
      if (!r || !r.records.length) {
        Logger.log(dist + ' ' + yr + ': no data');
        return;
      }
      var months = [0,0,0,0,0,0,0,0,0,0,0,0];
      var seen = {}, rows = 0;
      r.records.forEach(function (rec) {
        var m = parseInt(rec.Month, 10);
        var v = parseFloat(rec.Avg_rainfall);
        if (m >= 1 && m <= 12 && !isNaN(v)) {
          months[m - 1] += v;
          rows++;
          seen[rec.Date] = true;
        }
      });
      var uniq = Object.keys(seen).length;
      var annual = months.reduce(function (a, b) { return a + b; }, 0);

      // integrity flags
      var flag = '';
      if (rows !== uniq) flag = 'DUPLICATE DATES';
      else if (uniq < 360) flag = 'INCOMPLETE (' + uniq + ' days)';
      if (r.total > r.records.length) flag = 'TRUNCATED, raise limit';

      sh.appendRow([dist, nigam[dist] || '', yr]
        .concat(months.map(function (v) { return +v.toFixed(1); }))
        .concat([+annual.toFixed(1), rows, uniq, flag]));

      Logger.log(dist + ' ' + yr + ': ' + annual.toFixed(1) + ' mm, ' +
        uniq + ' dates' + (flag ? ' [' + flag + ']' : ''));
      Utilities.sleep(300);
    });
  });

  sh.appendRow([]);
  sh.appendRow(['Source: data.gov.in, Daily District-wise Rainfall Data, ' +
    'Ministry of Jal Shakti, Department of Water Resources. Agency: ' +
    agency + '. Retrieved ' + Utilities.formatDate(new Date(), 'IST', 'yyyy-MM-dd') +
    '. Note: this resource also carries an NRSC VIC MODEL series for the ' +
    'same dates; the two must not be combined.']);

  sh.autoResizeColumns(1, header.length);
  Logger.log('SHEET READY: ' + ss.getUrl());
}

// The eight KMEA study districts.
var KMEA_DISTRICTS = [
  'Hassan', 'Tumakuru', 'Mandya', 'Mysuru',
  'Chikkamagaluru', 'Shivamogga', 'Haveri', 'Yadgir'
];

// Pulls a year of daily rainfall for each KMEA district and logs a
// summary. Use it to check coverage before building anything on it.
function testKmeaRainfall() {
  var year = '2025';
  Logger.log('--- KMEA district rainfall, ' + year + ' ---');
  KMEA_DISTRICTS.forEach(function (dist) {
    var r = fetchDistrictRainfall('Karnataka', dist, year, 10);
    if (!r) {
      Logger.log(dist + ': FAILED');
      return;
    }
    Logger.log(dist + ': ' + r.count + ' of ' + r.total + ' records' +
      (r.records.length ? ' | sample: ' + JSON.stringify(r.records[0]) : ''));
  });
  Logger.log('--- done ---');
}

function auditRainfallDuplicates() {
  var r = fetchDistrictRainfall('Karnataka', 'Haveri', '2023', 2000);
  if (!r) { Logger.log('failed'); return; }
  Logger.log('Total the API reports: ' + r.total);
  Logger.log('Records returned: ' + r.records.length);

  var seen = {}, dupes = 0, agencies = {};
  r.records.forEach(function (rec) {
    if (seen[rec.Date]) dupes++;
    seen[rec.Date] = true;
    agencies[rec.Agency_name] = (agencies[rec.Agency_name] || 0) + 1;
  });
  Logger.log('Unique dates: ' + Object.keys(seen).length);
  Logger.log('Duplicate date rows: ' + dupes);
  Logger.log('Agencies present: ' + JSON.stringify(agencies));
}

// ============================================================
// INDIAN DATASET REGISTRY  — add to DataConnectors.gs
//
// TO ADD A NEW DATASET, add one object to DGI_DATASETS below.
// Find its resource id on data.gov.in: open the dataset, click the
// API tab, and copy the UUID between /resource/ and the ? in the
// endpoint. Then run discoverDataset('<uuid>') to print its real
// field names before writing the summarise function — field names
// are wildly inconsistent between datasets and guessing wastes time.
// ============================================================

// Generic query against any data.gov.in resource.
function queryDgi(resourceId, filters, limit) {
  if (!DATAGOVIN_API_KEY) {
    Logger.log('Set DATAGOVIN_API_KEY first.');
    return null;
  }
  var url = 'https://api.data.gov.in/resource/' + resourceId +
    '?api-key=' + DATAGOVIN_API_KEY +
    '&format=json&limit=' + (limit || 1000);
  if (filters) {
    for (var k in filters) {
      if (filters[k]) {
        url += '&filters[' + k + ']=' + encodeURIComponent(filters[k]);
      }
    }
  }
  var d = fetchJson_(url);
  if (!d || d.status === 'error') {
    if (d) Logger.log('data.gov.in: ' + d.message);
    return null;
  }
  return d;
}

// Inspect any resource before wiring it in. Prints field names,
// record counts and a sample row.
function discoverDataset(resourceId) {
  var d = queryDgi(resourceId, null, 5);
  if (!d) { Logger.log('FAILED — check the resource id and key.'); return; }
  Logger.log('Total records: ' + d.total);
  var recs = d.records || [];
  if (!recs.length) { Logger.log('No records returned.'); return; }
  Logger.log('--- FIELDS ---');
  Object.keys(recs[0]).forEach(function (k) {
    Logger.log('  ' + k + '  =  ' + recs[0][k]);
  });
  Logger.log('--- SAMPLE ---');
  Logger.log(JSON.stringify(recs[0], null, 2));
}

// ------------------------------------------------------------
// THE REGISTRY
// Each entry: id, label, and summarise(loc) returning an object of
// fields, or null when it has nothing for this location.
// loc = { country, countryCode, state, district, locality }
// ------------------------------------------------------------
var DGI_DATASETS = [

  // --- 1. Daily district rainfall, IMD gridded (VERIFIED WORKING) ---
  // --- 1. District rainfall, data.gov.in (Ministry of Jal Shakti) ---
  // The resource carries two independent series, IMD GRID MODEL and
  // NRSC VIC MODEL, and their coverage differs by year: IMD does not
  // currently extend into 2025, NRSC does. So probe for the most
  // recent complete year, preferring IMD, and report which was used.
  // Never sum across agencies: one row per date per agency.
  {
    id: 'rainfall',
    label: 'District rainfall',
    resource: '6c05cd1b-ed59-40c2-bc31-e314f39c6971',
    summarise: function (loc) {
      if (!loc.state || !loc.district) return null;
      var thisYear = new Date().getFullYear();
      var probes = [
        ['IMD GRID MODEL', thisYear - 1],
        ['IMD GRID MODEL', thisYear - 2],
        ['NRSC VIC MODEL', thisYear - 1],
        ['NRSC VIC MODEL', thisYear - 2]
      ];
      var best = null;

      for (var i = 0; i < probes.length; i++) {
        var agency = probes[i][0], year = String(probes[i][1]);
        var d = queryDgi(this.resource, {
          State: loc.state,
          District: loc.district,
          Year: year,
          Agency_name: agency
        }, 2000);
        var recs = (d && d.records) || [];
        if (!recs.length) continue;
        if (!best || recs.length > best.recs.length) {
          best = { recs: recs, agency: agency, year: year };
        }
        if (recs.length >= 360) break;   // complete year, stop probing
      }
      if (!best) return null;

      var annual = 0, monsoon = 0, seen = {};
      best.recs.forEach(function (r) {
        var v = parseFloat(r.Avg_rainfall);
        var m = parseInt(r.Month, 10);
        if (isNaN(v)) return;
        annual += v;
        if (m >= 6 && m <= 9) monsoon += v;   // Jun-Sep southwest monsoon
        seen[r.Date] = true;
      });
      var days = Object.keys(seen).length;

      return {
        in_rain_year: best.year,
        in_rain_agency: best.agency,
        in_rain_annual: +annual.toFixed(1),
        in_rain_monsoon: +monsoon.toFixed(1),
        in_rain_days: days,
        in_rain_note: days < 360 ? days + ' days of record, not a full year' : ''
      };
    }
  },

  // --- 2. TEMPLATE: copy this block for each new dataset ---
  // {
  //   id: 'groundwater',
  //   label: 'Groundwater assessment',
  //   resource: 'PASTE-RESOURCE-UUID',
  //   summarise: function (loc) {
  //     var d = queryDgi(this.resource, {
  //       State: loc.state, District: loc.district
  //     }, 500);
  //     if (!d || !d.records || !d.records.length) return null;
  //     var r = d.records[0];
  //     return { in_gw_stage: parseFloat(r.FIELD_NAME) };
  //   }
  // },

];

// Test the whole India pipeline for a point, without the website.
function testIndiaDataConnectorLegacy() {
  var pts = [
    { name: 'Bengaluru', lat: 12.97, lon: 77.59 },
    { name: 'Hassan', lat: 13.00, lon: 76.10 },
    { name: 'Yadgir', lat: 16.77, lon: 77.14 },
    { name: 'Nairobi (control, outside India)', lat: -1.29, lon: 36.82 },
  ];
  pts.forEach(function (p) {
    var r = getIndiaData(p.lat, p.lon);
    Logger.log(p.name + ' -> ' + JSON.stringify(r));
  });
}

// Diagnose reverse geocoding. Run this, send the log.
function diagnoseGeocode() {
  var lat = 12.97, lon = 77.59;   // Bengaluru

  // --- A. BigDataCloud (what the code currently uses) ---
  var urlA = 'https://api.bigdatacloud.net/data/reverse-geocode-client' +
    '?latitude=' + lat + '&longitude=' + lon + '&localityLanguage=en';
  try {
    var a = UrlFetchApp.fetch(urlA, { muteHttpExceptions: true });
    Logger.log('A BigDataCloud HTTP ' + a.getResponseCode());
    Logger.log('A body: ' + a.getContentText().slice(0, 600));
  } catch (e) {
    Logger.log('A threw: ' + e);
  }

  // --- B. Nominatim / OpenStreetMap (fallback candidate) ---
  var urlB = 'https://nominatim.openstreetmap.org/reverse' +
    '?format=jsonv2&lat=' + lat + '&lon=' + lon + '&zoom=10&addressdetails=1';
  try {
    var b = UrlFetchApp.fetch(urlB, {
      muteHttpExceptions: true,
      headers: {
        'User-Agent': 'WIM-Assistant/1.0 (CHRIST University water research)',
        'Accept': 'application/json'
      }
    });
    Logger.log('B Nominatim HTTP ' + b.getResponseCode());
    Logger.log('B body: ' + b.getContentText().slice(0, 800));
  } catch (e) {
    Logger.log('B threw: ' + e);
  }
}

function testWris() {
  var url = 'https://indiawris.gov.in/Dataset/RainFall' +
    '?stateName=Odisha&districtName=Cuttack&agencyName=CWC' +
    '&startdate=2020-12-01&enddate=2020-12-31' +
    '&download=false&page=0&size=10';
  try {
    var res = UrlFetchApp.fetch(url, {
      method: 'post',
      muteHttpExceptions: true,
      headers: { 'accept': 'application/json' }
    });
    Logger.log('HTTP ' + res.getResponseCode());
    Logger.log(res.getContentText().slice(0, 800));
  } catch (e) {
    Logger.log('Apps Script also failed: ' + e);
  }
}

// ------------------------------------------------------------
// Batch dataset discovery for data.gov.in
//
// Paste resource IDs into the list below, run discoverMany(), and
// read the log. Each entry reports whether it responds, how many
// records exist, and its real field names — so you can decide what
// is worth wiring into DGI_DATASETS without writing code first.
//
// To get an id: open a dataset on data.gov.in, click the API tab,
// copy the UUID between /resource/ and the ? in the endpoint URL.
// ------------------------------------------------------------
var DGI_CANDIDATES = [
  // { id: 'paste-uuid-here', label: 'what it is' },
];

function discoverMany() {
  if (!DATAGOVIN_API_KEY) {
    Logger.log('Set DATAGOVIN_API_KEY first.');
    return;
  }
  if (!DGI_CANDIDATES.length) {
    Logger.log('Add resource ids to DGI_CANDIDATES first.');
    return;
  }

  Logger.log('=== data.gov.in batch discovery, ' + DGI_CANDIDATES.length + ' datasets ===');

  DGI_CANDIDATES.forEach(function (c, i) {
    Logger.log('');
    Logger.log('--- ' + (i + 1) + '. ' + (c.label || c.id) + ' ---');

    var d = queryDgi(c.id, null, 5);
    if (!d) {
      Logger.log('  FAILED — bad id, or key rejected.');
      return;
    }
    if (d.status === 'error') {
      Logger.log('  ERROR: ' + d.message);
      return;
    }

    var recs = d.records || [];
    Logger.log('  total records: ' + d.total);
    if (!recs.length) {
      Logger.log('  responds, but returned no records.');
      return;
    }

    var fields = Object.keys(recs[0]);
    Logger.log('  fields (' + fields.length + '): ' + fields.join(', '));

    // Flag the fields that matter for wiring into the portal
    var geo = fields.filter(function (f) {
      return /state|district|block|village|location|lat|lon/i.test(f);
    });
    var time = fields.filter(function (f) {
      return /year|date|month|period|time/i.test(f);
    });
    Logger.log('  geography fields: ' + (geo.join(', ') || 'NONE — cannot filter by district'));
    Logger.log('  time fields: ' + (time.join(', ') || 'none'));
    Logger.log('  sample: ' + JSON.stringify(recs[0]).slice(0, 300));

    Utilities.sleep(400);
  });

  Logger.log('');
  Logger.log('=== done ===');
  Logger.log('Datasets with a district field are wirable into the portal.');
  Logger.log('Datasets without one are still useful as corpus documents.');
}

function checkRainfallFields() {
  discoverDataset('6c05cd1b-ed59-40c2-bc31-e314f39c6971');
}

function testNewKey() {
  var url = 'https://api.data.gov.in/resource/6c05cd1b-ed59-40c2-bc31-e314f39c6971' +
    '?api-key=' + DATAGOVIN_API_KEY +
    '&format=json&limit=1&filters[State]=Karnataka&filters[District]=Hassan' +
    '&filters[Year]=2023&filters[Agency_name]=IMD GRID MODEL';
  var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  Logger.log('HTTP ' + res.getResponseCode());
  if (res.getResponseCode() === 200) {
    Logger.log('KEY WORKS');
  } else {
    Logger.log('KEY STILL BLOCKED — ' + res.getContentText().slice(0, 150));
  }
}
