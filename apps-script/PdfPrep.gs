// Migrated from the corresponding WIM DOCX reference file.
// Runtime configuration is supplied by Config.gs via Script Properties.

// ============================================================
// PDF PREP  — new file: PdfPrep.gs
//
// Automates the mechanical half of adding PDFs to the corpus:
// converts PDF to Google Doc (with OCR for scans), prepends the
// meta line, and moves the result into the inbox ready for
// ingestFromDrive.
//
// WHAT IT CANNOT DO FOR YOU
// - decide whether the content is accurate  (your review)
// - decide whether it is safe to publish    (your review)
// - split a 200-page manual into chapters   (needs judgement)
// It flags long documents rather than splitting them blindly.
//
// ONE-TIME SETUP
// Apps Script left sidebar -> Services (+) -> Drive API -> Add.
// Without that, Drive.Files.copy below is undefined.
//
// FOLDERS
// Put source PDFs in a folder called WIM-Corpus-Source.
// Converted Docs land in WIM-Corpus-Inbox.
//
// NAMING CONVENTION (optional, controls the meta line)
// Prefix the filename to set the category:
//   G_  governance  (standards, law, schemes)  <- default
//   T_  technical
//   N_  general
// e.g. G_CGWB_Hassan_groundwater_2024.pdf
// ============================================================
var PDF_SOURCE_FOLDER = 'WIM-Corpus-Source';
var PDF_INBOX_FOLDER = 'WIM-Corpus-Inbox';
var PDF_LONG_WARN_WORDS = 8000;   // above this, suggest splitting

function prepPdfs() {
  var src = getOrCreateFolder_(PDF_SOURCE_FOLDER);
  var inbox = getOrCreateFolder_(PDF_INBOX_FOLDER);

  if (typeof Drive === 'undefined') {
    Logger.log('Drive API service is not enabled. Services (+) -> Drive API -> Add.');
    return;
  }

  var files = src.getFilesByType(MimeType.PDF);
  var done = 0, skipped = 0;

  while (files.hasNext()) {
    var pdf = files.next();
    var name = pdf.getName();

    if (name.indexOf('[CONVERTED]') === 0) { skipped++; continue; }

    Logger.log('--- ' + name + ' ---');
    try {
      var docName = cleanName_(name);

      // Convert. OCR runs automatically for scanned pages.
      var copy = Drive.Files.copy(
        { title: docName, mimeType: MimeType.GOOGLE_DOCS },
        pdf.getId(),
        { convert: true, ocr: true, ocrLanguage: 'en' }
      );

      var doc = DocumentApp.openById(copy.id);
      var body = doc.getBody();
      var words = body.getText().split(/\s+/).filter(String).length;

      // Prepend the meta line as the very first paragraph
      var meta = buildMeta_(name);
      body.insertParagraph(0, meta);
      doc.saveAndClose();

      DriveApp.getFileById(copy.id).moveTo(inbox);
      pdf.setName('[CONVERTED] ' + name);

      Logger.log('  -> ' + docName + '  (' + words + ' words)');
      Logger.log('  meta: ' + meta);
      if (words > PDF_LONG_WARN_WORDS) {
        Logger.log('  LONG: consider splitting by chapter before ingesting, ' +
          'otherwise citations will point at the whole document.');
      }
      if (words < 200) {
        Logger.log('  VERY SHORT: conversion may have failed. Open and check ' +
          'before ingesting. Scanned pages without clear text produce this.');
      }
      done++;
    } catch (err) {
      Logger.log('  FAILED: ' + err);
      skipped++;
    }
  }

  Logger.log('');
  Logger.log('Converted ' + done + ', skipped ' + skipped + '.');
  Logger.log('NEXT: open each Doc in ' + PDF_INBOX_FOLDER + ', read enough to ' +
    'trust it, correct the meta line if needed, then run ingestFromDrive.');
}

// Build a meta line from the filename. Category from the prefix,
// topic from the rest. Defaults to governance, which is the safe
// choice: an unnecessary caveat costs nothing, a missing one misleads.
function buildMeta_(filename) {
  var base = filename.replace(/\.pdf$/i, '');
  var category = 'governance';
  if (/^T_/i.test(base)) category = 'technical';
  else if (/^N_/i.test(base)) category = 'general';
  base = base.replace(/^[GTN]_/i, '');

  var topic = base.replace(/[_\-]+/g, ' ').trim();
  var today = Utilities.formatDate(new Date(), 'IST', 'yyyy-MM');
  return 'meta: language=en; tier=curated; category=' + category +
    '; topic=' + topic + ', accessed ' + today;
}

