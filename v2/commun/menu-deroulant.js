/* =====================================================================
   Socle v2 — menu déroulant des champs à valeurs proposées
   ---------------------------------------------------------------------
   Définit : window.MenuDeroulant = { ameliorer(champ), activer(racine), css() }.
   Utilise : rien d'autre que le DOM ; les valeurs viennent du <datalist> que le champ désigne par son attribut « list ».

   Les widgets proposent des valeurs dans un champ texte (valeur d'un filtre, équipe, département, établissement de
   test…) par un <input list="…"> et son <datalist>. Le menu natif du navigateur est peu visible (rien n'indique qu'une
   liste existe, aucune flèche dans certains navigateurs) : ce script le remplace par un vrai menu déroulant.
     - Le champ reçoit une flèche ▾ à droite (dessinée dans son fond : la mise en page ne bouge pas).
     - Un clic dans le champ ou sur la flèche ouvre la liste complète ; la frappe la filtre (sans accents ni casse) ;
       flèches haut et bas, Entrée pour choisir, Échap pour fermer. La saisie libre reste possible.
     - Champ à plusieurs valeurs : attribut data-separateur (ex. data-separateur=";") ; la frappe filtre sur la valeur
       en cours, le choix l'ajoute à la suite (« a ; b »), les valeurs déjà prises ne sont plus proposées.
     - Le libellé d'une <option> (ex. « 12 établissements ») s'affiche en petit à droite de la valeur.
     - Le choix déclenche les événements input et change du champ : le code du widget n'a rien à changer.
   Les champs arrivés plus tard (pages construites par le code, listes redessinées) sont pris en charge au fil de l'eau ;
   le contenu du <datalist> est relu à chaque ouverture (liste remplie pendant la frappe, ex. établissement de test).
   Le menu est un seul élément flottant posé sur <body>, au-dessus de tout, refermé au défilement.
   ===================================================================== */
