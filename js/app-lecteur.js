/* ============================================================
   EducMaths — lecteur.html : mini lecteur de fichiers indépendant
   (PDF/image/texte), ouvert dans son propre onglet.
   Utilisé pour les pièces jointes uploadées (stockées en base64 dans
   IndexedDB, donc sans fichier réel sur le disque) : elles transitent une fois par
   le store "viewer_transfer" (voir js/db.js) puis sont affichées ici depuis un blob.
   Le contenu connecté depuis un dossier local, lui, est un vrai fichier sur le disque :
   il s'ouvre directement dans un nouvel onglet par le navigateur (voir app-cours.js),
   sans passer par cette page.
   ============================================================ */

function qsl(name) { return new URLSearchParams(location.search).get(name); }

function base64ToBlobUrl(base64, mime) {
  const byteChars = atob(base64);
  const bytes = new Uint8Array(byteChars.length);
  for (let i = 0; i < byteChars.length; i++) bytes[i] = byteChars.charCodeAt(i);
  const blob = new Blob([bytes], { type: mime || "application/octet-stream" });
  return URL.createObjectURL(blob);
}

function showError(msg) {
  document.getElementById("viewer-box").innerHTML =
    `<div style="padding:40px; text-align:center; color:var(--muted);">${EM_COMMON.escapeHtml(msg)}</div>`;
}

function encodePathSegments(src) {
  return String(src || "").split("/").map((seg) => encodeURIComponent(seg)).join("/");
}

const _createdBlobUrls = [];

function trackBlobUrl(blobUrl) {
  if (blobUrl) _createdBlobUrls.push(blobUrl);
  return blobUrl;
}

function downloadFilenameFor(name, kind) {
  const base = String(name || "document").trim() || "document";
  if (kind === "pdf" && !/\.pdf$/i.test(base)) return `${base}.pdf`;
  return base;
}

