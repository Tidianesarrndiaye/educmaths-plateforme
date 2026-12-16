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

   ⚠️ Ce fichier n'est lu qu'UNE SEULE FOIS (au tout premier chargement où
   IndexedDB est vide) : une fois une clé enregistrée dans le navigateur,
   la modifier ici ensuite n'a AUCUN effet — IndexedDB reste prioritaire
   indéfiniment. Si tu changes une clé ici après le premier lancement
   (ex: après avoir régénéré une clé expirée sur la plateforme du
   fournisseur), va dans Assistant IA → ⚙️ Réglages et clique sur le
   bouton "↻" à côté du champ concerné pour forcer la resynchronisation,
   ou recolle la clé à la main.
============================================================
*/
window.EM_DEFAULT_KEYS = {
  claude: "",
  mistral: "",
  nvidia: "",
  groq: "",
  gemini: "",
};