function cleanName_(filename) {
  return filename.replace(/\.pdf$/i, '').replace(/^[GTN]_/i, '');
}

function getOrCreateFolder_(name) {
  var it = DriveApp.getFoldersByName(name);
  return it.hasNext() ? it.next() : DriveApp.createFolder(name);
}

// Check what is waiting, without converting anything.
function listPdfSources() {
  var src = getOrCreateFolder_(PDF_SOURCE_FOLDER);
  var files = src.getFilesByType(MimeType.PDF);
  var n = 0;
  while (files.hasNext()) {
    var f = files.next();
    var flag = f.getName().indexOf('[CONVERTED]') === 0 ? '  [already done]' : '';
    Logger.log(Math.round(f.getSize() / 1024) + ' KB  ' + f.getName() + flag);
    n++;
  }
  Logger.log(n ? '' : 'No PDFs in ' + PDF_SOURCE_FOLDER + '.');
}

// Compare same-named files by content, not filename.
// Tells you definitively whether they are chapters or copies.
function inspectSameNamed() {
  var inbox = getOrCreateFolder_(PDF_INBOX_FOLDER);
  var files = inbox.getFilesByType(MimeType.GOOGLE_DOCS);
  var groups = {};

  while (files.hasNext()) {
    var f = files.next();
    var key = f.getName().trim().toLowerCase();
    (groups[key] = groups[key] || []).push(f);
  }

  Object.keys(groups).forEach(function (k) {
    var g = groups[k];
    if (g.length < 2) return;
    Logger.log('=== ' + g[0].getName() + '  (' + g.length + ' files) ===');
    g.forEach(function (f) {
      var text = DocumentApp.openById(f.getId()).getBody().getText();
      var words = text.split(/\s+/).filter(String).length;
      var opening = text.replace(/\s+/g, ' ').slice(0, 120);
      Logger.log('  ' + words + ' words | ' + f.getDateCreated());
      Logger.log('    opens: ' + opening);
    });
    Logger.log('');
  });
}

// Rename a Doc and correct its meta topic in one step.
// Fill in the mapping, then run.
function retitleDocs() {
  var RENAMES = [
    ['4', 'Tank Irrigation in Karnataka - Ch7 Suggestions'],
    ['5', 'Tank Irrigation in Karnataka - Ch8 Appendices Water Supply'],
  ];

  var inbox = getOrCreateFolder_(PDF_INBOX_FOLDER);
  RENAMES.forEach(function (pair) {
    var oldName = pair[0], newName = pair[1];
    var files = inbox.getFilesByName(oldName);
    if (!files.hasNext()) {
      Logger.log('NOT FOUND: "' + oldName + '"');
      return;
    }
    var f = files.next();
    var doc = DocumentApp.openById(f.getId());
    var body = doc.getBody();
    var first = body.getParagraphs()[0];

    if (first.getText().indexOf('meta:') === 0) {
      first.setText(
        'meta: language=en; tier=curated; category=governance; topic=' +
        newName + ', accessed ' +
        Utilities.formatDate(new Date(), 'IST', 'yyyy-MM'));
    }
    doc.saveAndClose();
    f.setName(newName);
    Logger.log('renamed: "' + oldName + '" -> "' + newName + '"');
  });
}

// Trash duplicate copies in the inbox, keeping the earliest of each.
// Confirmed safe: inspectSameNamed showed identical word counts and
// identical opening text for every pair, so these are copies from a
// second prepPdfs run, not chapters.
function removeDuplicates() {
  var inbox = getOrCreateFolder_(PDF_INBOX_FOLDER);
  var files = inbox.getFiles();
  var seen = {}, dupes = [];

  while (files.hasNext()) {
    var f = files.next();
    var key = f.getName().trim().toLowerCase();
    if (seen[key]) {
      var keep = seen[key], drop = f;
      if (f.getDateCreated() < keep.getDateCreated()) {
        drop = keep;
        seen[key] = f;
      }
      dupes.push(drop);
    } else {
      seen[key] = f;
    }
  }

  if (!dupes.length) {
    Logger.log('No duplicates found.');
    return;
  }
  dupes.forEach(function (f) {
    Logger.log('trashed: ' + f.getName() + '  (' + f.getDateCreated() + ')');
    f.setTrashed(true);
  });
  Logger.log('');
  Logger.log('Removed ' + dupes.length + ' duplicate file(s).');
}
