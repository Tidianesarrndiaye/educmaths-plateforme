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

function renderViewer(url, kind, name) {
  const box = document.getElementById("viewer-box");
  const nativeBtn = document.getElementById("native-open-btn");
  if (nativeBtn && url && kind !== "pdf") {
    nativeBtn.href = url;
    nativeBtn.hidden = false;
  } else if (nativeBtn && kind === "pdf" && !/^https?:\/\//i.test(url)) {
    nativeBtn.href = url;
    nativeBtn.hidden = false;
  } else if (nativeBtn && kind === "pdf") {
    // Masque l'URL R2 signée tant que le blob local n'est pas prêt.
    nativeBtn.hidden = true;
  }
  const safeUrl = EM_COMMON.escapeHtml(url);
  const safeName = EM_COMMON.escapeHtml(name);
  if (kind === "pdf") {
    box.innerHTML = `<div style="padding:40px; text-align:center; color:var(--muted);">Chargement de « ${safeName} »…</div>`;
    // Pour les URLs distantes (Cloudflare R2), tente un fetch en blob afin
    // d'afficher immédiatement la page 1 et de remonter clairement toute erreur HTTP.
    if (/^https?:\/\//i.test(url)) {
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
          const blobUrl = URL.createObjectURL(pdfBlob);
          if (nativeBtn) {
            nativeBtn.href = blobUrl;
            nativeBtn.hidden = false;
          }
          box.innerHTML = `<iframe src="${EM_COMMON.escapeHtml(blobUrl)}" title="${safeName}"></iframe>`;
        })
        .catch((err) => {
          // Si c'est un blocage CORS (pas un 403/404 HTTP), repli sur <embed> direct.
          if (/^HTTP \d+/i.test(String(err?.message || ""))) {
            box.innerHTML =
              `<div style="padding:40px; text-align:center; color:var(--muted);">Impossible de charger « ${safeName} » (${EM_COMMON.escapeHtml(err.message)}).<br>` +
              `<a class="btn sm" href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="margin-top:12px; display:inline-flex;">↗ Ouvrir nativement</a></div>`;
          } else {
            box.innerHTML = `<embed src="${safeUrl}" type="application/pdf" />`;
          }
        });
    } else {
      box.innerHTML = `<embed src="${safeUrl}" type="application/pdf" />`;
    }
  } else if (kind === "image") {
    box.innerHTML = "";
    const wrap = document.createElement("div");
    wrap.style.cssText = "width:100%; height:100%; display:flex; align-items:center; justify-content:center; overflow:auto; padding:12px; box-sizing:border-box;";
    const img = document.createElement("img");
    img.src = url;
    img.alt = name;
    img.style.cssText = "max-width:100%; max-height:100%; object-fit:contain; display:block;";
    img.onerror = () => {
      box.innerHTML =
        `<div style="padding:40px; text-align:center; color:var(--muted);">Impossible d’afficher l’image « ${safeName} » dans le lecteur.<br>` +
        `<a class="btn sm" href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="margin-top:12px; display:inline-flex;">↗ Ouvrir dans le navigateur</a></div>`;
    };
    wrap.appendChild(img);
    box.appendChild(wrap);
  } else if (kind === "text") {
    fetch(url).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.text();
    }).then((txt) => {
      box.innerHTML = `<pre style="width:100%; height:100%; margin:0; padding:24px; overflow:auto; white-space:pre-wrap; font-size:14px; box-sizing:border-box;">${EM_COMMON.escapeHtml(txt)}</pre>`;
    }).catch(() => showError(`Impossible de lire "${name}".`));
  } else {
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

  document.getElementById("close-btn").addEventListener("click", () => window.close());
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
        const sem = window.EM_WORKSPACE?.getActiveSemesterSync?.();
        const semId = sem?.id || "s7-2026-2027";
        const libDir = String(sem?.libraryDir || "S7-2026-2027").replace(/^\/+|\/+$/g, "");
        let rel = clean;
        if (libDir && rel.toLowerCase().startsWith(libDir.toLowerCase() + "/")) {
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
