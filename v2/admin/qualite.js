/* =====================================================================
   Administration v2 — onglet « À vérifier » : contrôle qualité des signalements
   ---------------------------------------------------------------------
   Analyse les tables des réponses (chaque champ suivi) et liste les anomalies, de la plus grave à la moins grave :
   - section d'établissement (SEGPA, SEP, SGT, SES) choisie au lieu de l'établissement : rattachement proposé
     à l'établissement voisin (même adresse ou presque, type attendu), en un clic ou pour toutes d'un coup ;
   - doublons probables : même établissement (une section comptant pour son établissement), même jour et même site,
     dans des dossiers différents ; ou à un jour d'écart avec une description proche ;
   - versions d'un dossier sur un autre établissement que le dossier ;
   - établissement absent, sans coordonnées (absent de la carte et de l'atlas), hors des académies couvertes ;
   - qualification manquante sur la dernière version ; description d'essai ou vide.
   Chaque anomalie peut être marquée « vérifiée » (elle ne revient pas tant que les dossiers en cause ne changent pas)
   ou corrigée par l'action proposée. Statuts dans la clé « qualite » de Config.
   Chaque dossier en cause : « Modifier ou supprimer… » (saisies modifiables sur place, suppression d'une saisie ou du
   dossier entier : commun/qualite-edition.js).
   ===================================================================== */
