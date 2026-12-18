const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const ts = require('typescript');

const sourcePath = path.join(__dirname, '..', 'lib', 'loloFastIntents.ts');
const source = fs.readFileSync(sourcePath, 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const loaded = new Module(sourcePath, module);
loaded.filename = sourcePath;
loaded.paths = Module._nodeModulePaths(path.dirname(sourcePath));
loaded._compile(compiled, sourcePath);
const { detectLoloReplyLanguage, matchLoloFastIntent, PRECODED } = loaded.exports;

const cases = [
  ['sad', 'fil', 'Malungkot ako.'], ['sad', 'en', 'I feel sad.'], ['sad', 'ceb', 'Naguol ko.'], ['sad', 'ilo', 'Nalidayak.'],
  ['crying', 'fil', 'Naiiyak ako.'], ['crying', 'en', 'I feel like crying.'], ['crying', 'ceb', 'Nanghihilak ko.'], ['crying', 'ilo', 'Aguy-uyekak.'],
  ['alone', 'fil', 'Nalulungkot ako mag-isa.'], ['alone', 'en', 'I feel alone and sad.'], ['alone', 'ceb', 'Nag-inusara ko ug naguol.'], ['alone', 'ilo', 'Agmaymaysaak ken naliday.'],
  ['tired', 'fil', 'Pagod na ako.'], ['tired', 'en', 'I am tired.'], ['tired', 'ceb', 'Kapoy na kaayo ko.'], ['tired', 'ilo', 'Nabannogak.'],
  ['low_motivation', 'fil', 'Wala akong gana.'], ['low_motivation', 'en', 'I have no motivation.'], ['low_motivation', 'ceb', 'Wala koy gana.'], ['low_motivation', 'ilo', 'Awan gana ko.'],
  ['family', 'fil', 'Miss ko ang pamilya ko.'], ['family', 'en', 'I miss my family.'], ['family', 'ceb', 'Mingawon ko sa akong pamilya.'], ['family', 'ilo', 'Mailiwak iti pamilia.'],
  ['happy', 'fil', 'Masaya ako.'], ['happy', 'en', 'I am happy.'], ['happy', 'ceb', 'Malipayon ko.'], ['happy', 'ilo', 'Naragsakak.'],
  ['no_one', 'fil', 'Wala akong makausap.'], ['no_one', 'en', 'No one to talk to.'], ['no_one', 'ceb', 'Wala koy kastorya.'], ['no_one', 'ilo', 'Awan ti makisarita kaniak.'],
  ['worried', 'fil', 'Nag-aalala ako.'], ['worried', 'en', 'I am worried.'], ['worried', 'ceb', 'Nabalaka ko.'], ['worried', 'ilo', 'Agdanagak.'],
  ['afraid', 'fil', 'Natatakot ako.'], ['afraid', 'en', 'I feel scared.'], ['afraid', 'ceb', 'Nahadlok ko.'], ['afraid', 'ilo', 'Agbutengak.'],
  ['thoughts', 'fil', 'Marami akong iniisip.'], ['thoughts', 'en', 'I have a lot on my mind.'], ['thoughts', 'ceb', 'Daghan kog gihunahuna.'], ['thoughts', 'ilo', 'Adu ti pampanunotek.'],
  ['problem', 'fil', 'May problema ako.'], ['problem', 'en', 'I have a problem.'], ['problem', 'ceb', 'Naa koy problema.'], ['problem', 'ilo', 'Adda problema ko.'],
  ['greeting', 'fil', 'Magandang umaga, Lolo Pat.'], ['greeting', 'en', 'Good morning, Lolo Pat.'], ['greeting', 'ceb', 'Maayong buntag, Lolo Pat.'], ['greeting', 'ilo', 'Naimbag a bigat, Lolo Pat.'],
  ['senior_id', 'fil', 'Paano kumuha ng senior citizen ID?'], ['senior_id', 'en', 'How to get a senior citizen ID?'], ['senior_id', 'ceb', 'Unsaon pagkuha og senior citizen ID?'], ['senior_id', 'ilo', 'Kasano ti panag-ala iti senior citizen ID?'],
  ['assistance', 'fil', 'Paano mag-apply ng financial assistance?'], ['assistance', 'en', 'How to apply for financial assistance?'], ['assistance', 'ceb', 'Unsaon pag-apply og financial assistance?'], ['assistance', 'ilo', 'Kasano ti panag-aplikar iti financial assistance?'],
  ['discount', 'fil', 'Paano gamitin ang senior citizen discount?'], ['discount', 'en', 'How do I use my senior discount?'], ['discount', 'ceb', 'Unsaon paggamit sa senior citizen discount?'], ['discount', 'ilo', 'Kasano ti panagusar iti senior discount?'],
  ['osca', 'fil', 'Nasaan ang OSCA?'], ['osca', 'en', 'Where is the OSCA office?'], ['osca', 'ceb', 'Asa ang OSCA?'], ['osca', 'ilo', 'Sadino ti OSCA?'],
  ['requirements', 'fil', 'Ano ang mga requirements?'], ['requirements', 'en', 'What are the requirements?'], ['requirements', 'ceb', 'Unsa ang mga requirements?'], ['requirements', 'ilo', 'Ania dagiti kasapulan?'],
  ['movie', 'fil', 'Paano mag-apply sa movie center?'], ['movie', 'en', 'How to apply at the movie center?'], ['movie', 'ceb', 'Unsaon pag-apply sa movie center?'], ['movie', 'ilo', 'Kasano ti panag-aplikar iti movie center?'],
  ['transfer', 'fil', 'Paano kumuha ng certificate of transfer?'], ['transfer', 'en', 'How to get a certificate of transfer?'], ['transfer', 'ceb', 'Unsaon pagkuha og certificate of transfer?'], ['transfer', 'ilo', 'Kasano ti panag-ala iti certificate of transfer?'],
];

for (const [intent, language, transcript] of cases) {
  assert.equal(detectLoloReplyLanguage(transcript, 'en'), language, `language: ${transcript}`);
  const reply = matchLoloFastIntent(transcript, 'en');
  assert.ok(reply, `intent should match: ${transcript}`);
  assert.equal(reply.intent, intent, `intent: ${transcript}`);
  assert.equal(reply.language, language, `selected language: ${transcript}`);
  assert.equal(reply.text, PRECODED[intent].replies[language], `selected reply variant: ${transcript}`);
}

assert.equal(detectLoloReplyLanguage('Kapoy na kaayo ko.', 'en'), 'ceb');
assert.equal(detectLoloReplyLanguage('Nalidayak.', 'en'), 'ilo');
assert.equal(detectLoloReplyLanguage('Kumusta ka?', 'en'), 'en', 'ambiguous text uses app fallback');
assert.equal(matchLoloFastIntent('Lolo Pat, what can I do if I feel lonely?', 'en'), null, 'uncovered intent remains Groq-bound');
console.log(`Passed ${cases.length} four-language precoded intent checks plus fallback checks.`);
