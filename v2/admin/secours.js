/* =====================================================================
   Administration v2 — onglet « Installation », carte « Mode secours »
   ---------------------------------------------------------------------
   - Télécharger le kit de secours (secours/kit-secours.html, publié à côté de l'administration) : fichier à
     enregistrer sur les postes ou dans le dossier partagé ; sa version est comparée à celle du socle.
   - Télécharger le relais n8n (secours/relais-n8n.json) préréglé pour ce document : adresse de l'API et
     identifiant du document, chemin du webhook propre au document. Aucune clé n'est écrite dans le workflow :
     la clé du kit, tirée au hasard (affichée une fois, jamais enregistrée dans le document, que des liens
     d'établissement peuvent lire), et la clé d'API Grist se saisissent dans des identifiants n8n « Header Auth ».
   - Créer la page « Réintégration du mode secours » (widget reintegration/, accès complet).
   ===================================================================== */
(function () {
  "use strict";
  const { esc, $ } = Outils;
  const statut = (texte, type) => {
    const zone = $("sec-statut");
    if (zone) {
      zone.textContent = texte || "";
      zone.className = `statut ${type || ""}`;
    }
  };
  const adresse = (chemin) => {
    try {
      return new URL(chemin, location.href).href;
    } catch (_) {
      return chemin;
    }
  };
  const URL_REINT = /\/reintegration\/?(index\.html)?(\?.*)?$/i;
  let pagesReint = [];

  function telecharger(nom, contenu, type) {
    const lien = document.createElement("a");
    lien.href = URL.createObjectURL(contenu instanceof Blob ? contenu : new Blob([contenu], { type }));
    lien.download = nom;
    document.body.appendChild(lien);
    lien.click();
    setTimeout(() => {
      URL.revokeObjectURL(lien.href);
      lien.remove();
    }, 2000);
  }
  async function lire(chemin) {
    const reponse = await fetch(adresse(chemin), { cache: "no-store" });
    if (!reponse.ok)
      throw new Error(
        `${chemin} introuvable (HTTP ${reponse.status}) : le kit n'est peut-être pas encore publié à cette adresse`,
      );
    return reponse.text();
  }
  // « Kit de secours 2.32.0 (27/10/2026), construit le 27/10/2026 15:40:00 par … »
  const infosKit = (html) => {
    const correspondance = html.match(/<!-- Kit de secours (.+?), construit le (.+?) par /);
    return correspondance ? { version: correspondance[1], construit: correspondance[2] } : null;
  };
  const numero = (version) => String(version || "").split(" ")[0];

  async function telechargerKit() {
    statut("Téléchargement du kit…");
    try {
      const html = await lire("../secours/kit-secours.html"),
        k = infosKit(html);
      if (!k) throw new Error("le fichier reçu n'est pas le kit de secours");
      const nom = `Kit de secours ${numero(k.version)}.html`;
      telecharger(nom, html, "text/html;charset=utf-8");
      const ecart = numero(k.version) !== numero(Socle.VERSION);
      statut(
        `« ${nom} » téléchargé (${(html.length / 1048576).toFixed(1)} Mo, construit le ${k.construit}).${ecart ? ` Attention : le kit est en version ${numero(k.version)}, l'administration en ${numero(Socle.VERSION)} — il sera à jour à la prochaine publication.` : ""}`,
        ecart ? "err" : "ok",
      );
    } catch (erreur) {
      statut(`Téléchargement impossible : ${erreur.message || erreur}`, "err");
    }
  }

  function cleAleatoire() {
    const octets = new Uint8Array(24);
    crypto.getRandomValues(octets);
    return Array.from(octets, (octet) => "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"[octet % 56]).join(
      "",
    );
  }
  const uuid = () =>
    crypto.randomUUID
      ? crypto.randomUUID()
      : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (caractere) => {
          const hasard = (Math.random() * 16) | 0;
          return (caractere === "x" ? hasard : (hasard & 3) | 8).toString(16);
        });
  async function telechargerRelais() {
    statut("Préparation du relais…");
    try {
      const workflow = JSON.parse(await lire("../secours/relais-n8n.json"));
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
      if (!doc) throw new Error("adresse du document indisponible (accès complet nécessaire)");
      const config = await Socle.lireConfig(),
        general = Socle.general(config),
        cle = cleAleatoire();
      const chemin = `secours-${doc.slice(0, 8).toLowerCase()}`;
      const noeud = workflow.nodes.find((unNoeud) => unNoeud.name === "Étape 1 : demande"),
        webhook = workflow.nodes.find((unNoeud) => unNoeud.type === "n8n-nodes-base.webhook");
      if (!noeud || !webhook) throw new Error("workflow inattendu");
      let code = noeud.parameters.jsCode;
      const regler = (nom, valeur) => {
        const motif = new RegExp(`const ${nom} = '[^']*';`);
        if (!motif.test(code)) throw new Error(`réglage ${nom} introuvable`);
        code = code.replace(motif, `const ${nom} = '${valeur.replace(/'/g, "\\'")}';`);
      };
      regler("API_GRIST", api);
      regler("DOC", doc);
      noeud.parameters.jsCode = code;
      webhook.parameters.path = chemin;
      webhook.webhookId = uuid();
      workflow.name = `Relais du mode secours — ${general.situation || doc}`;
      telecharger(`relais-secours-${doc.slice(0, 8)}.json`, JSON.stringify(workflow, null, 2), "application/json");
      $("sec-relais").hidden = false;
      $("sec-relais").innerHTML =
        `<p><b>À noter maintenant</b> (la clé n'est enregistrée nulle part, ni dans le document ni dans le fichier téléchargé) :</p>
        <ul><li>Adresse du relais, à saisir dans les réglages du kit : <code>https://&lt;votre n8n&gt;/webhook/${esc(chemin)}</code></li>
        <li>Clé du relais : <code id="sec-cle">${esc(cle)}</code> <button class="secondaire" id="sec-copier">Copier</button></li></ul>
        <p class="aide">Dans n8n, aucune clé n'est écrite dans le workflow : elles se rangent dans des identifiants (<i>credentials</i>) de type « Header Auth », chiffrés par n8n.</p>
        <ol class="aide"><li>Importer le fichier.</li>
        <li>Nœud « Demande du kit » : créer un identifiant « Header Auth », nom <code>X-Cle-Kit</code>, valeur = la clé ci-dessus.</li>
        <li>Nœuds « Grist : document », « Grist : colonnes » et « Grist : lignes » : créer (une fois) un identifiant « Header Auth », nom <code>Authorization</code>, valeur = <code>Bearer</code> suivi d'un espace et de la clé d'API Grist d'un compte qui a accès à ce document ; le choisir dans les trois nœuds.</li>
        <li>Activer le workflow.</li></ol>
        <p class="aide">Les exécutions réussies ne sont pas enregistrées (réglage du workflow). Un nouveau téléchargement tire une nouvelle clé : la reporter dans l'identifiant du webhook et dans le kit.</p>`;
      $("sec-copier").addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(cle);
          statut("Clé copiée.", "ok");
        } catch (_) {
          const plage = document.createRange();
          plage.selectNodeContents($("sec-cle"));
          getSelection().removeAllRanges();
          getSelection().addRange(plage);
          statut("Clé sélectionnée : Ctrl+C pour la copier.");
        }
      });
      statut("Relais téléchargé, préréglé pour ce document.", "ok");
    } catch (erreur) {
      statut(`Préparation du relais impossible : ${erreur.message || erreur}`, "err");
    }
  }

  async function lirePagesReint() {
    try {
      const [sections, vues] = await Promise.all([Donnees.lire("_grist_Views_section"), Donnees.lire("_grist_Views")]);
      pagesReint = sections.id
        .map((id, i) => {
          if (sections.parentKey[i] !== "custom") return null;
          let vuePersonnalisee = {};
          try {
            const options = JSON.parse(sections.options[i] || "{}") || {};
            vuePersonnalisee =
              typeof options.customView === "string"
                ? JSON.parse(options.customView || "{}")
                : options.customView || {};
          } catch (_) {
            vuePersonnalisee = {};
          }
          if (!URL_REINT.test(vuePersonnalisee.url || "")) return null;
          const indexVue = vues.id.indexOf(sections.parentId[i]);
          return { section: id, nom: indexVue >= 0 ? String(vues.name[indexVue] || "") : "" };
        })
        .filter(Boolean);
    } catch (_) {
      pagesReint = [];
    }
  }
  async function creerPageReint() {
    const general = Socle.general(await Socle.lireConfig());
    const tables = await Donnees.lire("_grist_Tables"),
      identifiantTable = tables.id[tables.tableId.indexOf(general.reponses)];
    if (identifiantTable == null) throw new Error(`table ${general.reponses} introuvable`);
    const resultat = await Donnees.ecrire([["CreateViewSection", identifiantTable, 0, "custom", null, null]]);
    const valeursRetour = (resultat && resultat.retValues && resultat.retValues[0]) || {};
    if (!valeursRetour.sectionRef) throw new Error("Grist n'a pas indiqué la vue créée");
    const sections = await Donnees.lire("_grist_Views_section"),
      i = sections.id.indexOf(valeursRetour.sectionRef);
    let options = {};
    try {
      options = JSON.parse((i >= 0 && sections.options[i]) || "{}") || {};
    } catch (_) {
      options = {};
    }
    let url = adresse("../reintegration/");
    if (!/^https?:/.test(url)) url = "https://majouble.github.io/test-formulaire/v2/reintegration/";
    options.customView = JSON.stringify({ mode: "url", url, access: "full", widgetOptions: {} });
    const nom = "Réintégration du mode secours";
    await Donnees.ecrire([
      [
        "UpdateRecord",
        "_grist_Views_section",
        valeursRetour.sectionRef,
        { options: JSON.stringify(options), title: "" },
      ],
      ...(valeursRetour.viewRef ? [["UpdateRecord", "_grist_Views", valeursRetour.viewRef, { name: nom }]] : []),
    ]);
    await lirePagesReint();
    return nom;
  }
  function dessinerPage() {
    const zone = $("sec-page");
    if (!zone) return;
    zone.innerHTML = pagesReint.length
      ? `<span class="pastille ok">Page : ${pagesReint.map((page) => `« ${esc(page.nom)} »`).join(", ")}</span>`
      : `<button class="secondaire" id="sec-creer-page" title="Page Grist avec le widget de réintégration (accès complet)">Créer la page de réintégration</button>`;
    if ($("sec-creer-page"))
      $("sec-creer-page").addEventListener("click", async () => {
        try {
          const nom = await creerPageReint();
          dessinerPage();
          statut(`Page « ${nom} » créée. À ranger parmi les pages réservées aux propriétaires (onglet Accès).`, "ok");
        } catch (erreur) {
          statut(`Création de la page refusée par Grist : ${erreur.message || erreur}`, "err");
        }
      });
  }

  function monter() {
    const carte = $("carte-secours");
    if (!carte) return;
    carte.innerHTML = `<h2>Mode secours</h2>
      <p class="aide">En cas de panne réseau, le kit de secours fait tourner le formulaire, le tableau de bord et le tableau des signalements sans Grist, sur une copie du document,
        à plusieurs postes reliés par un dossier partagé. Les saisies sont ensuite réintégrées dans Grist. Pendant que Grist est accessible, un poste en mode veille tient les copies à jour grâce au relais n8n.</p>
      <ol class="aide">
        <li>Télécharger le kit et l'enregistrer dans le dossier partagé de la cellule (et, si possible, sur chaque poste). Le retélécharger après chaque mise à jour du socle.</li>
        <li>Facultatif : télécharger le relais n8n, l'importer dans n8n, puis régler le relais dans le kit du poste de veille (Réglages › Relais n8n).</li>
        <li>Après une panne : exporter les saisies depuis un kit, puis les réintégrer depuis la page de réintégration.</li>
      </ol>
      <div class="boutons">
        <button class="primaire" id="sec-kit">Télécharger le kit de secours</button>
        <button class="secondaire" id="sec-n8n">Télécharger le relais n8n</button>
        <span id="sec-page"></span>
      </div>
      <span class="statut" id="sec-statut" role="status"></span>
      <div id="sec-relais" hidden style="margin-top:8px"></div>`;
    $("sec-kit").addEventListener("click", telechargerKit);
    $("sec-n8n").addEventListener("click", telechargerRelais);
    lirePagesReint().then(dessinerPage);
  }
  monter();
  window.CarteSecours = { telechargerKit, telechargerRelais, creerPageReint };
})();
