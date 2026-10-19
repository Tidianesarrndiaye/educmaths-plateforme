/* ============================================================
   EducMaths — tests (QCM) fournis avec la plateforme.
   Contrairement à data-library.js (régénéré par outils/importer_cours.py),
   ce fichier est écrit à la main. Au chargement, db.js (ensureQuizzesSeeded)
   crée le cours s'il n'existe pas puis y enregistre le test, une seule fois :
   le test peut ensuite être remplacé via « Générer un nouveau test », et un
   cours supprimé par l'utilisateur n'est jamais recréé.
   Format : { [slug de matière]: [ { courseId, title, version, questions: [
     { question, options: [4 textes], correctIndex, explanation } ] } ] }
   `version` : si on l'augmente, le test fourni remplace l'ancienne version semée
   (tant que l'utilisateur n'a pas généré son propre test depuis).
   Les bonnes réponses et les pièges (mauvaises options) sont tirés des notes de
   cours (S7-2026-2027/Smart Materials & Devices/notes). Les questions dont le
   sujet n'est pas dans les notes sont signalées « ⓘ Hors notes » dans l'explication.
   ============================================================ */

let _quizItems = [];
// q(question, bonneRéponse, [3 pièges], explication) : la bonne réponse est placée
// à une position qui varie d'une question à l'autre (déterministe).
function q(question, right, wrong, explanation) {
  const pos = (_quizItems.length * 3 + 1) % 4;
  const options = wrong.slice();
  options.splice(pos, 0, right);
  _quizItems.push({ question, options, correctIndex: pos, explanation });
}

/* =====================================================================
   1) « Cours EC Casablanca 3 2026 » — physique mésoscopique (cours 4)
   ===================================================================== */

q("Quelle est l'équation de Schrödinger pour un électron libre ?",
  "(p²/2m)ψ = Eψ, d'où l'onde plane ψ = e^{ik·r}/√V et E = ħ²k²/2m",
  ["[p²/2m + V(r)]ψ = Eψ avec V(r+R) = V(r) (potentiel du réseau)", "(p²/2m)ψ = Eψ avec E = ħk/m (dispersion linéaire)", "(p²/2m)ψ = Eψ² : l'énergie dépend de la probabilité de présence |ψ|²"],
  "Cours 4 §1 : l'électron libre n'a pas de potentiel ; le potentiel périodique du réseau est le cas du cristal (ondes de Bloch).");
q("Dans un cristal, une onde électronique prend la forme :",
  "ψ = u_k(r) e^{ik·r}, avec u_k ayant la périodicité du réseau (onde de Bloch)",
  ["ψ = e^{ik·r}/√V (onde plane, comme pour l'électron libre)", "ψ = u(r), sans facteur de phase e^{ik·r}", "ψ = e^{−r/L_φ}, décroissante sur la longueur de cohérence de phase"],
  "Cours 4 §1 : le potentiel V(r+R) = V(r) impose des ondes de Bloch ψ = u_k(r)e^{ik·r}.");
q("À la frontière de la première zone de Brillouin, il se forme :",
  "Une onde stationnaire (aucune énergie n'est propagée) et un gap d'énergie",
  ["Une onde progressive qui transporte l'énergie plus vite", "Un continuum d'énergie sans modification de la dispersion", "Un état localisé sur les impuretés, de longueur ℓ_e"],
  "Cours 4 §1 : un gap s'ouvre au bord de zone, où se forme une onde stationnaire.");
q("Dans le modèle de Drude-Sommerfeld, τ représente :",
  "Le temps moyen entre deux collisions (σ = ne²τ/m)",
  ["Le temps de cohérence de phase L_φ/v_F", "Le temps de traversée du conducteur L/v_F", "La durée de vie d'une paire électron-trou"],
  "Cours 4 §2 : τ est le temps moyen entre deux collisions ; ℓ_e = v_F τ.");
q("L'ordre de grandeur du libre parcours moyen ℓ_e dans un métal propre à basse température est :",
  "Du µm au mm (très supérieur à l'échelle atomique)",
  ["≈ 0,1 nm (le paramètre de maille a₀)", "≈ 1 nm (le λ_F d'un métal)", "≈ 30 nm (la valeur de L_φ à 300 K)"],
  "ⓘ Hors notes (valeur numérique). Cours 4 §3 : ℓ_e est fixé par les impuretés ; dans un métal pur il est macroscopique à basse T.");
q("La longueur de cohérence de phase L_φ à 100 mK vaut typiquement :",
  "≈ 1 µm",
  ["≈ 30 nm (valeur à 300 K)", "≈ 1 nm", "≈ 1 mm"],
  "Cours 4 §3 : L_φ ≈ 30 nm à 300 K et ≈ 1 µm à 100 mK dans un semi-conducteur ; seule L_φ dépend de T.");
q("Pour qu'un effet quantique (cohérence de phase) se manifeste dans un conducteur mésoscopique :",
  "Il faut L < L_φ",
  ["Il faut L ≫ L_φ (régime diffusif classique)", "Il faut L ≫ ℓ_e (nombreuses collisions)", "Il faut T élevée pour que les électrons soient plus rapides"],
  "Cours 4 §3 : la cohérence quantique apparaît pour L < L_φ, à basse dimension et basse température.");
q("Un transport balistique se produit lorsque :",
  "W < L < ℓ_e : pas de collisions, la résistance vient des contacts",
  ["ℓ_e < W < L : marche aléatoire (régime diffusif)", "W < ℓ_e < L : régime quasi-balistique", "L ≫ L_φ : la phase est perdue sur tout le conducteur"],
  "Cours 4 §3, tableau des régimes. En balistique, la résistance vient des contacts et non du matériau.");
q("Le nombre de modes N dans un ruban métallique 3D (Cu, Ag) de largeur W = 10 nm vaut :",
  "≈ 1 à 5·10³ (N ~ 4W²/λ_F²)",
  ["N = 2 (comme un nanotube de carbone)", "≈ 1 à 10 (N = 2W/λ_F, comme un gaz 2D)", "N = 1 (un seul canal)"],
  "Cours 4 §4 : 3D : N ~ 4W²/λ_F² ≈ 1 à 5·10³ ; 2D : N = 2W/λ_F ≈ 1 à 10 ; 1D (nanotube) : N = 2.");
q("Pour un nanotube de carbone, le nombre de modes électroniques est :",
  "N = 2",
  ["N = 1", "N ≈ 1 à 10 (comme un gaz 2D)", "N ≈ 10³ (comme un ruban 3D)"],
  "Cours 4 §4 : 1D, W = 0,8-3 nm, N = 2 ; G = N·2e²/h tend vers ≈ 4e²/h.");
q("Le quantum de conductance G₀ vaut :",
  "G₀ = 2e²/h ≈ 77,5 µS",
  ["G₀ = e²/h ≈ 38,7 µS (un mode sans spin)", "G₀ = h/2e² ≈ 12,9 kΩ", "G₀ = 2e²/h ≈ 77,5 mS"],
  "Cours 4 §5 : G₀ = 2e²/h = 7,748×10⁻⁵ Ω⁻¹ (avec spin) ; e²/h correspond à un mode sans spin.");
q("La résistance quantique R_Q associée vaut :",
  "R_Q = h/2e² ≈ 12,9 kΩ",
  ["R_Q = h/e² ≈ 25,8 kΩ (un mode sans spin)", "R_Q = h/2e² ≈ 12,9 Ω", "R_Q = 2e²/h ≈ 77,5 µΩ"],
  "Cours 4 §5 : R_Q = 1/G₀ ≈ 12,9 kΩ ; h/e² ≈ 25,8 kΩ pour un seul mode sans spin.");
