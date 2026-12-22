# Mettre à jour `mermaid.min.js`

`mermaid.min.js` est le bundle navigateur autonome (global `window.mermaid`) issu du paquet npm officiel `mermaid`, vendorisé ici comme `vendor/katex/*.min.js` : le site ne dépend d’aucun CDN ni outil de build pour fonctionner.

- Version installée : `mermaid@13.0.0`
- Licence : MIT (voir `LICENSE` dans ce dossier)
- Vérification autonome : zéro `import()` dynamique, zéro référence `chunks/`.

Pour mettre à jour (nécessite Node/npm avec accès réseau, dans un dossier temporaire hors du dépôt) :

```bash
mkdir mermaid-build && cd mermaid-build
npm init -y
npm install mermaid
cp node_modules/mermaid/dist/mermaid.min.js <repo>/vendor/mermaid/
cp node_modules/mermaid/LICENSE <repo>/vendor/mermaid/
```

`js/diagram-renderer.js` charge ce fichier à la demande (lazy-load) uniquement lorsqu’un bloc ```` ```mermaid ```` est présent dans la page, avec `securityLevel: "strict"` et `htmlLabels: false`.
