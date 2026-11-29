/* =====================================================================
   Administration v2 — onglet « Installation »
   Vérifie le socle, propose ce qui manque, enregistre les réglages généraux et les rôles.
   Dépend de ../commun/socle.js (window.Socle) et de metier/plan-installation.js (planInstallation, appliquer).
   ===================================================================== */
(function () {
  "use strict";
  const { esc, $ } = Outils;

  let meta = null,
    config = null,
    plan = null;
  const choixRoles = { reponses: {}, referentiel: {} }; // associations modifiées à l'écran, pas encore enregistrées

  $("version").textContent = `socle ${Socle.VERSION}`;

  function statut(id, texte, type) {
    const element = $(id);
    element.textContent = texte || "";
    element.className = `statut ${type || ""}`;
  }

  async function charger() {
    statut("statut-actions", "");
    try {
      meta = await Socle.lireMeta();
      config = await Socle.lireConfig(meta);
      plan = Socle.planInstallation(meta, config);
    } catch (erreur) {
      $("bandeau").className = "bandeau alerte";
      $("bandeau").textContent =
        `Lecture impossible : ${erreur.message || erreur}. Le widget doit avoir l'accès complet au document (panneau de droite › « Accès complet au document »).`;
      return;
    }
    dessinerBandeau();
    dessinerActions();
    dessinerGeneral();
    dessinerRoles();
    dessinerRemarques();
    dessinerPageAdmin();
  }

  /* ---------- Page d'administration protégée ----------
     La page qui porte ce widget est visible de quiconque lit sa table. Liée à la table Administration
     (réservée aux propriétaires par les règles d'accès), elle disparaît pour les agents, les invités et les établissements. */
  const adresseAdmin = () => {
    try {
      const adresse = new URL("./", location.href);
      return adresse.href;
    } catch (_) {
      return "";
    }
  };
  const estUrlAdmin = (url) => /\/admin\/?(index\.html)?(\?.*)?$/i.test(url || "");
  async function pagesAdmin() {
    const [sections, vues, tables] = await Promise.all(
      ["_grist_Views_section", "_grist_Views", "_grist_Tables"].map((identifiantTable) =>
        Donnees.lire(identifiantTable),
      ),
    );
    return sections.id
      .map((id, i) => {
        if (sections.parentKey[i] !== "custom" || !sections.parentId[i]) return null;
        let vueCustom = {};
        try {
          const optionsSection = JSON.parse(sections.options[i] || "{}") || {};
          vueCustom =
            typeof optionsSection.customView === "string"
              ? JSON.parse(optionsSection.customView || "{}")
              : optionsSection.customView || {};
        } catch (_) {
          vueCustom = {};
        }
        const url = vueCustom.url || (vueCustom.widgetDef && vueCustom.widgetDef.url) || "";
        if (!estUrlAdmin(url)) return null;
        const indexVue = vues.id.indexOf(sections.parentId[i]);
        return {
          sectionRef: id,
          viewRef: sections.parentId[i],
          page: indexVue >= 0 ? String(vues.name[indexVue] || "") : "",
          table: tables.tableId[tables.id.indexOf(sections.tableRef[i])] || "",
        };
      })
      .filter(Boolean);
  }
  async function dessinerPageAdmin() {
    const zone = $("page-admin");
    if (!zone) return;
    zone.innerHTML = "";
    if (!meta || !meta[Socle.TABLE_ADMIN]) return;
    let pages;
    try {
      pages = await pagesAdmin();
    } catch (_) {
      return;
    }
    const protegees = pages.filter((page) => page.table === Socle.TABLE_ADMIN),
      autres = pages.filter((page) => page.table !== Socle.TABLE_ADMIN);
    if (!autres.length) return;
    zone.innerHTML = `<div class="bandeau alerte" style="margin-top:8px">
      ${
        protegees.length
          ? `La page « ${esc(protegees[0].page)} » est protégée. Supprimez l'ancienne page d'administration (${autres.map((page) => `« ${esc(page.page)} », liée à ${esc(page.table)}`).join(", ")}) : clic droit sur son nom › Supprimer.`
          : `Cette page d'administration est liée à la table ${autres
              .map((page) => esc(page.table))
              .filter((nom, i, noms) => noms.indexOf(nom) === i)
              .join(", ")} : toute personne qui lit cette table la voit, y compris les invités et les établissements.
           <button class="primaire" id="btn-page-admin" style="margin-left:8px">Créer la page protégée</button>
           <span class="aide" style="display:block;margin-top:4px">Une page « Administration » est créée, liée à la table ${Socle.TABLE_ADMIN} que les règles d'accès réservent aux propriétaires. Ouvrez-la, puis supprimez celle-ci.</span>`
      }
      <span class="statut" id="page-admin-statut" role="status"></span></div>`;
    if ($("btn-page-admin")) $("btn-page-admin").addEventListener("click", creerPageAdmin);
  }
  async function creerPageAdmin() {
    const bouton = $("btn-page-admin");
    bouton.disabled = true;
    try {
      const tref = meta[Socle.TABLE_ADMIN].ref;
      const resultat = await Donnees.ecrire([["CreateViewSection", tref, 0, "custom", null, null]]);
      const retour = (resultat && resultat.retValues && resultat.retValues[0]) || {};
      if (!retour.sectionRef) throw new Error("Grist n'a pas indiqué la vue créée");
      const sectionsGrist = await Donnees.lire("_grist_Views_section"),
        i = sectionsGrist.id.indexOf(retour.sectionRef);
      let options = {};
      try {
        options = JSON.parse((i >= 0 && sectionsGrist.options[i]) || "{}") || {};
      } catch (_) {
        options = {};
      }
      options.customView = JSON.stringify({ mode: "url", url: adresseAdmin(), access: "full", widgetOptions: {} });
      await Donnees.ecrire([
        [
          "UpdateRecord",
          "_grist_Views_section",
          retour.sectionRef,
          { options: JSON.stringify(options), title: "Administration" },
        ],
        ["UpdateRecord", "_grist_Views", retour.viewRef, { name: "Administration" }],
      ]);
      statut(
        "page-admin-statut",
        "Page « Administration » créée : ouvrez-la (liste des pages, à gauche), puis supprimez celle-ci. Appliquez ensuite les règles (onglet Accès).",
        "ok",
      );
    } catch (erreur) {
      bouton.disabled = false;
      statut("page-admin-statut", `Création refusée par Grist (${erreur.message || erreur}).`, "err");
    }
  }

  function dessinerBandeau() {
    const bandeau = $("bandeau"),
      aFaire = plan.etapes.filter((etape) => etape.coche).length,
      options = plan.etapes.length - aFaire;
    if (!config && !plan.etapes.some((etape) => etape.id === "table-reponses")) {
      bandeau.className = "bandeau info";
      bandeau.textContent =
        "Document existant détecté : vérifiez les associations proposées ci-dessous avant d'appliquer.";
    } else if (!aFaire) {
      bandeau.className = "bandeau ok";
      bandeau.textContent = options
        ? `Le socle est complet. ${options} action facultative reste proposée.`
        : "Le socle est complet.";
    } else {
      bandeau.className = "bandeau alerte";
      bandeau.textContent = `${aFaire} action${aFaire > 1 ? "s" : ""} à appliquer pour compléter le socle.`;
    }
  }

  function dessinerActions() {
    const zone = $("liste-actions");
    if (!plan.etapes.length) {
      zone.innerHTML = `<p class="vide">Aucune action : tout est en place.</p>`;
      $("btn-appliquer").disabled = true;
      return;
    }
    $("btn-appliquer").disabled = false;
    const groupes = [...new Set(plan.etapes.map((etape) => etape.groupe))];
    zone.innerHTML = groupes
      .map(
        (groupe) =>
          `<div class="groupe">${esc(groupe)}</div>` +
          plan.etapes
            .map((etape, i) =>
              etape.groupe !== groupe
                ? ""
                : `<label class="etape"><input type="checkbox" data-i="${i}" ${etape.coche ? "checked" : ""}>
        <span><strong>${esc(etape.titre)}</strong><br><span class="detail">${esc(etape.detail)}</span></span></label>`,
            )
            .join(""),
      )
      .join("");
  }

  function optionsTables(selecteur, valeur) {
    const noms = Object.keys(meta)
      .filter((identifiantTable) => !identifiantTable.startsWith("_grist"))
      .sort();
    if (valeur && !noms.includes(valeur)) noms.unshift(valeur);
    selecteur.innerHTML =
      noms.map((nom) => `<option ${nom === valeur ? "selected" : ""}>${esc(nom)}</option>`).join("") +
      (noms.includes(valeur) && meta[valeur] ? "" : "");
  }

  function dessinerGeneral() {
    const general = { ...plan.general, referentiel: plan.referentiel };
    $("g-situation").value = general.situation || "";
    $("g-preset").value = general.preset || "en";
    $("g-academies").textContent = (general.academies || []).length
      ? general.academies.join(", ")
      : "toutes (aucune choisie)";
    $("g-retour").value = (general.retour_normale || []).join(", ");
    optionsTables($("g-reponses"), general.reponses);
    optionsTables($("g-referentiel"), general.referentiel);
    const autre = (general.autres_champs || [])[0];
    $("g-second").checked = !!autre;
    majSecond(autre);
    const sansConfig = !config;
    $("btn-general").disabled = sansConfig;
    statut("statut-general", sansConfig ? "Appliquez d'abord la création de la table Config." : "");
  }

  function dessinerTableRoles(zone, famille, tableId, roles) {
    const tMeta = meta[tableId];
    if (!tMeta) {
      zone.innerHTML = `<p class="vide">Table « ${esc(tableId)} » absente : elle sera créée par l'installation.</p>`;
      return;
    }
    const contexte = { reponses: plan.general.reponses, referentiel: plan.referentiel };
    const lignes = Socle.COLONNES_ATTENDUES[famille]
      .map((colonneAttendue) => {
        const association = roles[colonneAttendue.role] || {},
          choisi = choixRoles[famille][colonneAttendue.role];
        const courant = choisi !== undefined ? choisi : association.col || "";
        const compat = Socle.colonnesCompatibles(famille, colonneAttendue.role, tMeta, contexte);
        const options = [
          `<option value="">— aucune —</option>`,
          ...compat.map((colonne) => `<option ${colonne === courant ? "selected" : ""}>${esc(colonne)}</option>`),
        ].join("");
        const pastille =
          choisi !== undefined
            ? `<span class="pastille reco">modifiée</span>`
            : association.col
              ? `<span class="pastille ${association.origine === "reconnaissance" ? "reco" : "ok"}">${esc(association.origine)}</span>`
              : colonneAttendue.obligatoire
                ? `<span class="pastille manque">à créer</span>`
                : `<span class="pastille">facultatif</span>`;
        return `<tr><td><strong>${esc(colonneAttendue.role)}</strong><br><span class="detail" style="color:var(--doux);font-size:12px">${esc(colonneAttendue.libelle)}</span></td>
        <td><select data-famille="${famille}" data-role="${esc(colonneAttendue.role)}">${options}</select>${association.alerte ? `<div class="statut err">${esc(association.alerte)}</div>` : ""}</td>
        <td>${pastille}</td></tr>`;
      })
      .join("");
    zone.innerHTML = `<div class="groupe">${famille === "reponses" ? "Réponses" : "Référentiel"} · table ${esc(tableId)}</div>
      <table><thead><tr><th style="width:34%">Rôle</th><th>Colonne</th><th style="width:16%">Origine</th></tr></thead><tbody>${lignes}</tbody></table>`;
  }

  function dessinerRoles() {
    dessinerTableRoles($("roles-reponses"), "reponses", plan.general.reponses, plan.rolesRep);
    dessinerTableRoles($("roles-referentiel"), "referentiel", plan.referentiel, plan.rolesRef);
    $("btn-roles").disabled = !config;
    statut("statut-roles", !config ? "Appliquez d'abord la création de la table Config." : "");
  }

  function dessinerRemarques() {
    const items = [...plan.infos, ...((config && config.erreurs) || [])];
    if (
      meta.Table1 &&
      !Object.keys(meta.Table1.colonnes).some((identifiantColonne) => !/^[ABC]$/.test(identifiantColonne))
    )
      items.push("La table « Table1 » créée par Grist avec le document semble inutilisée : vous pouvez la supprimer.");
    $("carte-remarques").hidden = !items.length;
    $("remarques").innerHTML = items.map((texte) => `<li>${esc(texte)}</li>`).join("");
  }

  /* ---------- Événements ---------- */
  $("btn-relire").addEventListener("click", () => {
    Donnees.viderCache();
    charger();
  });

  $("btn-appliquer").addEventListener("click", async () => {
    const coches = [...document.querySelectorAll("#liste-actions input[type=checkbox]")]
      .filter((caseACocher) => caseACocher.checked)
      .map((caseACocher) => plan.etapes[+caseACocher.dataset.i]);
    if (!coches.length) {
      statut("statut-actions", "Aucune action cochée.", "err");
      return;
    }
    const sensibles = coches.filter((etape) => etape.groupe === "Règles métier");
    if (
      sensibles.length &&
      !confirm(
        `${sensibles.map((etape) => etape.titre).join("\n")}\n\nCette action modifie une règle métier sur des données existantes. Continuer ?`,
      )
    )
      return;
    $("btn-appliquer").disabled = true;
    statut("statut-actions", "Application en cours…");
    const resultat = await Socle.appliquer(coches);
    $("journal").innerHTML = resultat
      .map(
        (resultat) =>
          `<li class="${resultat.ok ? "" : "err"}">${resultat.ok ? "✓" : "✗"} ${esc(resultat.etape.titre)}${resultat.ok ? "" : ` — ${esc(resultat.erreur)}`}</li>`,
      )
      .join("");
    const echecs = resultat.filter((resultat) => !resultat.ok).length;
    await charger();
    statut(
      "statut-actions",
      echecs ? `${echecs} action(s) en échec, voir le journal.` : "Actions appliquées.",
      echecs ? "err" : "ok",
    );
  });

  // Second champ : l'autre que celui du préréglage (EN ↔ ESR), noms de tables proposés
  const champSecond = () => ($("g-preset").value === "esr" ? "EN" : "ESR");
  function majSecond(autre) {
    const champ = champSecond(),
      defaut = Socle.AUTRE_CHAMP_DEFAUT[champ];
    $("g-second-lib").textContent =
      champ === "ESR"
        ? "Suivre aussi l'enseignement supérieur et la recherche (MESRE)"
        : "Suivre aussi l'éducation nationale (MEN)";
    if (autre && autre.champ === champ) {
      $("g-second-rep").value = autre.reponses;
      $("g-second-ref").value = autre.referentiel;
    } else if (!$("g-second-rep").dataset.touche) {
      $("g-second-rep").value = defaut.reponses;
      $("g-second-ref").value = defaut.referentiel;
    }
    $("g-second-tables").hidden = !$("g-second").checked;
  }
  $("g-second").addEventListener("change", () => majSecond(null));
  $("g-preset").addEventListener("change", () => {
    delete $("g-second-rep").dataset.touche;
    majSecond(null);
  });
  ["g-second-rep", "g-second-ref"].forEach((id) =>
    $(id).addEventListener("input", () => {
      $("g-second-rep").dataset.touche = "1";
    }),
  );

  $("btn-general").addEventListener("click", async () => {
    const valeur = {
      ...((config && config.valeurs.general) || Socle.DEFAUTS_GENERAL),
      situation: $("g-situation").value.trim(),
      preset: $("g-preset").value,
      retour_normale: $("g-retour")
        .value.split(",")
        .map((morceau) => morceau.trim())
        .filter(Boolean),
      reponses: $("g-reponses").value,
      referentiel: $("g-referentiel").value,
      autres_champs: $("g-second").checked
        ? [
            {
              champ: champSecond(),
              reponses: $("g-second-rep")
                .value.trim()
                .replace(/[^A-Za-z0-9_]/g, "_"),
              referentiel: $("g-second-ref")
                .value.trim()
                .replace(/[^A-Za-z0-9_]/g, "_"),
            },
          ].filter((autre) => autre.reponses && autre.referentiel)
        : [],
    };
    if (
      valeur.autres_champs.some(
        (autre) => autre.reponses === valeur.reponses || autre.referentiel === valeur.referentiel,
      )
    ) {
      statut("statut-general", "Le second champ doit avoir ses propres tables (réponses et référentiel).", "err");
      return;
    }
    try {
      await Socle.ecrireConfig("general", valeur);
      await charger();
      statut(
        "statut-general",
        valeur.autres_champs.length && plan.etapes.some((etape) => /@/.test(etape.id))
          ? "Réglages enregistrés : appliquez les actions proposées en haut de l'onglet pour créer les tables du second champ."
          : "Réglages enregistrés.",
        "ok",
      );
    } catch (erreur) {
      statut("statut-general", `Échec : ${erreur.message || erreur}`, "err");
    }
  });

  document.addEventListener("change", (evenement) => {
    const cible = evenement.target;
    if (cible.matches && cible.matches("select[data-famille]")) {
      choixRoles[cible.dataset.famille][cible.dataset.role] = cible.value;
      dessinerRoles();
    }
  });

  $("btn-roles").addEventListener("click", async () => {
    const actuel = (config && config.valeurs.roles) || {};
    const valeur = { reponses: { ...(actuel.reponses || {}) }, referentiel: { ...(actuel.referentiel || {}) } };
    // On part des associations affichées (y compris reconnues), puis on applique les choix faits à l'écran
    for (const [famille, roles] of [
      ["reponses", plan.rolesRep],
      ["referentiel", plan.rolesRef],
    ])
      for (const [role, association] of Object.entries(roles))
        if (association.col && association.col !== role) valeur[famille][role] = association.col;
    for (const famille of ["reponses", "referentiel"])
      for (const [role, colonneChoisie] of Object.entries(choixRoles[famille])) {
        if (colonneChoisie && colonneChoisie !== role) valeur[famille][role] = colonneChoisie;
        else delete valeur[famille][role];
      }
    try {
      await Socle.ecrireConfig("roles", valeur);
      choixRoles.reponses = {};
      choixRoles.referentiel = {};
      await charger();
      statut("statut-roles", "Associations enregistrées.", "ok");
    } catch (erreur) {
      statut("statut-roles", `Échec : ${erreur.message || erreur}`, "err");
    }
  });

  grist.ready({ requiredAccess: "full" });
  charger();
})();