q("La conductance d'un conducteur quantique parfait à N modes vaut :",
  "G = N·2e²/h : sa résistance est finie, non nulle",
  ["G → ∞ : un conducteur parfait a une résistance nulle", "G = σS/L (loi d'Ohm)", "G = N·e²/h sans le facteur 2 de spin"],
  "Cours 4 §5 : « un conducteur parfait a une résistance finie non nulle ».");
q("Dans la formule de Landauer G = (2e²/h) Σ D_n, D_n représente :",
  "La transmission (probabilité de transmission) du mode n",
  ["La densité d'états du mode n", "La durée de cohérence du mode n", "La dégénérescence de spin du mode n"],
  "Cours 4 §5 : D_n = t² = 1 − r² (onde incidente e^{ikx}, réfléchie r e^{−ikx}, transmise t e^{ikx}).");
q("La longueur d'onde de de Broglie d'un électron accéléré sous 10 kV vaut :",
  "λ ≈ 0,0124 nm (λ ≈ 1,24/√V nm)",
  ["λ ≈ 1,24 nm", "λ ≈ 0,75 nm (la résolution réelle du MEB)", "λ ≈ 12,4 nm"],
  "Cours 4 §6 : λ = h/p avec eV = ½mv² ⇒ λ ≈ 1,24/√V nm, soit 0,0124 nm à 10 kV.");
q("La limite de résolution typique d'un MEB est :",
  "≈ 0,75 nm (de l'ordre du nm)",
  ["≈ 0,0124 nm (la longueur d'onde de de Broglie à 10 kV)", "≈ 100 nm", "≈ 1 µm"],
  "Cours 4 §6 : à 10 kV λ ≈ 0,0124 nm mais la résolution réelle du MEB est ≈ 0,75 nm.");
q("Dans un nanotube, un régime Fabry-Pérot nécessite :",
  "Un transport balistique et cohérent (interférences entre réflexions aux contacts)",
  ["Un transport diffusif avec L ≫ ℓ_e", "Un blocage de Coulomb fort (boîte quantique)", "Des contacts parfaitement transparents pour tous les modes"],
  "Cours 4 §6 : le nanotube est un interféromètre de Fabry-Pérot électronique en régime balistique ; Kondo et Coulomb sont d'autres régimes de couplage.");
q("L'espacement entre niveaux dans un nanotube est approximé par :",
  "ΔE = h v_F / 2L (lu sur la tension source-drain : 2ΔE entre franges)",
  ["ΔE = k_B T", "ΔE = 2e²/h", "ΔE = h v_F L"],
  "Cours 4 §6 : ΔE = hv_F/2L.");
q("Dans un QPC, la conductance est quantifiée en :",
  "G = N·2e²/h, avec N entier qui augmente par marches quand on élargit la constriction",
  ["G = N·h/e², marches décroissantes", "G continue, proportionnelle à la largeur", "G = e²/h exactement, indépendant du nombre de modes"],
  "Cours 4 §6 : van Wees et al., 1988, hétérostructure AlGaAs/GaAs.");
q("La première observation de G = 2e²/h dans un QPC date de :",
  "1988 (van Wees et al., PRL)",
  ["1959 (conférence de Feynman)", "1991 (nanotubes, Iijima)", "2004 (graphène isolé)"],
  "Cours 4 §6 : van Wees et al., PRL 1988. Les autres dates sont celles de Feynman, Iijima et du graphène.");
q("L'effet Aharonov-Bohm nécessite :",
  "Une cohérence de phase (L < L_φ) et un flux magnétique à travers la boucle",
  ["Un transport balistique strict, sans aucun flux", "Un conducteur supraconducteur", "Un champ magnétique local agissant sur le chemin de l'électron"],
  "Cours 4 §7 : anneau métallique avec L < L_φ sous B perpendiculaire ; l'effet existe même en transport diffusif.");
q("La période des oscillations Aharonov-Bohm correspond à :",
  "Un quantum de flux Φ₀ = h/e",
  ["Φ₀ = h/2e (quantum de flux supraconducteur)", "Φ₀ = e/h", "Φ₀ = h/e² (la résistance quantique)"],
  "Cours 4 §7 et synthèse : h/e pour Aharonov-Bohm, h/2e dans un supraconducteur (vortex).");
q("Dans un 2DEG en champ fort (régime Hall quantique), les états de bord sont :",
  "Des équipotentielles",
  ["Des niveaux plats", "Des ondes stationnaires", "Des états locales"],
  "PDF « Physique mésoscopique » (diapos 74-76) : « états de bord = équipotentielles » ; ils servent de canaux (canal 1, canal 2) dans l'interféromètre de Mach-Zehnder (cours 4 §6).");
q("Un interféromètre de Mach-Zehnder électronique utilise :",
  "Des états de bord en régime Hall quantique et un séparateur de faisceau (beam splitter)",
  ["Un anneau métallique sous champ perpendiculaire", "Un nanotube de carbone en régime Fabry-Pérot", "Deux fentes d'Young optiques"],
  "Cours 4 §6 : le beam splitter mélange les canaux 1 et 2 ; la conductance dépend de la phase interférentielle.");
q("La dispersion électronique du graphène est :",
  "Linéaire : E = ±ħ v_F |k| (semi-métal à gap nul, symétrie électron-trou)",
  ["Parabolique : E = ħ²k²/2m (électron libre)", "Constante : E = E₀ (bande plate)", "Avec un gap ≈ 1 eV (semi-conducteur)"],
  "Cours 4 §6 : semi-métal à gap nul, symétrie électron-trou, dispersion linéaire, très haute mobilité, mesurée par ARPES.");
q("La vitesse de Fermi du graphène vaut :",
  "≈ 10⁶ m/s",
  ["≈ 10³ m/s", "≈ 3×10⁸ m/s (c)", "≈ 10 m/s"],
  "ⓘ Hors notes (valeur numérique). La dispersion est linéaire : v_F = (1/ħ) dE/dk est constante.");
q("Le graphène présente :",
  "Une symétrie électron-trou",
  ["Une DOS constante", "Une faible mobilité", "Un gap de 1 eV"],
  "PDF « Physique mésoscopique » (diapo 88, « Electronic properties ») : semi-métal à gap nul, symétrie électron-trou, dispersion linéaire et très haute mobilité à température ambiante. Sa densité d'états n'est donc pas constante (∝ |E|, dispersion linéaire) ; hybridation sp² (cours 4 §6).");
q("Le graphène a été isolé pour la première fois par :",
  "Novoselov et Geim (2004, prix Nobel 2010), après le graphite, les fullerènes (1985) et les nanotubes (1991)",
  ["Kroto, Curl et Smalley (1985, prix Nobel 1996)", "Iijima (1991)", "Wallace (théorie, 1947) par exfoliation"],
  "Cours 4 §6 et CM 1 : Kroto-Curl-Smalley = fullerènes ; Iijima = nanotubes ; Wallace = théorie du graphène.");
q("Dans une jonction tunnel magnétique, le modèle de Jullière décrit :",
  "La magnétorésistance tunnel (TMR) en fonction des polarisations de spin des électrodes",
  ["Les oscillations Aharonov-Bohm", "La conductance quantifiée d'un QPC", "La dispersion d'un électron dans un cristal"],
  "PDF « Physique mésoscopique » (diapos 112-114, « A magnetic tunnel junction… Jullière's model ») : deux électrodes ferromagnétiques F1/F2, conductance selon l'alignement relatif des aimantations ; TMR = 2P₁P₂/(1 − P₁P₂).");
q("La TMR dépend principalement :",
  "Des polarisations en spin des deux électrodes ferromagnétiques",
  ["De la longueur de cohérence de phase L_φ", "Du nombre de modes N du canal", "Du flux Φ₀ = h/e à travers la jonction"],
  "PDF « Physique mésoscopique » (diapos 112-114) : modèle de Jullière, la résistance dépend des densités d'états au niveau de Fermi pour chaque spin dans F1 et F2.");
