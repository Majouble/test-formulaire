/* =====================================================================
   Socle v2 — thème clair ou sombre des widgets
   ---------------------------------------------------------------------
   Pose data-theme="light" | "dark" sur <html> ; les feuilles de style des widgets en tirent leurs couleurs
   (variables CSS, valeurs sombres inspirées du DSFR : fonds gris très foncés, texte clair, bleu France éclairci).
   Ordre de décision :
     1. choix de la personne (localStorage « socle-v2-theme » : auto | light | dark), commun à tous les widgets du socle ;
     2. thème de Grist transmis au widget (color-scheme posé sur <html>, ou couleurs --grist-theme-*) ;
     3. réglage du navigateur ou du système (prefers-color-scheme).
   Chargé tôt dans <head> : pas d'éclair de mauvais thème au chargement.
   ===================================================================== */
(function () {
  "use strict";
  const CLE = "socle-v2-theme";
  const html = document.documentElement;
  const media = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  const lireChoix = () => {
    try {
      const valeur = localStorage.getItem(CLE);
      return valeur === "light" || valeur === "dark" ? valeur : "auto";
    } catch (_) {
      return "auto";
    }
  };
  // luminance relative d'une couleur CSS (rgb(), #hex) ; null si illisible
  function luminance(couleur) {
    couleur = String(couleur || "").trim();
    if (!couleur) return null;
    let rouge, vert, bleu, correspondance;
    if ((correspondance = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(couleur))) {
      const hexadecimal =
        correspondance[1].length === 3
          ? correspondance[1]
              .split("")
              .map((caractere) => caractere + caractere)
              .join("")
          : correspondance[1];
      [rouge, vert, bleu] = [0, 2, 4].map((i) => parseInt(hexadecimal.slice(i, i + 2), 16));
    } else if ((correspondance = /rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)/i.exec(couleur)))
      [rouge, vert, bleu] = [correspondance[1], correspondance[2], correspondance[3]].map(Number);
    else return null;
    return (0.2126 * rouge + 0.7152 * vert + 0.0722 * bleu) / 255;
  }
  // thème transmis par Grist : color-scheme en style en ligne, sinon couleur de texte ou de fond du thème Grist
  function themeGrist() {
    const schemaCouleur = (html.style.colorScheme || html.style.getPropertyValue("color-scheme") || "").toLowerCase();
    if (/dark/.test(schemaCouleur)) return "dark";
    if (/light/.test(schemaCouleur)) return "light";
    const styleCalcule = getComputedStyle(html);
    for (const variable of [
      "--grist-theme-page-bg",
      "--grist-theme-bg",
      "--grist-theme-page-panels-main-panel-bg",
      "--grist-theme-widget-bg",
    ]) {
      const clarte = luminance(styleCalcule.getPropertyValue(variable));
      if (clarte !== null) return clarte < 0.45 ? "dark" : "light";
    }
    for (const variable of ["--grist-theme-text", "--grist-theme-text-light"]) {
      const clarte = luminance(styleCalcule.getPropertyValue(variable));
      if (clarte !== null) return clarte > 0.55 ? "dark" : "light";
    }
    return null;
  }
  function calculer() {
    const choix = lireChoix();
    if (choix !== "auto") return choix;
    return themeGrist() || (media && media.matches ? "dark" : "light");
  }
  function appliquer() {
    const theme = calculer();
    if (html.getAttribute("data-theme") !== theme) html.setAttribute("data-theme", theme);
    document.dispatchEvent(new CustomEvent("socle-theme", { detail: theme }));
  }
  // menus déroulants, cases et barres de défilement du navigateur assortis au thème (prime sur un style en ligne de Grist)
  const feuilleStyle = document.createElement("style");
  feuilleStyle.id = "socle-theme";
  feuilleStyle.textContent =
    ':root[data-theme="light"] { color-scheme: light !important; } :root[data-theme="dark"] { color-scheme: dark !important; }';
  (document.head || html).appendChild(feuilleStyle);
  appliquer();
  if (media) media.addEventListener ? media.addEventListener("change", appliquer) : media.addListener(appliquer);
  // Grist peut transmettre son thème après le chargement (style en ligne sur <html>, feuille de variables dans <head>)
  let enCours = false;
  const observer = new MutationObserver(() => {
    if (enCours) return;
    enCours = true;
    requestAnimationFrame(() => {
      enCours = false;
      appliquer();
    });
  });
  const surveiller = () => {
    observer.observe(html, { attributes: true, attributeFilter: ["style", "class"] });
    if (document.head) observer.observe(document.head, { childList: true, subtree: true, characterData: true });
  };
  surveiller();
  window.addEventListener("storage", (evenement) => {
    if (evenement.key === CLE) appliquer();
  });
  window.SocleTheme = {
    choix: lireChoix,
    actuel: () => html.getAttribute("data-theme"),
    choisir(valeur) {
      try {
        if (valeur === "light" || valeur === "dark") localStorage.setItem(CLE, valeur);
        else localStorage.removeItem(CLE);
      } catch (_) {
        /* stockage indisponible */
      }
      appliquer();
    },
    // bouton ◐ : automatique → clair → sombre → automatique
    bouton(bouton) {
      const libelles = {
        auto: "Thème : automatique (Grist, navigateur)",
        light: "Thème : clair",
        dark: "Thème : sombre",
      };
      const maj = () => {
        const choix = lireChoix();
        bouton.textContent = choix === "auto" ? "◐" : choix === "dark" ? "☾" : "☀";
        bouton.title = `${libelles[choix]} — cliquer pour changer`;
        bouton.setAttribute("aria-label", bouton.title);
      };
      bouton.addEventListener("click", () => {
        const choix = lireChoix();
        this.choisir(choix === "auto" ? "light" : choix === "light" ? "dark" : "auto");
        maj();
      });
      maj();
    },
  };
})();
