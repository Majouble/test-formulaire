/* =====================================================================
   Administration v2 — onglet « Équipe » : sous-onglets Agents, Planning, Pages de saisie
   ---------------------------------------------------------------------
   - window.PagesAgents : pages de saisie des agents, une par agent et par formulaire publié (questionnaire établissement).
     Nom « Formulaire Alice » (« Formulaire EN Alice » quand plusieurs formulaires sont publiés) ; options du widget :
     formulaire, libelle, agent, perimetre vide (le périmètre vient du créneau en cours, Équipe › Planning).
   - window.OngletEquipeGroupe : bandeau de synthèse et sous-onglets.
   Dépend de ../commun/socle.js (window.Socle) et de repartition.js (window.Repartition).
   ===================================================================== */
(function () {
  "use strict";
  const repartition = window.Repartition;
  const { esc, $ } = Outils;

  /* ======================= Pages de saisie ======================= */
  let config = null,
    general = null,
    meta = null,
    agents = null,
    planning = null,
    pages = null,
    formulaires = [],
    referentiel = null;
  const inclure = new Map(); // « agent|formulaire » → case « créer sa page »

  async function charger() {
    config = await Socle.lireConfig();
    general = Socle.general(config);
    const [metaLue, agentsLus, planningLu, pagesLues, formulairesPublies] = await Promise.all([
      Socle.lireMeta(),
      repartition.lireAgents(general),
      Socle.lirePlanning(general),
      repartition.lirePages(),
      repartition.lireFormulairesPublies(general),
    ]);
    meta = metaLue;
    agents = agentsLus;
    planning = planningLu;
    pages = pagesLues;
    formulaires = formulairesPublies.filter(
      (formulaire) => formulaire.type === "etablissement" && meta[formulaire.table],
    );
    try {
      referentiel = await repartition.lireReferentiel(general, config);
    } catch (_) {
      referentiel = null;
    }
  }
  const actifs = () => (agents || []).filter((agent) => agent.actif);
  // champ (EN, ESR) d'un formulaire : réglé dans le formulaire, sinon celui de sa table, sinon deviné (colonne Site, référentiel)
  function champ(formulaire) {
    const version =
      (formulaire.conf.saisie && formulaire.conf.saisie.version) ||
      (Socle.espaceDeTable(general, formulaire.table) || {}).version ||
      (() => {
        const tableMeta = meta[formulaire.table],
          colonnesAssociees = tableMeta
            ? Socle.associerColonnes(
                "reponses",
                tableMeta,
                { reponses: formulaire.table, referentiel: general.referentiel },
                {},
                {},
              )
            : {};
        const cible =
          colonnesAssociees.Etablissement && colonnesAssociees.Etablissement.col
            ? Socle.cibleRef(tableMeta.colonnes[colonnesAssociees.Etablissement.col].type)
            : null;
        return (tableMeta && tableMeta.colonnes.Site) || (cible && cible !== "Etablissements") ? "esr" : "en";
      })();
    return (Socle.CHAMPS.find((definitionChamp) => definitionChamp.version === version) || Socle.CHAMPS[0]).id;
  }
  // nom de la page : le champ distingue les formulaires quand il y en a plusieurs (le nom du formulaire si deux ont le même champ)
  function nomPage(agent, formulaire) {
    if (formulaires.length < 2) return repartition.nomPage(agent.nom, {});
    const memeChamp = formulaires.filter((autre) => champ(autre) === champ(formulaire)).length > 1;
    return repartition.nomPage(`${memeChamp ? formulaire.nom : champ(formulaire)} ${agent.nom}`, {});
  }
  const champsAgent = (id) => {
    const affectationsAgent = ((planning && planning.affectations) || []).filter(
      (affectation) => affectation.agent === id,
    );
    return affectationsAgent.length ? [...new Set(affectationsAgent.flatMap(Socle.champsDe))] : null;
  };
  const fonctionDeSaisie = (nom) =>
    !!(Socle.reglagesPlanning(config).fonctions.find((fonction) => fonction.nom === nom) || {}).saisie;
  const aUneFonctionDeSaisie = (id) => {
    const affectationsAgent = ((planning && planning.affectations) || []).filter(
      (affectation) => affectation.agent === id,
    );
    return !affectationsAgent.length || affectationsAgent.some((affectation) => fonctionDeSaisie(affectation.fonction));
  };
  // pages d'un formulaire : sur sa table, et qui affichent ce formulaire (ou aucun formulaire publié de cette table)
  const pagesDe = (formulaire) =>
    (pages || []).filter(
      (page) =>
        page.table === formulaire.table &&
        (page.formulaire === formulaire.nom ||
          !formulaires.some((autre) => autre.nom === page.formulaire && autre.table === page.table)),
    );
  const sansPerimetre = (page) =>
    !Object.keys(repartition.nettoyer(repartition.perimetreObjet(referentiel, page.perimetre))).length;
  const aJour = (page, agent, formulaire) =>
    page.page === nomPage(agent, formulaire) &&
    page.libelle === agent.nom &&
    page.agent === agent.id &&
    page.formulaire === formulaire.nom &&
    sansPerimetre(page);
  function raison(pagesAgent, agent, formulaire) {
    const autres = pagesAgent.filter((page) => page.page !== nomPage(agent, formulaire));
    if (autres.length) return `actuellement « ${autres.map((page) => page.page).join(" », « ")} »`;
    if (pagesAgent.some((page) => !sansPerimetre(page))) return "périmètre fixe à retirer : le planning le donne";
    if (pagesAgent.some((page) => page.formulaire !== formulaire.nom)) return "formulaire à changer";
    return "page à relier à la fiche de l'agent";
  }
  // état de chaque case agent × formulaire : ok, modif (à mettre à jour), nouv (à créer, cochée), sans (non cochée)
  function cases() {
    const out = [];
    for (const formulaire of formulaires) {
      const ici = pagesDe(formulaire);
      for (const agent of actifs()) {
        const pagesAgent = ici.filter((page) => {
          const agentDePage = repartition.agentDePage(page, agents || []);
          return agentDePage && agentDePage.id === agent.id;
        });
        const k = `${agent.id}|${formulaire.id}`,
          champsMobilises = champsAgent(agent.id);
        if (!inclure.has(k))
          inclure.set(
            k,
            aUneFonctionDeSaisie(agent.id) && (!champsMobilises || champsMobilises.includes(champ(formulaire))),
          );
        const etat = pagesAgent.length
          ? pagesAgent.every((page) => aJour(page, agent, formulaire))
            ? "ok"
            : "modif"
          : inclure.get(k)
            ? "nouv"
            : "sans";
        out.push({ a: agent, f: formulaire, pg: pagesAgent, etat, k, ch: champsMobilises });
      }
    }
    return out;
  }
  // pages des tables des formulaires sans agent actif
  function orphelines() {
    const out = [];
    for (const page of pages || []) {
      if (!formulaires.some((formulaire) => formulaire.table === page.table)) continue;
      const agent = repartition.agentDePage(page, agents || []);
      if (!agent || !agent.actif) out.push({ p: page, a: agent });
    }
    return out;
  }
  const urlProposee = () => {
    const deja = (pages || []).map((page) => page.url).find((adresse) => repartition.URL_SAISIE_V2.test(adresse || ""));
    if (deja) return deja;
    try {
      const adresse = new URL("../saisie/", location.href).href;
      if (/^https?:/.test(adresse)) return adresse;
    } catch (_) {
      /* adresse par défaut */
    }
    return "https://majouble.github.io/test-formulaire/v2/saisie/";
  };
  // Crée et met à jour les pages ; filtre : { agent } pour un seul agent
  async function creer(filtre = {}) {
    const url = ($("pa-url") && $("pa-url").value.trim()) || urlProposee();
    const aFaire = cases().filter(
      (combinaison) =>
        (combinaison.etat === "nouv" || combinaison.etat === "modif") &&
        (!filtre.agent || combinaison.a.id === filtre.agent),
    );
    if (!aFaire.length) return { crees: 0, maj: 0 };
    const nouvelles = aFaire.filter((combinaison) => combinaison.etat === "nouv"),
      modifiees = aFaire.filter((combinaison) => combinaison.etat === "modif");
    if (nouvelles.length && !/^https?:\/\/\S+$/i.test(url))
      throw new Error("indiquez l'adresse complète du widget de saisie (https://…)");
    const cibles = [];
    if (nouvelles.length) {
      const resultat = await Donnees.ecrire(
        nouvelles.map((combinaison) => ["CreateViewSection", meta[combinaison.f.table].ref, 0, "custom", null, null]),
      );
      const rvs = (resultat && resultat.retValues) || [];
      nouvelles.forEach((combinaison, i) => {
        const valeursRetour = rvs[i] || {};
        if (!valeursRetour.sectionRef) throw new Error("Grist n'a pas indiqué la vue créée");
        cibles.push({ c: combinaison, sec: valeursRetour.sectionRef, vue: valeursRetour.viewRef, url });
      });
    }
    modifiees.forEach((combinaison) =>
      combinaison.pg
        .filter((page) => !aJour(page, combinaison.a, combinaison.f))
        .forEach((page) => cibles.push({ c: combinaison, sec: page.sectionRef, vue: page.viewRef, url: page.url })),
    );
    const sections = await Donnees.lire("_grist_Views_section"),
      actions = [];
    for (const { c: combinaison, sec: identifiantSection, vue, url: urlPage } of cibles) {
      const i = sections.id.indexOf(identifiantSection),
        nom = nomPage(combinaison.a, combinaison.f),
        { o: optionsVue, cv: vuePersonnalisee } = repartition.optionsVue(i >= 0 ? sections.options[i] : "");
      optionsVue.customView = JSON.stringify({
        ...vuePersonnalisee,
        mode: "url",
        url: vuePersonnalisee.url || urlPage || url,
        access: "full",
        widgetOptions: {
          ...(vuePersonnalisee.widgetOptions || {}),
          formulaire: combinaison.f.nom,
          libelle: combinaison.a.nom,
          perimetre: {},
          agent: combinaison.a.id,
        },
      });
      actions.push([
        "UpdateRecord",
        "_grist_Views_section",
        identifiantSection,
        { options: JSON.stringify(optionsVue), title: nom },
      ]);
      const vueId = vue || (i >= 0 ? sections.parentId[i] : null);
      if (vueId) actions.push(["UpdateRecord", "_grist_Views", vueId, { name: nom }]);
    }
    if (actions.length) await Donnees.ecrire(actions);
    pages = await repartition.lirePages();
    return { crees: nouvelles.length, maj: modifiees.length };
  }
  const PASTILLES = {
    ok: `<span class="pastille ok">à jour</span>`,
    modif: `<span class="pastille reco">à mettre à jour</span>`,
    nouv: `<span class="pastille manque">à créer</span>`,
    sans: `<span class="pastille">pas de page</span>`,
  };
  // Résumé pour la fiche d'un agent, le bandeau et l'onglet Formulaires
  function pourAgent(id) {
    return cases()
      .filter((combinaison) => combinaison.a.id === id)
      .map((combinaison) => ({
        formulaire: combinaison.f.nom,
        champ: champ(combinaison.f),
        etat: combinaison.etat,
        page: nomPage(combinaison.a, combinaison.f),
        pastille: PASTILLES[combinaison.etat],
      }));
  }
  function resume(nomFormulaire) {
    const combinaisons = cases().filter((combinaison) => !nomFormulaire || combinaison.f.nom === nomFormulaire);
    return {
      aJour: combinaisons.filter((combinaison) => combinaison.etat === "ok").length,
      aCreer: combinaisons.filter((combinaison) => combinaison.etat === "nouv").length,
      aMaj: combinaisons.filter((combinaison) => combinaison.etat === "modif").length,
      formulaires: formulaires.length,
    };
  }

  let racine = null;
  function dessiner() {
    if (pages === null) {
      racine.innerHTML = `<div class="bandeau alerte">Les pages du document ne sont pas lisibles : le widget doit avoir l'accès complet.</div>`;
      return;
    }
    if (!formulaires.length) {
      racine.innerHTML = `<div class="bandeau info">Aucun formulaire établissement publié : publiez-en un (onglet Formulaires), puis revenez ici créer les pages des agents.</div>`;
      return;
    }
    if (!actifs().length) {
      racine.innerHTML = `<div class="bandeau info">L'équipe ne compte aucun agent actif : ajoutez-les dans le sous-onglet Agents.</div>`;
      return;
    }
    const combinaisons = cases(),
      aFaire = combinaisons.filter((combinaison) => combinaison.etat === "nouv" || combinaison.etat === "modif"),
      orph = orphelines();
    const cellule = (combinaison) => {
      const champsMobilises = combinaison.ch,
        champF = champ(combinaison.f);
      const note = !champsMobilises
        ? "pas encore au planning"
        : champsMobilises.includes(champF)
          ? `mobilisé ${champsMobilises.join(" et ")}`
          : `jamais mobilisé ${champF}`;
      return `<td>${combinaison.pg.length ? PASTILLES[combinaison.etat] : `<label class="eq-case"><input type="checkbox" data-k="${esc(combinaison.k)}"${inclure.get(combinaison.k) ? " checked" : ""}> ${PASTILLES[combinaison.etat]}</label>`}
        <small class="aide" style="display:block;margin:2px 0 0">« ${esc(nomPage(combinaison.a, combinaison.f))} »${combinaison.etat === "modif" ? ` — ${esc(raison(combinaison.pg, combinaison.a, combinaison.f))}` : ""} · ${esc(note)}</small></td>`;
    };
    racine.innerHTML = `<section class="carte"><h2>Pages de saisie</h2>
      <p class="aide">Une page Grist par agent et par formulaire publié. Cochées d'office : les agents d'une fonction qui saisit, mobilisés au planning sur le champ du formulaire, ou pas encore au planning. La page applique le périmètre du créneau en cours (sous-onglet Planning) ; hors créneau, elle montre tous les établissements.</p>
      <table class="eq-table"><thead><tr><th>Agent</th>${formulaires.map((formulaire) => `<th>${esc(formulaire.nom)} <span class="pastille">${esc(champ(formulaire))}</span></th>`).join("")}</tr></thead>
        <tbody>${actifs()
          .map(
            (agent) =>
              `<tr><td><strong>${esc(agent.nom)}</strong>${agent.cle ? ` <span class="pastille reco">invité</span>` : ""}</td>${formulaires.map((formulaire) => cellule(combinaisons.find((combinaison) => combinaison.a.id === agent.id && combinaison.f.id === formulaire.id))).join("")}</tr>`,
          )
          .join("")}</tbody></table>
      ${orph.length ? `<p class="aide" style="margin:10px 0 0">Pages sans agent actif dans l'équipe : ${orph.map(({ p: page, a: agent }) => `« ${esc(page.page)} »${agent ? ` (${esc(agent.nom)}, inactif)` : ""}`).join(", ")}. Elles restent telles quelles ; supprimez-les dans Grist si elles ne servent plus.</p>` : ""}
      <label class="champ" style="margin-top:12px"><span>Adresse du widget de saisie (nouvelles pages)</span><input type="text" id="pa-url" value="${esc(urlProposee())}" spellcheck="false"></label>
      <div class="boutons"><button class="secondaire" id="pa-relire" title="Relire les pages du document (après une suppression dans Grist, par exemple)">↻ Relire</button><button class="primaire" id="pa-creer"${aFaire.length ? "" : " disabled"}>${aFaire.length ? `Créer et mettre à jour les pages (${aFaire.length})` : "Pages à jour"}</button><span class="statut" id="pa-statut" role="status"></span></div></section>`;
    $("pa-relire").addEventListener("click", () => {
      Donnees.oublierStructure();
      afficher();
      Groupe.resume();
    });
    racine.querySelectorAll("[data-k]").forEach((caseACocher) =>
      caseACocher.addEventListener("change", () => {
        inclure.set(caseACocher.dataset.k, caseACocher.checked);
        dessiner();
      }),
    );
    $("pa-creer").addEventListener("click", async () => {
      $("pa-creer").disabled = true;
      const zone = $("pa-statut");
      zone.textContent = "Création et mise à jour des pages…";
      zone.className = "statut";
      try {
        const bilan = await creer();
        dessiner();
        Groupe.resume();
        const zone = $("pa-statut");
        zone.className = "statut ok";
        zone.textContent =
          [
            bilan.crees
              ? `${bilan.crees} page${bilan.crees > 1 ? "s" : ""} créée${bilan.crees > 1 ? "s" : ""} (liste des pages de Grist, à gauche)`
              : "",
            bilan.maj ? `${bilan.maj} page${bilan.maj > 1 ? "s" : ""} mise${bilan.maj > 1 ? "s" : ""} à jour` : "",
          ]
            .filter(Boolean)
            .join(" ; ") + ".";
      } catch (erreur) {
        pages = await repartition.lirePages();
        dessiner();
        const zone = $("pa-statut");
        zone.className = "statut err";
        zone.textContent = `Opération refusée par Grist (${erreur.message || erreur}). Relancez pour terminer.`;
      }
    });
  }
  async function afficher() {
    racine = $("pages-agents");
    racine.innerHTML = `<div class="bandeau info">Lecture des pages…</div>`;
    try {
      await charger();
    } catch (erreur) {
      racine.innerHTML = `<div class="bandeau alerte">Lecture impossible : ${esc(erreur.message || erreur)}</div>`;
      return;
    }
    dessiner();
  }
  window.PagesAgents = { afficher, charger, pourAgent, resume, creer, champ: (formulaire) => champ(formulaire) };

  /* ======================= Onglet Équipe : sous-onglets et synthèse ======================= */
  const SOUS = [
    ["agents", "Agents", "equipe", () => window.OngletEquipe.afficher()],
    ["planning", "Planning", "planning", () => window.OngletPlanning.afficher()],
    ["pages", "Pages de saisie", "pages-agents", () => afficher()],
  ];
  let sousCourant = "agents";
  const Groupe = {
    // « 12 agents · 5 mobilisés aujourd'hui · 3 pages à créer · règles à réappliquer »
    async resume() {
      const zone = $("eq-synthese-zone");
      if (!zone) return;
      try {
        await charger();
        const maintenant = Date.now() / 1000,
          debut = new Date(Outils.dates.instant(Outils.dates.aujourdhui())); // minuit à Paris
        const finJournee = debut.getTime() / 1000 + 86400;
        const parId = new Map(((planning && planning.creneaux) || []).map((creneau) => [creneau.id, creneau]));
        const duJour = new Set(
          ((planning && planning.affectations) || [])
            .filter((affectation) => {
              const creneau = parId.get(affectation.creneau);
              return creneau && creneau.debut < finJournee && creneau.fin > debut.getTime() / 1000;
            })
            .map((affectation) => affectation.agent),
        );
        const enCours = new Set(
          ((planning && planning.affectations) || [])
            .filter((affectation) => {
              const creneau = parId.get(affectation.creneau);
              return creneau && creneau.debut <= maintenant && creneau.fin > maintenant;
            })
            .map((affectation) => affectation.agent),
        );
        const bilanPages = resume(),
          morceaux = [
            `${actifs().length} agent${actifs().length > 1 ? "s" : ""} actif${actifs().length > 1 ? "s" : ""}`,
            `${duJour.size} mobilisé${duJour.size > 1 ? "s" : ""} aujourd'hui${enCours.size ? ` (${enCours.size} en ce moment)` : ""}`,
          ];
        if (bilanPages.aCreer || bilanPages.aMaj)
          morceaux.push(
            `<a href="#" data-sous-lien="pages">${[bilanPages.aCreer ? `${bilanPages.aCreer} page${bilanPages.aCreer > 1 ? "s" : ""} à créer` : "", bilanPages.aMaj ? `${bilanPages.aMaj} à mettre à jour` : ""].filter(Boolean).join(", ")}</a>`,
          );
        let regles = null;
        try {
          if (window.OngletAcces && window.OngletAcces.verifier) regles = await window.OngletAcces.verifier();
        } catch (_) {
          regles = null;
        }
        if (regles && regles.enPlace && !regles.aJour)
          morceaux.push(`<a href="#" data-onglet-lien="acces">règles d'accès à réappliquer</a>`);
        zone.innerHTML = `<div class="eq-synthese">${morceaux.join(" · ")}</div>`;
        zone.querySelectorAll("[data-sous-lien]").forEach((lien) =>
          lien.addEventListener("click", (evenement) => {
            evenement.preventDefault();
            Groupe.afficher(lien.dataset.sousLien);
          }),
        );
        zone.querySelectorAll("[data-onglet-lien]").forEach((lien) =>
          lien.addEventListener("click", (evenement) => {
            evenement.preventDefault();
            const bouton = document.querySelector(`nav button[data-onglet="${lien.dataset.ongletLien}"]`);
            if (bouton) bouton.click();
          }),
        );
      } catch (_) {
        zone.innerHTML = "";
      }
    },
    afficher(sous) {
      Donnees.oublierStructure();
      if (sous) sousCourant = sous;
      const nav = $("eq-sous");
      nav.innerHTML = SOUS.map(
        ([id, libelle]) =>
          `<button type="button" role="tab" data-sous="${id}" aria-selected="${id === sousCourant}">${libelle}</button>`,
      ).join("");
      nav
        .querySelectorAll("[data-sous]")
        .forEach((bouton) => bouton.addEventListener("click", () => Groupe.afficher(bouton.dataset.sous)));
      SOUS.forEach(([id, , identifiantZone, afficher]) => {
        $(identifiantZone).hidden = id !== sousCourant;
        if (id === sousCourant) afficher();
      });
      Groupe.resume();
    },
  };
  window.OngletEquipeGroupe = Groupe;
})();
