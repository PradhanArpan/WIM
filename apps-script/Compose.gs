// Migrated from the corresponding WIM DOCX reference file.
// Runtime configuration is supplied by Config.gs via Script Properties.

// ============================================================
// Compose.gs  — the numeric-discipline compose layer
//
// Self-contained so Code.gs barely changes. It exposes two things:
//   buildGroundedPrompt(question, toolContext, corpusChunks)
//   COMPOSE_RULES
// and the router entry composeAnswerContext(question, context) that
// Code.gs calls in one line.
//
// Code.gs needs only this hook inside doPost, before it builds the
// LLM prompt:
//
//   var grounding = composeAnswerContext(question, requestContext);
//   // grounding.toolContext  -> measured data (may be '')
//   // grounding.hadTool      -> true if a tool answered
//   // then build your prompt with buildGroundedPrompt(...)
// ============================================================

var COMPOSE_RULES = [
  'You are the WIM assistant. You explain, retrieve, and cite. You do',
  'NOT estimate, guess, or recall numbers from general knowledge.',
  '',
  'RULES FOR NUMBERS:',
  '1. Every quantity must come from the MEASURED DATA block or a cited',
  '   corpus passage. If neither has it, say WIM does not currently',
  '   hold that figure. Never supply a number from your own knowledge.',
  '2. When MEASURED DATA gives a primary value and alternatives, give',
  '   the primary first with its source, then the alternatives with',
  '   theirs. Do not hide that sources differ.',
  '3. State source, and where given method, year and confidence, for',
  '   every figure. "748 mm (IMD gridded, 2023)" not "about 750 mm".',
  '4. If the provenance note says sources are for different years and',
  '   not comparable, say so — do not present them as a disagreement.',
  '5. Never collapse a range or uncertainty into one confident number.',
  '6. For governance figures (limits, standards, rules), cite the',
  '   document and add that the reader should verify against the',
  '   current official source.',
  '',
  'RULES FOR EVERYTHING ELSE:',
  '7. Explain concepts and context freely from the corpus.',
  '8. Plain prose. No markdown, no asterisks, no headers. Dashes for lists.',
  '9. Answer in the language of the question.',
].join('\n');

// One call for Code.gs: returns measured-data grounding for a question.
// context = { state, district, lat, lon } from the frontend.
function composeAnswerContext(question, context) {
  var toolResult = null;
  try {
    toolResult = routeNumericQuery(question, context || {});
  } catch (e) {
    Logger.log('router error: ' + e);
  }
  return {
    hadTool: !!(toolResult && toolResult.primary),
    toolContext: toolResult ? toolResultToContext(toolResult) : '',
    raw: toolResult,
  };
}

// Assemble the final prompt: rules, then measured data (highest
// authority), then corpus passages, then the question.
function buildGroundedPrompt(question, toolContext, corpusChunks) {
  return COMPOSE_RULES +
    '\n\n' + (toolContext ? toolContext + '\n\n' : '') +
    'CORPUS PASSAGES:\n' + (corpusChunks || '(none retrieved)') +
    '\n\nQUESTION: ' + question;
}
