/* =====================================================================
   Administration v2 — onglet « Veille » : vigilances météorologiques (2.43)
   ---------------------------------------------------------------------
   - Lecture de la table Vigilances, écrite par le relais n8n (veille/relais-vigilance-n8n.json) à partir de la carte de
     vigilance de Météo-France : une ligne par département, phénomène et échéance (aujourd'hui, demain), jaune à rouge.
   - Pour chaque échéance : carte des départements au-dessus du seuil, synthèse par phénomène, établissements et élèves
     concernés (référentiel, colonne Effectif de la 2.42), détail par département ; « Préparer une campagne » ouvre une
     campagne (onglet Établissements) qui vise les établissements de ces départements.
   - Réglages (clé « veille » de Config) : seuil (jaune, orange, rouge), phénomènes suivis.
   - Relais n8n téléchargé préréglé pour le document (adresse de l'API, document, tables, départements du référentiel,
     seuil d'alerte), sans aucune clé : la clé Météo-France, la clé d'API Grist et le jeton Tchap se rangent dans des
     identifiants n8n « Header Auth » ; restent à régler, si besoin, le serveur et le salon Tchap.
   - Journal des derniers changements de vigilance.
   ===================================================================== */
(function () {
  "use strict";
  const lireGeo = () => window.Geo;
  const { esc, $ } = Outils;
  const formaterNombre = (nombre) => Math.round(Number(nombre) || 0).toLocaleString("fr-FR");
  const PASTILLE = ["", "🟢", "🟡", "🟠", "🔴"];
  const couleur = (niveau) =>
    Socle.COULEURS_VIGILANCE.find((couleurVigilance) => couleurVigilance.niveau === niveau) ||
    Socle.COULEURS_VIGILANCE[0];
  const heure = (secondes) =>
    secondes
      ? Outils.dates.dateHeure(secondes, {
          weekday: "short",
          day: "2-digit",
          month: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
        })
      : "—";

  let config,
    general,
    meta,
    vigilances,
    journal,
    donneesReferentiel,
    reglages,
    racine,
    echeance = Socle.ECHEANCES_VIGILANCE[0];

  /* ---------- Lecture ---------- */
  async function charger() {
    meta = await Socle.lireMeta();
    config = await Socle.lireConfig(meta);
    general = Socle.general(config);
    reglages = Socle.reglagesVeille(config);
    vigilances = meta[general.vigilances] ? await Socle.lireVigilances(general) : null;
    journal = [];
    if (meta[general.vigilances_journal])
      try {
        const donneesJournal = await Donnees.lire(general.vigilances_journal),
          valeur = (k, i) => (donneesJournal[k] || [])[i];
        journal = donneesJournal.id
          .map((id, i) => ({
            id,
            le: valeur("Le", i),
            dep: valeur("Departement", i),
            code: valeur("Departement_code", i),
            phen: valeur("Phenomene", i),
            ech: valeur("Echeance", i),
            avant: valeur("Avant", i),
            apres: valeur("Apres", i),
            niveau: Number(valeur("Niveau", i)) || 1,
          }))
          .sort(
            (changementA, changementB) =>
              (changementB.le || 0) - (changementA.le || 0) || changementB.id - changementA.id,
          )
          .slice(0, 25);
      } catch (_) {
        journal = [];
      }
    donneesReferentiel = await referentiel();
  }
  // Établissements du référentiel par département (code) : { parDep: { code: { n, e, valeurs: Set, aca } }, colDep, colEff, table }
  async function referentiel() {
    const table = general.referentiel;
    if (!meta[table]) return null;
    const assoc = (config && config.valeurs.roles && config.valeurs.roles.referentiel) || {};
    const roles = Socle.associerColonnes(
      "referentiel",
      meta[table],
      { reponses: general.reponses, referentiel: table },
      assoc,
      {},
    );
    const colonneDepartement = roles.Departement && roles.Departement.col,
      colonneUai = roles.UAI && roles.UAI.col,
      colonneAcademie = roles.Academie && roles.Academie.col;
    const colonneEffectif = meta[table].colonnes.Effectif ? "Effectif" : null;
    const donneesTable = await Donnees.lire(table),
      parDepartement = {};
    donneesTable.id.forEach((_, i) => {
      const brut = colonneDepartement ? donneesTable[colonneDepartement][i] : null,
        code = (brut && lireGeo().depKey(brut)) || (colonneUai && lireGeo().depFromUai(donneesTable[colonneUai][i]));
      if (!code) return;
      const bilanDepartement =
        parDepartement[code] || (parDepartement[code] = { n: 0, e: 0, valeurs: new Set(), aca: "" });
      bilanDepartement.n++;
      bilanDepartement.e += Number(colonneEffectif ? donneesTable[colonneEffectif][i] : 0) || 0;
      if (brut != null && brut !== "") bilanDepartement.valeurs.add(String(brut));
      if (!bilanDepartement.aca && colonneAcademie && donneesTable[colonneAcademie][i])
        bilanDepartement.aca = String(donneesTable[colonneAcademie][i]);
    });
    return { table, parDep: parDepartement, colDep: colonneDepartement, colEff: colonneEffectif };
  }

  /* ---------- Calculs ---------- */
  const retenue = (vigilance) =>
    vigilance.niveau >= reglages.seuil &&
    (!reglages.phenomenes.length || reglages.phenomenes.includes(vigilance.phenomene));
  // départements au-dessus du seuil pour l'échéance : [{ code, nom, niveau, phenomenes: [{ phenomene, niveau }] }]
  function departements(ech) {
    const parCode = new Map();
    for (const vigilance of (vigilances || []).filter(
      (candidate) => candidate.echeance === ech && retenue(candidate),
    )) {
      const departement = parCode.get(vigilance.code) || {
        code: vigilance.code,
        nom: vigilance.departement || lireGeo().DEP_NAMES[vigilance.code] || vigilance.code,
        niveau: 0,
        phenomenes: [],
        fin: vigilance.fin,
      };
      departement.niveau = Math.max(departement.niveau, vigilance.niveau);
      departement.phenomenes.push({
        phenomene: vigilance.phenomene,
        niveau: vigilance.niveau,
        littoral: vigilance.littoral,
      });
      departement.fin = Math.max(departement.fin || 0, vigilance.fin || 0) || null;
      parCode.set(vigilance.code, departement);
    }
    return [...parCode.values()].sort(
      (departementA, departementB) =>
        departementB.niveau - departementA.niveau || departementA.code.localeCompare(departementB.code),
    );
  }
  const chiffres = (codes) =>
    codes.reduce(
      (total, code) => {
        const bilanDepartement = donneesReferentiel && donneesReferentiel.parDep[code];
        return {
          n: total.n + (bilanDepartement ? bilanDepartement.n : 0),
          e: total.e + (bilanDepartement ? bilanDepartement.e : 0),
        };
      },
      { n: 0, e: 0 },
    );
  const derniereMaj = () =>
    (vigilances || []).reduce((maxi, vigilance) => Math.max(maxi, vigilance.maj || 0), 0) || null;

  /* ---------- Rendu ---------- */
  function dessiner() {
    if (!config) {
      racine.innerHTML = `<div class="bandeau alerte">La table Config est absente : lancez d'abord l'installation.</div>`;
      return;
    }
    if (!vigilances) {
      racine.innerHTML = `<div class="bandeau alerte">Tables ${esc(general.vigilances)} et ${esc(general.vigilances_journal)} absentes : onglet Installation, « Appliquer la sélection ».</div>${carteRelais()}`;
      lier();
      return;
    }
    const dateMiseAJour = derniereMaj(),
      age = dateMiseAJour ? (Date.now() / 1000 - dateMiseAJour) / 3600 : null;
    const etat =
      !vigilances.length && !journal.length
        ? `<div class="bandeau info">Le relais n8n n'a encore rien écrit. Téléchargez-le ci-dessous, réglez-le dans n8n et activez-le : la carte se remplira à son premier passage.</div>`
        : age != null && age > 3
          ? `<div class="bandeau alerte">Dernière carte de Météo-France reçue ${heure(dateMiseAJour)}, il y a plus de ${Math.floor(age)} heures : le relais n8n ne tourne peut-être plus (vérifiez ses exécutions).</div>`
          : `<div class="bandeau ok">Carte de vigilance de Météo-France du ${heure(dateMiseAJour)}${vigilances.length ? "" : " : aucune vigilance jaune, orange ou rouge"}.</div>`;
    racine.innerHTML = `${etat}
      <div class="sous-onglets" role="tablist">${Socle.ECHEANCES_VIGILANCE.map((nomEcheance) => {
        const nombreDepartements = departements(nomEcheance).length;
        return `<button type="button" role="tab" data-ech="${esc(nomEcheance)}" aria-selected="${nomEcheance === echeance}">${esc(nomEcheance)}${nombreDepartements ? ` · ${nombreDepartements} dép.` : ""}</button>`;
      }).join("")}</div>
      ${carteEcheance(echeance)}${carteReglages()}${carteJournal()}${carteRelais()}`;
    lier();
  }
  function carteEcheance(ech) {
    const deps = departements(ech),
      tot = chiffres(deps.map((departement) => departement.code)),
      seuil = couleur(reglages.seuil);
    const parPhen = new Map();
    for (const departement of deps)
      for (const phenomene of departement.phenomenes) {
        const k = `${phenomene.niveau}|${phenomene.phenomene}`;
        if (!parPhen.has(k)) parPhen.set(k, []);
        parPhen.get(k).push(departement);
      }
    const puce = (niveau) => {
      const couleurPuce = couleur(niveau);
      return `<span class="vg-puce" style="background:${couleurPuce.fond};color:${couleurPuce.texte}">${esc(couleurPuce.nom)}</span>`;
    };
    const lignesPhen = [...parPhen.entries()]
      .sort((groupeA, groupeB) => groupeB[0].localeCompare(groupeA[0]))
      .map(([k, departementsConcernes]) => {
        const [niveau, phen] = k.split("|"),
          totaux = chiffres(departementsConcernes.map((departement) => departement.code));
        return `<li>${puce(+niveau)} <strong>${esc(phen)}</strong> : ${departementsConcernes.map((departement) => `${esc(departement.nom)} (${esc(departement.code)})`).join(", ")}${totaux.n ? ` <span class="aide">— ${formaterNombre(totaux.n)} établissement(s)${donneesReferentiel && donneesReferentiel.colEff ? `, ${formaterNombre(totaux.e)} élèves` : ""}</span>` : ""}</li>`;
      })
      .join("");
    const lignesDepartements = deps
      .map((departement) => {
        const bilanDepartement = (donneesReferentiel && donneesReferentiel.parDep[departement.code]) || {
          n: 0,
          e: 0,
          aca: "",
        };
        return `<tr><td><strong>${esc(departement.nom)}</strong> <span class="aide">${esc(departement.code)}</span></td><td>${esc(bilanDepartement.aca || lireGeo().DEP_ACA[departement.code] || "")}</td>
        <td>${departement.phenomenes
          .sort((phenomeneA, phenomeneB) => phenomeneB.niveau - phenomeneA.niveau)
          .map(
            (phenomene) =>
              `${puce(phenomene.niveau)} ${esc(phenomene.phenomene)}${phenomene.littoral ? " (littoral)" : ""}`,
          )
          .join("<br>")}</td>
        <td class="va-n">${formaterNombre(bilanDepartement.n)}</td>${donneesReferentiel && donneesReferentiel.colEff ? `<td class="va-n">${formaterNombre(bilanDepartement.e)}</td>` : ""}</tr>`;
      })
      .join("");
    return `<section class="carte"><h2>Vigilances ${esc(ech.toLowerCase())} — ${esc(seuil.nom.toLowerCase())} et plus${reglages.phenomenes.length ? ` (${esc(reglages.phenomenes.join(", "))})` : ""}</h2>
      <div class="vg-grille">
        <div class="vg-carte">${carteSvg(deps)}</div>
        <div>
          <div class="vg-chiffres"><div><b>${formaterNombre(deps.length)}</b><span>département(s)</span></div><div><b>${formaterNombre(tot.n)}</b><span>établissement(s)</span></div>
            ${donneesReferentiel && donneesReferentiel.colEff ? `<div><b>${formaterNombre(tot.e)}</b><span>élèves</span></div>` : ""}</div>
          ${deps.length ? `<ul class="vg-phen">${lignesPhen}</ul>` : `<p class="vide">Aucun département ${esc(seuil.nom.toLowerCase())} ou plus${ech === "Demain" ? " demain" : " aujourd'hui"}.</p>`}
          ${donneesReferentiel && !donneesReferentiel.colEff ? `<p class="aide">Effectifs inconnus : onglet Référentiel, carte « Effectifs ».</p>` : ""}
          ${deps.length && donneesReferentiel ? `<div class="boutons"><button class="primaire" data-vg="campagne" data-ech="${esc(ech)}">Préparer une campagne pour ces ${formaterNombre(deps.length)} département(s) (${formaterNombre(tot.n)} établissements)…</button></div>` : ""}
        </div>
      </div>
      ${deps.length ? `<table class="va-table"><thead><tr><th>Département</th><th>Académie</th><th>Phénomènes</th><th class="va-n">Établissements</th>${donneesReferentiel && donneesReferentiel.colEff ? `<th class="va-n">Élèves</th>` : ""}</tr></thead><tbody>${lignesDepartements}</tbody></table>` : ""}
      <span class="statut" id="vg-statut" role="status"></span></section>`;
  }
  function carteSvg(deps) {
    const geo = lireGeo();
    if (!geo || !geo.fondSvg) return "";
    const largeur = geo.GEO.w,
      hauteur = geo.GEO.h,
      par = new Map(deps.map((departement) => [departement.code, departement]));
    const svg = geo
      .fondSvg(1, { fond: "#e6e8ef" })
      .replace(/<path d="([^"]+)" fill="#e6e8ef"([^>]*?) data-dep="([^"]+)">/g, (chemin, trace, reste, k) => {
        const departement = par.get(k);
        return departement
          ? `<path d="${trace}" fill="${couleur(departement.niveau).fond}"${reste} data-dep="${k}">`
          : chemin;
      });
    const cadres = (geo.GEO.frames || [])
      .map(
        (cadre) =>
          `<rect x="${cadre.x}" y="${cadre.y}" width="${cadre.w}" height="${cadre.h}" fill="none" stroke="#c9ccd8" stroke-width="1.5" rx="6"/><text x="${cadre.x + 6}" y="${cadre.y + 16}" font-size="13" fill="#666">${esc(cadre.t)}</text>`,
      )
      .join("");
    return `<svg viewBox="0 0 ${largeur} ${hauteur}" role="img" aria-label="Carte des vigilances par département">${cadres}${svg}</svg>`;
  }
  function carteReglages() {
    return `<section class="carte"><h2>Réglages de la veille</h2>
      <div class="grille">
        <label class="champ"><span>Seuil affiché (et proposé pour l'alerte Tchap)</span><select id="vg-seuil">${[2, 3, 4].map((niveau) => `<option value="${niveau}"${niveau === reglages.seuil ? " selected" : ""}>${esc(couleur(niveau).nom)} et plus</option>`).join("")}</select></label>
        <div class="champ"><span class="va-titre">Phénomènes suivis <small>(aucun coché : tous)</small></span>
          <div class="vg-phenomenes">${Object.values(Socle.PHENOMENES_VIGILANCE)
            .map(
              (phenomene) =>
                `<label class="va-case"><input type="checkbox" data-vg-phen="${esc(phenomene)}"${reglages.phenomenes.includes(phenomene) ? " checked" : ""}> ${esc(phenomene)}</label>`,
            )
            .join("")}</div></div>
      </div>
      <div class="boutons"><button class="secondaire" data-vg="reglages">Enregistrer</button><span class="statut" id="vg-statut-r" role="status"></span></div></section>`;
  }
  function carteJournal() {
    if (!journal.length) return "";
    return `<section class="carte"><h2>Derniers changements</h2><table class="va-table"><thead><tr><th>Reçu</th><th>Département</th><th>Phénomène</th><th>Échéance</th><th>Couleur</th></tr></thead><tbody>
      ${journal.map((j) => `<tr><td>${heure(j.le)}</td><td>${esc(j.dep)} <span class="aide">${esc(j.code)}</span></td><td>${esc(j.phen)}</td><td>${esc(j.ech)}</td><td>${esc(j.avant || "Vert")} → <strong>${esc(j.apres)}</strong> ${PASTILLE[j.niveau] || ""}</td></tr>`).join("")}</tbody></table></section>`;
  }
  function carteRelais() {
    return `<section class="carte"><h2>Relais n8n (Météo-France → Grist)</h2>
      <p class="aide">Le navigateur ne peut pas interroger Météo-France (clé d'API à garder secrète) : un workflow n8n lit la carte de vigilance toutes les 30 minutes, réécrit la table ${esc(general.vigilances)},
        note chaque changement dans ${esc(general.vigilances_journal)} et, si vous le réglez, publie une alerte dans un salon Tchap au passage du seuil, avec les établissements et les élèves concernés.</p>
      <ol class="vg-etapes"><li>Créer un compte sur <strong>portail-api.meteofrance.fr</strong>, s'abonner à l'API « DonneesPubliquesVigilance » et générer une clé en mode « API Key » (le jeton expire au bout d'une heure).</li>
        <li>Télécharger le relais préréglé pour ce document et l'importer dans n8n. Aucune clé n'est écrite dans le workflow : elles se rangent dans des identifiants (<i>credentials</i>) n8n de type « Header Auth », chiffrés par n8n.</li>
        <li>Nœud « Météo-France » : identifiant « Header Auth », nom <code>apikey</code>, valeur = la clé Météo-France. Nœuds « Grist : lecture » et « Grist : écriture » : identifiant « Header Auth », nom <code>Authorization</code>, valeur = <code>Bearer</code> suivi d'un espace et de la clé d'API Grist d'un propriétaire du document.</li>
        <li>Pour l'alerte : dans le nœud « Préparation », serveur et identifiant du salon Tchap ; nœud « Tchap » : identifiant « Header Auth », nom <code>Authorization</code>, valeur = <code>Bearer</code> suivi d'un espace et du jeton du compte qui publie (le même que pour la publication des signalements). Sans alerte : laisser serveur et salon vides (le nœud « Tchap » n'est alors jamais appelé ; on peut aussi le désactiver).</li>
        <li>« Essai manuel », puis activer le workflow.</li></ol>
      <p class="aide">La vigilance publique de Météo-France couvre la métropole ; l'outre-mer n'y figure pas.</p>
      <div class="boutons"><button class="primaire" data-vg="relais">Télécharger le relais n8n</button><span class="statut" id="vg-statut-x" role="status"></span></div></section>`;
  }

  /* ---------- Actions ---------- */
  const dire = (id, texte, erreur) => {
    const statut = $(id);
    if (statut) {
      statut.textContent = texte;
      statut.className = `statut${erreur ? " err" : " ok"}`;
    }
  };
  function telecharger(nom, texte) {
    const lien = document.createElement("a");
    lien.href = URL.createObjectURL(new Blob([texte], { type: "application/json" }));
    lien.download = nom;
    document.body.appendChild(lien);
    lien.click();
    setTimeout(() => {
      URL.revokeObjectURL(lien.href);
      lien.remove();
    }, 2000);
  }
  async function relais() {
    try {
      const reponse = await fetch(new URL("../veille/relais-vigilance-n8n.json", location.href).href, {
        cache: "no-store",
      });
      if (!reponse.ok) throw new Error(`relais introuvable (HTTP ${reponse.status})`);
      const workflow = await reponse.json(),
        noeud = workflow.nodes.find((noeudCandidat) => noeudCandidat.name === "Préparation");
      if (!noeud) throw new Error("relais inattendu (nœud « Préparation » absent)");
      let api = "",
        doc = "";
      try {
        const j = await grist.docApi.getAccessToken({ readOnly: true });
        const correspondance = String(j.baseUrl || "").match(/^(.*\/api)\/docs\/([^/?#]+)/);
        if (correspondance) {
          api = correspondance[1];
          doc = correspondance[2];
        }
      } catch (_) {}
      if (!doc) throw new Error("adresse du document indisponible (le widget doit avoir l'accès complet)");
      let codeJs = noeud.parameters.jsCode;
      const regler = (nom, valeur) => {
        const expression = new RegExp(`const ${nom} = '[^']*';`);
        if (!expression.test(codeJs)) throw new Error(`réglage ${nom} introuvable`);
        codeJs = codeJs.replace(
          expression,
          `const ${nom} = '${String(valeur).replace(/\\/g, "\\\\").replace(/'/g, "\\'")}';`,
        );
      };
      regler("API_GRIST", api);
      regler("DOC", doc);
      regler("TABLE", general.vigilances);
      regler("JOURNAL", general.vigilances_journal);
      regler("REFERENTIEL", donneesReferentiel ? donneesReferentiel.table : general.referentiel);
      regler("COL_DEP", (donneesReferentiel && donneesReferentiel.colDep) || "Departement");
      regler("COL_EFFECTIF", (donneesReferentiel && donneesReferentiel.colEff) || "");
      regler("DEPARTEMENTS", donneesReferentiel ? Object.keys(donneesReferentiel.parDep).sort().join(",") : "");
      regler("SEUIL_ALERTE", String(reglages.seuil));
      codeJs = codeJs.replace(
        /const DEP_NOMS = \{[^\n]*\};/,
        `const DEP_NOMS = ${JSON.stringify(lireGeo().DEP_NAMES)};`,
      );
      noeud.parameters.jsCode = codeJs;
      workflow.name = `Veille PRISME — vigilance météo — ${general.situation || doc}`;
      telecharger(`relais-vigilance-${doc.slice(0, 8)}.json`, JSON.stringify(workflow, null, 2));
      dire(
        "vg-statut-x",
        `Relais téléchargé, préréglé pour ce document (${donneesReferentiel ? Object.keys(donneesReferentiel.parDep).length : "tous les"} départements suivis).`,
      );
    } catch (erreur) {
      dire("vg-statut-x", `Échec : ${erreur.message || erreur}`, true);
    }
  }
  async function campagne(ech) {
    const deps = departements(ech),
      codes = new Set(deps.map((departement) => departement.code));
    if (!donneesReferentiel || !donneesReferentiel.colDep) {
      dire("vg-statut", "Colonne Département du référentiel introuvable.", true);
      return;
    }
    const valeurs = [
      ...new Set(
        deps.flatMap((departement) => [...((donneesReferentiel.parDep[departement.code] || {}).valeurs || [])]),
      ),
    ];
    const niveauMax = Math.max(...deps.map((departement) => departement.niveau)),
      phens = [
        ...new Set(
          deps.flatMap((departement) =>
            departement.phenomenes
              .filter((phenomene) => phenomene.niveau === niveauMax)
              .map((phenomene) => phenomene.phenomene),
          ),
        ),
      ];
    const fin = deps.reduce((maxi, departement) => Math.max(maxi, departement.fin || 0), 0);
    const jour = Outils.dates.date(ech === "Demain" ? Date.now() + 86400000 : Date.now());
    const selection = {
      referentiel: donneesReferentiel.table,
      crit: { [donneesReferentiel.colDep]: valeurs },
      libelles: { [donneesReferentiel.colDep]: "Département" },
      recherche: "",
      avecMail: false,
      n: chiffres([...codes]).n,
      nom: `Vigilance ${couleur(niveauMax).nom.toLowerCase()} ${phens.join(", ").toLowerCase()} — ${jour}`,
      mode: "quotidienne",
      fin: fin ? Outils.dates.jour(fin) : "",
    };
    if (!window.OngletCampagnes || !window.OngletCampagnes.preparerDepuis) {
      dire("vg-statut", "Module des campagnes indisponible.", true);
      return;
    }
    await window.OngletCampagnes.preparerDepuis(selection);
  }
  function lier() {
    racine.querySelectorAll("[data-ech]").forEach((bouton) => {
      if (bouton.getAttribute("role") === "tab")
        bouton.addEventListener("click", () => {
          echeance = bouton.dataset.ech;
          dessiner();
        });
    });
    racine.querySelectorAll("[data-vg]").forEach((bouton) =>
      bouton.addEventListener("click", async () => {
        const action = bouton.dataset.vg;
        if (action === "relais") return relais();
        if (action === "campagne") return campagne(bouton.dataset.ech);
        if (action === "reglages") {
          const nouveauxReglages = {
            ...((config && config.valeurs.veille) || {}),
            seuil: Number($("vg-seuil").value),
            phenomenes: [...racine.querySelectorAll("[data-vg-phen]:checked")].map(
              (caseACocher) => caseACocher.dataset.vgPhen,
            ),
          };
          try {
            await Socle.ecrireConfig("veille", nouveauxReglages);
            await recharger();
            dire(
              "vg-statut-r",
              "Réglages enregistrés. Le seuil de l'alerte Tchap se règle dans le relais (SEUIL_ALERTE).",
            );
          } catch (erreur) {
            dire("vg-statut-r", `Échec : ${erreur.message || erreur}`, true);
          }
        }
      }),
    );
  }
  async function recharger() {
    await charger();
    dessiner();
  }
  async function afficher() {
    racine = $("veille");
    racine.innerHTML = `<div class="bandeau info">Lecture des vigilances…</div>`;
    try {
      await recharger();
    } catch (erreur) {
      racine.innerHTML = `<div class="bandeau alerte">Lecture impossible : ${esc(erreur.message || erreur)}</div>`;
    }
  }
  window.OngletVeille = { afficher };
})();
