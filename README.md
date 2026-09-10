# EducMaths — plateforme de suivi S7 (ECC Casablanca)

Plateforme 100% locale (HTML/CSS/JS pur, aucun serveur requis) pour préparer et suivre
tes cours de mathématiques du Semestre 7 : Instabilité et bifurcation de structures minces,
Équations aux dérivées partielles (EDP), Optimisation Stochastique — et toute autre matière
que tu ajoutes ensuite.

## Démarrage rapide

**Option recommandée (plus fiable pour le stockage et les appels API) :** lance un petit
serveur local dans ce dossier, puis ouvre l'adresse indiquée dans ton navigateur.

```bash
# Python (déjà installé sur la plupart des machines)
python3 outils/serveur.py
# puis ouvre http://localhost:8743/index.html
```

Port **8743** choisi volontairement (au lieu de 8000/3000/8080...) car ces ports-là sont
déjà pris par d'autres projets sur cette machine — garde ce port pour ce site, ne le change
pas sans mettre à jour cette ligne.

`outils/serveur.py` sert les fichiers du site (comme `python3 -m http.server`) et ajoute une
petite API (`/api/state`) qui sauvegarde l'état complet du site (matières, notes, résumés,
TDs, tests, réglages) dans `data/state.json`, à la racine du projet — pas seulement dans
IndexedDB. Résultat : les données ne dépendent plus d'un navigateur/profil précis, et
survivent à un "Effacer les données de navigation". `data/` est exclu de Git (données
personnelles, dont la clé API si tu en as configuré une). Si le serveur n'est pas lancé
(ex: site ouvert en double-clic sur `index.html`), tout continue de fonctionner avec
IndexedDB seul, comme avant.

**Accès depuis le téléphone (même réseau Wi-Fi / point d'accès partagé par le PC) :**

1. Sur le PC, récupère l'IP locale : `ipconfig` (Windows) → adresse IPv4 de la carte Wi-Fi
   ou du point d'accès partagé (ex. `192.168.137.1` en mode point d'accès Windows, ou l'IP
   Wi-Fi normale si le PC est simple client du réseau).
2. Lance le serveur avec `--bind 0.0.0.0` (comme ci-dessus) pour qu'il écoute sur toutes les
   interfaces, pas seulement `localhost`.
3. Sur le téléphone (connecté au même réseau), ouvre `http://<IP-du-PC>:8743/index.html`.

