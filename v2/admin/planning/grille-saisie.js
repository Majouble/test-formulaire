/* PRISME — administration, onglet « Planning » : planning/grille-saisie.js
   Vue Grille : saisie au clavier comme dans un tableur (sélection, copier-coller, remplissage, filtres) et
   enregistrement des cases modifiées.
   Chargé par admin/index.html dans l'ordre : fondations, donnees, tableau-semaine, creneaux-affectations,
   cellule-du-jour, reglages, grille, grille-saisie, ecritures, demarrage. Les fichiers partagent leurs noms
   (scripts classiques, sans import) : au chargement, un fichier ne fait que définir ; demarrage.js branche les
   événements et publie l'onglet. */
/* Définit, Utilise : calculés d'après le code (outils de relecture), à refaire après une modification.
   Définit : lierGrille, enregistrerGrille.
   Utilise :
     fondations : elementDeId, etatPlanning, maintenantEnSecondes.
     donnees : CHAMPS, dernierChamp, dernierPerimetre, nomsTables.
     tableau-semaine : lierNav.
     creneaux-affectations : ouvrirCellule, ouvrirJour.
     grille : HABITUELLE, cleCase, codesFonctions, colonnesGrille, lignesGrille, memeCase, memoriserGrille,
       nombreModifications, preparerGrille, quitterGrille, redessinerGrille, toutChamp.
     ecritures : champsAffectation, ecrireActions.
     demarrage : dessiner.
   Modifie etatPlanning : emargements, grille, planning, vue. */
"use strict";

