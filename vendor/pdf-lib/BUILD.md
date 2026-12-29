# Mettre à jour `pdf-lib.min.js`

Bundle navigateur autonome (global `window.PDFLib`) issu du paquet npm officiel `pdf-lib` (aucun CDN, aucun build requis).

- Version installée : `pdf-lib@1.17.1`
- Licence : MIT (voir `LICENSE.md` dans ce dossier)

Pour mettre à jour (dans un dossier temporaire hors du dépôt) :

```bash
mkdir pdflib-build && cd pdflib-build
npm init -y
npm install pdf-lib@1.17.1
cp node_modules/pdf-lib/dist/pdf-lib.min.js <repo>/vendor/pdf-lib/
cp node_modules/pdf-lib/LICENSE.md <repo>/vendor/pdf-lib/
```
