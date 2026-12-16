# Assistant IA

Ouvre **Assistant IA** dans la barre du haut pour discuter avec ton assistant, ou clique sur l’onglet **⚙️ Réglages** (`assistant.html?tab=reglages`) pour configurer tes fournisseurs, l’index RAG et tes sauvegardes. Le bouton flottant **✦ Assistant IA** permet aussi de poser une question en gardant le cours à l’écran.

## Régler le fournisseur

![Panneau des réglages](images/assistant_reglages.png)

Ouvre **Réglages**, choisis un **Fournisseur IA**, renseigne ta clé personnelle et clique sur **Enregistrer les réglages**. Le panneau s’ouvre automatiquement si le fournisseur sélectionné attend une clé. Envoie une courte question pour vérifier l’accès de ton compte au modèle.

| Fournisseur | Utilisation dans EducMaths |
|---|---|
| Gemini (Google) | Premier choix pour mettre en forme du texte. Crée ta clé dans Google AI Studio. Choisis un modèle accessible au palier gratuit de ton projet. |
| NVIDIA NIM | Solution de repli avec l’accès développeur pour le prototypage. Renseigne la clé du catalogue et l’identifiant du modèle. Le serveur Python relaie les appels. Choisis un modèle de vision pour une photo. Le connecteur ne lit pas le contenu des PDF. |
| Claude (Anthropic) | Colle ta clé Anthropic et sélectionne un modèle auquel ton compte a accès. |
| Mistral | Colle ta clé Mistral et renseigne un modèle de ton compte compatible avec le texte ou les pièces jointes utilisées. |

Les quotas dépendent du compte et du modèle. Les liens de création des clés figurent dans le [README](../README.md#configurer-lia-pour-les-notes). Pour essayer des modèles hors ligne en dehors des connecteurs intégrés, consulte [Modèles locaux : Ollama et LM Studio](modeles-locaux.md).

Les réglages incluent aussi la date de rentrée et le nombre de TD par défaut pour les cours. Pour préremplir une installation, copie `js/config.local.example.js` vers `js/config.local.js` et renseigne les fournisseurs voulus. Une clé déjà enregistrée est prioritaire. Clique sur **↻** à côté du champ pour relire la valeur du fichier.

## Poser une question dans l’assistant complet

![Conversation et réponses](images/assistant_chat.png)

**Entrée** envoie et **Maj+Entrée** ajoute une ligne. Le compositeur unifié permet aussi de **dicter au micro** (`🎙` + sélecteur `FR`/`EN`/`AR`, dictée navigateur) et de **joindre des images ou PDF** (`＋` ou `Ctrl+V` directement dans la zone de saisie). Une suggestion remplit le champ de saisie, ce qui permet de la modifier avant l’envoi. **Affiner** demande de nouvelles suggestions en tenant compte des questions récentes. L’application peut aussi en générer après une réponse. Ces générations utilisent le fournisseur configuré.

Le bouton **Copier la réponse** copie le Markdown. Pour mettre en forme des notes tapées, colle ton brouillon, demande par exemple « Regroupe ces idées par intervention, garde les noms et les chiffres », puis copie la réponse dans une nouvelle note. En cas d’erreur, **Réessayer ce prompt** relance la question. Jusqu’à 15 messages précédents de la conversation, hors erreurs, accompagnent la nouvelle demande.

![Options de contexte](images/assistant_contexte.png)

| Option de contexte | Ce que reçoit le fournisseur |
|---|---|
| Mon emploi du temps de la semaine | Malgré le libellé, cette case ajoute l’emploi du temps **daté du semestre entier**. Dans l’assistant complet, la requête inclut tous les groupes. |
| Mes statistiques de progression | Matières, niveaux, pourcentages de cours terminés et moyennes aux tests disponibles. |
| Cours de référence | Matière, cours, résumé existant, notes Markdown accessibles, support officiel lisible et pièces jointes image ou PDF. Le traitement dépend du fournisseur. |

La date du jour, la rentrée et la semaine actuelle sont fournies même quand la case de l’emploi du temps est décochée. **Effacer l’historique** demande confirmation et efface les messages de l’assistant complet.

## Utiliser l’assistant flottant

Ouvre **✦ Assistant IA** depuis une matière, un cours ou le planning. Sur la page d’une matière, il reçoit les titres des chapitres. Dans un cours, il peut aussi recevoir le contenu disponible, notamment les notes, le résumé, le support et les pièces jointes image ou PDF. Le contexte inclut l’EDT du semestre. Depuis le planning, il applique les filtres de groupe affichés.

- Ouvre **Historique des conversations** pour retrouver une session. Les filtres **Toutes**, **Cette page**, **En cours** et **Closes** permettent de parcourir les discussions.
- **Nouvelle session** ouvre un fil pour le contexte courant. Une session terminée reste consultable. Pour poursuivre le travail, utilise **Nouvelle discussion**.
- La croix ferme le panneau. Le balai efface l’affichage en conservant l’historique. Un bouton **Copier** permet de récupérer directement une réponse. La suppression d’une session depuis l’historique demande confirmation et efface ses messages.
- Changer de matière ou de chapitre sur place depuis la barre latérale met automatiquement à jour le contexte et le brouillon du panneau.
- Le micro dicte la question en français, anglais ou arabe quand le navigateur prend en charge la reconnaissance vocale. Relis le texte puis envoie-le.

## Recherche dans les cours (RAG hybride local)

Lorsque le serveur local (`python outils/serveur.py`) est lancé, EducMaths maintient un index local `data/rag_index.sqlite` couvrant les PDF (cours, TD, corrections, compléments), les notes `.md` et les résumés `.md` de `S7-2026-2027/`.

- **Portées disponibles** dans l’assistant flottant et dans `assistant.html` :
  - **Page / cours actuel** : conserve l’envoi complet du chapitre courant (PDF + notes + résumé).
  - **Cette matière (RAG)** : recherche les extraits les plus pertinents dans tous les documents de la matière.
  - **Tout le S7 (RAG)** : recherche transversale dans l’ensemble des matières du semestre.
- **Mode hybride** : la recherche fonctionne immédiatement hors-ligne en lexical **BM25 (SQLite FTS5, insensible aux accents)**. Dans **Réglages → Index RAG**, tu peux aussi cliquer sur **✨ Calculer les embeddings Gemini** (`gemini-embedding-001`, mis en cache sur disque) pour activer la fusion hybride BM25 + sémantique (RRF). Sans clé Gemini ou en cas de quota atteint, la recherche bascule automatiquement sur BM25.
- **Sources citées** : les extraits utilisés apparaissent sous la réponse dans un bandeau pliable **📚 Sources utilisées** avec liens directs vers les fichiers.

## Sauvegarder la conversation et les réglages

Les réglages, clés et historiques enregistrés dans IndexedDB peuvent être synchronisés dans `data/state.json` et inclus dans un export. Garde ces fichiers privés. Pour restaurer le profil avec ses notes et ses documents, suis le [guide des sauvegardes](maintenance.md).
