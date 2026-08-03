// WIM runtime configuration.
// Values are read from Apps Script Project Settings > Script Properties.
// Never paste credentials into this repository.

function scriptProperty_(name, fallback) {
  var value = PropertiesService.getScriptProperties().getProperty(name);
  return value == null || value === '' ? (fallback || '') : value;
}

function requireScriptProperties_(names) {
  var missing = names.filter(function (name) { return !scriptProperty_(name); });
  if (missing.length) {
    throw new Error(
      'Missing Apps Script Properties: ' + missing.join(', ') +
      '. Add them in Project Settings > Script Properties.'
    );
  }
}

var SUPABASE_URL = scriptProperty_('SUPABASE_URL').replace(/\/$/, '');
var SUPABASE_KEY = scriptProperty_('SUPABASE_SERVICE_KEY');
var COHERE_API_KEY = scriptProperty_('COHERE_API_KEY');
var GEMINI_API_KEY = scriptProperty_('GEMINI_API_KEY');
var GEMINI_MODEL = scriptProperty_('GEMINI_MODEL');
var CLAUDE_API_KEY = scriptProperty_('CLAUDE_API_KEY');
var DATAGOVIN_API_KEY = scriptProperty_('DATAGOVIN_API_KEY');
var INGEST_FOLDER_ID = scriptProperty_('INGEST_FOLDER_ID');

function validateCoreConfiguration() {
  requireScriptProperties_([
    'SUPABASE_URL',
    'SUPABASE_SERVICE_KEY',
    'GEMINI_API_KEY',
    'GEMINI_MODEL',
    'DATAGOVIN_API_KEY'
  ]);
  Logger.log('Core WIM configuration is present. Secret values were not logged.');
}

function legacyAdminPanelEnabled_() {
  return scriptProperty_('ENABLE_LEGACY_ADMIN_PANEL', 'false').toLowerCase() === 'true';
}
