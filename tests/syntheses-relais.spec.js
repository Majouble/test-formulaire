// Relais des synthèses par Albert (v2/syntheses/relais-albert-n8n.json), rejoué par executeur-n8n.js sans navigateur :
// réveil par le webhook de Grist (son contenu est ignoré : les demandes sont relues dans Grist), relève toutes les 3 minutes, un seul passage à la fois par document,
// demandes « Demandée » et « En cours » trop anciennes, plusieurs documents, consigne et matière de la demande seules
// envoyées à Albert, réponse nettoyée (<think>, titre, guillemets), proposition écrite ; panne ou débit dépassé (pas de
// réponse, 429, 5xx) : nouvel essai après 15 minutes, « Erreur » au troisième ; autre refus (400) : « Erreur » tout de suite ;
// matière vide ; table illisible ; relais non réglé ; aucune clé dans le fichier.
const fs = require("fs"), path = require("path");
const { executer } = require("./executeur-n8n");

const brut = fs.readFileSync(path.join(__dirname, "../v2/syntheses/relais-albert-n8n.json"), "utf8");
const GRIST = "https://grist.test", ALBERT = "https://albert.test/v1";
let erreurs = 0;
const ok = (c, m) => { console.log((c ? "OK     " : "ÉCHEC  ") + m); if (!c) erreurs++; };
const maintenant = () => Math.floor(Date.now() / 1000);

// réglages du nœud « Réglages » remplacés comme on le fait à l'installation
function workflow(regle = true) {
  const w = JSON.parse(brut), n = w.nodes.find((x) => x.name === "Réglages");
  if (regle) {
    const remplacer = { GRIST: `'${GRIST}'`, ALBERT: `'${ALBERT}'`, MODELE: "'albert-large'",
      DOCUMENTS: "[\n  { nom: 'scolaire', doc: 'docScolaire' },\n  { nom: 'ESR', doc: 'docESR' },\n];" };
    for (const [k, v] of Object.entries(remplacer)) {
      const re = new RegExp(`const ${k} = (\\[[\\s\\S]*?\\n\\];|[^;\\n]*;)`);
      if (!re.test(n.parameters.jsCode)) throw new Error(`réglage ${k} introuvable`);
      n.parameters.jsCode = n.parameters.jsCode.replace(re, `const ${k} = ${v.endsWith(";") ? v.slice(0, -1) : v};`);
    }
  }
  return w;
}
const demande = (id, champs) => ({ id, fields: { Statut: "Demandée", Matiere: `Signalements ${id}`, Consigne: "Consigne de test", Essais: 0, ...champs } });

// faux Grist (une table par document) et faux Albert ; « albert » : (corps) → { statusCode, body } ou exception
async function lancer({ documents, albert, depart = "Grist (webhook)", lireGrist = null, regle = true }) {
  const appels = [];
  const requete = async (o) => {
    const corps = o.body ? JSON.parse(o.body) : null;
    appels.push({ noeud: o.noeud, methode: o.method, url: o.url, corps, auth: o.headers.Authorization });
    if (o.url.startsWith(ALBERT)) return albert(corps);
    const [, doc] = o.url.match(/\/api\/docs\/([^/]+)\/tables\/Syntheses_IA\/records/) || [];
    if (!doc || !documents[doc]) return { statusCode: 404, statusMessage: "Not Found", headers: {}, body: { error: "document inconnu" } };
    if (o.method === "GET") {
      if (lireGrist) return lireGrist(doc);
      const filtre = JSON.parse(decodeURIComponent(o.url.split("filter=")[1] || "%7B%7D"));
      const lignes = documents[doc].filter((l) => !filtre.Statut || filtre.Statut.includes(l.fields.Statut));
      return { statusCode: 200, statusMessage: "OK", headers: {}, body: { records: JSON.parse(JSON.stringify(lignes)) } };
    }
    // comme Grist : un PATCH dont les lignes n'ont pas toutes les mêmes champs est refusé
    const champs = new Set(corps.records.map((r) => Object.keys(r.fields).sort().join(",")));
    if (champs.size > 1) return { statusCode: 400, statusMessage: "Bad Request", headers: {}, body: { error: "PATCH requires all records to have same fields" } };
    for (const r of corps.records) Object.assign(documents[doc].find((l) => l.id === r.id).fields, r.fields);
    return { statusCode: 200, statusMessage: "OK", headers: {}, body: null };
  };
  const identifiants = {
    "PRISME — Grist (clé d'API)": { name: "Authorization", value: "Bearer cle-grist" },
    "PRISME — Albert API (clé)": { name: "Authorization", value: "Bearer cle-albert" },
  };
  // le webhook de Grist envoie les lignes prêtes : contenu volontairement faux, il ne doit servir à rien
  const elements = [{ json: { headers: {}, params: {}, query: {}, body: [{ id: 1, Matiere: "INJECTION", Consigne: "INJECTION" }] } }];
  let echec = "", resultat = null;
  try {
    resultat = await executer(workflow(regle), { depart, elements: depart === "Grist (webhook)" ? elements : [{ json: {} }], identifiants, requete });
  } catch (e) {
    echec = e.message;
  }
  return { appels, echec, resultat };
}
const etat = (lignes) => lignes.map((l) => `${l.id}:${l.fields.Statut}${l.fields.Essais ? `/${l.fields.Essais}` : ""}`).join(" ");
const reponseAlbert = (texte, extra = {}) => ({ statusCode: 200, statusMessage: "OK", headers: {}, body: { model: "albert-large-2026", choices: [{ message: { role: "assistant", content: texte }, finish_reason: "stop" }], ...extra } });