(function () {
  "use strict";
  const MAX = 300; // valeurs affichées au plus (la frappe affine)
  const LARGEUR_FLECHE = 24; // zone cliquable de la flèche, à droite du champ (px)
  const normaliser = (texte) =>
    String(texte || "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .trim();
  const STYLE = `
input.md-champ, .md-chevron { padding-right: ${LARGEUR_FLECHE}px !important;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6'%3E%3Cpath d='M1 1l4 4 4-4' fill='none' stroke='%23888' stroke-width='1.6'/%3E%3C/svg%3E") !important;
  background-repeat: no-repeat !important; background-position: right 8px center !important; background-size: 10px 6px !important; }
.md-liste { position: fixed; z-index: 10000; margin: 0; padding: 3px 0; list-style: none; overflow: auto; max-height: 260px;
  background: var(--md-fond, #fff); color: var(--md-texte, #1e1e1e); border: 1px solid var(--md-bord, #b8b8b8); border-radius: 4px;
  box-shadow: 0 4px 14px rgba(0,0,0,.18); font: 13px/1.35 system-ui, -apple-system, "Segoe UI", sans-serif; }
.md-liste li { padding: 4px 9px; cursor: pointer; display: flex; gap: 10px; justify-content: space-between; white-space: nowrap; }
.md-liste li[aria-selected=true], .md-liste li:hover { background: var(--md-survol, #e3e8f8); }
.md-liste li .md-detail { color: var(--md-gris, #6a6a6a); font-size: 11px; }
.md-liste li.md-etat { cursor: default; color: var(--md-gris, #6a6a6a); font-style: italic; background: none; }
html[data-theme=dark] .md-liste { --md-fond: #1e1e1e; --md-texte: #e6e6e6; --md-bord: #4a4a4a; --md-survol: #2c3a5c; --md-gris: #a8a8a8; }`;

  let liste = null,
    champ = null; // menu flottant (unique) et champ auquel il est attaché

  // ---------- valeurs ----------
  function valeursDuChamp(saisie) {
    const datalist = saisie.dataset.menuListe && document.getElementById(saisie.dataset.menuListe);
    if (!datalist) return [];
    return [...datalist.querySelectorAll("option")]
      .map((option) => ({
        valeur: option.value,
        detail:
          option.label && option.label !== option.value
            ? option.label
            : option.textContent.trim() !== option.value
              ? option.textContent.trim()
              : "",
      }))
      .filter((proposition) => proposition.valeur !== "");
  }
  // valeur multiple « a ; b ; c » : morceaux déjà pris et morceau en cours de frappe ; un dernier morceau qui est déjà
  // une valeur proposée compte comme pris (le choix suivant s'ajoute à la suite au lieu de le remplacer)
  function decouper(saisie) {
    const sep = saisie.dataset.separateur;
    if (!sep) return { pris: [], enCours: saisie.value };
    const morceaux = saisie.value.split(sep),
      pris = morceaux
        .slice(0, -1)
        .map((morceau) => morceau.trim())
        .filter(Boolean);
    const dernier = morceaux[morceaux.length - 1],
      dernierNormalise = normaliser(dernier);
    if (
      dernierNormalise &&
      valeursDuChamp(saisie).some((proposition) => normaliser(proposition.valeur) === dernierNormalise)
    )
      return { pris: [...pris, dernier.trim()], enCours: "" };
    return { pris, enCours: dernier };
  }

  // ---------- ouverture, fermeture ----------
  function ouvrir(saisie, tout) {
    if (!liste) {
      liste = document.createElement("ul");
      liste.className = "md-liste";
      liste.id = "md-liste";
      liste.setAttribute("role", "listbox");
      document.body.append(liste);
    }
    champ = saisie;
    const { pris, enCours } = decouper(saisie),
      recherche = tout ? "" : normaliser(enCours);
    const dejaPris = new Set(pris.map(normaliser));
    const toutes = valeursDuChamp(saisie).filter((proposition) => !dejaPris.has(normaliser(proposition.valeur)));
    const retenues = recherche
      ? toutes.filter(
          (proposition) =>
            normaliser(proposition.valeur).includes(recherche) || normaliser(proposition.detail).includes(recherche),
        )
      : toutes;
    const echapper = (texte) =>
      String(texte).replace(
        /[&<>"]/g,
        (caractere) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[caractere],
      );
    liste.innerHTML =
      retenues
        .slice(0, MAX)
        .map(
          (proposition, i) =>
            `<li role="option" id="md-o${i}" data-valeur="${echapper(proposition.valeur)}" aria-selected="false"><span>${echapper(proposition.valeur)}</span>${proposition.detail ? `<span class="md-detail">${echapper(proposition.detail)}</span>` : ""}</li>`,
        )
        .join("") +
      (retenues.length > MAX
        ? `<li class="md-etat" aria-disabled="true">… ${retenues.length - MAX} autres : tapez pour affiner</li>`
        : "") +
      (!retenues.length
        ? `<li class="md-etat" aria-disabled="true">${toutes.length ? "Aucune valeur ne correspond (saisie libre possible)" : "Aucune valeur proposée"}</li>`
        : "");
    placer();
    liste.hidden = false;
    saisie.setAttribute("aria-expanded", "true");
    saisie.setAttribute("aria-controls", "md-liste");
  }
  function placer() {
    const cadre = champ.getBoundingClientRect(),
      bas = window.innerHeight - cadre.bottom,
      haut = cadre.top;
    liste.style.left = Math.max(4, Math.min(cadre.left, window.innerWidth - Math.max(cadre.width, 180) - 4)) + "px";
    liste.style.minWidth = Math.max(cadre.width, 180) + "px";
    liste.style.maxWidth = Math.max(cadre.width, Math.min(480, window.innerWidth - 8)) + "px";
    const enHaut = bas < 160 && haut > bas; // pas la place en dessous : au-dessus du champ
    liste.style.maxHeight = Math.min(260, (enHaut ? haut : bas) - 8) + "px";
    liste.style.top = enHaut ? "" : cadre.bottom + 2 + "px";
    liste.style.bottom = enHaut ? window.innerHeight - cadre.top + 2 + "px" : "";
  }
  function fermer() {
    if (liste) liste.hidden = true;
    if (champ) {
      champ.setAttribute("aria-expanded", "false");
      champ.removeAttribute("aria-activedescendant");
    }
    champ = null;
  }
  const ouvert = (saisie) => liste && !liste.hidden && champ === saisie;

  // ---------- choix ----------
  function choisir(saisie, valeur) {
    const sep = saisie.dataset.separateur;
    if (sep) {
      const { pris } = decouper(saisie);
      saisie.value = [...pris, valeur].join(` ${sep} `);
    } else saisie.value = valeur;
    fermer();
    saisie.dispatchEvent(new Event("input", { bubbles: true }));
    saisie.dispatchEvent(new Event("change", { bubbles: true }));
    saisie.focus();
  }
  function deplacer(pas) {
    const lis = [...liste.querySelectorAll("li[role=option]")];
    if (!lis.length) return;
    const i = lis.findIndex((entree) => entree.getAttribute("aria-selected") === "true");
    const j = Math.max(0, Math.min(lis.length - 1, i < 0 ? (pas > 0 ? 0 : lis.length - 1) : i + pas));
    lis.forEach((entree, k) => entree.setAttribute("aria-selected", String(k === j)));
    lis[j].scrollIntoView({ block: "nearest" });
    champ.setAttribute("aria-activedescendant", lis[j].id);
  }

  // ---------- champs ----------
  function ameliorer(saisie) {
    if (!saisie || saisie.dataset.menuListe || !saisie.getAttribute("list")) return;
    saisie.dataset.menuListe = saisie.getAttribute("list");
    saisie.removeAttribute("list"); // plus de menu natif
    saisie.classList.add("md-champ");
    saisie.setAttribute("role", "combobox");
    saisie.setAttribute("aria-autocomplete", "list");
    saisie.setAttribute("aria-expanded", "false");
    saisie.setAttribute("autocomplete", "off");
    if (!saisie.title) saisie.title = "Choisir dans la liste ou saisir une valeur";
  }
  function activer(racine) {
    (racine || document).querySelectorAll("input[list]").forEach(ameliorer);
  }
  const dansFleche = (saisie, evenement) => evenement.clientX >= saisie.getBoundingClientRect().right - LARGEUR_FLECHE;

  // ---------- événements (délégués : valent pour les champs ajoutés plus tard) ----------
  function brancher() {
    const feuilleStyle = document.createElement("style");
    feuilleStyle.id = "menu-deroulant-style";
    feuilleStyle.textContent = STYLE;
    document.head.append(feuilleStyle);
    activer(document);
    new MutationObserver((mutations) =>
      mutations.forEach((mutation) =>
        mutation.addedNodes.forEach((noeud) => {
          if (noeud.nodeType !== 1) return;
          if (noeud.matches("input[list]")) ameliorer(noeud);
          else if (noeud.querySelector("input[list]")) activer(noeud);
        }),
      ),
    ).observe(document.body, { childList: true, subtree: true });
    document.addEventListener(
      "mousedown",
      (evenement) => {
        const entree = evenement.target.closest && evenement.target.closest(".md-liste li[role=option]");
        if (entree) {
          evenement.preventDefault();
          choisir(champ, entree.dataset.valeur);
          return;
        }
        const saisie = evenement.target.closest && evenement.target.closest("input.md-champ");
        if (!saisie || saisie.disabled || saisie.readOnly) return;
        if (ouvert(saisie) && dansFleche(saisie, evenement)) {
          evenement.preventDefault();
          fermer();
          return;
        } // la flèche referme
        if (!ouvert(saisie)) setTimeout(() => ouvrir(saisie, true), 0);
      },
      true,
    );
    document.addEventListener("input", (evenement) => {
      const saisie = evenement.target;
      if (!saisie.classList || !saisie.classList.contains("md-champ") || evenement.isTrusted === false) return;
      setTimeout(() => {
        if (document.activeElement === saisie) ouvrir(saisie, false);
      }, 0); // après le code du widget (liste remplie à la frappe)
    });
    document.addEventListener(
      "keydown",
      (evenement) => {
        const saisie = evenement.target;
        if (!saisie.classList || !saisie.classList.contains("md-champ")) return;
        if (evenement.key === "ArrowDown" || evenement.key === "ArrowUp") {
          evenement.preventDefault();
          if (!ouvert(saisie)) ouvrir(saisie, evenement.altKey || !decouper(saisie).enCours.trim());
          deplacer(evenement.key === "ArrowDown" ? 1 : -1);
        } else if (evenement.key === "Enter" && ouvert(saisie)) {
          const entree = liste.querySelector("li[aria-selected=true]");
          if (entree) {
            evenement.preventDefault();
            choisir(saisie, entree.dataset.valeur);
          } else fermer();
        } else if (evenement.key === "Escape" && ouvert(saisie)) {
          evenement.preventDefault();
          evenement.stopPropagation();
          fermer();
        } else if (evenement.key === "Tab") fermer();
      },
      true,
    );
    document.addEventListener("focusout", (evenement) => {
      if (evenement.target === champ)
        setTimeout(() => {
          if (champ && document.activeElement !== champ) fermer();
        }, 150);
    });
    window.addEventListener(
      "scroll",
      (evenement) => {
        if (champ && !(liste && liste.contains(evenement.target))) fermer();
      },
      true,
    );
    window.addEventListener("resize", fermer);
  }
  if (document.body) brancher();
  else document.addEventListener("DOMContentLoaded", brancher);

  window.MenuDeroulant = { ameliorer, activer, css: () => STYLE };
})();
