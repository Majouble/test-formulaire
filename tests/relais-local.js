// Relais local pour les essais : rejoue v2/secours/relais-n8n.json avec executeur-n8n.js, derrière un serveur qui se
// comporte comme le webhook de n8n 1.123 : préflight CORS, clé du kit vérifiée par l'identifiant « Header Auth » du webhook
// (403 « Authorization data is wrong! » sinon), puis réponse du workflow. Sans installer n8n.
// Réglages : API_GRIST et DOC (écrits dans « Étape 1 : demande », comme le fait l'administration), CLE_KIT et CLE_GRIST
// (valeurs des identifiants n8n).
const http = require("http"), fs = require("fs"), path = require("path");
const { executer } = require("./executeur-n8n");

function workflowRegle(reglages) {
  const w = JSON.parse(fs.readFileSync(path.join(__dirname, "../v2/secours/relais-n8n.json"), "utf8"));
  const n = w.nodes.find(x => x.name === "Étape 1 : demande");
  for (const cle of ["API_GRIST", "DOC"]) {
    const re = new RegExp(`const ${cle} = '[^']*';`);
    if (!re.test(n.parameters.jsCode)) throw new Error(`réglage ${cle} introuvable dans le workflow`);
    n.parameters.jsCode = n.parameters.jsCode.replace(re, `const ${cle} = ${JSON.stringify(reglages[cle])};`);
  }
  return w;
}
function creer({ port = 8811, reglages }) {
  const w = workflowRegle(reglages);
  const webhook = w.nodes.find(n => n.type === "n8n-nodes-base.webhook");
  const grist = w.nodes.find(n => n.name === "Grist : document");
  const entete = "X-Cle-Kit";
  const identifiants = {
    [webhook.credentials.httpHeaderAuth.name]: { name: entete, value: reglages.CLE_KIT },
    [grist.credentials.httpHeaderAuth.name]: { name: "Authorization", value: `Bearer ${reglages.CLE_GRIST}` },
  };
  const appels = [];
  const serveur = http.createServer(async (q, r) => {
    const u = new URL(q.url, "http://x");
    if (u.pathname !== `/webhook/${webhook.parameters.path}`) { r.writeHead(404); return r.end(); }
    const origine = q.headers.origin || "*";
    if (q.method === "OPTIONS") {
      r.writeHead(204, { "Access-Control-Allow-Origin": origine, "Access-Control-Allow-Methods": "OPTIONS, GET", "Access-Control-Allow-Headers": q.headers["access-control-request-headers"] || "", "Access-Control-Max-Age": "300" });
      return r.end();
    }
    if (q.headers[entete.toLowerCase()] !== reglages.CLE_KIT) {
      appels.push("403");
      r.writeHead(403, { "Access-Control-Allow-Origin": origine, "Access-Control-Allow-Methods": "OPTIONS, GET", "WWW-Authenticate": 'Basic realm="Webhook"' });
      return r.end("Authorization data is wrong!");
    }
    const query = Object.fromEntries(u.searchParams); appels.push(query.quoi);
    try {
      const { reponse } = await executer(w, { depart: webhook.name, elements: [{ json: { headers: q.headers, params: {}, query, body: {} } }], identifiants });
      if (!reponse) throw new Error("le workflow n'a pas répondu");
      r.writeHead(reponse.statut, reponse.headers); r.end(reponse.corps);
    } catch (e) { r.writeHead(500); r.end(String(e)); }   // comme n8n quand le workflow s'arrête : pas d'en-tête CORS
  }).listen(port);
  return { url: `http://localhost:${port}/webhook/${webhook.parameters.path}`, appels, fermer: () => new Promise(ok => serveur.close(ok)) };
}
module.exports = { creer };
