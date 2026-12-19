/*
============================================================
   EducMaths — clés API par défaut (modèle à copier)

   1. Copie ce fichier en "js/config.local.js" (même dossier).
   2. Remplis les clés que tu utilises (laisse "" pour les autres).
   3. js/config.local.js est ignoré par Git (.gitignore) : ta clé
      reste uniquement sur ta machine, jamais poussée sur le dépôt.

   Au premier chargement de l'app, si aucune clé n'est encore
   enregistrée dans la base locale du navigateur, la clé définie
   ici est utilisée automatiquement — plus besoin de la ressaisir
   à chaque nouveau navigateur/appareil sur cette machine.

   Synchronisation bidirectionnelle avec le serveur local :
   - Modifier une clé dans Assistant IA → ⚙️ Réglages puis cliquer
     sur « Enregistrer les réglages » met aussi à jour js/config.local.js.
   - Modifier une clé directement dans ce fichier déclenche un
     bandeau d'alerte au chargement avec un bouton « Synchroniser »
     pour choisir la bonne valeur (fichier ou navigateur). Tu peux
     aussi cliquer sur « ↻ » à côté d'un champ ou sur
     « ↻ Actualiser depuis config.local.js ».
============================================================
*/
window.EM_DEFAULT_KEYS = {
  claude: "",
  mistral: "",
  nvidia: "",
  groq: "",
  gemini: "",
};