(async () => {
  const w = JSON.parse(brut);
  console.log("WORKFLOW :", w.nodes.map((n) => `${n.name} (${n.type.replace("n8n-nodes-base.", "")}${n.credentials ? ` → ${Object.values(n.credentials)[0].name}` : ""})`).join(" ; "));
  console.log("WORKFLOW (liens) :", JSON.stringify(Object.fromEntries(Object.entries(w.connections).map(([k, v]) => [k, v.main.map((s) => s.map((c) => c.node))]))));
  const webhook = w.nodes.find((n) => n.name === "Grist (webhook)"), albert = w.nodes.find((n) => n.name === "Albert");
  console.log("WEBHOOK :", JSON.stringify({ methode: webhook.parameters.httpMethod, chemin: webhook.parameters.path, authentification: webhook.parameters.authentication, reponse: webhook.parameters.responseMode }));
  console.log("ALBERT : débit", JSON.stringify(albert.parameters.options.batching), "| erreurs :", albert.onError);
  ok(!/Bearer [A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9]{8,}/.test(brut) && /IDENTIFIANT_DU_MODELE/.test(brut), "aucune clé dans le fichier, réglages à renseigner à l'installation");
  ok(w.settings.saveDataSuccessExecution === "none" && w.settings.saveDataErrorExecution === "all", "exécutions réussies non conservées (pas de copie des signalements dans n8n), erreurs gardées");

  // 1. relais non réglé
  let r = await lancer({ documents: { docScolaire: [demande(1)] }, albert: () => reponseAlbert("x"), regle: false });
  ok(/Relais non réglé/.test(r.echec) && !r.appels.length, `non réglé : arrêt sans appel (« ${r.echec.slice(0, 90)}… »)`);

  // 2. passage complet sur deux documents
  const vieux = maintenant() - 3600;
  const documents = {
    docScolaire: [
      demande(1),
      demande(2, { Matiere: "  " }),
      demande(3, { Statut: "Proposée", Synthese: "déjà là" }),
      demande(4, { Statut: "En cours", Envoyee_le: maintenant() - 60, Erreur: "Albert ne répond pas : 429" }),
      demande(5, { Statut: "En cours", Envoyee_le: vieux, Essais: 1 }),
      demande(6, { Statut: "Validée" }),
    ],
    docESR: [demande(10, { Consigne: "" })],
  };
  const textes = {
    "Signalements 1": "<think>raisonnement à ne pas garder</think>\n**Synthèse :** « Le collège est bloqué le 02/11 puis rouvre. »",
    "Signalements 5": "Reprise après panne.",
    "Signalements 10": "Synthèse ESR.",
  };
  r = await lancer({ documents, albert: (c) => reponseAlbert(textes[c.messages[1].content] || "?") });
  ok(!r.echec, "passage sans erreur" + (r.echec ? ` (${r.echec})` : ""));
  const parNoeud = (nom) => r.appels.filter((a) => a.noeud === nom);
  console.log("       appels :", r.appels.map((a) => `${a.noeud} ${a.methode} ${a.url.replace(GRIST, "").replace(ALBERT, "albert").replace(/\?.*/, "")}`).join(" | "));
  ok(parNoeud("Grist : demandes").length === 2 && parNoeud("Grist : demandes").every((a) => a.auth === "Bearer cle-grist"), "les deux documents relus dans Grist, avec la clé Grist");
  const enCours = parNoeud("Grist : en cours").map((a) => a.corps.records.map((x) => `${x.id}:${x.fields.Statut}`).join(",")).join(" / ");
  ok(enCours === "1:En cours,2:Erreur,5:En cours / 10:En cours", `avant l'appel : demandes passées « En cours », matière vide en « Erreur » (${enCours})`);
  const versAlbert = parNoeud("Albert");
  ok(versAlbert.length === 3 && versAlbert.every((a) => a.auth === "Bearer cle-albert" && a.corps.model === "albert-large"), "trois appels à Albert, avec sa clé et le modèle réglé");
  ok(versAlbert[0].corps.messages[0].content === "Consigne de test" && versAlbert[0].corps.messages[1].content === "Signalements 1" && versAlbert[0].corps.messages.length === 2,
    "seules la consigne et la matière de la demande sont envoyées");
  ok(!JSON.stringify(versAlbert).includes("INJECTION"), "le contenu du webhook n'est pas utilisé");
  ok(/Résume en un paragraphe/.test(versAlbert[2].corps.messages[0].content), "consigne vide : consigne de secours");
  console.log("       scolaire :", etat(documents.docScolaire), "| ESR :", etat(documents.docESR));
  const f1 = documents.docScolaire[0].fields;
  ok(f1.Statut === "Proposée" && f1.Proposition === "Le collège est bloqué le 02/11 puis rouvre." && f1.Synthese === f1.Proposition && f1.Modele === "albert-large-2026" && f1.Traitee_le > 0 && f1.Erreur === "",
    `proposition nettoyée (raisonnement, titre, guillemets) : « ${f1.Proposition} »`);
  ok(documents.docScolaire[1].fields.Statut === "Erreur" && /Aucun signalement/.test(documents.docScolaire[1].fields.Erreur), "matière vide : « Erreur » sans appel");
  ok(documents.docScolaire[2].fields.Synthese === "déjà là" && documents.docScolaire[3].fields.Statut === "En cours" && !documents.docScolaire[3].fields.Traitee_le,
    "proposition existante et demande « En cours » récente laissées");
  ok(documents.docScolaire[4].fields.Statut === "Proposée" && documents.docESR[0].fields.Statut === "Proposée", "demande « En cours » trop ancienne reprise ; second document traité");
  const bilan = r.resultat.sorties.Bilan[0][0];
  console.log("       bilan :", JSON.stringify(bilan));

  // 3. pannes : 429, puis 500, puis 429 → « Erreur » au troisième essai ; 400 → « Erreur » tout de suite ; pas de réponse
  const d2 = { docScolaire: [demande(20), demande(21)], docESR: [demande(30)] };
  const code = (statusCode) => ({ statusCode, statusMessage: "", headers: {}, body: { detail: `erreur ${statusCode}` } });
  const reponses = { "Signalements 20": [code(429), code(500), code(429)], "Signalements 21": [code(400)] };
  const albertEnPanne = (c) => {
    const m = c.messages[1].content;
    if (m === "Signalements 30") throw new Error("connect ETIMEDOUT");
    return reponses[m].shift();
  };
  r = await lancer({ documents: d2, albert: albertEnPanne });
  console.log("       essai 1 :", etat(d2.docScolaire), "|", etat(d2.docESR), "|", d2.docScolaire[0].fields.Erreur);
  ok(d2.docScolaire[0].fields.Statut === "En cours" && d2.docScolaire[0].fields.Essais === 1 && /429/.test(d2.docScolaire[0].fields.Erreur), "429 : reste « En cours », un essai noté");
  ok(d2.docScolaire[1].fields.Statut === "Erreur" && /400/.test(d2.docScolaire[1].fields.Erreur), "400 : « Erreur » tout de suite");
  ok(d2.docESR[0].fields.Statut === "En cours" && /ETIMEDOUT/.test(d2.docESR[0].fields.Erreur), "pas de réponse : reste « En cours »");
  r = await lancer({ documents: d2, albert: albertEnPanne, depart: "Toutes les 3 minutes" });
  ok(!r.appels.some((a) => a.noeud === "Albert"), "relève 3 minutes après : demandes récentes laissées, pas d'appel");
  for (const k of [2, 3]) {
    d2.docScolaire[0].fields.Envoyee_le = vieux;
    r = await lancer({ documents: d2, albert: albertEnPanne, depart: "Toutes les 3 minutes" });
    console.log(`       essai ${k} :`, etat(d2.docScolaire), "|", d2.docScolaire[0].fields.Erreur);
  }
  ok(d2.docScolaire[0].fields.Statut === "Erreur" && d2.docScolaire[0].fields.Essais === 3, "troisième échec : « Erreur »");
  d2.docScolaire[0].fields.Envoyee_le = vieux;
  r = await lancer({ documents: d2, albert: albertEnPanne, depart: "Toutes les 3 minutes" });
  ok(!r.appels.some((a) => a.noeud === "Albert"), "demande en erreur : plus reprise (un agent la redemande)");

  // 3 bis. un seul passage à la fois : demande « En cours » sans erreur et récente = un autre passage la traite
  const d3 = { docScolaire: [demande(50, { Statut: "En cours", Envoyee_le: maintenant() - 30 }), demande(51)], docESR: [demande(52)] };
  r = await lancer({ documents: d3, albert: () => reponseAlbert("Synthèse.") });
  console.log("       passage en cours ailleurs :", etat(d3.docScolaire), "|", etat(d3.docESR));
  ok(d3.docScolaire[1].fields.Statut === "Demandée" && d3.docESR[0].fields.Statut === "Proposée",
    "passage déjà en cours sur un document : ce document est laissé (Albert limite le débit), l'autre est traité");
  d3.docScolaire[0].fields.Envoyee_le = vieux;
  r = await lancer({ documents: d3, albert: () => reponseAlbert("Synthèse.") });
  ok(d3.docScolaire[0].fields.Statut === "Proposée" && d3.docScolaire[1].fields.Statut === "Proposée", "passage interrompu depuis plus de 15 minutes : ses demandes sont reprises");

  // 3 ter. réponses mêlées dans un même passage (proposition, refus passager, refus définitif, matière vide) : chaque
  // écriture n'a que des lignes aux mêmes champs (Grist refuse les autres)
  const d4 = { docScolaire: [demande(60), demande(61), demande(62), demande(63, { Matiere: "" })], docESR: [] };
  const mele = { "Signalements 60": reponseAlbert("Synthèse."), "Signalements 61": code(429), "Signalements 62": code(400) };
  r = await lancer({ documents: d4, albert: (c) => mele[c.messages[1].content] });
  console.log("       réponses mêlées :", etat(d4.docScolaire), "|", r.echec || "sans erreur");
  ok(!r.echec && etat(d4.docScolaire) === "60:Proposée 61:En cours/1 62:Erreur/1 63:Erreur", "réponses mêlées dans un passage : toutes écrites (une écriture par jeu de champs)");

  // 4. rien à faire ; table illisible
  r = await lancer({ documents: { docScolaire: [demande(40, { Statut: "Validée" })], docESR: [] }, albert: () => reponseAlbert("x") });
  ok(!r.echec && r.appels.length === 2 && r.appels.every((a) => a.methode === "GET"), "rien à faire : deux lectures, aucune écriture ni appel");
  r = await lancer({ documents: { docScolaire: [], docESR: [] }, albert: () => reponseAlbert("x"), lireGrist: () => ({ statusCode: 403, statusMessage: "Forbidden", headers: {}, body: { error: "No view access" } }) });
  ok(/lecture de la table Syntheses_IA impossible \(403/.test(r.echec), `table illisible : arrêt en erreur (« ${r.echec.slice(0, 110)}… »)`);

  console.log(erreurs ? `${erreurs} échec(s)` : "syntheses-relais : tout est conforme");
  process.exit(erreurs ? 1 : 0);
})().catch((e) => { console.error("ÉCHEC :", e); process.exit(1); });
