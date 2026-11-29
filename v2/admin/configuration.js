/* =====================================================================
   Administration v2 — onglet « Installation », carte « Sauvegarder ou reprendre une configuration »
   ---------------------------------------------------------------------
   Export : un fichier JSON qui réunit ce qui fait un document « paramétré », sans les signalements :
   - les clés de Config (réglages généraux, rôles, répartition, planning, actions, tableaux de bord,
     point de situation, publipostage…), sauf les copies techniques (schema) ;
   - les formulaires (brouillon et version publiée) ;
   - la structure des tables de réponses et de leurs sous-tables (colonnes, types, formules, réglages) ;
   - en option, l'équipe (noms, adresses, fonctions, téléphones).
   Import : analyse d'abord le fichier (ce qui sera créé, remplacé ou laissé), puis applique les éléments cochés :
   tables et colonnes manquantes (jamais de suppression ni de changement de type), clés de Config, formulaires, équipe.
   Ne sont pas repris : les signalements, le référentiel (import de l'annuaire), les clés d'accès des établissements,
   les règles d'accès (onglet Accès), les pages de Grist, le modèle Word du point de situation (pièce jointe).
   ===================================================================== */
(function () {
  "use strict";
  const { esc, $ } = Outils;
  const FORMAT = "socle-signalements-configuration";
  const CLES_EXCLUES = new Set(["schema", "modele_point_situation"]);
  const NOMS_CLES = {
    general: "Réglages généraux (situation, académies, noms des tables)",
    roles: "Rôles des colonnes",
    repartition: "Critères de répartition",
    planning: "Planning (fonctions, modèles de journée)",
    actions: "Suivi des actions (colonnes du kanban)",
    tableau_de_bord: "Tableaux de bord",
    point_situation: "Point de situation",
    resume_auto: "Description automatique",
    liens: "Publipostage (message, filtres)",
    annuaire_en: "Import de l'annuaire",
  };
  const CHAMPS_FORM = ["Nom", "Table", "Type", "Brouillon", "Publie", "Widget"];
  const CHAMPS_AGENT = ["Nom", "Email", "Telephone", "Actif"];
  let analyse = null; // { fichier, cles, formulaires, tables, equipe }

  const statut = (texte, type) => {
    const element = $("cfg-statut");
    element.textContent = texte || "";
    element.className = `statut ${type || ""}`;
  };
  const jolie = (valeur) => JSON.stringify(valeur);

  /* ---------- Export ---------- */
  // tables de réponses et sous-tables (tableaux) des formulaires, et table des réponses du socle
  function tablesDesFormulaires(formulaires, general, meta) {
    const out = new Set(window.Socle.espaces(general).flatMap((espace) => [espace.reponses, espace.referentiel]));
    formulaires.forEach((formulaire) => {
      if (formulaire.Table) out.add(formulaire.Table);
      for (const brut of [formulaire.Publie, formulaire.Brouillon]) {
        let configuration = null;
        try {
          configuration = brut ? JSON.parse(brut) : null;
        } catch (_) {
          configuration = null;
        }
        ((configuration && configuration.blocs) || []).forEach((bloc) => {
          const tableBloc = bloc && bloc.reglages && bloc.reglages.tableau && bloc.reglages.tableau.table;
          if (tableBloc) out.add(tableBloc);
        });
      }
    });
    return [...out].filter((nomTable) => meta[nomTable]);
  }
  async function lireFormulaires(general) {
    try {
      const donneesTable = await Donnees.lire(general.formulaires);
      return (donneesTable.id || []).map((id, i) =>
        Object.fromEntries([
          ["id", id],
          ...CHAMPS_FORM.map((identifiantColonne) => [
            identifiantColonne,
            donneesTable[identifiantColonne] ? (donneesTable[identifiantColonne][i] ?? null) : null,
          ]),
        ]),
      );
    } catch (_) {
      return [];
    }
  }
  async function lireEquipe(general) {
    try {
      const donneesTable = await Donnees.lire(general.agents);
      return (donneesTable.id || []).map((_, i) =>
        Object.fromEntries(
          CHAMPS_AGENT.filter((identifiantColonne) => donneesTable[identifiantColonne]).map((identifiantColonne) => [
            identifiantColonne,
            donneesTable[identifiantColonne][i] ?? null,
          ]),
        ),
      );
    } catch (_) {
      return null;
    }
  }
  async function exporter() {
    statut("Préparation du fichier…");
    try {
      const meta = await Socle.lireMeta(),
        config = await Socle.lireConfig(meta);
      if (!config) {
        statut("La table Config n'existe pas : rien à exporter.", "err");
        return;
      }
      const general = Socle.general(config);
      const cles = Object.fromEntries(Object.entries(config.valeurs).filter(([k]) => !CLES_EXCLUES.has(k)));
      const formulaires = (await lireFormulaires(general)).map((formulaire) => {
        const { id, ...sansId } = formulaire;
        return sansId;
      });
      const tables = await Socle.instantaneSchema(tablesDesFormulaires(formulaires, general, meta));
      const fichier = {
        format: FORMAT,
        version: 1,
        socle: Socle.VERSION,
        exporte_le: new Date().toISOString(),
        situation: general.situation || "",
        config: cles,
        formulaires,
        structure: { tables },
      };
      if ($("cfg-equipe").checked) {
        const equipe = await lireEquipe(general);
        if (equipe) fichier.equipe = equipe;
      }
      const texte = JSON.stringify(fichier, null, 2);
      const nom = `configuration-${
        (general.situation || "socle")
          .normalize("NFD")
          .replace(/[̀-ͯ]/g, "")
          .replace(/[^A-Za-z0-9]+/g, "-")
          .replace(/^-|-$/g, "")
          .slice(0, 40) || "socle"
      }-${Outils.dates.aujourdhui()}.json`;
      const lien = document.createElement("a");
      lien.href = URL.createObjectURL(new Blob([texte], { type: "application/json" }));
      lien.download = nom;
      document.body.appendChild(lien);
      lien.click();
      setTimeout(() => {
        URL.revokeObjectURL(lien.href);
        lien.remove();
      }, 1500);
      $("cfg-sortie").value = texte;
      statut(
        `Fichier « ${nom} » : ${Object.keys(cles).length} réglage(s), ${formulaires.length} formulaire(s), ${Object.keys(tables).length} table(s)${fichier.equipe ? `, ${fichier.equipe.length} agent(s)` : ""}. Si le téléchargement ne démarre pas : « Afficher pour copier ».`,
        "ok",
      );
    } catch (erreur) {
      statut(`Export impossible : ${erreur.message || erreur}`, "err");
    }
  }

  /* ---------- Import : analyse ---------- */
  async function analyser(texte) {
    let fichier;
    try {
      fichier = JSON.parse(texte);
    } catch (erreur) {
      statut(`Fichier illisible : ce n'est pas un JSON valide (${erreur.message}).`, "err");
      return;
    }
    if (!fichier || fichier.format !== FORMAT) {
      statut("Ce fichier n'est pas une configuration exportée par l'administration du socle.", "err");
      return;
    }
    const meta = await Socle.lireMeta(),
      config = await Socle.lireConfig(meta);
    if (!config) {
      statut(
        "Appliquez d'abord l'installation (table Config) : la configuration s'importe dans un document installé.",
        "err",
      );
      return;
    }
    const general = Socle.general(config);
    const cles = Object.entries(fichier.config || {})
      .filter(([k]) => !CLES_EXCLUES.has(k))
      .map(([k, valeur]) => {
        const actuelle = config.valeurs[k];
        return {
          cle: k,
          valeur: valeur,
          etat: actuelle === undefined ? "nouveau" : jolie(actuelle) === jolie(valeur) ? "identique" : "remplace",
        };
      });
    const existants = await lireFormulaires(general);
    const formulaires = (fichier.formulaires || [])
      .filter((formulaire) => formulaire && formulaire.Nom)
      .map((formulaire) => {
        const existant = existants.find((autre) => Socle.normaliser(autre.Nom) === Socle.normaliser(formulaire.Nom));
        return {
          valeur: formulaire,
          id: existant ? existant.id : null,
          etat: !existant
            ? "nouveau"
            : CHAMPS_FORM.every(
                  (identifiantColonne) =>
                    (existant[identifiantColonne] ?? null) === (formulaire[identifiantColonne] ?? null),
                )
              ? "identique"
              : "remplace",
        };
      });
    const tables = Object.entries((fichier.structure && fichier.structure.tables) || {}).map(([nomTable, colonnes]) => {
      const metaTable = meta[nomTable];
      if (!metaTable) return { table: nomTable, creer: true, cols: colonnes, manquantes: colonnes, conflits: [] };
      const manquantes = colonnes.filter((colonne) => !metaTable.colonnes[colonne.colId]);
      const conflits = colonnes
        .filter(
          (colonne) => metaTable.colonnes[colonne.colId] && metaTable.colonnes[colonne.colId].type !== colonne.type,
        )
        .map(
          (colonne) =>
            `${colonne.colId} (${metaTable.colonnes[colonne.colId].type} ici, ${colonne.type} dans le fichier)`,
        );
      return { table: nomTable, creer: false, cols: colonnes, manquantes, conflits };
    });
    let equipe = null;
    if (Array.isArray(fichier.equipe)) {
      const actuels = (await lireEquipe(general)) || [],
        adresses = new Set(actuels.map((agent) => Socle.normaliser(agent.Email || "")).filter(Boolean)),
        noms = new Set(actuels.map((agent) => Socle.normaliser(agent.Nom || "")));
      equipe = fichier.equipe
        .filter((agent) => agent && agent.Nom)
        .map((agent) => ({
          valeur: agent,
          nouveau: !(agent.Email ? adresses.has(Socle.normaliser(agent.Email)) : noms.has(Socle.normaliser(agent.Nom))),
        }));
    }
    analyse = { fichier: fichier, general, cles, formulaires, tables, equipe, agentsAbsents: !meta[general.agents] };
    dessinerAnalyse();
  }
  const pastille = (etat) =>
    etat === "nouveau"
      ? `<span class="pastille ok">nouveau</span>`
      : etat === "remplace"
        ? `<span class="pastille reco">remplace l'actuel</span>`
        : `<span class="pastille">identique</span>`;
  function dessinerAnalyse() {
    const bilan = analyse,
      fichier = bilan.fichier,
      zone = $("cfg-analyse");
    const ligne = (id, coche, titre, detail) =>
      `<label class="etape"><input type="checkbox" data-cfg="${esc(id)}"${coche ? " checked" : ""}><span><strong>${titre}</strong>${detail ? `<br><span class="detail">${detail}</span>` : ""}</span></label>`;
    const tablesUtiles = bilan.tables.filter((table) => table.manquantes.length || table.conflits.length);
    zone.innerHTML = `<p class="aide">Fichier exporté le ${esc(Outils.dates.dateHeure(fichier.exporte_le))} (socle ${esc(fichier.socle || "?")})${fichier.situation ? `, situation « ${esc(fichier.situation)} »` : ""}. Cochez ce qu'il faut reprendre ; rien n'est supprimé.</p>
      ${
        tablesUtiles.length || bilan.tables.length
          ? `<div class="groupe">Structure</div>${bilan.tables
              .map((table) =>
                table.creer
                  ? ligne(
                      `t:${table.table}`,
                      true,
                      `Créer la table ${esc(table.table)}`,
                      `${table.cols.length} colonne(s) : ${table.cols.map((colonne) => esc(colonne.colId)).join(", ")}`,
                    )
                  : table.manquantes.length
                    ? ligne(
                        `t:${table.table}`,
                        true,
                        `Compléter la table ${esc(table.table)}`,
                        `Colonnes ajoutées : ${table.manquantes.map((colonne) => esc(colonne.colId)).join(", ")}${table.conflits.length ? `<br>Types différents, laissés tels quels : ${table.conflits.map(esc).join(", ")}` : ""}`,
                      )
                    : `<div class="etape"><span class="pastille">identique</span><span>Table ${esc(table.table)} : toutes les colonnes existent${table.conflits.length ? ` (types différents, laissés tels quels : ${table.conflits.map(esc).join(", ")})` : ""}.</span></div>`,
              )
              .join("")}`
          : ""
      }
      ${
        bilan.cles.length
          ? `<div class="groupe">Réglages (table Config)</div>${bilan.cles
              .map((reglage) =>
                ligne(
                  `c:${reglage.cle}`,
                  reglage.etat !== "identique",
                  `${esc(NOMS_CLES[reglage.cle] || reglage.cle)} ${pastille(reglage.etat)}`,
                  reglage.cle === "general" && reglage.etat === "remplace"
                    ? "Attention : remplace aussi la liste des académies et les noms des tables de ce document."
                    : "",
                ),
              )
              .join("")}`
          : ""
      }
      ${
        bilan.formulaires.length
          ? `<div class="groupe">Formulaires</div>${bilan.formulaires
              .map((formulaire, i) =>
                ligne(
                  `f:${i}`,
                  formulaire.etat !== "identique",
                  `« ${esc(formulaire.valeur.Nom)} » (table ${esc(formulaire.valeur.Table)}) ${pastille(formulaire.etat)}`,
                  formulaire.valeur.Publie ? "Brouillon et version publiée." : "Brouillon seulement (jamais publié).",
                ),
              )
              .join("")}`
          : ""
      }
      ${
        bilan.equipe
          ? `<div class="groupe">Équipe</div>${
              bilan.agentsAbsents
                ? `<p class="avert">La table de l'équipe n'existe pas encore : appliquez d'abord l'installation.</p>`
                : ligne(
                    "e",
                    bilan.equipe.some((agent) => agent.nouveau),
                    `Ajouter ${bilan.equipe.filter((agent) => agent.nouveau).length} agent(s) absent(s) de l'équipe`,
                    `${bilan.equipe.length} dans le fichier ; ceux déjà présents (même adresse) ne sont pas modifiés.`,
                  )
            }`
          : ""
      }
      <div class="boutons"><button class="primaire" id="cfg-appliquer">Importer la sélection</button><button class="secondaire" id="cfg-annuler">Annuler</button></div>`;
    zone.hidden = false;
    $("cfg-appliquer").addEventListener("click", appliquer);
    $("cfg-annuler").addEventListener("click", () => {
      analyse = null;
      zone.hidden = true;
      zone.innerHTML = "";
      statut("");
    });
  }

  /* ---------- Import : application ---------- */
  const coche = (id) => {
    const caseACocher = document.querySelector(`#cfg-analyse [data-cfg="${CSS.escape(id)}"]`);
    return !!(caseACocher && caseACocher.checked);
  };
  const estRef = (colonne) => /^Ref(List)?:/.test(colonne.type || "");
  const informationsColonne = (colonne) => {
    const options = {
      type: colonne.type || "Any",
      isFormula: !!colonne.isFormula,
      formula: colonne.formula || "",
      label: colonne.label || colonne.colId,
      untieColIdFromLabel: true,
    };
    if (colonne.widgetOptions) options.widgetOptions = colonne.widgetOptions;
    if (colonne.description) options.description = colonne.description;
    return options;
  };
  async function appliquer() {
    const bilan = analyse,
      journal = [],
      erreurs = [];
    $("cfg-appliquer").disabled = true;
    statut("Import en cours…");
    const essayer = async (libelle, fonction) => {
      try {
        await fonction();
        journal.push(libelle);
      } catch (erreur) {
        erreurs.push(`${libelle} : ${erreur.message || erreur}`);
      }
    };
    // 1. structure : tables d'abord (colonnes simples), puis références et formules (les tables visées doivent exister)
    const tables = bilan.tables.filter((table) => table.manquantes.length && coche(`t:${table.table}`));
    for (const table of tables.filter((autreTable) => autreTable.creer)) {
      const simples = table.cols.filter((colonne) => !estRef(colonne) && !colonne.isFormula);
      await essayer(`table ${table.table} créée`, () =>
        Donnees.ecrire([
          [
            "AddTable",
            table.table,
            (simples.length ? simples : [{ colId: "A", type: "Text" }]).map((colonne) => ({
              id: colonne.colId,
              ...informationsColonne(colonne),
            })),
          ],
        ]),
      );
    }
    for (const table of tables) {
      const reste = table.creer
        ? table.cols.filter((colonne) => estRef(colonne) || colonne.isFormula)
        : table.manquantes;
      // colonnes simples d'abord, formules ensuite (elles peuvent lire les premières)
      const ordre = [...reste.filter((colonne) => !colonne.isFormula), ...reste.filter((colonne) => colonne.isFormula)];
      for (const colonne of ordre)
        await essayer(`${table.table}.${colonne.colId}`, () =>
          Donnees.ecrire([["AddColumn", table.table, colonne.colId, informationsColonne(colonne)]]),
        );
    }
    // colonne affichée des références (ex. le nom de l'établissement plutôt que son numéro de ligne)
    try {
      const colonnesReference = tables.flatMap((table) =>
        table.cols
          .filter(
            (colonne) => estRef(colonne) && colonne.visibleCol && (table.creer || table.manquantes.includes(colonne)),
          )
          .map((colonne) => ({ t: table.table, c: colonne })),
      );
      if (colonnesReference.length) {
        const [tablesGrist, colonnesGrist] = await Promise.all([
          Donnees.lire("_grist_Tables"),
          Donnees.lire("_grist_Tables_column"),
        ]);
        const identifiantColonneGrist = (identifiantTable, identifiantColonne) => {
          const refTable = tablesGrist.id[tablesGrist.tableId.indexOf(identifiantTable)];
          const i = colonnesGrist.id.findIndex(
            (_, k) => colonnesGrist.parentId[k] === refTable && colonnesGrist.colId[k] === identifiantColonne,
          );
          return i >= 0 ? colonnesGrist.id[i] : null;
        };
        for (const { t: table, c: colonne } of colonnesReference) {
          const cible = colonne.type.replace(/^Ref(List)?:/, ""),
            ref = identifiantColonneGrist(table, colonne.colId),
            colonneAffichee = identifiantColonneGrist(cible, colonne.visibleCol);
          if (ref && colonneAffichee)
            await essayer(`affichage de ${table}.${colonne.colId}`, () =>
              Donnees.ecrire([
                ["SetDisplayFormula", table, null, ref, `$${colonne.colId}.${colonne.visibleCol}`],
                ["ModifyColumn", table, colonne.colId, { visibleCol: colonneAffichee }],
              ]),
            );
        }
      }
    } catch (_) {
      /* affichage des références : facultatif */
    }
    // 2. réglages (Config)
    for (const reglage of bilan.cles)
      if (coche(`c:${reglage.cle}`))
        await essayer(`réglage « ${NOMS_CLES[reglage.cle] || reglage.cle} »`, () =>
          Socle.ecrireConfig(reglage.cle, reglage.valeur),
        );
    // 3. formulaires
    const tableFormulaires = bilan.general.formulaires;
    for (const [i, formulaire] of bilan.formulaires.entries()) {
      if (!coche(`f:${i}`)) continue;
      const champs = Object.fromEntries(
        CHAMPS_FORM.filter((k) => formulaire.valeur[k] !== undefined).map((k) => [k, formulaire.valeur[k]]),
      );
      champs.Modifie_le = Date.now() / 1000;
      if (champs.Publie) champs.Publie_le = Date.now() / 1000;
      await essayer(`formulaire « ${formulaire.valeur.Nom} »`, () =>
        Donnees.ecrire([
          formulaire.id
            ? ["UpdateRecord", tableFormulaires, formulaire.id, champs]
            : ["AddRecord", tableFormulaires, null, champs],
        ]),
      );
    }
    // 4. équipe
    if (bilan.equipe && !bilan.agentsAbsents && coche("e")) {
      const nouveaux = bilan.equipe.filter((agent) => agent.nouveau).map((agent) => agent.valeur);
      if (nouveaux.length)
        await essayer(`${nouveaux.length} agent(s)`, () =>
          Donnees.ecrire(
            nouveaux.map((agent) => [
              "AddRecord",
              bilan.general.agents,
              null,
              { ...agent, Actif: agent.Actif !== false },
            ]),
          ),
        );
    }
    analyse = null;
    $("cfg-analyse").hidden = true;
    $("cfg-analyse").innerHTML = "";
    $("cfg-suite").hidden = false;
    $("cfg-suite").innerHTML =
      `<div class="groupe">Résultat</div><ul class="journal">${journal.map((texte) => `<li>${esc(texte)}</li>`).join("")}${erreurs.map((texte) => `<li class="err">${esc(texte)}</li>`).join("")}</ul>
      <div class="groupe">Ensuite</div><ol class="cfg-ensuite">
        <li>Ici, « Relire le document » : l'installation propose ce qui manque encore au socle.</li>
        <li>Référentiel : importer l'annuaire (ou le référentiel ESR).</li>
        <li>Formulaires : vérifier, publier si besoin, et créer les pages de saisie de l'équipe.</li>
        <li>Établissements : clés, liens et page des établissements ; Accès : appliquer les règles.</li>
        <li>Tableau de bord et point de situation : créer leurs pages ; redéposer le modèle Word du point de situation.</li>
      </ol>`;
    statut(
      erreurs.length ? `Import terminé avec ${erreurs.length} erreur(s) (détail ci-dessous).` : "Import terminé.",
      erreurs.length ? "err" : "ok",
    );
    const relire = $("btn-relire");
    if (relire) relire.click();
  }

  /* ---------- Carte ---------- */
  function monter() {
    const zone = $("carte-configuration");
    if (!zone) return;
    zone.innerHTML = `<h2>Sauvegarder ou reprendre une configuration</h2>
      <p class="aide">Un fichier réunit le paramétrage du document, sans les signalements : réglages (Config), formulaires, structure des tables de réponses et, en option, l'équipe.
        Il sert de sauvegarde avant une modification importante, et à monter une nouvelle cellule : installer le socle dans un document vierge, puis importer le fichier.</p>
      <div class="boutons">
        <button class="primaire" id="cfg-exporter">Exporter la configuration</button>
        <label class="etape" style="border:0;padding:0"><input type="checkbox" id="cfg-equipe"><span>avec l'équipe (noms, adresses, fonctions)</span></label>
        <button class="secondaire" id="cfg-voir">Afficher pour copier</button>
        <span style="flex:1"></span>
        <button class="secondaire" id="cfg-importer">Importer un fichier…</button>
        <input type="file" id="cfg-fichier" accept=".json,application/json" hidden>
        <button class="secondaire" id="cfg-coller-btn" title="Si le choix de fichier est bloqué : coller le contenu du fichier">Coller…</button>
      </div>
      <span class="statut" id="cfg-statut" role="status"></span>
      <textarea id="cfg-sortie" rows="6" readonly hidden style="width:100%;margin-top:8px;font-family:monospace;font-size:12px"></textarea>
      <div id="cfg-coller" hidden style="margin-top:8px"><textarea id="cfg-coller-texte" rows="6" style="width:100%;font-family:monospace;font-size:12px" placeholder="Collez ici le contenu du fichier de configuration"></textarea>
        <div class="boutons"><button class="primaire" id="cfg-coller-ok">Analyser</button></div></div>
      <div id="cfg-analyse" hidden></div>
      <div id="cfg-suite" hidden></div>`;
    $("cfg-exporter").addEventListener("click", exporter);
    $("cfg-voir").addEventListener("click", async () => {
      if (!$("cfg-sortie").value) await exporter();
      const sortie = $("cfg-sortie");
      sortie.hidden = false;
      sortie.select();
    });
    $("cfg-importer").addEventListener("click", () => {
      $("cfg-fichier").value = "";
      $("cfg-fichier").click();
    });
    $("cfg-fichier").addEventListener("change", async (evenement) => {
      const fichier = evenement.target.files && evenement.target.files[0];
      if (!fichier) return;
      $("cfg-suite").hidden = true;
      await analyser(await fichier.text());
    });
    $("cfg-coller-btn").addEventListener("click", () => {
      $("cfg-coller").hidden = !$("cfg-coller").hidden;
    });
    $("cfg-coller-ok").addEventListener("click", async () => {
      $("cfg-suite").hidden = true;
      await analyser($("cfg-coller-texte").value);
    });
  }
  monter();
  window.CarteConfiguration = { exporter, analyser };
})();
