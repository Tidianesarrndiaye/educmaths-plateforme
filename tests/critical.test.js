/* Lanceur principal des tests critiques JavaScript (découpés par cas d'usage). */
const suites = [
  require('./core.test.js'),
  require('./ai-providers.test.js'),
  require('./dictation.test.js'),
  require('./navigation-ui.test.js'),
  require('./assistant-rag.test.js'),
  require('./workspace-data.test.js'),
  require('./learning-loop.test.js'),
];

(async () => {
  for (const suite of suites) {
    await suite.run();
  }
  console.log('critical tests passed');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
