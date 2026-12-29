// EducMaths EV-11 — Stub JS vide servi uniquement sur Vercel pour les fichiers
// locaux ignorés par Git (js/data-library.js, js/config.local.js).
// Évite les erreurs 404 / MIME sans jamais toucher aux fichiers locaux.

module.exports = function handler(req, res) {
  res.setHeader("Content-Type", "application/javascript; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.status(200).send("/* cloud stub */\n");
};