q("Un effet Aharonov-Bohm non local implique :",
  "Une phase acquise via le potentiel vecteur A, même là où B = 0",
  ["Une force de Lorentz locale sur l'électron", "Un champ B non nul sur tout le trajet", "Une perte totale de cohérence de phase"],
  "Cours 4 §7 : Δφ = φ₀ + (e/ħ)∮A·dl avec B = ∇×A ; expérience non locale (V⁺, V⁻, I⁺, I⁻ sur un fil d'or).");
q("Dans un nanotube, un régime Kondo apparaît lorsque :",
  "Le couplage aux contacts est tel que le spin non apparié de la boîte quantique s'écrante (à T < T_K)",
  ["Le nanotube est parfaitement isolé des contacts (blocage de Coulomb pur)", "Le transport est balistique de type Fabry-Pérot", "La température est très supérieure à T_K"],
  "Cours 4 §6 et PDF (diapo 66, « Fabry-Pérot regime / Kondo regime / Coulomb blockade regime », Delattre, Feuillet-Palma et al., Nature Phys. 2009) : le régime dépend du couplage du nanotube aux contacts.");
q("La spectroscopie non linéaire d'un nanotube en régime balistique révèle :",
  "Les niveaux discrets",
  ["La bande interdite du graphène", "Les phonons optiques", "Les niveaux d'ions"],
  "PDF « Physique mésoscopique » (diapos 64-66) : conductance non linéaire d'un nanotube en régime balistique, interféromètre de Fabry-Pérot électronique, « direct access to energy spacing level » ; les franges (2ΔE en tension source-drain) donnent ΔE = hv_F/2L (cours 4 §6).");
q("Un 2DEG est réalisé typiquement dans :",
  "Une hétérostructure AlGaAs/GaAs",
  ["Un nanotube de carbone", "Un ruban de cuivre massif (3D)", "Un cristal ionique NaCl"],
  "Cours 4 §4 et §6 : gaz 2D AlGaAs/GaAs ; N = 2W/λ_F modes.");
q("La mobilité dans un 2DEG pur à basse T peut atteindre :",
  "≈ 10⁷ cm²/V·s",
  ["≈ 10³ cm²/V·s", "≈ 10 cm²/V·s", "≈ 10⁴ cm²/V·s"],
  "ⓘ Hors notes (valeur numérique) : les GaAs/AlGaAs ultra-purs dépassent 10⁷ cm²/V·s.");
q("La condition pour la cohérence de phase est :",
  "L < L_φ",
  ["L > L_φ", "L < a₀ (l'échelle atomique)", "ℓ_e > L_φ"],
  "Cours 4 §3 : cohérence quantique pour L < L_φ.");
q("Lorsque k_BT > ΔE dans un point quantique :",
  "La quantification des niveaux est brouillée thermiquement (non résolue)",
  ["Les niveaux sont mieux résolus", "La conductance devient e²/h", "Le régime devient balistique"],
  "ⓘ Hors notes. Pour résoudre ΔE il faut k_BT ≪ ΔE.");
q("Dans un régime diffusif, la conductance dépend :",
  "De la géométrie : G = σS/L (loi d'Ohm), sans quantification",
  ["Uniquement du nombre de modes : G = N·2e²/h", "Du quantum de flux Φ₀", "Du nombre de collisions inélastiques seulement"],
  "Cours 4 §2-§3 : G = σS/L ; régime diffusif ℓ_e < W < L.");
q("L'approximation d'électron presque libre suppose :",
  "Un potentiel périodique faible, traité comme une perturbation de l'électron libre",
  ["Un potentiel très intense, électrons liés aux atomes", "Un potentiel nul", "Un potentiel aléatoire sans périodicité"],
  "ⓘ Hors notes (formulation). Cours 4 §1 : le potentiel V(r+R) = V(r) ouvre un gap au bord de zone.");
q("Le gap à la zone de Brillouin apparaît car :",
  "Une onde stationnaire se forme (Bragg) : les états k et −k se couplent et leurs énergies se séparent",
  ["Les électrons sont piégés par les impuretés", "L'énergie cinétique devient nulle", "Les phonons optiques absorbent l'énergie"],
  "Cours 4 §1 : gap au bord de zone où se forme une onde stationnaire.");
q("La loi de Moore illustre :",
  "Le doublement du nombre de transistors par puce environ tous les 2 ans",
  ["Le doublement de G₀ tous les 2 ans", "La baisse de L_φ avec T", "Le doublement du libre parcours moyen ℓ_e par décennie"],
  "Cours 4 §3 : de ~100 µm (Kilby, 1958) à quelques nm ; on approche l'échelle où la cohérence compte (G₁₊₂ ≠ G₁ + G₂).");
q("Un FET à nanotube repose sur :",
  "Un canal en nanotube entre source et drain, dont la conduction est contrôlée par une grille",
  ["Un anneau de cuivre sous champ B", "Un interféromètre de Mach-Zehnder", "Un cristal ionique résonant dans l'infrarouge"],
  "PDF « Physique mésoscopique » (diapo 129, « New devices : Transistor FET with CNT »). Cours 4 §6 : dispositifs fabriqués par lithographie électronique (MEB, PMMA).");
q("La cQED sur circuit couple :",
  "Un circuit quantique (qubit/atome artificiel) à des photons micro-ondes d'un résonateur",
  ["Un atome naturel à un laser dans le vide", "Deux nanotubes en série", "Deux domaines de Weiss"],
  "Cours 1 §1 et PDF mésoscopique (diapos 126-128, « Circuit cavity quantum electrodynamics ») : couplage entre atome artificiel et photon RF.");
q("L'effet Josephson est utilisé pour :",
  "La métrologie quantique (étalon de tension, Volt, à partir de h et e) et les circuits quantiques",
  ["Les transistors MOSFET classiques", "Les moteurs synchrones", "Les écrans à cristaux liquides"],
  "PDF « Physique mésoscopique » (diapos 130-131) : métrologie, définition de l'Ampère et du Volt à partir de h et e (effet Hall quantique, effet Josephson).");
q("Le quantum Hall permet :",
  "Une métrologie quantique : définition de l'Ampère et du Volt à partir de h et e, étalon de résistance h/e²",
  ["De mesurer la masse effective de Drude", "De produire une aimantation rémanente", "De supprimer la dispersion"],
  "PDF « Physique mésoscopique » (diapos 130-131) : métrologie, quantum Hall et effet Josephson. R_K = h/e² ≈ 25,8 kΩ (un mode sans spin, cours 4 §5).");
q("À 1 K, quelle est l'énergie thermique k_BT ?",
  "≈ 86 µeV (0,086 meV)",
  ["≈ 8,6 meV", "≈ 26 meV", "≈ 0,86 µeV"],
  "ⓘ Hors notes. k_B = 8,617×10⁻⁵ eV/K.");
q("À 300 K, k_BT vaut environ :",
  "≈ 26 meV (≈ 1/40 eV)",
  ["≈ 2,6 meV", "≈ 260 meV", "≈ 2,6 eV"],
  "ⓘ Hors notes. k_BT = 0,0862 meV/K × 300 K ≈ 25,9 meV.");
q("Expression de g₁D(E) pour des électrons libres :",
  "g₁D(E) ∝ 1/√E",
  ["g₁D(E) ∝ √E", "g₁D(E) = constante par sous-bande (marches)", "g₁D(E) ∝ E"],
  "Synthèse : 3D ∝ √E ; 2D marches (constante par sous-bande) ; 1D ∝ 1/√E.");
q("Expression de g₂D(E) pour des électrons libres :",
  "Constante par sous-bande (marches)",
  ["g₂D(E) ∝ 1/√E", "g₂D(E) ∝ √E", "g₂D(E) ∝ E²"],
  "Synthèse : en 2D la densité d'états est constante par sous-bande, d'où des marches.");
