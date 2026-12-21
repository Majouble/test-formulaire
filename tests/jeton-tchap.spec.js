// Workflow « Jeton Tchap » (v2/tchap/jeton-tchap-n8n.json), rejoué par executeur-n8n.js sans navigateur : demande de
// connexion technique à Tchap depuis le formulaire de test, refus en production (workflow activé par erreur), identifiant
// mal formé, mot de passe refusé, jeton sans durée et jeton à durée limitée ; le mot de passe ne sort jamais dans la page
// et aucune exécution n'est conservée (réglages du workflow).
const fs = require("fs"), path = require("path");
const { executer } = require("./executeur-n8n");

const w = JSON.parse(fs.readFileSync(path.join(__dirname, "../v2/tchap/jeton-tchap-n8n.json"), "utf8"));
const MDP = "Mot-de-passe-essai-42";

async function demander({ mode = "test", utilisateur = "@bot-prisme:agent.education.tchap.gouv.fr", motDePasse = MDP, reponse }) {
  const envois = [];
  const requete = async (o) => { envois.push(o); return reponse(JSON.parse(o.body)); };
  const { reponse: page } = await executer(w, { depart: "Formulaire", elements: [{ json: { "Identifiant Matrix": utilisateur, "Mot de passe Tchap": motDePasse, formMode: mode, submittedAt: "2026-12-21T15:00:00+01:00" } }], requete });
  const texte = page.corps.toString().replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return { envois, statut: page.statut, type: page.headers["Content-Type"], texte, fuite: page.corps.toString().includes(motDePasse) };
}
const ok = (corps) => ({ statusCode: 200, statusMessage: "OK", headers: {}, body: corps });
const montrer = (titre, r) => {
  console.log(`${titre} : HTTP ${r.statut} (${r.type}) | appels à Tchap : ${r.envois.length}${r.envois.length ? ` (${r.envois[0].method} ${r.envois[0].url})` : ""} | mot de passe dans la page : ${r.fuite}`);
  console.log(`   ${r.texte}`);
};

(async () => {
  console.log("NŒUDS :", w.nodes.map((n) => `${n.name} (${n.type.replace("n8n-nodes-base.", "")} ${n.typeVersion})`).join(" ; "));
  const f = w.nodes[0].parameters;
  console.log("FORMULAIRE :", JSON.stringify({ chemin_aleatoire: /^[0-9a-f-]{36}$/.test(f.path), reponse: f.responseMode, champs: f.formFields.values.map((c) => `${c.fieldLabel} (${c.fieldType})`) }));
  console.log("RÉGLAGES :", JSON.stringify(w.settings), "| identifiants n8n :", w.nodes.some((n) => n.credentials));
  montrer("PRODUCTION (workflow activé par erreur)", await demander({ mode: "production", reponse: () => ok({}) }));
  montrer("ADRESSE ÉLECTRONIQUE AU LIEU DE L'IDENTIFIANT", await demander({ utilisateur: "bot-prisme@education.gouv.fr", reponse: () => ok({}) }));
  const r = await demander({ reponse: (c) => ok({ user_id: c.identifier.user, access_token: "syt_essai_0123456789", device_id: "SESSION1" }) });
  montrer("JETON SANS DURÉE", r);
  console.log("   corps envoyé :", JSON.stringify({ ...JSON.parse(r.envois[0].body), password: JSON.parse(r.envois[0].body).password === MDP ? "<saisi>" : "?" }), "| en-têtes :", JSON.stringify(r.envois[0].headers));
  montrer("JETON À DURÉE LIMITÉE", await demander({ reponse: (c) => ok({ user_id: c.identifier.user, access_token: "syt_court", device_id: "SESSION2", expires_in_ms: 300000, refresh_token: "r" }) }));
  montrer("MOT DE PASSE REFUSÉ", await demander({ motDePasse: "faux", reponse: () => ({ statusCode: 403, statusMessage: "Forbidden", headers: {}, body: { errcode: "M_FORBIDDEN", error: "Invalid username or password" } }) }));
  montrer("TROP D'ESSAIS", await demander({ reponse: () => ({ statusCode: 429, statusMessage: "Too Many Requests", headers: {}, body: { errcode: "M_LIMIT_EXCEEDED" } }) }));
  montrer("SERVEUR INJOIGNABLE", await demander({ reponse: () => { throw new Error("getaddrinfo ENOTFOUND"); } }));
})().catch((e) => { console.error("ÉCHEC :", e); process.exit(1); });