Le navigateur affichera "connexion non sécurisée" (normal, c'est du HTTP pas HTTPS) — c'est
sans danger ici : seuls les appareils connectés à ce point d'accès personnel y accèdent, et
les appels aux API IA (Claude/Gemini/Mistral) passent en HTTPS directement depuis le
navigateur, quel que soit le protocole de la page elle-même. Décision assumée : pas de
certificat HTTPS local (ça demanderait d'installer un certificat de confiance sur le
téléphone en plus du PC, sans gain réel dans ce contexte).

**Option la plus simple :** double-clique directement sur `index.html`. Ça fonctionne dans
la plupart des cas (Chrome/Edge), mais certains navigateurs restreignent le stockage local
en mode `file://` — si tes données ne se sauvegardent pas d'une session à l'autre, passe par
un serveur local comme ci-dessus.

Aucune installation, aucune dépendance, aucun compte à créer. Tout tourne dans ton navigateur.

## Ce que tu dois faire au premier lancement

1. Va dans **Assistant IA → ⚙️ Réglages**.
2. Choisis ton **fournisseur IA** (Claude, Gemini ou Mistral) et colle la clé API
   correspondante — récupérable sur [console.anthropic.com](https://console.anthropic.com)
   (Claude), [aistudio.google.com](https://aistudio.google.com/apikey) (Gemini) ou
   [console.mistral.ai](https://console.mistral.ai) (Mistral). Tu peux changer de
   fournisseur à tout moment, rien d'autre à reconfigurer ailleurs sur le site.
   Avec Mistral, choisis un modèle "pixtral" (vision) si tu veux que la correction de TD
   par photo/PDF et la lecture des pièces jointes fonctionnent.
3. Vérifie/ajuste la **date de rentrée S7** (par défaut : 2026-09-02).
4. (Optionnel) Ajuste le nombre de TD par défaut par cours (3 par défaut, modifiable aussi
   au cas par cas depuis chaque page de cours avec "＋ Ajouter un TD").

⚠️ **Ta clé API reste uniquement sur ta machine**, dans le stockage local du navigateur
(IndexedDB). Elle n'est envoyée qu'à l'API officielle du fournisseur choisi quand tu
déclenches toi-même une action (chat, résumé, correction de TD, génération de test,
planning de semaine). Ne publie jamais ce site en ligne avec une clé enregistrée dedans,
et ne le partage pas tel quel — chaque appel à l'IA consomme des crédits sur ton compte
chez le fournisseur choisi (facturation à l'usage propre à chacun).

## Où mettre le contenu de tes cours

Deux façons de faire, qui se complètent :

### 1. Depuis l'interface (pièces jointes personnelles)

Page d'un cours (`Matière → Cours`) :

- Onglet **Cours** : colle tes notes/texte de cours, et/ou uploade des pièces jointes
  (PDF, images, .txt) — polycopiés, diapos, photos de tableau... Chaque pièce jointe a
  maintenant un bouton **👁 Lire** qui l'affiche directement dans la page (PDF/image/texte),
  sans avoir à la télécharger.
- Onglet **Résumé** : bouton "Générer avec l'IA" — résume automatiquement à partir de ce
  que tu as mis dans l'onglet Cours *et* du contenu officiel connecté depuis ton dossier
  local (voir ci-dessous), modifiable ensuite à la main.
- Onglet **TDs** : 3 emplacements par défaut (ajustable). Pour chaque TD : upload de
  l'énoncé (optionnel) + upload de ta réponse, puis "Corriger avec l'IA" → correction
  détaillée avec note indicative.
- Onglet **Test de maîtrise** : génère un QCM sur le cours, réponds, valide → le score est
  enregistré et alimente tes statistiques.
- Bouton **Marquer comme terminé** en haut de la page : compte dans ton % de maîtrise.

Ces pièces jointes sont stockées dans la base locale du navigateur (IndexedDB).

### 2. Depuis le dossier S7-2026-2027/ (à la racine du projet)

C'est la solution pour ne rien re-uploader à la main à chaque fois que tu reçois/ajoutes
un chapitre. Le dossier `S7-2026-2027/` vit **directement à la racine du projet** (à côté
de `js/`, `css/`...) — organise-le par matière, ex :

```text
S7-2026-2027/
  Bifurcation/
    Cours/
      Chap1_Intro.pdf
      Chap2_...pdf
  EDP/
    Cours/
      EDP_Ch1.pdf
  Optimisation Stochastique/
    Cours-Opti-stochastique.pdf
```

Dis-moi (à Claude) d'aller chercher le contenu dedans, ou lance le script toi-même :

```bash
# Repasse sur tout S7-2026-2027/ : chaque sous-dossier reconnu
# (Bifurcation, EDP, Optimisation Stochastique, ...) est resynchronisé d'un coup.
python3 outils/importer_cours.py

# Ou juste une matière en particulier :
python3 outils/importer_cours.py S7-2026-2027/Bifurcation

# Nouvelle matière pas encore reconnue automatiquement (slug obligatoire) :
python3 outils/importer_cours.py S7-2026-2027/Analyse_numerique \
  --slug analyse-numerique --name "Analyse numérique" --prof "X. Y." --color "#e0704f"
```

Ce que ça fait :

- Il repère les fichiers de cours (PDF, images, `.txt`, `.md`) dans chaque sous-dossier —
  en ignorant automatiquement les TD/TP/QCM/examens/corrections/rendus, qui n'ont pas leur
  place dans l'onglet "Cours".
- Il les **référence directement à leur emplacement** dans `S7-2026-2027/` — aucune copie :
  le site les sert tels quels depuis là. Ce dossier n'est pas versionné dans Git (ce sont
  tes propres documents de cours, potentiellement soumis à droit d'auteur), voir `.gitignore`.
- Il régénère `js/data-library.js`, que le site relit à chaque chargement pour créer/mettre
  à jour automatiquement les "cours" correspondants dans la matière — **sans jamais toucher**
  à tes notes, résumés, TDs ou tests déjà enregistrés.
- Chaque chapitre ainsi connecté a un bouton "▶ Lire" qui l'ouvre directement dans le
  navigateur (nouvel onglet), et sert aussi de contexte pour "Générer avec l'IA" (résumé,
  test de maîtrise).
- Il repère aussi les **énoncés de TD numérotés** (ex: `TD1-Gradient.pdf`, dans un
  sous-dossier `TD`/`TDs` si tu en as un) et pré-remplit automatiquement l'énoncé du
  premier emplacement TD du cours du même numéro (`TD1` → "Cours 1", `TD2` → "Cours 2", ...),
  avec le même bouton "▶ Lire". Les corrections du prof (`TD1-...-Correction.pdf`) restent
  ignorées, comme pour les chapitres. Si aucun cours de ce numéro n'existe encore dans
  l'emploi du temps, l'énoncé est ignoré (pas d'erreur).

**Pour ajouter des chapitres au fil du semestre :** dépose-les simplement dans le bon
sous-dossier de `S7-2026-2027/` (ou dans un sous-dossier `Cours`/`Slides` si tu en as un),
puis relance `python3 outils/importer_cours.py` (ou demande-le-moi) — c'est sans danger de
le relancer autant de fois que tu veux : seuls les nouveaux fichiers/matières scannés sont
ajoutés ou mis à jour, le reste ne bouge pas. Recharge ensuite la page du site dans ton
navigateur pour voir le nouveau contenu.

**Si l'algo se trompe** (ex: une simple note ou un fichier annexe pris pour un vrai
chapitre) : chaque chapitre connecté a un bouton **🗑** (sur la page du cours, ou sur la
liste de la matière) qui propose deux choix — **Retirer maintenant** (rapide, mais peut
réapparaître si tu resynchronises le dossier) ou **Exclure définitivement** (n'est plus
jamais reconnecté, même après une nouvelle synchronisation). Dans les deux cas, l'avancement/
tests éventuellement enregistrés dessus sont purgés pour ne plus fausser tes statistiques de
maîtrise. Pour un énoncé de TD associé au mauvais cours, un bouton **🗑** à côté de son nom
dans l'onglet TDs le détache définitivement (ne touche pas à ta réponse ni à ta correction
déjà faites).

**Reconnaissance automatique des matières :** `Bifurcation`, `EDP` et `Optimisation
Stochastique` sont déjà reconnues par leur nom de dossier. Pour qu'une nouvelle matière soit
reconnue automatiquement la prochaine fois, ajoute une entrée dans `KNOWN_SUBJECTS` en haut
de `outils/importer_cours.py` (demande-moi de le faire).

## Emploi du temps

`js/data-schedule.js` contient la **structure** de l'emploi du temps S7 (jours/heures/cours
par semaine), extraite du fichier Excel prévisionnel que tu as fourni — qui est celui de
l'année précédente (2025-2026), donné comme **prototype/modèle de mise en page**.

Le site recalcule automatiquement les **vraies dates** de cette année à partir de la date
de rentrée que tu as réglée (Assistant IA → Réglages), en gardant le même déroulé
jour-par-jour/heure-par-heure. Le "Cours 1", "Cours 2"... de chaque matière et les dates
d'examen/rattrapage sont positionnés de la même façon.

**Dès que tu reçois le véritable EDT S7 2026-2027** (Excel, y compris à chaque nouvelle
version "prévisionnelle" republiée par l'école) :

1. **Solution recommandée — directement dans le site :** va dans **Emploi du temps →
   Importer un nouvel EDT**, choisis le fichier `.xlsx` téléchargé. Tout est relu et
   reconstruit dans ton navigateur (aucun envoi sur internet, aucune installation) :
   la grille se met à jour, et les dates des cours de Bifurcation/EDP/Optimisation
   Stochastique sont resynchronisées automatiquement (nouvelles séances ajoutées si besoin).
   Tes notes/résumés/TDs/tests déjà faits ne sont pas touchés — ils restent liés aux mêmes
   identifiants de cours (cm1, cm2...). Tu peux répéter cette opération autant de fois que
   l'EDT change dans l'année.

   Ça fonctionne dans tout navigateur récent (Chrome, Edge, Firefox, Safari). Si jamais ça
   ne marche pas sur ta machine (très vieux navigateur), utilise la solution de secours
   ci-dessous.

2. **Solution de secours — script Python (si l'import direct ne fonctionne pas, ou si le
   format du fichier a trop changé) :**

   ```bash
   cd outils
   pip install openpyxl
   python3 regenerer_donnees.py chemin/vers/nouvel_EDT.xlsx
   ```

   Ça régénère `js/data-schedule.js` et `js/data-subjects.js` (le "modèle de départ" que le
   site recharge si sa base est vide). Ou plus simple encore : envoie-moi le fichier dans le
   chat et je m'en occupe.

## Structure du projet

```text
index.html              Page d'accueil (statistiques, matières, aujourd'hui, échéances)
planning.html           Emploi du temps complet + planning de travail généré par l'IA
matiere.html            Liste des cours d'une matière (?slug=...)
matiere-nouvelle.html   Ajouter une nouvelle matière
cours.html              Détail d'un cours (contenu, résumé, TDs, test, terminé)
assistant.html          Chat IA + réglages (clé API, modèle, rentrée, sauvegarde)
lecteur.html            Lecteur de pièces jointes indépendant (nouvel onglet, plein écran)

css/style.css           Design system (clair/sombre automatique)

js/db.js                Couche de stockage (IndexedDB) — subjects, progress, tds,
                         attempts, chat, settings
js/date-utils.js        Calcul des vraies dates à partir de la rentrée réglée
js/claude-api.js        Appels à l'API Claude (Anthropic) depuis le navigateur
js/ai-gemini.js         Appels à l'API Gemini (Google) depuis le navigateur
js/ai-mistral.js        Appels à l'API Mistral depuis le navigateur
js/ai-providers.js      Sélecteur de fournisseur IA (Claude/Gemini/Mistral) — c'est lui
                         que le reste du site appelle (EM_AI.callAI), jamais un fournisseur
                         directement
js/stats.js             Calcul des statistiques de maîtrise
js/common.js            Sidebar, thème, utilitaires partagés
js/data-schedule.js     Trame de départ de l'EDT (générée depuis l'Excel fourni au lancement)
js/data-subjects.js     Matières/cours de départ (générés depuis l'Excel fourni)
js/data-library.js      Bibliothèque de chapitres connectés depuis ton dossier local
                         (générée par outils/importer_cours.py, fusionnée par js/db.js)
js/xlsx-lite.js         Lecteur .xlsx maison (ZIP + XML), sans dépendance externe
js/edt-import.js        Reconstruction de l'EDT + mise à jour des matières depuis un import
js/app-*.js             Logique propre à chaque page

S7-2026-2027/           Tes fichiers de cours (PDF/images), organisés par matière — c'est
                         ce dossier qu'importer_cours.py scanne ; non versionné dans Git
                         (voir .gitignore)

outils/regenerer_donnees.py   Script de secours (Python) pour régénérer les données
                               hors-ligne si l'import direct dans le site ne suffit pas
outils/importer_cours.py      Connecte le contenu de cours d'un dossier local (ex: S7*)
                               à la plateforme (voir "Où mettre le contenu de tes cours")
```

## Ajouter une matière / un cours

- **Nouvelle matière** : lien "＋ Ajouter une matière" dans le menu de gauche. Le site
  n'est pas limité aux 3 matières de départ — ajoute n'importe quel module de l'école.
- **Nouveau cours** dans une matière existante : bouton "＋ Ajouter un cours" en haut de
  la page de la matière.
- **Modifier/supprimer une matière** : bouton "✏️ Modifier" sur sa page.
- **Renommer un cours** : bouton "✏️ Renommer" sur sa page.

## Sauvegarde de tes données

Tout est stocké **uniquement dans ce navigateur, sur cette machine** (IndexedDB). Si tu
changes d'ordinateur/navigateur, ou si tu vides les données de site, tu perds tout ce qui
n'a pas été exporté.

Va dans **Assistant IA → Réglages → Sauvegarde de mes données** pour :

- **Exporter** un fichier `.json` complet (à garder de côté régulièrement) ;
- **Importer** un fichier exporté précédemment pour restaurer/fusionner tes données.

## Tests rapides

Pour vérifier les fonctions critiques du navigateur sans installer de dépendance lourde :

```bash
node tests/critical.test.js
```

Cela contrôle des points sensibles comme :

- validation de la slugification et de l'échappement HTML,
- calcul des dates de l'emploi du temps,
- présence des fonctions critiques de stockage/import,
- message d'erreur lisible quand l'API Claude/Gemini/Mistral échoue,
- le sélecteur de fournisseur IA (`EM_AI.callAI`) qui redirige bien vers le bon fournisseur.

## Notes techniques

- Aucune dépendance externe, aucun CDN : tout le CSS/JS est en local, le site fonctionne
  hors-ligne (sauf les appels volontaires à l'IA, qui nécessitent une connexion internet).
- Trois fournisseurs IA au choix (Claude, Gemini, Mistral) — voir "Ce que tu dois faire au
  premier lancement". Chaque module (`js/claude-api.js`, `js/ai-gemini.js`, `js/ai-mistral.js`)
  expose la même interface (`{system, messages, maxTokens} -> {text, raw}`) avec le même
  format de blocs de contenu (texte/image/document en base64) ; `js/ai-providers.js` choisit
  lequel appeler selon le réglage courant. Changer de fournisseur dans les Réglages ne
  nécessite donc aucun changement ailleurs dans le site.
- Les appels se font directement depuis le navigateur (pour Claude, avec l'en-tête
  `anthropic-dangerous-direct-browser-access`). C'est adapté à un usage personnel/local —
  n'héberge pas ce site en ligne avec une clé API dedans.
- Les corrections de TD acceptent PDF, images (photo de copie) et fichiers texte.
  Les PDF et images sont envoyés tels quels au modèle (vision/document), qui les lit
  directement.
- Les tests de maîtrise sont générés en JSON par le modèle puis rendus en QCM interactif ;
  si la génération échoue (réponse mal formée), clique simplement à nouveau sur
  "Générer un nouveau test".
- L'import direct d'EDT (`js/xlsx-lite.js`) lit le fichier `.xlsx` "à la main" (c'est un ZIP
  contenant des XML) avec l'API navigateur native `DecompressionStream` — pas de librairie
  tierce à charger. Il ne s'intéresse qu'aux cellules texte (jours, horaires, libellés de
  cours) ; les cellules numériques/dates du fichier ne sont pas utilisées, puisque les vraies
  dates sont de toute façon recalculées depuis la rentrée réglée.