function formatFileSize(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return "";
  if (n < 1024) return `${n} o`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1).replace(".", ",")} Ko`;
  return `${(n / (1024 * 1024)).toFixed(2).replace(".", ",")} Mo`;
}

function canRenderInlinePdf() {
  if (typeof navigator === "undefined") return true;
  if (navigator.pdfViewerEnabled === false) return false;
  // Chrome Android et certains navigateurs mobiles affichent un écran natif
  // cassé (UUID du blob + bouton « Ouvrir ») à l'intérieur des <iframe>/<embed>.
  if (/Android/i.test(navigator.userAgent || "")) return false;
  return true;
}

function setHeaderFileActions(localUrl, name, { allowOpen = true, kind = "other" } = {}) {
  const openBtn = document.getElementById("blob-open-btn");
  const dlBtn = document.getElementById("download-btn");
  if (openBtn) {
    if (localUrl && allowOpen) {
      openBtn.href = localUrl;
      openBtn.hidden = false;
    } else {
      openBtn.removeAttribute("href");
      openBtn.hidden = true;
    }
  }
  if (dlBtn) {
    if (localUrl) {
      dlBtn.href = localUrl;
      dlBtn.setAttribute("download", downloadFilenameFor(name, kind));
      dlBtn.hidden = false;
    } else {
      dlBtn.removeAttribute("href");
      dlBtn.hidden = true;
    }
  }
}

function isRemoteHttpUrl(url) {
  return /^https?:\/\//i.test(String(url || ""));
}

function mountInlinePdf(box, targetUrl, safeName, useIframe) {
  if (useIframe) {
    box.innerHTML = `<iframe src="${EM_COMMON.escapeHtml(targetUrl)}" title="${safeName}"></iframe>`;
  } else {
    box.innerHTML = `<embed src="${EM_COMMON.escapeHtml(targetUrl)}" type="application/pdf" />`;
  }
}

function mountMobilePdfCard(box, targetUrl, name, { sizeBytes = 0, useIframe = true } = {}) {
  const fileName = downloadFilenameFor(name, "pdf");
  const safeFileName = EM_COMMON.escapeHtml(fileName);
  const safeTarget = EM_COMMON.escapeHtml(targetUrl);
  const sizeLabel = formatFileSize(sizeBytes);
  const metaText = sizeLabel
    ? `PDF · ${sizeLabel} — L’aperçu intégré est limité sur ce navigateur mobile.`
    : "L’aperçu intégré est limité sur ce navigateur mobile.";

  box.innerHTML =
    `<div class="pdf-mobile-wrap">` +
      `<div class="pdf-mobile-card">` +
        `<div class="pdf-mobile-icon" aria-hidden="true">PDF</div>` +
        `<div class="pdf-mobile-title">${safeFileName}</div>` +
        `<div class="pdf-mobile-meta">${EM_COMMON.escapeHtml(metaText)}</div>` +
        `<div class="pdf-mobile-actions">` +
          `<a class="btn primary" href="${safeTarget}" download="${safeFileName}">⬇ Télécharger le PDF</a>` +
          `<a class="btn ghost" href="${safeTarget}" target="_blank" rel="noopener noreferrer">↗ Ouvrir</a>` +
        `</div>` +
        `<button type="button" class="pdf-mobile-preview-btn" id="pdf-force-inline-btn">Essayer l’aperçu intégré</button>` +
      `</div>` +
    `</div>`;

  const inlineBtn = document.getElementById("pdf-force-inline-btn");
  if (inlineBtn) {
    inlineBtn.addEventListener("click", () => {
      mountInlinePdf(box, targetUrl, safeFileName, useIframe);
    });
  }
}

function renderViewer(url, kind, name) {
  const box = document.getElementById("viewer-box");
  const safeUrl = EM_COMMON.escapeHtml(url);
  const safeName = EM_COMMON.escapeHtml(name);
  const remote = isRemoteHttpUrl(url);
  setHeaderFileActions(null, name, { kind });

  if (kind === "pdf") {
    box.innerHTML = `<div style="padding:40px; text-align:center; color:var(--muted);">Chargement de « ${safeName} »…</div>`;
    const inlineSupported = canRenderInlinePdf();
    // Pour les URLs distantes (Cloudflare R2), récupère le PDF en blob local afin
    // d'afficher la page 1 dans le lecteur sans jamais exposer l'URL R2 signée.
    if (remote) {
      fetch(url)
        .then(async (res) => {
          if (!res.ok) {
            const detail = await res.text().catch(() => "");
            throw new Error(`HTTP ${res.status}${detail ? " — " + detail.slice(0, 180) : ""}`);
          }
          const blob = await res.blob();
          const pdfBlob = blob.type && /pdf/i.test(blob.type)
            ? blob
            : new Blob([blob], { type: "application/pdf" });
          const blobUrl = trackBlobUrl(URL.createObjectURL(pdfBlob));
          setHeaderFileActions(blobUrl, name, { allowOpen: true, kind: "pdf" });
          if (inlineSupported) {
            mountInlinePdf(box, blobUrl, safeName, true);
          } else {
            mountMobilePdfCard(box, blobUrl, name, { sizeBytes: pdfBlob.size, useIframe: true });
          }
        })
        .catch((err) => {
          if (/^HTTP \d+/i.test(String(err?.message || ""))) {
            showError(`Impossible de charger « ${name} » (${err.message}).`);
          } else {
            // Repli CORS : affichage intégré dans lecteur.html (l'URL de l'onglet reste propre).
            box.innerHTML = `<embed src="${safeUrl}" type="application/pdf" />`;
          }
        });
    } else {
      setHeaderFileActions(url, name, { allowOpen: true, kind: "pdf" });
      if (inlineSupported) {
        mountInlinePdf(box, url, safeName, false);
      } else {
        mountMobilePdfCard(box, url, name, { useIframe: false });
      }
    }
  } else if (kind === "image") {
    const mountImg = (imgSrc, isLocal) => {
      box.innerHTML = "";
      if (isLocal) setHeaderFileActions(imgSrc, name, { allowOpen: true, kind: "image" });
      const wrap = document.createElement("div");
      wrap.style.cssText = "width:100%; height:100%; display:flex; align-items:center; justify-content:center; overflow:auto; padding:12px; box-sizing:border-box;";
      const img = document.createElement("img");
      img.src = imgSrc;
      img.alt = name;
      img.style.cssText = "max-width:100%; max-height:100%; object-fit:contain; display:block;";
      img.onerror = () => {
        showError(`Impossible d’afficher l’image « ${name} » dans le lecteur.`);
      };
      wrap.appendChild(img);
      box.appendChild(wrap);
    };
    if (remote) {
      box.innerHTML = `<div style="padding:40px; text-align:center; color:var(--muted);">Chargement de « ${safeName} »…</div>`;
      fetch(url)
        .then(async (res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const blob = await res.blob();
          const blobUrl = trackBlobUrl(URL.createObjectURL(blob));
          mountImg(blobUrl, true);
        })
        .catch((err) => {
          if (/^HTTP \d+/i.test(String(err?.message || ""))) {
            showError(`Impossible d’afficher l’image « ${name} » (${err.message}).`);
          } else {
            mountImg(url, false);
          }
        });
    } else {
      mountImg(url, true);
    }
  } else if (kind === "text") {
    fetch(url).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.text();
    }).then((txt) => {
      const textBlobUrl = trackBlobUrl(URL.createObjectURL(new Blob([txt], { type: "text/plain;charset=utf-8" })));
      setHeaderFileActions(textBlobUrl, name, { allowOpen: false });
      box.innerHTML = `<pre style="width:100%; height:100%; margin:0; padding:24px; overflow:auto; white-space:pre-wrap; font-size:14px; box-sizing:border-box;">${EM_COMMON.escapeHtml(txt)}</pre>`;
    }).catch(() => showError(`Impossible de lire "${name}".`));
  } else if (remote) {
    box.innerHTML = `<div style="padding:40px; text-align:center; color:var(--muted);">Préparation du téléchargement de « ${safeName} »…</div>`;
    fetch(url)
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        const blobUrl = trackBlobUrl(URL.createObjectURL(blob));
        setHeaderFileActions(blobUrl, name, { allowOpen: false });
        box.innerHTML =
          `<div style="padding:40px; text-align:center;">Format non prévisualisable dans le navigateur.<br>` +
          `<a class="btn sm" href="${EM_COMMON.escapeHtml(blobUrl)}" download="${safeName}" style="margin-top:12px; display:inline-flex;">⬇ Télécharger "${safeName}"</a></div>`;
      })
      .catch(() => showError(`Format non prévisualisable et téléchargement impossible pour "${name}".`));
  } else {
    setHeaderFileActions(url, name, { allowOpen: false });
    box.innerHTML =
      `<div style="padding:40px; text-align:center;">Format non prévisualisable dans le navigateur.<br>` +
      `<a class="btn sm" href="${safeUrl}" download="${safeName}" style="margin-top:12px; display:inline-flex;">Télécharger "${safeName}"</a></div>`;
  }
}

(async function init() {
  const kind = qsl("kind") || "other";
  const name = qsl("name") || "Document";
  document.title = name;
  document.getElementById("viewer-title").textContent = name;

  // Favicon propre à la matière, et au cours s'il est précisé.
  const slug = qsl("slug");
  if (slug) {
    try {
      const subject = await EM_DB.getSubject(slug);
      if (subject) {
        const course = qsl("cid") && (subject.courses || []).find((c) => c.id === qsl("cid"));
        EM_COMMON.setFavicon(subject.color || "#4f6df5", course ? EM_COMMON.courseBadge(course) : EM_COMMON.subjectInitials(subject));
      }
    } catch (_) { /* on garde le logo par défaut */ }
  }

  document.getElementById("close-btn").addEventListener("click", () => {
    window.close();
    setTimeout(() => {
      if (!window.closed) {
        if (window.history.length > 1) window.history.back();
        else window.location.href = "index.html";
      }
    }, 120);
  });
  window.addEventListener("beforeunload", () => {
    while (_createdBlobUrls.length) {
      try { URL.revokeObjectURL(_createdBlobUrls.pop()); } catch (_) { /* ignore */ }
    }
  });

  document.getElementById("fullscreen-btn").addEventListener("click", () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
    else document.exitFullscreen();
  });

  // Fichier Cloud (Cloudflare R2) : récupère une URL signée temporaire.
  const r2Key = qsl("r2");
  if (r2Key) {
    try {
      const cfg = await window.EM_CLOUD?.detectConfig?.();
      if (!cfg?.enabled) {
        showError("Mode cloud indisponible pour lire ce fichier.");
        return;
      }
      const session = await window.EM_CLOUD.ensureAuthenticated();
      if (!session) {
        showError("Connexion requise pour lire ce fichier.");
        return;
      }
      const signedUrl = await window.EM_CLOUD.getSignedR2Url(r2Key, "get");
      renderViewer(signedUrl, kind, name);
    } catch (err) {
      showError(err?.message || "Impossible de charger le fichier depuis Cloudflare R2.");
    }
    return;
  }

  // Fichier du dossier local : encodage par segment pour gérer espaces, accents et caractères spéciaux.
  const src = qsl("src");
  if (src) {
    if (src.startsWith("/") || /^[a-z][a-z0-9+.-]*:/i.test(src) || src.includes("..")) {
      showError("Chemin de fichier non autorisé.");
      return;
    }
    try {
      const cfg = await window.EM_CLOUD?.detectConfig?.();
      if (cfg?.enabled) {
        const session = await window.EM_CLOUD.ensureAuthenticated();
        if (!session) {
          showError("Connexion requise pour lire ce fichier.");
          return;
        }
        const clean = src.replace(/^\/+/, "").replace(/\\/g, "/");
        const rawSem = qsl("sem");
        const safeSem = rawSem && /^[a-zA-Z0-9._-]+$/.test(rawSem) ? rawSem : "";
        const sem = window.EM_WORKSPACE?.getActiveSemesterSync?.();
        const semId = safeSem || sem?.id || "s7-2026-2027";
        const libDir = String(sem?.libraryDir || "S7-2026-2027").replace(/^\/+|\/+$/g, "");
        let rel = clean;
        if (!safeSem && libDir && rel.toLowerCase().startsWith(libDir.toLowerCase() + "/")) {
          rel = rel.slice(libDir.length + 1);
        }
        const key = `users/${session.user.id}/${semId}/${rel}`;
        const signedUrl = await window.EM_CLOUD.getSignedR2Url(key, "get");
        renderViewer(signedUrl, kind, name);
        return;
      }
    } catch (err) {
      showError(err?.message || "Impossible de charger le fichier depuis Cloudflare R2.");
      return;
    }
    renderViewer(encodePathSegments(src), kind, name);
    return;
  }

  const transferId = qsl("transferId");
  if (!transferId) {
    showError("Aucun fichier à afficher.");
    return;
  }
  const rec = await EM_DB.getViewerTransfer(transferId);
  if (!rec) {
    showError("Fichier introuvable — l'onglet d'origine a peut-être été fermé ou rechargé. Réessaie depuis la page du cours.");
    return;
  }
  renderViewer(base64ToBlobUrl(rec.data, rec.mime), kind, name);
  EM_DB.deleteViewerTransfer(transferId);
})();