q("Expression de g₃D(E) pour des électrons libres :",
  "g₃D(E) ∝ √E",
  ["g₃D(E) = constante", "g₃D(E) ∝ 1/√E", "g₃D(E) ∝ 1/E"],
  "Synthèse : 3D massif ∝ √E.");
q("Équation de Schrödinger électronique libre :",
  "(p²/2m)ψ = Eψ, E = ħ²k²/2m",
  ["[p²/2m + V(r)]ψ = Eψ avec V périodique", "iħ ∂ψ/∂t = Eψ²", "(p²/2m)ψ = ħωψ avec E = ħω/2"],
  "Cours 4 §1 : électron libre ⇒ onde plane ψ = e^{ik·r}/√V.");
q("Équation de Schrödinger d'un électron presque libre :",
  "[p²/2m + V(r)]ψ = Eψ avec V(r+R) = V(r) faible",
  ["(p²/2m)ψ = Eψ sans potentiel", "[p²/2m + V₀]ψ = Eψ avec V₀ constant et fort", "iħ ∂ψ/∂t = V(r)ψ seulement"],
  "Cours 4 §1 : potentiel périodique du réseau de Bravais.");
q("Énergie d'un moustique (2 mg, 1 m/s) en eV :",
  "~10¹¹ eV",
  ["~10 MeV", "~1 eV", "~1 keV"],
  "ⓘ Hors notes. E = ½mv² = ½ × 2×10⁻⁶ kg × 1² = 10⁻⁶ J ; 10⁻⁶ / 1,6×10⁻¹⁹ ≈ 6×10¹² eV, de l'ordre du TeV : parmi les choix, ~10¹¹ eV est de loin le plus proche.");
q("Énergie d'un coup de poing (~700 J) en eV :",
  "≈ 4×10²¹ eV",
  ["≈ 4×10¹⁵ eV", "≈ 4×10¹⁸ eV", "≈ 4×10²⁷ eV"],
  "ⓘ Hors notes. 700 J / 1,6×10⁻¹⁹ J/eV ≈ 4,4×10²¹ eV.");
q("Condition pour des interférences électroniques dans un anneau :",
  "L < L_φ (taille de l'anneau inférieure à la longueur de cohérence de phase)",
  ["L > L_φ", "L ≫ ℓ_e uniquement", "k_BT ≫ ΔE"],
  "Cours 4 §7 : anneau métallique, L < L_φ.");
q("Condition pour un transport balistique :",
  "L < ℓ_e (et W < L)",
  ["L ≫ ℓ_e", "L ≫ L_φ", "ℓ_e < W < L"],
  "Cours 4 §3 : balistique W < L < ℓ_e.");
q("Quand observe-t-on les oscillations Aharonov-Bohm ?",
  "Dans un anneau cohérent (L < L_φ) sous champ perpendiculaire, avec une période en flux Φ₀ = h/e",
  ["Dans un anneau diffusif avec L ≫ L_φ", "Uniquement en champ nul", "Uniquement dans un supraconducteur, avec une période h/2e"],
  "Cours 4 §7 : la résistance oscille avec le flux (analogue des fentes d'Young).");
q("Dans un QPC, la quantification de G est :",
  "G = N·2e²/h, en marches quand on élargit la constriction",
  ["G = N·e²/(2h)", "G ∝ 1/L (loi d'Ohm)", "G constante quelle que soit la largeur"],
  "Cours 4 §5-§6 : formule de Landauer ; contact atomique : sauts de conductance.");
q("λ_F typique dans un 2DEG :",
  "≈ 40 nm (quelques dizaines de nm)",
  ["≈ 0,5 nm (valeur d'un métal massif)", "≈ 1 µm (ordre de L_φ à basse température)", "≈ 1 mm"],
  "ⓘ Valeur numérique hors notes. Pour un 2DEG GaAs, n ≈ 3×10¹¹ cm⁻² ⇒ k_F = √(2πn) ≈ 1,4×10⁸ m⁻¹ ⇒ λ_F = 2π/k_F ≈ 45 nm. Cours 4 §4 : N = 2W/λ_F pour un gaz 2D ; dans un métal, λ_F ~ 0,5 nm (N ~ 4W²/λ_F²).");
q("Longueur de cohérence électronique L_φ à basse T :",
  "De l'ordre du µm (et croissante quand T diminue)",
  ["De l'ordre de 30 nm", "De l'ordre du mm", "Constante, indépendante de T"],
  "Cours 4 §3 : métal ~µm à 4 K, > µm sous 0,1 K.");
q("Comparaison k_BT vs ΔE pour la quantification :",
  "Il faut k_BT ≪ ΔE",
  ["Il faut k_BT ≫ ΔE", "Il faut k_BT = ΔE", "La comparaison n'a pas d'importance"],
  "ⓘ Hors notes.");
q("Effet Fabry-Pérot dans les nanotubes :",
  "Oscillations de la conductance dues à l'interférence entre réflexions aux contacts (ΔE = hv_F/2L)",
  ["Plateaux de G à des multiples de h/e", "Un pic de conductance à tension nulle (Kondo)", "Oscillations de période Φ₀ = h/e"],
  "Cours 4 §6 : nanotube = interféromètre de Fabry-Pérot électronique.");
q("Inégalité nécessaire pour le régime quantique :",
  "λ_F ~ dimensions du système",
  ["λ_F ≫ 1 m", "λ_F ≪ a₀", "λ_F = 0"],
  "Le confinement quantique apparaît quand la longueur d'onde de Fermi est comparable à la taille du conducteur : N = 2W/λ_F devient petit (cours 4 §4) et G se quantifie. Avec L < L_φ pour la cohérence (cours 4 §3).");
q("Forme de la dispersion d'un électron libre :",
  "E = ħ²k²/2m (parabolique)",
  ["E = ħ v_F |k| (linéaire, comme le graphène)", "E = constante", "E ∝ 1/k²"],
  "Cours 4 §1 : E = (ħ²/2m)(k_x² + k_y² + k_z²).");
const _quizMeso = _quizItems;

/* =====================================================================
   2) « QCM_Cours_I » (Wooflash, « Cours Casablanca 2026 ») :
      ondes EM dans la matière (cours 1) + magnétisme (cours 2).
      La question 9 de la série d'origine n'a pas été fournie : elle est absente.
   ===================================================================== */
_quizItems = [];

q("Les équations de Maxwell s'appliquent à…",
  "Tous les milieux : sous forme microscopique (ρ, j microscopiques) ou macroscopique dans la matière",
  ["Uniquement le vide", "Uniquement les conducteurs", "Uniquement les milieux linéaires isotropes"],
  "Cours 1 §2-§3 : équations microscopiques dans le vide, macroscopiques (avec D et H) dans la matière.");
q("En régime monochromatique, un champ E(t) s'écrit généralement comme…",
  "E(r,t) = Re[E(r) e^{−iωt}] (fréquences positives, car le champ est réel)",
  ["E(r,t) = E(r) e^{−t/τ} (décroissance sans oscillation)", "E(r,t) = E(r) cos(ω) indépendant du temps", "E(r,t) = E₀ t cos φ"],
  "Cours 1 §2 : superposition de champs oscillant à des fréquences bien déterminées (le cours note e^{iωt}, seul le signe de la partie imaginaire change).");
q("Une onde plane se propage typiquement…",
  "Selon une direction fixe (ex. Oz), avec ΔE + (ω²/c²)E = 0 dans le vide",
  ["Avec une amplitude décroissant en 1/r dans toutes les directions", "Uniquement dans un milieu absorbant", "À une vitesse c/n indépendante du milieu"],
  "Cours 1 §2 : solutions canoniques de l'équation d'onde : ondes planes et ondes sphériques (sphérique : décroissance en 1/r).");
