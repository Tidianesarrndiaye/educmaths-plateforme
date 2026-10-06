# Assistant IA

Documentation de la page **Assistant IA** ([`assistant.html`](../assistant.html) /
[`js/app-assistant.js`](../js/app-assistant.js)) : un chat avec l'IA (fournisseur
choisi dans Réglages) qui peut voir ton emploi du temps, tes statistiques et le
contenu d'un cours précis si tu le souhaites.

## 1. Conversation

![Zone de chat](images/assistant_chat.png)

| Élément | Fonction |
|---|---|
| Zone de texte | Saisie de la question. `Entrée` envoie, `Maj+Entrée` fait un retour à la ligne. |
| **Envoyer** | Envoie le message à l'IA. |
| **📋** (sur une réponse) | Copie le texte brut de la réponse (pas le rendu HTML) dans le presse-papiers. |
| **🔄 Réessayer ce prompt** | Apparaît uniquement sur un message en échec (bannière rouge) ; relance exactement le même prompt sans le retaper. |

Chaque échange est conservé (stocké dans le navigateur) et rechargé à l'ouverture
de la page. Les 15 derniers messages de l'historique sont renvoyés à l'IA comme
contexte de conversation (au-delà, les plus anciens sont ignorés pour ne pas
surcharger la requête).

## 2. Contexte à inclure

![Panneau de contexte](images/assistant_contexte.png)

Panneau repliable (flèche **▾** en haut à droite, état mémorisé d'une visite à
l'autre) qui permet d'enrichir la question envoyée à l'IA :

| Élément | Fonction |
|---|---|
| ☐ Mon emploi du temps de la semaine | Ajoute la liste des créneaux de la semaine en cours (filtrée par tes groupes TD/TP et langue, comme sur la page Planning). |
| ☐ Mes statistiques de progression | Ajoute le niveau, le % de cours terminés et la moyenne aux tests de maîtrise de chaque matière. |
| Cours de référence | Sélectionne un cours précis : envoie son résumé (s'il existe), toutes ses notes de cours, son support officiel (PDF/image) et ses pièces jointes — pour poser une question ciblée dessus. |
| **Effacer l'historique** | Supprime définitivement toute la conversation (après confirmation). |

## 3. Réglages (⚙️)

![Panneau de réglages](images/assistant_reglages.png)

Le bouton **⚙️ Réglages** (en haut de la page) ouvre/ferme ce panneau. Il
s'ouvre aussi **automatiquement** si le fournisseur IA sélectionné n'a pas
encore de clé API enregistrée.

| Champ | Rôle |
|---|---|
| Fournisseur IA | Claude (Anthropic), Gemini (Google) ou Mistral — n'affiche que les champs du fournisseur choisi. |
| Clé API + Modèle | Un jeu par fournisseur. Les modèles Mistral proposés (`mistral-large-latest`, `mistral-small-latest`) sont nativement multimodaux : plus besoin d'un modèle « vision » séparé pour que la correction de TD (photos/PDF) fonctionne. |
| **↻** (à côté de chaque champ de clé API) | Recharge la clé depuis `js/config.local.js` : ce fichier n'est lu automatiquement qu'au tout premier chargement (quand aucune clé n'est encore enregistrée) — le modifier ensuite (ex. après avoir régénéré une clé expirée) n'a aucun effet tant qu'on ne clique pas sur ce bouton. |
| Date de rentrée S7 | Sert de référence pour calculer toutes les dates de l'emploi du temps. |
| Nombre de TD par défaut | Nombre de slots de TD créés par défaut sur chaque page Cours. |
| **Enregistrer les réglages** | Sauvegarde tous les champs ci-dessus. |

La clé API n'est stockée que dans la base locale de ce navigateur (IndexedDB)
et n'est envoyée qu'à l'API officielle du fournisseur choisi.

### Sauvegarde de mes données

Toutes les données (progression, résumés, TDs, corrections, tests, chat) ne
vivent que dans ce navigateur/cette machine.

| Bouton | Fonction |
|---|---|
| **⬇️ Exporter une sauvegarde** | Télécharge un fichier `.json` avec toutes les données. |
| **⬆️ Importer une sauvegarde** | Remplace les données locales actuelles par celles du fichier importé (confirmation demandée, puis rechargement automatique de la page). |
