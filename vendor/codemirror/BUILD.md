# Reconstruire `codemirror.bundle.js`

`codemirror.bundle.js` est un bundle IIFE unique (variable globale `window.CM`), construit une
fois avec esbuild à partir des paquets npm officiels de CodeMirror 6, puis vendorisé ici comme
`vendor/katex/*.min.js` : le site ne dépend d'aucun outil de build pour tourner, seul ce fichier
généré est chargé via `<script src="vendor/codemirror/codemirror.bundle.js">`.

Versions utilisées à la dernière génération :

- @codemirror/state ^6.7.6
- @codemirror/view ^6.43.13
- @codemirror/commands ^6.11.1
- @codemirror/language ^6.12.4
- @codemirror/lang-markdown ^6.5.2
- @codemirror/autocomplete ^6.20.3
- @lezer/highlight ^1.2.3
- esbuild ^0.28.2 (uniquement comme outil de build, non vendorisé)

Pour régénérer (nécessite Node/npm avec accès réseau, dans un dossier temporaire hors du repo) :

```bash
mkdir cm-build && cd cm-build
npm init -y
npm install esbuild @codemirror/state @codemirror/view @codemirror/commands \
  @codemirror/language @codemirror/lang-markdown @codemirror/autocomplete @lezer/highlight
cp <chemin>/entry.js .
npx esbuild entry.js --bundle --format=iife --global-name=CM --minify \
  --outfile=codemirror.bundle.js
```

`entry.js` (copié à côté de ce fichier) réexporte chaque paquet sous son propre espace de noms
(`CM.state`, `CM.view`, `CM.commands`, `CM.language`, `CM.langMarkdown`, `CM.autocomplete`,
`CM.lezerHighlight`) pour éviter toute collision de noms entre paquets. `js/editor-enhanced.js`
consomme uniquement ces espaces de noms.

Licence : MIT (voir `LICENSE` dans ce dossier).