q("La polarisation circulaire correspond à…",
  "Un déphasage φ = ±π/2 entre E_x et E_y avec E_x0 = E_y0",
  ["Un déphasage φ = 0 ou π", "Un déphasage φ quelconque avec E_x0 ≠ E_y0", "Un déphasage φ = π/2 avec E_y0 = 0"],
  "Cours 1 §2 : linéaire φ = 0 ou π ; circulaire φ = ±π/2 et E_x0 = E_y0 ; elliptique : cas général.");
q("La polarisation linéaire correspond à…",
  "Un déphasage φ = 0 ou π entre les composantes E_x et E_y",
  ["φ = ±π/2 avec E_x0 = E_y0", "Un déphasage φ quelconque", "Un champ E constant dans le temps"],
  "Cours 1 §2, tableau des polarisations.");
q("Le spectre électromagnétique est classé selon…",
  "La fréquence (ou la longueur d'onde) : radio, micro-ondes, THz, IR, visible, UV, X, γ",
  ["La polarisation de l'onde", "L'indice de réfraction du milieu", "L'amplitude du champ E"],
  "Cours 1 §2 : du radio aux rayons γ en passant par micro-ondes, THz, IR, visible, UV, X.");
q("Les équations de Maxwell microscopiques font intervenir…",
  "ρ et j, densités microscopiques de charge et de courant (avec E et B seulement)",
  ["ρ_ext et j_ext, charges et courants extérieurs, avec D et H", "Uniquement les moyennes spatiales ρ̄ et j̄", "Uniquement P et M, sans charges ni courants"],
  "Cours 1 §2 : équations avec ε₀ et μ₀ ; D et H n'apparaissent qu'en forme macroscopique.");
q("Dans un diélectrique, la polarisation provient…",
  "De 4 mécanismes : électronique (dipôle induit), orientation (dipôles permanents), ionique et interfaciale",
  ["Uniquement d'un déplacement macroscopique de charges libres", "Uniquement de la rotation des dipôles permanents", "Uniquement des phonons acoustiques"],
  "Cours 1 §5 : électronique, orientation, ionique, interfaciale ; chacun a sa fréquence de coupure. Un diélectrique est un isolant : pas de déplacement macroscopique de charges.");
q("La densité de charge de polarisation apparaît…",
  "ρ_pol = −∇·P (et j_pol = ∂P/∂t)",
  ["ρ_pol = +∇·E (et j_pol = ∇×M)", "ρ_pol = ∇×P", "ρ_pol = ε₀ ∇·P"],
  "Cours 1 §3 : ρ_pol = −∇·P ; j_pol = ∂P/∂t ; courant d'aimantation j_M = ∇×M.");
q("Le vecteur D vaut…",
  "D = ε₀E + P",
  ["D = B/μ₀ − M (c'est H)", "D = ε₀E − P", "D = ε₀ε_r P"],
  "Cours 1 §3 : D = ε₀E + P et H = B/μ₀ − M.");
q("Les milieux LHI sont…",
  "Linéaires, homogènes et isotropes : P = ε₀χ_e E",
  ["Linéaires, hystérétiques et inhomogènes", "Locaux, homogènes et anisotropes", "Lumineux, hétérogènes et ioniques"],
  "Cours 1 §3 : linéarité (P ∝ E), homogénéité (propriétés identiques partout), isotropie (indépendance de l'orientation du champ).");
q("La susceptibilité électrique est…",
  "χ_e tel que P = ε₀χ_e E, avec ε_r = 1 + χ_e",
  ["χ_e tel que P = χ_e E avec ε_r = χ_e − 1", "χ_e = M/H (la susceptibilité magnétique)", "χ_e = B/(μ₀H)"],
  "Cours 1 §3 : D = ε₀ε_r E. Ne pas confondre avec χ_m = M/H.");
q("Un milieu dispersif…",
  "Voit son comportement dépendre de la fréquence (origine : inertie des charges, qui crée un retard)",
  ["A un comportement indépendant de la fréquence", "N'a aucune absorption", "A une réponse non locale"],
  "Cours 1 §3 : dispersion = dépendance en fréquence ; inertie des charges ⇒ retard en temporel, dispersion en fréquentiel.");
q("L'absorption implique…",
  "Une constante diélectrique complexe ε_r = ε′ + iε″ ; tout milieu absorbant est dispersif (Kramers-Kronig)",
  ["Une permittivité strictement réelle", "Un milieu non dispersif", "Un indice égal à 1"],
  "Cours 1 §3 : relations de Kramers-Kronig entre ε′ et ε″.");
q("Le vecteur de Poynting représente…",
  "L'énergie rayonnée : Π = E × H (⟨Π⟩ = ½ Re(E × H*) en monochromatique)",
  ["La densité d'énergie du champ u", "La puissance cédée à la matière −j·E", "La polarisation P"],
  "Cours 1 §4 : ∂u/∂t + ∇·Π = −j·E.");
q("Pour un métal, le modèle d'électrons libres avec frottement s'appelle…",
  "Le modèle de Drude : ε_r(ω) = 1 − ω_p²/[ω(ω + i/τ)]",
  ["Le modèle de Debye (relaxation, eau)", "Le modèle de Lorentz (électron lié élastiquement)", "Le modèle de Cole-Cole (polymères)"],
  "Cours 1 §6 : m r̈ = −eE − (m/τ) ṙ.");
q("La pulsation plasma ω_p caractérise…",
  "L'oscillation collective des électrons : ω_p² = Ne²/(mε₀)",
  ["La fréquence de collision 1/τ", "La fréquence de résonance d'un phonon optique ω_T", "La température de Curie"],
  "Cours 1 §6 et synthèse : réflexion totale pour ω < ω_p, transparence pour ω > ω_p.");
q("L'aluminium est transparent pour…",
  "ω > ω_p (domaine UV)",
  ["ω < ω_p (visible)", "ω = ω_T (infrarouge)", "Toutes les fréquences"],
  "Cours 1 §6 : Al est réfléchissant pour ω < ω_p et transparent pour ω > ω_p.");
q("Le modèle de Drude est insuffisant pour…",
  "Cu et Au : transitions interbandes (bandes d) qui expliquent leur couleur",
  ["Al, Au et Ag : ils sont bien décrits par Drude seul", "Les cristaux ioniques seulement", "La conduction en courant continu"],
  "Cours 1 §6 : le cuivre absorbe même pour ω < ω_p.");
q("Les transitions interbandes dans…",
  "Le cuivre et l'or : absorption par les bandes d, qui colore ces métaux",
  ["L'aluminium : transparent dans le visible", "Le NaCl : résonance à λ_T ≈ 100 µm", "L'eau : relaxation de Debye"],
  "Cours 1 §6 : structure de bandes E(k) et densité d'états ; Al, Au, Ag suivent mieux Drude.");
q("Les cristaux ioniques résonnent…",
  "Dans l'infrarouge à ω_T (NaCl : λ_T ≈ 100 µm ; SiC : ≈ 12 µm)",
  ["Dans l'UV à ω_p", "Dans les rayons X", "À fréquence nulle"],
  "Cours 1 §6 : vibrations du réseau (phonons optiques), bande de forte réflexion.");
q("Pour les phonons optiques, le modèle est…",
  "Un oscillateur de Lorentz : ε_r = ε_∞ + ω_p²/(ω_T² − ω² − iγω) ; ions + et − en opposition de phase",
  ["Le modèle de Drude sans force de rappel", "Un modèle de Debye avec temps de relaxation τ", "Le modèle de Weiss"],
  "Cours 1 §6 et CM 1 : mode optique = ions en opposition de phase ⇒ dipôle oscillant ; mode acoustique = atomes en phase.");
