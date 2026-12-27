# Mettre à jour `pdf.min.js` et `pdf.worker.min.js`

Bundles navigateur autonomes issus du paquet npm officiel `pdfjs-dist` (aucun CDN, aucun build requis).

- Version installée : `pdfjs-dist@3.11.174` (dernière branche 3.x fournissant les builds UMD `pdf.min.js` + `pdf.worker.min.js` compatibles avec le chargement statique `<script>`)
- Licence : Apache-2.0 (voir `LICENSE` dans ce dossier)

Pour mettre à jour (dans un dossier temporaire hors du dépôt) :

```bash
mkdir pdfjs-build && cd pdfjs-build
npm init -y
npm install pdfjs-dist@3.11.174
cp node_modules/pdfjs-dist/build/pdf.min.js <repo>/vendor/pdfjs/
cp node_modules/pdfjs-dist/build/pdf.worker.min.js <repo>/vendor/pdfjs/
cp node_modules/pdfjs-dist/LICENSE <repo>/vendor/pdfjs/
```
