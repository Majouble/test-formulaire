/* =====================================================================
   Administration v2 — onglet « Établissements », carte « Demandes de compléments » (2.62.0-alpha.41)
   ---------------------------------------------------------------------
   Suivi des demandes faites aux partenaires (DSDEN, rectorats…) depuis les widgets Extractions et Fiche établissement
   (bouton « Demander des compléments… » : sélection d'établissements, données demandées, éléments réservés, consigne,
   échéance ; moteur commun : commun/demandes.js). Pour chaque demande :
   - établissements complets / visés, par académie ou par département ;
   - établissements à compléter et ce qui leur manque, fichier CSV ;
   - clore, rouvrir, supprimer (une demande close disparaît des pages des partenaires).
   Clé « demandes » de Config. Définit : window.OngletDemandes = { afficher }. Utilise : Socle, Repartition, Demandes.
   ===================================================================== */
(function () {
  "use strict";
  const socle = window.Socle,
    repartition = window.Repartition,
    moteurDemandes = () => window.Demandes;
  const $ = (id) => document.getElementById(id);
  const esc = (texte) =>
    String(texte == null ? "" : texte).replace(
      /[&<>"']/g,
      (caractere) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[caractere],
    );
  const formaterNombre = (nombre) => Number(nombre || 0).toLocaleString("fr-FR");
  const pourcentage = (partie, total) => (total ? `${Math.round((100 * partie) / total)} %` : "—");
  const MAX_LISTE = 200;

  let config, general, meta, racine;
  const parDepartement = {}; // ventilation par département plutôt que par académie
  const cacheRef = new Map(); // référentiel : table -> { t, cols, texte(col, i) }

  async function charger() {
    config = await socle.lireConfig();
    general = socle.general(config);
    meta = await socle.lireMeta();
    cacheRef.clear();
  }
  // Référentiel lu, colonnes d'affichage (rôles), références (académie…) rendues par leur libellé
  async function referentiel(table) {
    if (cacheRef.has(table)) return cacheRef.get(table);
    const donneesTable = await grist.docApi.fetchTable(table);
    const donneesReferentiel = await repartition
      .lireReferentiel({ ...general, referentiel: table }, config)
      .catch(() => ({ roles: {} }));
    const roles = (donneesReferentiel && donneesReferentiel.roles) || {},
      choisirColonne = (role, defaut) => roles[role] || (donneesTable[defaut] ? defaut : null);
    const colonnes = {
      nom: choisirColonne("Nom", "Nom"),
      uai: choisirColonne("UAI", "UAI"),
      commune: choisirColonne("Commune", "Commune"),
      aca: choisirColonne("Academie", "Academie"),
      dep: choisirColonne("Departement", "Departement"),
    };
    const libelles = {};
    for (const k of [colonnes.aca, colonnes.dep].filter(Boolean)) {
      const cible = socle.cibleRef(((meta[table] || { colonnes: {} }).colonnes[k] || {}).type);
      if (!cible || donneesTable[`${k}_nom`]) continue;
      try {
        const donneesCible = await grist.docApi.fetchTable(cible),
          colonneTexte = Object.keys(donneesCible).find(
            (identifiantColonne) =>
              identifiantColonne !== "id" &&
              (donneesCible[identifiantColonne] || []).some((valeur) => typeof valeur === "string"),
          );
        libelles[k] = new Map(donneesCible.id.map((id, i) => [id, colonneTexte ? donneesCible[colonneTexte][i] : id]));
      } catch (_) {
        /* référence illisible */
      }
    }
    const texte = (k, i) => {
      if (!k || !donneesTable[k]) return "";
      if (donneesTable[`${k}_nom`] && socle.cibleRef(((meta[table] || { colonnes: {} }).colonnes[k] || {}).type))
        return String(donneesTable[`${k}_nom`][i] ?? "");
      const valeur = donneesTable[k][i];
      return libelles[k] && typeof valeur === "number"
        ? String(libelles[k].get(valeur) ?? "")
        : Array.isArray(valeur)
          ? valeur.slice(1).join(", ")
          : String(valeur ?? "");
    };
    const entree = { t: donneesTable, cols: colonnes, texte };
    cacheRef.set(table, entree);
    return entree;
  }
  async function etat(demande) {
    const donneesReferentiel = await referentiel(demande.referentiel);
    const reserves = demande.reserves
      ? await moteurDemandes().reservesParEtab(
          await moteurDemandes().tablesReservees(demande.referentiel, config, meta),
        )
      : null;
    return { ref: donneesReferentiel, av: moteurDemandes().avancement(demande, donneesReferentiel.t, reserves) };
  }

  /* ---------- Rendu ---------- */
  const jourFr = (j) => (j ? j.split("-").reverse().join("/") : "");
  const dateFr = (iso) =>
    iso
      ? new Date(iso).toLocaleString("fr-FR", {
          timeZone: "Europe/Paris",
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        })
      : "";
  const libelleColonne = (table, identifiantColonne) =>
    ((meta[table] || { colonnes: {} }).colonnes[identifiantColonne] || {}).label || identifiantColonne;
  const manqueTexte = (demande, ligne) =>
    [
      ...ligne.manque.map((identifiantColonne) => libelleColonne(demande.referentiel, identifiantColonne)),
      ...(ligne.reserveAFaire ? ["éléments réservés"] : []),
    ].join(", ");

  async function dessiner() {
    if (!racine) return;
    if (!config || !moteurDemandes()) {
      racine.innerHTML = "";
      return;
    }
    const liste = moteurDemandes().liste(config),
      blocs = [];
    for (const demande of [...liste].reverse()) {
      try {
        blocs.push(await carte(demande));
      } catch (erreur) {
        blocs.push(
          `<div class="cp-campagne"><h3>${esc(demande.nom)}</h3><p class="avert">Suivi impossible : ${esc(erreur.message || erreur)}</p></div>`,
        );
      }
    }
    racine.innerHTML = `<section class="carte" id="dm-carte"><h2>Demandes de compléments</h2>
      <p class="aide">Demandez aux partenaires (DSDEN, rectorats…, carte « Partenaires » de l'onglet Accès) de compléter les fiches d'une liste d'établissements :
        données de l'établissement (onglet Référentiel, « Données demandées aux services ») et éléments réservés de leur dernier signalement.
        La liste se choisit avec les filtres des widgets <strong>Extractions</strong> ou <strong>Fiche établissement</strong>, bouton « Demander des compléments… ».
        Chaque partenaire voit les établissements de son périmètre sur sa page des compléments.</p>
      ${blocs.length ? blocs.join("") : `<p class="vide">Aucune demande pour l'instant.</p>`}
      <span class="statut" id="dm-statut" role="status"></span></section>`;
    lier();
  }

  async function carte(demande) {
    const { ref: donneesReferentiel, av: avancement } = await etat(demande),
      { cols: colonnes, texte } = donneesReferentiel;
    const total = avancement.total,
      complets = avancement.complets,
      reste = avancement.lignes.filter((ligne) => !ligne.complet);
    const estParDepartement = !!parDepartement[demande.id] && colonnes.dep,
      cle = estParDepartement ? colonnes.dep : colonnes.aca,
      groupes = new Map();
    avancement.lignes.forEach((ligne) => {
      const k = texte(cle, ligne.i) || "(non renseigné)";
      const groupe = groupes.get(k) || { n: 0, ok: 0 };
      groupe.n++;
      if (ligne.complet) groupe.ok++;
      groupes.set(k, groupe);
    });
    const ligneG = ([
      k,
      groupe,
    ]) => `<tr><td>${esc(k)}</td><td class="va-n">${formaterNombre(groupe.n)}</td><td class="va-n">${formaterNombre(groupe.ok)}</td><td class="va-n">${formaterNombre(groupe.n - groupe.ok)}</td>
      <td style="min-width:120px"><div class="cp-barre" title="${pourcentage(groupe.ok, groupe.n)}"><span style="width:${groupe.n ? Math.round((100 * groupe.ok) / groupe.n) : 0}%"></span></div></td><td class="va-n">${pourcentage(groupe.ok, groupe.n)}</td></tr>`;
    const retard = demande.echeance && !demande.close && demande.echeance < socle.jourParis(Date.now() / 1000);
    const attendu = [
      demande.donnees && demande.donnees.length
        ? `données : ${demande.donnees.map((identifiantColonne) => libelleColonne(demande.referentiel, identifiantColonne)).join(", ")}`
        : "",
      demande.reserves ? "éléments réservés du dernier signalement" : "",
    ]
      .filter(Boolean)
      .join(" ; ");
    return `<div class="cp-campagne" data-id="${esc(demande.id)}">
      <div class="cp-tete"><h3>${esc(demande.nom)}</h3><span class="pastille ${demande.close ? "" : "ok"}">${demande.close ? "close" : "en cours"}</span>
        ${retard ? `<span class="pastille manque">échéance dépassée</span>` : ""}
        <span class="aide">créée le ${dateFr(demande.cree_le)}${demande.echeance ? ` · échéance le ${jourFr(demande.echeance)}` : ""}</span></div>
      <p class="aide">${esc(demande.referentiel)} · ${esc(attendu)}${demande.source ? `<br>Sélection : ${esc(demande.source)}` : ""}${demande.consigne ? `<br>Consigne : ${esc(demande.consigne)}` : ""}</p>
      <p><strong>${formaterNombre(complets)}</strong> établissement(s) complet(s) sur <strong>${formaterNombre(total)}</strong> — ${pourcentage(complets, total)}.${avancement.ailleurs ? ` <span class="aide">${formaterNombre(avancement.ailleurs)} absent(s) du référentiel.</span>` : ""}</p>
      <div class="cp-barre" style="max-width:420px"><span style="width:${total ? Math.round((100 * complets) / total) : 0}%"></span></div>
      <table class="va-table"><thead><tr><th>${estParDepartement ? "Département" : "Académie"} <button type="button" class="lien-btn" data-dm-dep="${esc(demande.id)}">${estParDepartement ? "par académie" : colonnes.dep ? "par département" : ""}</button></th>
        <th class="va-n">Visés</th><th class="va-n">Complets</th><th class="va-n">À compléter</th><th></th><th class="va-n">Taux</th></tr></thead>
        <tbody>${[...groupes.entries()]
          .sort((groupeA, groupeB) => groupeA[0].localeCompare(groupeB[0], "fr"))
          .map(ligneG)
          .join("")}</tbody></table>
      <details${reste.length && reste.length <= 30 ? " open" : ""}><summary><strong>À compléter (${formaterNombre(reste.length)})</strong></summary>
        ${
          reste.length
            ? `<table class="va-table"><thead><tr><th>Établissement</th><th>UAI</th><th>Commune</th><th>${colonnes.dep ? "Département" : "Académie"}</th><th>Manque</th></tr></thead><tbody>
          ${reste
            .slice(0, MAX_LISTE)
            .map(
              (ligne) =>
                `<tr><td>${esc(texte(colonnes.nom, ligne.i))}</td><td>${esc(texte(colonnes.uai, ligne.i))}</td><td>${esc(texte(colonnes.commune, ligne.i))}</td><td>${esc(texte(colonnes.dep || colonnes.aca, ligne.i))}</td><td>${esc(manqueTexte(demande, ligne))}</td></tr>`,
            )
            .join("")}</tbody></table>
          ${reste.length > MAX_LISTE ? `<p class="aide">${MAX_LISTE} premiers affichés ; le fichier les contient tous.</p>` : ""}`
            : `<p class="vide">Tous les établissements visés sont complets.</p>`
        }</details>
      <div class="boutons">
        <button class="primaire" data-dm="csv" data-id="${esc(demande.id)}"${reste.length ? "" : " disabled"}>Fichier CSV des établissements à compléter (${formaterNombre(reste.length)})</button>
        <button class="secondaire" data-dm="${demande.close ? "rouvrir" : "clore"}" data-id="${esc(demande.id)}">${demande.close ? "Rouvrir" : "Clore la demande"}</button>
        <button class="secondaire" data-dm="supprimer" data-id="${esc(demande.id)}">Supprimer</button>
      </div></div>`;
  }

  /* ---------- Écritures ---------- */
  const dire = (texte, erreur) => {
    const statut = $("dm-statut");
    if (statut) {
      statut.textContent = texte;
      statut.className = `statut${erreur ? " err" : " ok"}`;
    }
  };
  async function modifier(id, transformation) {
    try {
      await moteurDemandes().enregistrer((demandes) =>
        demandes.map((demande) => (demande.id === id ? transformation({ ...demande }) : demande)).filter(Boolean),
      );
      config = await socle.lireConfig();
      await dessiner();
    } catch (erreur) {
      dire(`Échec : ${erreur.message || erreur}`, true);
    }
  }
  async function csv(id) {
    const demande = moteurDemandes()
      .liste(config)
      .find((demandeCourante) => demandeCourante.id === id);
    if (!demande) return;
    const { ref: donneesReferentiel, av: avancement } = await etat(demande),
      { cols: colonnes, texte } = donneesReferentiel;
    const echapperCsv = (valeur) => {
      const texte = String(valeur ?? "");
      return /[";\n\r]/.test(texte) ? `"${texte.replace(/"/g, '""')}"` : texte;
    };
    const lignes = avancement.lignes.filter((ligne) => !ligne.complet);
    const contenu =
      "﻿" +
      [
        ["UAI", "Nom", "Commune", "Département", "Académie", "Manque"].join(";"),
        ...lignes.map((ligne) =>
          [
            texte(colonnes.uai, ligne.i),
            texte(colonnes.nom, ligne.i),
            texte(colonnes.commune, ligne.i),
            texte(colonnes.dep, ligne.i),
            texte(colonnes.aca, ligne.i),
            manqueTexte(demande, ligne),
          ]
            .map(echapperCsv)
            .join(";"),
        ),
      ].join("\r\n") +
      "\r\n";
    const lien = document.createElement("a");
    lien.href = URL.createObjectURL(new Blob([contenu], { type: "text/csv;charset=utf-8" }));
    lien.download = `a-completer-${socle.normaliser(demande.nom).slice(0, 40)}-${socle.jourParis(Date.now() / 1000)}.csv`;
    document.body.appendChild(lien);
    lien.click();
    setTimeout(() => {
      URL.revokeObjectURL(lien.href);
      lien.remove();
    }, 1500);
    dire(`${formaterNombre(lignes.length)} établissement(s) dans le fichier.`);
  }
  function lier() {
    racine.querySelectorAll("[data-dm]").forEach((bouton) =>
      bouton.addEventListener("click", () => {
        const action = bouton.dataset.dm,
          id = bouton.dataset.id;
        if (action === "csv") csv(id).catch((erreur) => dire(`Échec : ${erreur.message || erreur}`, true));
        else if (action === "clore") modifier(id, (demande) => ({ ...demande, close: true }));
        else if (action === "rouvrir") modifier(id, (demande) => ({ ...demande, close: false }));
        else if (action === "supprimer") {
          if (
            confirm(
              "Supprimer cette demande ? Les données déjà complétées restent dans le référentiel et les signalements.",
            )
          )
            modifier(id, () => null);
        }
      }),
    );
    racine.querySelectorAll("[data-dm-dep]").forEach((bouton) =>
      bouton.addEventListener("click", () => {
        parDepartement[bouton.dataset.dmDep] = !parDepartement[bouton.dataset.dmDep];
        dessiner();
      }),
    );
  }

  async function afficher() {
    racine = $("demandes");
    if (!racine || !moteurDemandes()) return;
    try {
      await charger();
      await dessiner();
    } catch (erreur) {
      racine.innerHTML = `<section class="carte"><h2>Demandes de compléments</h2><p class="avert">Lecture impossible : ${esc(erreur.message || erreur)}</p></section>`;
    }
  }
  window.OngletDemandes = { afficher };
})();