q("Pour un matériau diamagnétique, χ_m…",
  "< 0 (~ −10⁻⁵, ex. Cu), indépendant de T, d'origine orbitale (Lenz)",
  ["> 0 et ∝ 1/T (loi de Curie)", "≫ 1 et non linéaire", "= 0 pour tout champ"],
  "Cours 2 §2 : variation du flux orbital (loi de Lenz).");
q("Pour un matériau paramagnétique, χ_m…",
  "> 0 (~10⁻³ ou moins, ex. Al ≈ +2×10⁻⁵), suit la loi de Curie χ = C/T",
  ["< 0, indépendante de T", "≫ 1, suit Curie-Weiss", "= −1"],
  "Cours 2 §2 : orientation des moments libres.");
q("Ferromagnétisme →",
  "Aimantation rémanente à B = 0 (Fe, Ni, Co, Fe₂O₃) ; χ ≫ 1 ; origine : interaction d'échange",
  ["Aimantation nulle à B = 0 (Al, Ca, Na, O₂ liquide)", "Matériau repoussé par un aimant (Ag, Bi, Cu, H₂O)", "χ < 0 ~ −10⁻⁵"],
  "CM 1 et cours 2 : tableau des 3 comportements.");
q("Les pertes par hystérésis sont proportionnelles…",
  "À l'aire du cycle : W = μ₀ ∮ M dH",
  ["À M_r seulement", "À T_c", "À la largeur de paroi N"],
  "Cours 2 §7 : énergie dissipée par cycle = aire du cycle ; faibles pour un matériau doux.");
q("Interaction d'échange →",
  "Origine électrostatique + principe de Pauli (l'interaction dipolaire est trop faible)",
  ["Interaction dipolaire entre spins", "Interaction spin-orbite", "Force de Lorentz"],
  "Cours 1 §7 et cours 2 §5.");
q("La moyenne spatiale…",
  "Moyenne sur une longueur d avec a₀ ≪ d ≪ λ pour passer du micro au macro",
  ["Se fait sur d ≫ λ", "Se fait sur d ≪ a₀", "Supprime P et M"],
  "Cours 1 §3 : ex. d ~ 10 a₀, échelle mésoscopique.");
q("Dipôles isolants →",
  "Sous champ, chaque atome devient un dipôle induit (densité n) ; au cœur la matière reste neutre",
  ["Les charges libres se déplacent sur tout le matériau", "Aucune charge de surface n'apparaît", "Le champ dépolarisant est dans le sens du champ appliqué"],
  "Cours 1 §3 : un diélectrique est un isolant.");
q("Modèle de Debye →",
  "ε_r(ω) = ε_∞ + (ε_s − ε_∞)/(1 + iωτ) pour la polarisation d'orientation (eau)",
  ["ε_r = 1 − ω_p²/[ω(ω + i/τ)] (métaux)", "ε_r = ε_∞ + ω_p²/(ω_T² − ω² − iγω) (cristaux ioniques)", "Même expression avec un exposant α (Cole-Cole, polymères)"],
  "Cours 1 §6 : Debye = eau ; Cole-Cole = généralisation avec α ; Drude = métaux ; Lorentz = cristaux.");
q("Indice complexe →",
  "ñ = √ε_r = n + iκ : n réfraction, κ extinction",
  ["ñ = n × κ", "ñ = ε_r²", "ñ = n − iκ avec κ la réfraction"],
  "Cours 1 §3.");
q("Pour une onde EM dans un milieu, E et H…",
  "Sont reliés par les équations de Maxwell macroscopiques (∇×E = −∂B/∂t, ∇×H = j_ext + ∂D/∂t)",
  ["Sont indépendants : E ne crée jamais H", "Sont reliés par ∇·D = ρ_ext uniquement", "Sont reliés par ∇·B ≠ 0"],
  "Cours 1 §3.");
q("La vitesse de l'onde dépend…",
  "De l'indice de réfraction : v = c/n",
  ["De κ seulement", "De l'amplitude du champ", "De T_c"],
  "Synthèse : n = réfraction (vitesse de phase v = c/n), κ = extinction.");
q("Le champ B est relié à…",
  "H et M : B = μ₀(H + M)",
  ["E et P : B = ε₀E + P", "H seulement : B = H", "M seulement : B = μ₀M"],
  "Cours 2 §2 : H champ imposé par les courants libres, M = dm/dV.");
q("Le champ dépolarisant →",
  "Est créé par les charges de surface, opposé au champ appliqué : écrantage partiel",
  ["Est parallèle au champ appliqué et l'amplifie", "Est nul dans tout diélectrique", "Est dû aux charges libres seulement"],
  "Cours 1 §3 : grande permittivité = fort écrantage.");
q("Le courant d'aimantation vaut…",
  "j_M = ∇ × M",
  ["j_M = ∂P/∂t (c'est j_pol)", "j_M = ∇ · M", "j_M = σ E"],
  "Cours 1 §3 et cours 2 : courants équivalents « fictifs ».");
q("Un milieu anisotrope…",
  "A des propriétés qui dépendent de l'orientation du champ (quartz, scotch, verre sous contrainte)",
  ["Est un liquide ou un gaz", "A P toujours ∝ E avec χ scalaire", "A une réponse indépendante de la direction"],
  "Cours 1 §3 : l'isotropie caractérise les liquides et les gaz.");
q("Un milieu non linéaire…",
  "N'a pas P proportionnel à E",
  ["A P = ε₀χ_e E exactement", "N'a aucun effet du champ", "Est toujours isotrope"],
  "Cours 1 §3 : contre-exemple d'un milieu LHI.");
q("Sources magnétiques →",
  "Les moments magnétiques des électrons, orbital et de spin (les noyaux : très faible, mais essentiels en RMN)",
  ["Uniquement les noyaux", "Des monopôles magnétiques", "Les charges de polarisation"],
  "Cours 2 §3 : les électrons sont les principales sources.");
q("La magnétite (Fe₃O₄) est connue comme…",
  "Un aimant naturel",
  ["Un matériau diamagnétique", "Un supraconducteur", "Un isolant non magnétique"],
  "Cours 2 §1 : Antiquité.");
q("Le premier usage de la boussole date environ de…",
  "1088",
  ["Antiquité grecque", "1907 (Weiss)", "1930 (Solvay)"],
  "Cours 2 §1 : première boussole (1088).");
q("La révolution quantique a permis…",
  "D'expliquer l'aimantation permanente (Weiss 1907, spin 1925, Heisenberg 1929)",
  ["De démontrer l'aimantation permanente avec Maxwell", "De découvrir la magnétite", "De fabriquer la première boussole"],
  "Cours 2 §1 : au XIXᵉ siècle Maxwell n'expliquait pas l'aimantation permanente ; Solvay 1930.");
q("Le moment magnétique orbital provient…",
  "Du mouvement de l'électron autour du noyau : μ_L = −(e/2m)L = −μ_B l",
  ["Du spin intrinsèque", "Du noyau", "Du champ démagnétisant"],
  "Cours 2 §3 / CM 2 : μ_L = −μ_B l ; μ_B ≈ 9,27×10⁻²⁴ J/T.");
q("Le spin de l'électron vaut…",
  "1/2, avec μ_S = −gμ_B S/ħ et g ≈ 2",
  ["1", "0", "3/2"],
  "Cours 2 §3 : facteur 2 d'origine relativiste.");
q("Le facteur de Landé g correspond…",
  "Au facteur reliant moment magnétique et moment cinétique (g ≈ 2 pour le spin, g_J pour J)",
  ["Au rapport e/m", "À la température de Curie", "À la susceptibilité de Pauli"],
  "Cours 2 §3 : μ_S = −gμ_B S/ħ ; Zeeman : μ_B g_J J·B/ħ.");
q("Les règles de Hund permettent…",
  "De remplir les niveaux d'atomes à plusieurs électrons (ex. fer) et d'obtenir L, S, J = L + S",
  ["De calculer T_c", "De calculer le gap supraconducteur", "De déterminer la largeur de paroi N"],
  "Cours 2 §3 : ~79 atomes sur 103 sont magnétiques.");