function lierGrille() {
  const sectionGrille = elementDeId("pl-grille"),
    table = elementDeId("pg-table");
  if (!sectionGrille || !table) return;
  lierNav();
  const colonnesAffichees = colonnesGrille(),
    lignes = lignesGrille(),
    codes = codesFonctions(),
    grilleActive = etatPlanning.grille;
  const bornes = () => ({
    r1: Math.min(grilleActive.sel.r, grilleActive.sel.ar),
    r2: Math.max(grilleActive.sel.r, grilleActive.sel.ar),
    c1: Math.min(grilleActive.sel.c, grilleActive.sel.ac),
    c2: Math.max(grilleActive.sel.c, grilleActive.sel.ac),
  });
  const chaque = (action) => {
    const bornesSelection = bornes();
    for (let numeroLigne = bornesSelection.r1; numeroLigne <= bornesSelection.r2; numeroLigne++)
      for (let numeroColonne = bornesSelection.c1; numeroColonne <= bornesSelection.c2; numeroColonne++)
        if (lignes[numeroLigne] && colonnesAffichees[numeroColonne] && colonnesAffichees[numeroColonne].cr)
          action(lignes[numeroLigne], colonnesAffichees[numeroColonne].cr);
  };
  // f : nom de fonction, null pour vider, HABITUELLE pour la fonction habituelle de chaque agent (agents sans fonction habituelle laissés tels quels)
  const poser = (fonctionPosee) => {
    let sans = 0;
    chaque((agent, creneau) => {
      const k = cleCase(agent.id, creneau.id),
        caseExistante = grilleActive.cases.get(k),
        fonctionRetenue = fonctionPosee === HABITUELLE ? agent.fonction : fonctionPosee;
      if (fonctionPosee === HABITUELLE && !fonctionRetenue) {
        sans++;
        return;
      }
      if (!fonctionRetenue) grilleActive.cases.delete(k);
      else
        grilleActive.cases.set(k, {
          ...(caseExistante || {}),
          f: fonctionRetenue,
          ch: caseExistante ? caseExistante.ch : dernierChamp(agent.id, creneau.debut || Date.now() / 1000),
        });
    });
    if (sans) {
      grilleActive.message =
        "Agent sans fonction habituelle : réglez-la dans Équipe › Agents, ou tapez la lettre d'une fonction.";
      redessinerGrille();
      return;
    }
    const bornesSelection = bornes();
    if (bornesSelection.r1 === bornesSelection.r2 && bornesSelection.c1 === bornesSelection.c2 && fonctionPosee) {
      let colonneSuivante = grilleActive.sel.c + 1;
      while (colonnesAffichees[colonneSuivante] && colonnesAffichees[colonneSuivante].vide) colonneSuivante++;
      if (colonnesAffichees[colonneSuivante])
        grilleActive.sel = { r: grilleActive.sel.r, c: colonneSuivante, ar: grilleActive.sel.r, ac: colonneSuivante };
    }
    grilleActive.message = "";
    redessinerGrille();
  };
  const champ = (champChoisi) => {
    chaque((agent, creneau) => {
      const caseGrille = grilleActive.cases.get(cleCase(agent.id, creneau.id));
      if (caseGrille) caseGrille.ch = champChoisi ? [champChoisi] : [...CHAMPS];
    });
    grilleActive.message = "";
    redessinerGrille();
  };
  const deplacer = (decalageLigne, decalageColonne, etendre) => {
    let numeroLigne = Math.max(0, Math.min(lignes.length - 1, grilleActive.sel.r + decalageLigne)),
      numeroColonne = grilleActive.sel.c + decalageColonne;
    while (colonnesAffichees[numeroColonne] && colonnesAffichees[numeroColonne].vide)
      numeroColonne += decalageColonne || 1;
    numeroColonne = Math.max(0, Math.min(colonnesAffichees.length - 1, numeroColonne));
    if (colonnesAffichees[numeroColonne] && colonnesAffichees[numeroColonne].vide) numeroColonne = grilleActive.sel.c;
    grilleActive.sel = etendre
      ? { r: numeroLigne, c: numeroColonne, ar: grilleActive.sel.ar, ac: grilleActive.sel.ac }
      : { r: numeroLigne, c: numeroColonne, ar: numeroLigne, ac: numeroColonne };
    redessinerGrille();
  };
  table.addEventListener("click", (evenement) => {
    const bouton = evenement.target.closest(".pg-c");
    if (!bouton) return;
    const numeroLigne = +bouton.dataset.r,
      numeroColonne = +bouton.dataset.c;
    grilleActive.sel = evenement.shiftKey
      ? { r: numeroLigne, c: numeroColonne, ar: grilleActive.sel.ar, ac: grilleActive.sel.ac }
      : { r: numeroLigne, c: numeroColonne, ar: numeroLigne, ac: numeroColonne };
    redessinerGrille();
  });
  table.addEventListener("dblclick", (evenement) => {
    const bouton = evenement.target.closest(".pg-c");
    if (!bouton) return;
    const agent = lignes[+bouton.dataset.r],
      colonneGrille = colonnesAffichees[+bouton.dataset.c];
    if (!agent || !colonneGrille || !colonneGrille.cr) return;
    const caseGrille = grilleActive.cases.get(cleCase(agent.id, colonneGrille.cr.id));
    if (
      nombreModifications() &&
      !confirm(
        "Enregistrez d'abord la grille pour retrouver ces changements dans la vue « Par fonction ». Continuer sans enregistrer ?",
      )
    )
      return;
    etatPlanning.vue = "fonction";
    etatPlanning.grille = null;
    ouvrirCellule(
      colonneGrille.iso,
      caseGrille ? caseGrille.f : (etatPlanning.reglages.fonctions[0] || {}).nom || "(sans fonction)",
    );
  });
  table.addEventListener("keydown", (evenement) => {
    if (!evenement.target.closest(".pg-c")) return;
    const k = evenement.key,
      ctrl = evenement.ctrlKey || evenement.metaKey;
    const fleches = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], Enter: [1, 0] };
    if (fleches[k] && !ctrl) {
      evenement.preventDefault();
      deplacer(fleches[k][0], fleches[k][1], evenement.shiftKey && k !== "Enter");
      return;
    }
    if (k === "Delete" || k === "Backspace") {
      evenement.preventDefault();
      poser(null);
      return;
    }
    if (k === "Escape") {
      grilleActive.sel = { ...grilleActive.sel, ar: grilleActive.sel.r, ac: grilleActive.sel.c };
      redessinerGrille();
      return;
    }
    if (k === " " && !ctrl) {
      evenement.preventDefault();
      poser(HABITUELLE);
      return;
    }
    if (ctrl || evenement.altKey || k.length !== 1) return;
    if ("123".includes(k)) {
      evenement.preventDefault();
      champ({ 1: "EN", 2: "ESR", 3: "" }[k]);
      return;
    }
    // codes d'une ou deux lettres : la seconde lettre est attendue un court instant quand un code plus long commence pareil
    const lettre = k.toUpperCase();
    if (!/^[A-Z]$/.test(lettre)) return;
    evenement.preventDefault();
    clearTimeout(grilleActive.attente);
    const tampon =
        grilleActive.tampon && Date.now() - grilleActive.tamponT < 900 ? grilleActive.tampon + lettre : lettre,
      liste = [...codes];
    const exact = (debut) => liste.find(([, code]) => code === debut),
      suite = (debut) => liste.some(([, code]) => code.length > debut.length && code.startsWith(debut));
    if (tampon.length === 2 && exact(tampon)) {
      grilleActive.tampon = "";
      poser(exact(tampon)[0]);
      return;
    }
    const codeEnCours = tampon.length === 2 ? lettre : tampon;
    if (suite(codeEnCours)) {
      grilleActive.tampon = codeEnCours;
      grilleActive.tamponT = Date.now();
      if (exact(codeEnCours))
        grilleActive.attente = setTimeout(() => {
          if (grilleActive.tampon === codeEnCours) {
            grilleActive.tampon = "";
            poser(exact(codeEnCours)[0]);
          }
        }, 900);
      return;
    }
    grilleActive.tampon = "";
    if (exact(codeEnCours)) poser(exact(codeEnCours)[0]);
  });
  // copier / coller : texte tabulé (Excel, LibreOffice, autre grille)
  table.addEventListener("copy", (evenement) => {
    const bornesSelection = bornes(),
      lignesTexte = [];
    for (let numeroLigne = bornesSelection.r1; numeroLigne <= bornesSelection.r2; numeroLigne++) {
      const cellules = [];
      for (let numeroColonne = bornesSelection.c1; numeroColonne <= bornesSelection.c2; numeroColonne++) {
        const caseGrille =
          lignes[numeroLigne] && colonnesAffichees[numeroColonne] && colonnesAffichees[numeroColonne].cr
            ? grilleActive.cases.get(cleCase(lignes[numeroLigne].id, colonnesAffichees[numeroColonne].cr.id))
            : null;
        cellules.push(
          caseGrille
            ? `${codes.get(caseGrille.f) || caseGrille.f}${toutChamp(caseGrille.ch) ? "" : " " + caseGrille.ch.join("+")}`
            : "",
        );
      }
      lignesTexte.push(cellules.join("\t"));
    }
    evenement.clipboardData.setData("text/plain", lignesTexte.join("\n"));
    evenement.preventDefault();
    grilleActive.message = "Bloc copié.";
    elementDeId("pg-statut").textContent = grilleActive.message;
  });
  table.addEventListener("paste", (evenement) => {
    const texteColle = (evenement.clipboardData && evenement.clipboardData.getData("text/plain")) || "";
    if (!texteColle) return;
    evenement.preventDefault();
    const lus = texteColle
      .replace(/\r/g, "")
      .replace(/\n$/, "")
      .split("\n")
      .map((ligneTexte) => ligneTexte.split("\t"));
    const nomsF = [...codes];
    let inconnus = 0;
    const lire = (texte) => {
      const nettoye = String(texte || "").trim();
      if (!nettoye) return null;
      const champs =
        /\bESR\b/i.test(nettoye) && !/\bEN\b/i.test(nettoye)
          ? ["ESR"]
          : /\bEN\b/i.test(nettoye) && !/\bESR\b/i.test(nettoye)
            ? ["EN"]
            : null;
      const tete = nettoye.replace(/\b(EN|ESR)\b|[+|·,;/-]/gi, " ").trim(),
        nomNormalise = Socle.normaliser(tete);
      const entreeFonction =
        nomsF.find(([nom, code]) => code === tete.toUpperCase() || Socle.normaliser(nom) === nomNormalise) ||
        nomsF.find(([nom]) => nomNormalise && Socle.normaliser(nom).startsWith(nomNormalise)) ||
        nomsF.find(([, code]) => code[0] === tete.toUpperCase());
      if (!entreeFonction) {
        inconnus++;
        return undefined;
      }
      return { f: entreeFonction[0], ch: champs };
    };
    lus.forEach((ligne, i) =>
      ligne.forEach((texte, j) => {
        const agent = lignes[grilleActive.sel.r + i],
          colonneGrille = colonnesAffichees[grilleActive.sel.c + j];
        if (!agent || !colonneGrille || !colonneGrille.cr) return;
        const k = cleCase(agent.id, colonneGrille.cr.id),
          lecture = lire(texte);
        if (lecture === undefined) return;
        if (!lecture) grilleActive.cases.delete(k);
        else
          grilleActive.cases.set(k, {
            ...(grilleActive.cases.get(k) || {}),
            f: lecture.f,
            ch:
              lecture.ch ||
              (grilleActive.cases.get(k) || {}).ch ||
              dernierChamp(agent.id, colonneGrille.cr.debut || Date.now() / 1000),
          });
      }),
    );
    grilleActive.message = `${lus.length} ligne(s) collée(s)${inconnus ? ` ; ${inconnus} case(s) non reconnue(s), laissées telles quelles` : ""}.`;
    redessinerGrille();
  });
  sectionGrille
    .querySelectorAll("[data-pg-fonction]")
    .forEach((bouton) => bouton.addEventListener("click", () => poser(bouton.dataset.pgFonction)));
  sectionGrille
    .querySelectorAll("[data-pg-vider]")
    .forEach((bouton) => bouton.addEventListener("click", () => poser(null)));
  sectionGrille
    .querySelectorAll("[data-pg-champ]")
    .forEach((bouton) => bouton.addEventListener("click", () => champ(bouton.dataset.pgChamp)));
  [
    ["pg-f-equipe", "equipe"],
    ["pg-f-fonction", "fonction"],
    ["pg-tri", "tri"],
  ].forEach(([id, k]) =>
    elementDeId(id).addEventListener("change", (evenement) => {
      grilleActive[k] = evenement.target.value;
      grilleActive.sel = { r: 0, c: grilleActive.sel.c, ar: 0, ac: grilleActive.sel.c };
      memoriserGrille();
      redessinerGrille(false);
    }),
  );
  const effacerFiltres = elementDeId("pg-effacer-filtres");
  if (effacerFiltres)
    effacerFiltres.addEventListener("click", () => {
      Object.assign(grilleActive, { filtre: "", equipe: "", fonction: "" });
      memoriserGrille();
      redessinerGrille(false);
    });
  const filtre = elementDeId("pg-filtre");
  filtre.addEventListener("input", () => {
    grilleActive.filtre = filtre.value;
    grilleActive.sel = { r: 0, c: grilleActive.sel.c, ar: 0, ac: grilleActive.sel.c };
    const position = filtre.selectionStart;
    redessinerGrille(false);
    const champFiltre = elementDeId("pg-filtre");
    champFiltre.focus();
    champFiltre.setSelectionRange(position, position);
  });
  elementDeId("pg-annuler").addEventListener("click", () => {
    const filtreActuel = grilleActive.filtre;
    etatPlanning.grille.lundi = null;
    preparerGrille();
    etatPlanning.grille.filtre = filtreActuel;
    etatPlanning.grille.message = "Modifications annulées.";
    redessinerGrille(false);
  });
  elementDeId("pg-enregistrer").addEventListener("click", enregistrerGrille);
  sectionGrille.querySelectorAll("[data-pg-jour]").forEach((bouton) =>
    bouton.addEventListener("click", () => {
      if (quitterGrille()) {
        etatPlanning.vue = "fonction";
        etatPlanning.grille = null;
        ouvrirJour(bouton.dataset.pgJour);
      }
    }),
  );
}
async function enregistrerGrille() {
  const grilleActive = etatPlanning.grille,
    cles = new Set([...grilleActive.cases.keys(), ...grilleActive.orig.keys()]),
    actionsGrist = [],
    parId = new Map(etatPlanning.planning.creneaux.map((creneau) => [creneau.id, creneau]));
  let ajouts = 0,
    changes = 0,
    retraits = 0;
  for (const k of cles) {
    const caseActuelle = grilleActive.cases.get(k),
      caseOrigine = grilleActive.orig.get(k);
    if (memeCase(caseActuelle, caseOrigine)) continue;
    const [agent, creneauId] = k.split("|").map(Number);
    if (!caseActuelle) {
      actionsGrist.push(["RemoveRecord", nomsTables().affectations, caseOrigine.id]);
      retraits++;
      continue;
    }
    if (!caseOrigine) {
      const creneau = parId.get(creneauId),
        instantCreneau = (creneau && creneau.debut) || Date.now() / 1000;
      actionsGrist.push([
        "AddRecord",
        nomsTables().affectations,
        null,
        champsAffectation(
          {
            creneau: creneauId,
            agent,
            perimetre: dernierPerimetre(agent, instantCreneau),
            champ: caseActuelle.ch && caseActuelle.ch.length ? caseActuelle.ch : [...CHAMPS],
            note: "",
          },
          caseActuelle.f,
        ),
      ]);
      ajouts++;
      continue;
    }
    actionsGrist.push([
      "UpdateRecord",
      nomsTables().affectations,
      caseOrigine.id,
      {
        Fonction: caseActuelle.f,
        Champ: ["L", ...(caseActuelle.ch && caseActuelle.ch.length ? caseActuelle.ch : CHAMPS)],
        Modifie_le: maintenantEnSecondes(),
      },
    ]);
    changes++;
  }
  try {
    elementDeId("pg-enregistrer").disabled = true;
    await ecrireActions(actionsGrist);
    etatPlanning.planning = await Socle.lirePlanning(etatPlanning.general);
    etatPlanning.emargements = await Socle.lireEmargements(etatPlanning.general);
    const selection = grilleActive.sel,
      filtre = grilleActive.filtre;
    etatPlanning.grille.lundi = null;
    preparerGrille();
    etatPlanning.grille.sel = selection;
    etatPlanning.grille.filtre = filtre;
    etatPlanning.grille.message = actionsGrist.length
      ? `Enregistré : ${ajouts} mobilisation(s) ajoutée(s), ${changes} modifiée(s), ${retraits} retirée(s).`
      : "Aucun changement.";
    dessiner();
  } catch (erreur) {
    grilleActive.message = `Enregistrement refusé par Grist (${erreur.message || erreur}).`;
    redessinerGrille(false);
  }
}