(function () {
  "use strict";
  const { esc, $ } = Outils;

  const moteur = window.QualiteMoteur,
    TYPES = moteur.TYPES,
    GRAVITES = moteur.GRAVITES,
    dateFr = moteur.dateFr,
    genreSection = moteur.genreSection;

  let racine = null,
    config = null,
    etat = null,
    filtre = { type: "", statut: "a_traiter", espace: "" },
    enCours = false;
  filtre = { ...filtre, ...Outils.stockage.lireJSON("socle-v2-qualite", {}) };
  const memoriser = () => {
    Outils.stockage.ecrireJSON("socle-v2-qualite", filtre);
  };
  const statuts = () => ((config && config.valeurs.qualite) || {}).statuts || {};

  const analyser = async () => {
    const analyse = await moteur.analyser();
    if (analyse.config) config = analyse.config;
    return analyse;
  };

  /* ---------- rendu ---------- */
  const statutDe = (anomalie) => (statuts()[anomalie.cle] || {}).s || "";
  function visibles() {
    return etat.espaces
      .filter((bilan) => !filtre.espace || bilan.espace.reponses === filtre.espace)
      .flatMap((bilan) => bilan.anomalies)
      .filter((anomalie) => !filtre.type || anomalie.type === filtre.type)
      .filter(
        (anomalie) =>
          filtre.statut === "tous" || (filtre.statut === "traites" ? !!statutDe(anomalie) : !statutDe(anomalie)),
      );
  }
  function compteATraiter() {
    return etat && etat.espaces
      ? etat.espaces.flatMap((bilan) => bilan.anomalies).filter((anomalie) => !statutDe(anomalie)).length
      : 0;
  }
  function majBadge() {
    const onglet = document.querySelector('nav button[data-onglet="qualite"]');
    if (!onglet) return;
    const nombre = compteATraiter();
    onglet.innerHTML = `À vérifier${nombre ? ` <span class="qa-badge">${nombre}</span>` : ""}`;
  }
  function dessiner() {
    if (!etat) {
      racine.innerHTML = `<div class="bandeau info">Analyse des signalements…</div>`;
      return;
    }
    if (etat.erreur) {
      racine.innerHTML = `<div class="bandeau alerte">${esc(etat.erreur)}</div>`;
      return;
    }
    majBadge();
    const toutes = etat.espaces.flatMap((bilan) => bilan.anomalies),
      liste = visibles();
    const parType = Object.keys(TYPES)
      .map((k) => ({ k, l: liste.filter((anomalie) => anomalie.type === k) }))
      .filter((groupe) => groupe.l.length);
    const nombreParType = (k) =>
      toutes.filter(
        (anomalie) =>
          anomalie.type === k &&
          (filtre.statut === "tous" || (filtre.statut === "traites" ? !!statutDe(anomalie) : !statutDe(anomalie))),
      ).length;
    const sectionsCorrigibles = liste.filter(
      (anomalie) => anomalie.type === "section" && anomalie.action && !statutDe(anomalie),
    );
    racine.innerHTML = `<section class="carte">
      <h2>À vérifier</h2>
      <p class="aide">Contrôle des signalements enregistrés : sections ou composantes choisies au lieu de l'établissement, doublons, établissements mal identifiés, champs manquants.
        Corrigez avec l'action proposée, ou marquez « vérifié » ce qui est correct : l'anomalie ne revient pas tant que les dossiers en cause ne changent pas.
        Une saisie incorrecte se modifie ou se supprime ici : « Modifier ou supprimer une saisie… » sous chaque dossier (une mise à jour, ou le dossier entier avec ses lignes liées).
        Deux dossiers pour la même affaire (blocage le matin, occupation l'après-midi) : « Rattacher le dossier … au dossier … » en fait un seul.
        Pour placer un établissement, modifier sa fiche ou rattacher un dossier à un autre établissement : widget « Référentiel des sites », vue « À vérifier » (mêmes anomalies, mêmes statuts).</p>
      <div class="qa-outils">
        ${etat.espaces.length > 1 ? `<label>Champ <select id="qa-espace"><option value="">tous</option>${etat.espaces.map((bilan) => `<option value="${esc(bilan.espace.reponses)}"${filtre.espace === bilan.espace.reponses ? " selected" : ""}>${esc(bilan.espace.libelle || bilan.espace.champ)}</option>`).join("")}</select></label>` : ""}
        <label>Contrôle <select id="qa-type"><option value="">tous</option>${Object.entries(TYPES)
          .map(
            ([k, type]) =>
              `<option value="${k}"${filtre.type === k ? " selected" : ""}>${esc(type.titre)} (${nombreParType(k)})</option>`,
          )
          .join("")}</select></label>
        <label>Statut <select id="qa-statut">${[
          ["a_traiter", "à traiter"],
          ["traites", "vérifiés ou corrigés"],
          ["tous", "tous"],
        ]
          .map(
            ([valeur, libelle]) =>
              `<option value="${valeur}"${filtre.statut === valeur ? " selected" : ""}>${libelle}</option>`,
          )
          .join("")}</select></label>
        <button type="button" class="secondaire" id="qa-relancer">Relancer l'analyse</button>
        <span class="aide">${etat.espaces.map((bilan) => `${bilan.nbDossiers} dossier(s)${etat.espaces.length > 1 ? ` (${esc(bilan.espace.libelle || bilan.espace.champ)})` : ""}`).join(", ")} analysés à ${Outils.dates.heure(etat.le, { hour: "2-digit", minute: "2-digit" })}.</span>
      </div>
      ${
        sectionsCorrigibles.length > 1
          ? `<div class="qa-lot"><button type="button" class="primaire" id="qa-tout-rattacher">Rattacher les ${sectionsCorrigibles.length} sections et composantes à leur établissement</button>
        <span class="aide">Chaque dossier passe sur l'établissement proposé, toutes versions comprises. Vérifiez la liste avant.</span></div>`
          : ""
      }
      <span class="statut" id="qa-statut-msg" role="status"></span>
      ${
        parType.length
          ? parType
              .map(
                ({
                  k,
                  l: anomalies,
                }) => `<div class="qa-groupe"><h3>${esc(TYPES[k].titre)} <span class="pastille">${anomalies.length}</span></h3>
          <p class="aide">${esc(TYPES[k].aide)}</p>
          <ul class="qa-liste">${anomalies
            .sort((anomalieA, anomalieB) => anomalieB.gravite - anomalieA.gravite)
            .map(carteAnomalie)
            .join("")}</ul></div>`,
              )
              .join("")
          : `<p class="vide">${filtre.statut === "a_traiter" ? "Rien à vérifier." : "Aucune anomalie."}</p>`
      }
    </section>`;
    lier();
  }
  const espaceDe = (anomalie) => etat.espaces.find((bilan) => bilan.anomalies.includes(anomalie));
  function carteAnomalie(anomalie) {
    const statut = statuts()[anomalie.cle],
      gravite = GRAVITES[anomalie.gravite],
      esp = espaceDe(anomalie);
    const fiches = anomalie.fiches
      .map((fiche) => {
        const derniere = fiche.derniere;
        return `<li>Dossier n° ${fiche.id} · ${esc(dateFr(fiche.jour))}${derniere.qualif ? ` · ${esc(derniere.qualif)}` : ""}${derniere.auteur ? ` · <span class="aide">${esc(derniere.auteur)}</span>` : ""}${derniere.desc ? `<br><span class="qa-extrait">${esc(derniere.desc.slice(0, 160))}${derniere.desc.length > 160 ? "…" : ""}</span>` : ""}
        ${window.QualiteEdition && esp ? `<details class="qe-details" data-dossier="${fiche.id}"><summary>Modifier ou supprimer une saisie…</summary>${window.QualiteEdition.html(esp, fiche)}</details>` : ""}</li>`;
      })
      .join("");
    return `<li class="qa-item${statut ? " traite" : ""}" data-cle="${esc(anomalie.cle)}">
      <div class="qa-tete"><span class="pastille qa-${gravite[0]}">${gravite[1]}</span> <strong>${esc(anomalie.titre)}</strong></div>
      ${anomalie.detail ? `<div class="qa-detail">${esc(anomalie.detail)}</div>` : ""}
      <ul class="qa-fiches">${fiches}</ul>
      ${!statut && anomalie.fiches.length > 1 ? fusionHtml(anomalie) : ""}
      <div class="qa-actions">
        ${
          statut
            ? `<span class="pastille ok">${statut.s === "corrige" ? "corrigé" : "vérifié"} le ${Outils.dates.date(statut.le)}</span>${statut.note ? ` <span class="aide">${esc(statut.note)}</span>` : ""} <button type="button" class="lien-btn" data-rouvrir>Rouvrir</button>`
            : `${anomalie.action ? `<button type="button" class="primaire petit" data-corriger>${esc(anomalie.action.libelle)}</button>` : ""}
             <button type="button" class="secondaire petit" data-verifie>${anomalie.type === "doublon" || anomalie.type === "voisin" ? "Faits distincts : vérifié" : "Vérifié, c'est correct"}</button>`
        }
      </div></li>`;
  }
  // rattacher un dossier à un autre : par défaut, le plus ancien au plus récent (blocage le matin → occupation l'après-midi)
  const heureDe = (fiche) =>
    typeof fiche.initiale.cree === "number"
      ? Outils.dates.dateHeure(fiche.initiale.cree, {
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
        })
      : "";
  const libelleDossier = (fiche) =>
    `n° ${fiche.id}${fiche.derniere.qualif ? ` · ${fiche.derniere.qualif}` : ""}${heureDe(fiche) ? ` · ${heureDe(fiche)}` : ""}${fiche.lignes.length > 1 ? ` · ${fiche.lignes.length} saisies` : ""}`;
  const parDate = (anomalie) =>
    anomalie.fiches
      .slice()
      .sort((ficheA, ficheB) => (ficheA.initiale.cree || 0) - (ficheB.initiale.cree || 0) || ficheA.id - ficheB.id);
  function fusionHtml(anomalie) {
    const fichesTriees = parDate(anomalie),
      options = (choisi) =>
        fichesTriees
          .map(
            (fiche) =>
              `<option value="${fiche.id}"${fiche === choisi ? " selected" : ""}>${esc(libelleDossier(fiche))}</option>`,
          )
          .join("");
    return `<div class="qa-fusion"><span>Même affaire ? Rattacher le dossier</span> <select data-fus-src aria-label="Dossier à rattacher">${options(fichesTriees[0])}</select>
      <span>au dossier</span> <select data-fus-cible aria-label="Dossier qui le reçoit">${options(fichesTriees[fichesTriees.length - 1])}</select>
      <button type="button" class="secondaire petit" data-fusionner>Rattacher</button>
      <span class="aide">Ses saisies deviennent des versions de l'autre dossier, rangées par date.</span></div>`;
  }
  async function fusionner(anomalie, elementListe) {
    const esp = espaceDe(anomalie),
      ficheSource = anomalie.fiches.find((fiche) => fiche.id === +elementListe.querySelector("[data-fus-src]").value),
      cib = anomalie.fiches.find((fiche) => fiche.id === +elementListe.querySelector("[data-fus-cible]").value);
    if (!esp || !ficheSource || !cib) return;
    if (ficheSource === cib) {
      dire("Choisissez deux dossiers différents.", true);
      return;
    }
    if (
      !confirm(
        `Rattacher le dossier ${libelleDossier(ficheSource)} au dossier ${libelleDossier(cib)} ?\n\nSes ${ficheSource.lignes.length} saisie(s) deviennent des versions du dossier n° ${cib.id}, rangées par date de saisie : la plus récente reste la dernière version, la plus ancienne devient le signalement initial (« Nouveau signalement »). Le dossier n° ${ficheSource.id} disparaît de la liste des signalements ; ses sites et lignes liées suivent.`,
      )
    )
      return;
    try {
      const resultat = await moteur.fusionner(esp, ficheSource, cib);
      await moteur
        .marquer([anomalie], "corrige", `dossier n° ${ficheSource.id} rattaché au n° ${cib.id}`)
        .catch(() => {});
      Donnees.viderCache();
      await relancer(
        `Dossier n° ${ficheSource.id} rattaché au dossier n° ${cib.id} (${resultat.versions} saisie(s)${resultat.liees.length ? `, ${resultat.liees.join(", ")}` : ""}).`,
      );
    } catch (erreur) {
      dire(`Rattachement refusé par Grist (${erreur.message || erreur}).`, true);
    }
  }
  function lier() {
    const lierSelecteur = (id, k) => {
      if ($(id))
        $(id).addEventListener("change", (evenement) => {
          filtre[k] = evenement.target.value;
          memoriser();
          dessiner();
        });
    };
    lierSelecteur("qa-espace", "espace");
    lierSelecteur("qa-type", "type");
    lierSelecteur("qa-statut", "statut");
    $("qa-relancer").addEventListener("click", () => {
      Donnees.viderCache();
      relancer();
    });
    if ($("qa-tout-rattacher"))
      $("qa-tout-rattacher").addEventListener("click", async () => {
        const anomalies = visibles().filter(
          (anomalie) => anomalie.type === "section" && anomalie.action && !statutDe(anomalie),
        );
        if (!confirm(`Rattacher ${anomalies.length} signalement(s) à l'établissement proposé ?`)) return;
        await corriger(anomalies);
      });
    racine.querySelectorAll(".qa-item").forEach((elementListe) => {
      const anomalie = etat.espaces
        .flatMap((bilan) => bilan.anomalies)
        .find((anomalieTestee) => anomalieTestee.cle === elementListe.dataset.cle);
      if (!anomalie) return;
      const brancher = (selecteur, fonction) => {
        const element = elementListe.querySelector(selecteur);
        if (element) element.addEventListener("click", fonction);
      };
      brancher("[data-verifie]", () => marquer([anomalie], "ok"));
      brancher("[data-rouvrir]", () => marquer([anomalie], null));
      brancher("[data-corriger]", () => corriger([anomalie]));
      brancher("[data-fusionner]", () => fusionner(anomalie, elementListe));
      // saisies du dossier : modifier sur place, supprimer une saisie ou le dossier
      const esp = espaceDe(anomalie);
      if (window.QualiteEdition && esp)
        elementListe.querySelectorAll(".qe-details").forEach((details) => {
          const fiche = anomalie.fiches.find((ficheTestee) => ficheTestee.id === +details.dataset.dossier);
          if (!fiche) return;
          window.QualiteEdition.lier(details, esp, fiche, {
            dire,
            apres: (message) => {
              Donnees.viderCache();
              relancer(message);
            },
          });
        });
    });
  }
  const dire = (texte, erreur) => {
    const zoneMessage = $("qa-statut-msg");
    if (zoneMessage) {
      zoneMessage.textContent = texte;
      zoneMessage.className = `statut${erreur ? " err" : " ok"}`;
    }
  };

  /* ---------- écritures ---------- */
  async function marquer(liste, statut, note) {
    try {
      config = await moteur.marquer(liste, statut, note);
      dessiner();
      dire(
        statut
          ? `${liste.length} anomalie(s) ${statut === "corrige" ? "corrigée(s)" : "marquée(s) vérifiée(s)"}.`
          : "Anomalie rouverte.",
      );
    } catch (erreur) {
      dire(`Écriture refusée par Grist (${erreur.message || erreur}).`, true);
    }
  }
  // rattachement d'une section : toutes les versions du dossier passent sur l'établissement proposé ; les colonnes
  // recopiées du référentiel (non formules) sont mises à jour avec lui
  async function corriger(liste) {
    if (liste.every((anomalie) => anomalie.action && anomalie.action.genre === "separer")) return separer(liste);
    try {
      const nombre = await moteur.rattacher(etat, liste);
      if (!nombre) return;
      await marquer(liste, "corrige", "rattaché à l'établissement");
      await relancer(
        `${liste.length} signalement(s) rattaché(s) à leur établissement (${nombre} ligne(s) modifiée(s)).`,
      );
    } catch (erreur) {
      dire(`Correction refusée par Grist (${erreur.message || erreur}).`, true);
    }
  }

  // versions saisies sur un autre établissement que leur dossier : chacune devient un dossier à part entière
  async function separer(liste) {
    const nombre = liste.reduce((somme, anomalie) => somme + anomalie.action.lignes.length, 0);
    if (
      !confirm(
        `Faire de ${nombre > 1 ? `ces ${nombre} versions des dossiers` : "cette version un dossier"} à part entière ?\n\nUne version saisie sur un autre établissement que son dossier est en réalité un nouveau signalement de son propre établissement : elle devient le premier signalement de son propre dossier (nature « Nouveau signalement »).`,
      )
    )
      return;
    try {
      const k = await moteur.separer(etat, liste);
      if (!k) return;
      await marquer(liste, "corrige", "versions séparées en dossiers");
      Donnees.viderCache();
      await relancer(`${k} version(s) devenue(s) des dossiers à part entière.`);
    } catch (erreur) {
      dire(`Correction refusée par Grist (${erreur.message || erreur}).`, true);
    }
  }

  async function relancer(message) {
    if (enCours) return;
    enCours = true;
    try {
      etat = await analyser();
    } catch (erreur) {
      etat = { erreur: `Analyse impossible : ${erreur.message || erreur}` };
    }
    enCours = false;
    dessiner();
    if (message) dire(message);
  }
  async function afficher() {
    racine = $("qualite");
    etat = null;
    dessiner();
    Donnees.viderCache(); // corrections faites ailleurs (widget des sites, formulaires) : relues
    while (enCours) await new Promise((resoudre) => setTimeout(resoudre, 200)); // analyse d'arrière-plan en cours : on l'attend
    await relancer();
  }
  // compte affiché sur l'onglet dès l'ouverture de l'administration (analyse en arrière-plan, sans rendu)
  async function compter() {
    if (etat || enCours) return;
    try {
      enCours = true;
      const analyse = await analyser();
      if (!etat) etat = analyse;
    } catch (_) {
      /* compté à l'ouverture de l'onglet */
    } finally {
      enCours = false;
    }
    if (etat && !etat.erreur) majBadge();
  }
  window.OngletQualite = { afficher, compter, genreSection };
})();