q("Dans un champ magnétique, l'hamiltonien d'un atome contient…",
  "3 contributions : le terme sans champ, le terme de Zeeman μ_B g_J J·B/ħ, et le terme diamagnétique quadratique en B",
  ["Un seul terme, quadratique en B", "2 termes : Zeeman et échange", "Un terme en 1/B"],
  "Cours 2 §3.");
q("Le terme diamagnétique est…",
  "Quadratique en B, toujours présent dans tout matériau",
  ["Linéaire en B, présent seulement si L ou S ≠ 0", "Proportionnel à 1/T", "Absent des métaux"],
  "CM 2 : le diamagnétisme est toujours présent ; le paramagnétisme exige L ou S non nul.");
q("Un matériau paramagnétique présente…",
  "Aucune aimantation à B = 0 ; un moment orbital L ou de spin S non nul ; il est attiré tant que le champ est appliqué",
  ["Une aimantation rémanente", "Une répulsion par un aimant", "L ou S toujours nuls"],
  "CM 1 : O₂ liquide, Al, Ca, Na.");
q("Un matériau ferromagnétique présente…",
  "Une aimantation spontanée sous T_c (rémanente), des domaines de Weiss et un cycle d'hystérésis",
  ["Aucune aimantation à B = 0", "Une susceptibilité χ < 0", "Une aimantation nulle sous T_c"],
  "Cours 2 §6.");
q("Un antiferromagnétique présente…",
  "Un alignement antiparallèle des spins (J < 0)",
  ["Un alignement parallèle (J > 0)", "Une aimantation rémanente élevée", "Un diamagnétisme parfait"],
  "Cours 2 §5 : J > 0 ferro ; J < 0 antiferro.");
q("La loi de Curie :",
  "χ = C/T (moment effectif p = g_J √(J(J+1)))",
  ["χ = C/(T − T_c)", "χ indépendant de T", "χ = μ_B² g(E_F)"],
  "Cours 2 §4 : Curie-Weiss pour le ferromagnétisme ; Pauli pour les électrons libres.");
q("La susceptibilité de Pauli concerne…",
  "Les électrons libres : M_z = μ_B² g(E_F) B",
  ["Les moments localisés indépendants", "Les ions d'un cristal ionique", "Les domaines de Weiss"],
  "Cours 2 §4.");
q("La susceptibilité de Pauli est…",
  "Indépendante de la température",
  ["Proportionnelle à 1/T", "Divergente à T_c", "Négative"],
  "Cours 2 §4.");
q("Une susceptibilité divergente apparaît…",
  "χ ∝ 1/(T − T_c) quand T → T_c (ex. EuO)",
  ["À T = 0 pour un diamagnétique", "À haute température", "Pour tout paramagnétique de Curie à T → ∞"],
  "Cours 2 §4.");
q("La température de Curie T_c…",
  "Au-dessous, aimantation spontanée M_s(T) ≠ 0 ; au-dessus, comportement paramagnétique (Fe : ≈ 1000 K)",
  ["Est la température de fusion", "Sépare le diamagnétisme du paramagnétisme", "Est toujours inférieure à 1 K"],
  "Cours 2 §4-§5.");
q("En dessous de T_c, le matériau est…",
  "Ferromagnétique (aimantation spontanée)",
  ["Paramagnétique", "Diamagnétique parfait", "Non magnétique"],
  "Cours 2 §4.");
q("La fonction de Brillouin intervient dans…",
  "Le paramagnétisme de moments quantiques : M = (N/V) g_J μ_B J B_J(x) (Langevin dans la limite classique)",
  ["La loi d'Ohm", "La dispersion du graphène", "Le calcul de ρ_pol"],
  "Cours 2 §4 : saturation M_s = (N/V) g_J μ_B J.");
q("L'interaction d'échange provient…",
  "De l'électrostatique combinée au principe de Pauli",
  ["De l'interaction dipolaire entre spins", "Du couplage spin-orbite", "Du terme diamagnétique"],
  "Cours 2 §5.");
q("Pour la molécule H₂, l'état singulet est…",
  "L'état S = 0 (S₁·S₂ = −3/4), le plus bas en énergie",
  ["L'état S = 1 (S₁·S₂ = +1/4)", "Un état non lié", "Un état de spin total 1/2"],
  "Cours 2 §5 : la fonction d'onde totale est antisymétrique ; la différence E_s − E_t est l'échange.");
q("L'hamiltonien de Heisenberg dépend…",
  "De H = −2J Σ S_i·S_j sur les paires de voisins",
  ["De H = −2J Σ (S_i·S_j)² avec J < 0 seulement", "De la température seulement", "De la position seule"],
  "Cours 2 §5.");
q("J > 0 dans Heisenberg…",
  "Favorise l'alignement parallèle des spins : ferromagnétisme",
  ["Favorise l'anti-alignement : antiferromagnétisme", "Supprime tout magnétisme", "Décrit le diamagnétisme"],
  "Cours 2 §5.");
q("Le champ moyen de Weiss implique…",
  "Un champ effectif ⟨S_j⟩ moyen : un spin dans un champ moyen créé par ses voisins",
  ["Un champ nul", "Un champ indépendant de l'aimantation", "Des spins sans interaction"],
  "Cours 2 §5.");
q("Weiss prédit…",
  "Une solution non nulle à B = 0 sous T_c (aimantation spontanée) et χ = C/(T − T_c) au-dessus",
  ["Une aimantation à toute température", "χ < 0", "Un gap supraconducteur"],
  "Cours 2 §5 : fer : S = 1, g = 2, T_c ≈ 1000 K, M_s ≈ 1700 G.");
q("Une boucle d'hystérésis apparaît lorsque…",
  "On cycle H sur un ferromagnétique (T < T_c) : M_s, M_r et H_c apparaissent",
  ["On chauffe au-dessus de T_c", "Le matériau est paramagnétique", "H est constant"],
  "Cours 2 §6.");
q("L'aimantation rémanente est…",
  "M_r : la mémoire à H = 0",
  ["Le champ nécessaire pour désaimanter", "L'aimantation à saturation M_s", "Le champ à T_c"],
  "Cours 2 §6.");
q("Le champ coercitif est…",
  "H_c : le champ nécessaire pour désaimanter",
  ["L'aimantation à H = 0", "L'aimantation à saturation", "Le champ à T_c"],
  "Cours 2 §6.");
q("Les domaines existent pour…",
  "Minimiser l'énergie magnétique (champ de fuite), jusqu'à une taille minimale (coût des parois)",
  ["Maximiser l'énergie magnétique", "Aligner tous les spins dans la même direction", "Supprimer l'anisotropie"],
  "Cours 2 §6 : aimantation totale nulle.");
q("Les parois de Bloch séparent…",
  "Des domaines : les spins tournent lentement sur N sites",
  ["Deux cristaux", "Un métal et un isolant", "Deux phases supraconductrices"],
  "Cours 2 §6 : sous champ, les parois se déplacent pour agrandir les domaines orientés comme H.");
q("La largeur d'une paroi dépend…",
  "Du compromis échange (favorise N grand) / anisotropie (limite N) ; N ~ 300 pour le fer",
  ["Seulement de T", "Seulement de H", "Seulement de χ"],
  "Cours 2 §6.");
q("Les matériaux magnétiques doux…",
  "Cycle étroit, H_c faible, faibles pertes : moteurs, transformateurs",
  ["Cycle large, H_c fort : aimants permanents", "Pertes élevées", "Enregistrement magnétique"],
  "Cours 2 §7, tableau doux/dur.");
q("Les matériaux magnétiques durs…",
  "Cycle large, H_c fort, pertes élevées : aimants permanents, enregistrement",
  ["Cycle étroit, H_c faible", "Transformateurs", "Pertes faibles"],
  "Cours 2 §7.");
q("Les matériaux durs sont utilisés pour…",
  "Les aimants permanents (moteurs synchrones, trains, disques durs, drones)",
  ["Les transformateurs", "Les champs variables", "Les noyaux de bobines"],
  "Cours 2 §7.");
q("La magnétostriction…",
  "Est la déformation d'un matériau sous l'effet de son aimantation",
  ["Est l'aimantation sous champ E", "Est la perte par hystérésis", "N'existe pas"],
  "ⓘ Hors notes.");
q("L'anisotropie magnétocristalline dépend…",
  "De l'orientation cristalline (axe facile), via le couplage spin-orbite : U = K₁sin²θ + K₂sin⁴θ",
  ["Uniquement de la forme de l'échantillon", "Uniquement de T", "Uniquement de H"],
  "Cours 2 §6.");
q("La boucle d'hystérésis est large quand…",
  "H_c est fort (matériau dur) : anisotropie forte, parois difficiles à déplacer",
  ["H_c est faible (matériau doux)", "T ≫ T_c", "Il n'y a pas de domaines"],
  "Cours 2 §6-§7 : coercitivité liée à la facilité de déplacement des parois et à l'anisotropie.");
q("Le champ démagnétisant dépend…",
  "De la forme de l'échantillon et de son aimantation",
  ["Uniquement de T", "De χ_e", "De H_c uniquement"],
  "ⓘ Hors notes (analogue magnétique du champ dépolarisant du cours 1).");
q("Les métaux ferromagnétiques usuels sont…",
  "Fe, Ni, Co",
  ["Al, Ca, Na", "Ag, Bi, Cu", "O₂ liquide, H₂O"],
  "CM 1 : Al, Ca, Na = paramagnétiques ; Ag, Bi, Cu, H₂O = diamagnétiques.");
q("La paramagnétisation est due…",
  "À l'orientation des moments permanents par le champ contre l'agitation thermique (niveaux Zeeman E_n = μ_B g_J M_J B)",
  ["À des courants induits (Lenz)", "À l'interaction d'échange", "À l'effet Meissner"],
  "Cours 2 §4 : 2J+1 valeurs de M_J.");
q("Le modèle de Langevin…",
  "Décrit le paramagnétisme classique (limite classique de la fonction de Brillouin)",
  ["Décrit la supraconductivité", "Décrit les phonons", "Décrit la polarisation d'orientation"],
  "Cours 2 §4.");
q("La saturation magnétique…",
  "M_s = (N/V) g_J μ_B J : tous les moments alignés",
  ["M = 0", "M = χ_m H", "M_r"],
  "Cours 2 §4.");
q("L'effet Zeeman…",
  "Lève la dégénérescence : E_n = μ_B g_J M_J B, avec 2J+1 valeurs de M_J",
  ["Est un terme diamagnétique en B²", "Concerne uniquement les phonons", "Est indépendant de B"],
  "Cours 2 §3-§4.");
q("La transition ferro-paramagnétique…",
  "À T_c, l'agitation thermique détruit l'ordre ferromagnétique (clou chauffé : plus d'aimantation globale)",
  ["Se fait à T = 0", "N'existe pas", "Augmente la rémanence"],
  "CM 1 : expérience du clou ; cours 2 §4-§5.");
const _quizEM = _quizItems;

/* =====================================================================
   3) QCM « Ordre de grandeur » (Wooflash).
      ⓘ Ces valeurs numériques ne figurent pas dans les notes : elles sont
      calculées à partir de k_B = 0,08617 meV/K et 1 meV = 1,602×10⁻²² J.
   ===================================================================== */
_quizItems = [];

q("Quelle est l'énergie thermique moyenne d'une particule à 300 K en meV ?",
  "≈ 26 meV",
  ["≈ 2,6 meV", "≈ 260 meV", "≈ 2 600 meV"],
  "k_B T = 0,08617 meV/K × 300 K ≈ 25,9 meV (≈ 1/40 eV).");
q("Quelle est l'énergie thermique moyenne d'une particule à 10 K en meV ?",
  "≈ 0,86 meV",
  ["≈ 0,086 meV", "≈ 8,6 meV", "≈ 86 meV"],
  "k_B T = 0,08617 meV/K × 10 K ≈ 0,86 meV.");
q("Quelle est l'énergie cinétique d'un moustique (masse 2 mg, vitesse 1 m/s) en meV ?",
  "≈ 6 × 10¹⁵ meV",
  ["≈ 6 × 10⁹ meV", "≈ 6 × 10¹² meV", "≈ 6 × 10¹⁸ meV"],
  "E = ½mv² = 10⁻⁶ J ; 1 meV = 1,6×10⁻²² J, donc E ≈ 6×10¹⁵ meV.");
q("Quelle est l'énergie cinétique d'une pomme tombante (masse 100 g, vitesse 5 m/s) en meV ?",
  "≈ 8 × 10²¹ meV",
  ["≈ 8 × 10¹⁵ meV", "≈ 8 × 10¹⁸ meV", "≈ 8 × 10²⁴ meV"],
  "E = ½ × 0,1 × 5² = 1,25 J ≈ 8×10²¹ meV.");
q("Quelle est l'énergie d'interaction typique de Van der Waals en meV ?",
  "≈ 10 à 50 meV",
  ["≈ 0,1 meV", "≈ 1 meV", "≈ 1 000 meV"],
  "~ 0,01 à 0,1 eV, du même ordre que k_B T à 300 K (≈ 26 meV).");
q("Quelle est l'énergie des liaisons hydrogène en meV ?",
  "≈ 100 à 300 meV",
  ["≈ 10 meV", "≈ 1 000 à 2 000 meV", "≈ 5 000 meV"],
  "~ 0,1 à 0,3 eV (≈ 20 kJ/mol).");
q("Quelle est l'énergie des liaisons covalentes en meV ?",
  "≈ 3 000 meV (quelques eV)",
  ["≈ 30 meV", "≈ 300 meV", "≈ 300 000 meV"],
  "Typiquement 2 à 5 eV (C–C ≈ 3,6 eV). Le cours évoque l'hybridation sp² covalente du graphène.");
q("Quelle est l'énergie la plus basse atteinte avec des atomes froids dans un condensat de Bose-Einstein (T ≈ 100 nK) en meV ?",
  "≈ 10⁻⁸ meV",
  ["≈ 10⁻³ meV", "≈ 10⁻⁵ meV", "≈ 10⁻¹² meV"],
  "E ≈ k_B T = 0,08617 meV/K × 10⁻⁷ K ≈ 9×10⁻⁹ meV. (L'énoncé d'origine est tronqué : T ≈ 100 nK supposée.)");
q("Quelle est l'énergie d'un coup de poing de Mike Tyson en meV (ordre de grandeur) ?",
  "≈ 10²⁴ meV",
  ["≈ 10¹⁵ meV", "≈ 10²⁰ meV", "≈ 10³⁰ meV"],
  "~ 500 J ; 500 / 1,6×10⁻²² ≈ 3×10²⁴ meV.");
const _quizOG = _quizItems;

window.COURSE_QUIZZES = {
  "smart-materials-devices": [
    {
      courseId: "doc-4-physique-mesoscopique",
      title: "4. Physique mésoscopique",
      version: 9,
      questions: _quizMeso,
    },
    {
      courseId: "doc-1-ondes-electromagnetiques-dans-la-matiere",
      title: "1. Ondes électromagnétiques dans la matière",
      version: 2,
      questions: _quizEM,
    },
    {
      courseId: "qcm-ordre-de-grandeur",
      title: "QCM - Ordre de Grandeur",
      version: 2,
      questions: _quizOG,
    },
  ],
};
