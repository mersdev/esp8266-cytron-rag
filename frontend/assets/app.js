const $ = id => document.getElementById(id);
const views = new Set(["chat", "library", "graph", "evaluation"]);
const labels = {
  keyword: "Keyword", vector: "Vector", hybrid: "Hybrid", ontology: "Hybrid + ontology", reranked: "Hybrid + reranking",
  recall_at_5: "Recall@5", mrr: "Mean reciprocal rank", citation_validity: "Citation validity",
  evidence_supported: "Evidence-supported answers", correctness: "Answer correctness",
  refusal_accuracy: "Unsupported-question refusal",
};
const make = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const button = (text, action) => {
  const node = make("button", text);
  node.type = "button";
  node.addEventListener("click", action);
  return node;
};
const cache = new Map();
async function get(path) {
  if (!cache.has(path)) {
    cache.set(path, fetch(path, { signal: AbortSignal.timeout(70000) }).then(async response => {
      if (!response.ok) throw new Error(response.status === 404 ? "No results have been published yet." :
        "The service is waking up or unavailable. Try again shortly.");
      return response.json();
    }).catch(error => {
      cache.delete(path);
      throw error;
    }));
  }
  return cache.get(path);
}

let selected = { title: "Maker ESP32 Bundle", pdf: "Maker-ESP32-Bundle.pdf", page: 1, total: 153 };
let pdfPromise, pdfPath, renderTask, previewVersion = 0;
const vendor = "/assets/pdfjs/";
const assetURL = path => "/data/" + path.split("/").map(encodeURIComponent).join("/");

async function preview(source, reveal = true) {
  selected = { ...source };
  const version = ++previewVersion;
  if (reveal) $("source-panel").hidden = false;
  const path = assetURL(source.pdf);
  $("source-title").textContent = source.title;
  $("source-page").textContent = "Page " + source.page + " / " + source.total;
  $("open-pdf").href = path + "#page=" + source.page;
  $("download-pdf").href = path;
  $("previous").disabled = source.page <= 1;
  $("next").disabled = source.page >= source.total;
  $("preview-status").hidden = false;
  $("preview-status").textContent = "Loading page…";
  $("preview").hidden = true;
  const previous = renderTask;
  if (previous) previous.cancel();
  try {
    if (previous) await previous.promise.catch(() => {});
    if (version !== previewVersion) return;
    if (path !== pdfPath || !pdfPromise) {
      const stale = pdfPromise;
      pdfPath = path;
      pdfPromise = import(vendor + "pdf.mjs").then(pdfjs => {
        pdfjs.GlobalWorkerOptions.workerSrc = vendor + "pdf.worker.mjs";
        return pdfjs.getDocument({
          url: path, cMapUrl: vendor + "cmaps/", cMapPacked: true, useWasm: false,
          standardFontDataUrl: vendor + "standard_fonts/", iccUrl: vendor + "iccs/",
        }).promise;
      });
      if (stale) stale.then(doc => doc.destroy()).catch(() => {});
    }
    const doc = await pdfPromise;
    const page = await doc.getPage(source.page);
    if (version !== previewVersion) return;
    const canvas = $("preview");
    const width = Math.min($("page-window").clientWidth, 600) || 420;
    const viewport = page.getViewport({ scale: width * Math.min(devicePixelRatio, 2) / page.getViewport({ scale: 1 }).width });
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    renderTask = page.render({ canvas, viewport });
    await renderTask.promise;
    if (version !== previewVersion) return;
    canvas.setAttribute("aria-label", source.title + ", page " + source.page);
    canvas.hidden = false;
    $("preview-status").hidden = true;
  } catch {
    if (version !== previewVersion) return;
    $("preview-status").textContent = "Preview unavailable. Open the PDF to view this page.";
    if (path === pdfPath) pdfPromise = null;
  }
  if (reveal && matchMedia("(max-width: 820px)").matches) $("source-panel").scrollIntoView({ block: "start" });
}

$("previous").onclick = () => preview({ ...selected, page: selected.page - 1 }, false);
$("next").onclick = () => preview({ ...selected, page: selected.page + 1 }, false);
const sourceButton = source => button(source.title + " · p." + source.page, () => preview(source));

function inline(target, text, sources) {
  const pattern = /(\x60[^\x60\n]+\x60|\*\*[^*\n]+\*\*|\[\d+\])/g;
  let start = 0;
  for (const match of text.matchAll(pattern)) {
    target.append(text.slice(start, match.index));
    const token = match[0];
    const source = sources.get(Number(token.slice(1, -1)));
    if (token.startsWith("\x60")) target.append(make("code", token.slice(1, -1)));
    else if (token.startsWith("**")) target.append(make("strong", token.slice(2, -2)));
    else if (source) {
      const link = button(token, () => preview(source));
      link.className = "cite";
      link.title = source.title + " · p." + source.page;
      target.append(link);
    } else target.append(token);
    start = match.index + token.length;
  }
  target.append(text.slice(start));
}

function highlight(text) {
  const code = make("code");
  const tokens = /\/\/[^\n]*|#[^\n]*|"[^"\n]*"|'[^'\n]*'|\b(?:const|int|float|bool|void|return|if|else|for|while|struct|true|false|HIGH|LOW|include|define|char|class|let|function|import)\b|\b(?:0x[a-fA-F0-9]+|\d+(?:\.\d+)?)\b/g;
  let offset = 0;
  for (const match of text.matchAll(tokens)) {
    const token = match[0];
    const kind = token.startsWith("//") || token.startsWith("#") ? "comment" :
      /^["']/.test(token) ? "string" : /^\d/.test(token) ? "number" : "key";
    code.append(text.slice(offset, match.index), make("span", token, "syntax-" + kind));
    offset = match.index + token.length;
  }
  code.append(text.slice(offset));
  return code;
}

function markdown(text, citations = []) {
  const section = make("div", null, "markdown");
  const sources = new Map(citations.map((source, i) => [source.number ?? i + 1, source]));
  const parts = text.split(/^\x60\x60\x60[^\n]*\n/gm);
  for (const [index, part] of parts.entries()) {
    if (index % 2 === 1) {
      const pre = make("pre");
      pre.append(highlight(part.replace(/\n$/, "")));
      section.append(pre);
      continue;
    }
    for (const fragment of part.trim().split(/\n\n+/)) {
      if (!fragment) continue;
      const lines = fragment.split("\n");
      if (lines.every(line => /^(?:[-*]|\d+\.)\s/.test(line))) {
        const list = make(/^\d/.test(lines[0]) ? "ol" : "ul");
        for (const line of lines) {
          const item = make("li");
          inline(item, line.replace(/^(?:[-*]|\d+\.)\s+/, ""), sources);
          list.append(item);
        }
        section.append(list);
      } else {
        for (const line of lines) {
          const heading = /^#{1,6}\s+/.test(line);
          const item = make(heading ? "h3" : "p");
          inline(item, line.replace(/^#{1,6}\s+/, ""), sources);
          if (line) section.append(item);
        }
      }
    }
  }
  return section;
}

let history = [];
try {
  const saved = JSON.parse(sessionStorage.getItem("cytron-chat") || "[]");
  if (Array.isArray(saved)) history = saved.slice(-20);
} catch { /* Storage can be disabled. */ }

function answerCard(target, entry) {
  const actions = make("div", null, "cites");
  if (entry.answer) {
    const copy = button("Copy answer", async () => {
      try {
        await navigator.clipboard.writeText(entry.answer);
        copy.textContent = "Copied";
      } catch {
        copy.textContent = "Copy unavailable";
      }
    });
    actions.append(copy);
  }
  actions.append(...entry.citations.map(sourceButton));
  target.replaceChildren(markdown(entry.answer, entry.citations), actions);
}

function showEntry(entry) {
  $("suggested").hidden = true;
  const target = make("div", null, "message answer");
  $("messages").append(make("div", (entry.board === "robo-pico" ? "Robo Pico · " : "") + entry.question, "message user"), target);
  if (entry.answer) answerCard(target, entry);
  return target;
}
for (const entry of history) showEntry(entry);

function ask(question) {
  location.hash = "chat";
  $("question").value = question;
  $("question").focus();
}
for (const suggestion of $("suggested").querySelectorAll("button")) {
  suggestion.onclick = () => ask(suggestion.textContent);
}

let turnstileScript, widget;
get("/api/config").then(config => {
  if (!config.boards) return;
  $("board-choice").hidden = false;
  document.querySelector("#chat-view .view-heading p").textContent = "Choose a board and ask a question. Each answer links to the original tutorial pages.";
}).catch(() => {});
async function visitorToken() {
  const config = await get("/api/config");
  if (config.local) return "";
  if (!config.sitekey) throw new Error("Visitor verification is unavailable.");
  turnstileScript ??= new Promise((resolve, reject) => {
    const script = make("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.onload = resolve;
    script.onerror = reject;
    document.head.append(script);
  });
  await turnstileScript.catch(() => {
    turnstileScript = null;
    throw new Error("Could not load visitor verification.");
  });
  return new Promise((resolve, reject) => {
    const fail = () => {
      clearTimeout(timeout);
      reject(new Error("Visitor verification did not complete. Try again."));
    };
    const timeout = setTimeout(fail, 120000);
    widget = window.turnstile.render($("challenge"), {
      sitekey: config.sitekey, action: "chat", appearance: "interaction-only",
      callback: token => { clearTimeout(timeout); resolve(token); },
      "error-callback": fail, "expired-callback": fail, "timeout-callback": fail,
    });
    if (!widget) fail();
  });
}

$("chat-form").addEventListener("submit", async event => {
  event.preventDefault();
  const question = $("question").value.trim();
  if (!question || $("send").disabled) return;
  const status = $("chat-status");
  const entry = { board: $("board-choice").elements.namedItem("board").value, question, answer: "", citations: [] };
  let target;
  let complete = false;
  $("send").disabled = true;
  try {
    status.textContent = "Verifying your session…";
    const token = await visitorToken();
    status.textContent = "Searching the selected board’s sources…";
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, token, ...($("board-choice").hidden ? {} : { board: entry.board }), history: history.filter(item => (item.board ?? "maker-esp32") === entry.board).slice(-4).map(item => item.question) }),
      signal: AbortSignal.timeout(125000),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(typeof body.detail === "string" ? body.detail : "The request failed. Try again shortly.");
    }
    target = showEntry(entry);
    $("question").value = "";
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    try {
      let pending = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        pending += value;
        const lines = pending.split("\n");
        pending = lines.pop();
        for (const line of lines) {
          if (!line) continue;
          const message = JSON.parse(line);
          if (message.type === "error") throw new Error(message.message);
          if (message.type === "status") status.textContent = message.message;
          if (message.type === "sources") {
            entry.citations = message.citations;
            status.textContent = message.supported ? "" : "Insufficient evidence in the indexed tutorials.";
          }
          if (message.type === "delta") {
            entry.answer += message.text;
            target.replaceChildren(markdown(entry.answer, entry.citations));
          }
          if (message.type === "done") complete = true;
        }
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    if (!complete) throw new Error("The connection ended before the answer arrived. Try again.");
    answerCard(target, entry);
    history = [...history, entry].slice(-20);
    try { sessionStorage.setItem("cytron-chat", JSON.stringify(history)); } catch { /* Optional storage. */ }
    if (entry.citations.length) preview(entry.citations[0], false);
  } catch (error) {
    if (target) target.textContent = "Answer unavailable.";
    status.textContent = error.name === "TimeoutError" ? "The knowledge service is still waking up. Try again shortly." : error.message;
    $("question").value ||= question;
  } finally {
    if (widget) window.turnstile.remove(widget);
    widget = undefined;
    $("send").disabled = false;
  }
});

let library;
async function loadLibrary() {
  if (!library) {
    $("library-status").textContent = "Loading tutorials and wiki entries…";
    try {
      const [catalog, { articles }] = await Promise.all([get("/api/documents"), get("/api/knowledge")]);
      library = { ...catalog, articles };
    } catch (error) {
      $("library-status").textContent = error.message;
      return;
    }
  }
  displayLibrary();
}

function displayLibrary() {
  if (!library) return;
  const query = $("library-search").value.trim().toLowerCase();
  const matching = value => value.toLowerCase().includes(query);
  const articles = library.articles.filter(item => matching(item.label + " " + item.type + " " + item.markdown));
  const ids = new Set(articles.flatMap(item => item.sources.map(ref => ref.document)));
  const docs = library.documents.filter(item => !query || matching(item.title) || ids.has(item.id));
  $("library-status").textContent = docs.length + " tutorials · " + articles.length + " wiki articles · Index " + library.version;
  $("tutorials").replaceChildren(...docs.map(doc => {
    const card = make("div", null, "card");
    card.append(make("h3", doc.title));
    const review = doc.pages.filter(page => page.flags.length).length;
    card.append(make("p", "Pages " + doc.start + "–" + doc.end + " · " +
      (review ? review + " flagged for extraction review" : "Indexed")));
    const actions = make("div", null, "cites");
    actions.append(button("Preview", () => preview({ ...doc, page: doc.start })));
    const download = make("a", "Download PDF", "small");
    download.href = assetURL(doc.pdf);
    download.download = "";
    actions.append(download);
    if (/^https?:\/\//i.test(doc.url)) {
      const origin = make("a", "Original tutorial ↗", "small");
      origin.href = doc.url;
      origin.target = "_blank";
      origin.rel = "noopener";
      actions.append(origin);
    }
    card.append(actions);
    return card;
  }));
  $("articles").replaceChildren(...articles.map(article => {
    const details = make("details", null, "card");
    details.append(make("summary", article.label + " · " + article.type));
    details.addEventListener("toggle", () => {
      if (!details.open || details.childElementCount > 1) return;
      details.append(markdown(article.markdown, article.sources));
      const citations = make("div", null, "cites");
      citations.append(...article.sources.map(sourceButton));
      details.append(citations);
    });
    return details;
  }));
}
$("library-search").addEventListener("input", displayLibrary);

let graph, regions = [];
const option = (value, title) => Object.assign(make("option", title), { value });
async function loadGraph() {
  if (graph) { drawGraph(); return; }
  $("graph-status").textContent = "Loading entities and relationships…";
  try {
    graph = await get("/api/graph");
    $("entity-type").append(...[...new Set(graph.nodes.map(node => node.type))].sort().map(type => option(type, type)));
    populateEntities("board:Maker ESP32");
  } catch (error) {
    $("graph-status").textContent = error.message;
  }
}
function populateEntities(preferred) {
  const type = $("entity-type").value;
  const nodes = graph.nodes.filter(node => !type || node.type === type);
  $("entity").replaceChildren(...nodes.map(node => option(node.id, node.label)));
  if (nodes.some(node => node.id === preferred)) $("entity").value = preferred;
  drawGraph();
}
$("entity-type").onchange = () => populateEntities($("entity").value);
$("entity").onchange = drawGraph;
function selectNode(id) {
  $("entity-type").value = "";
  populateEntities(id);
}

function drawGraph() {
  const node = graph?.nodes.find(item => item.id === $("entity").value);
  const canvas = $("network");
  if (!node || !canvas.clientWidth) return;
  const nodes = new Map(graph.nodes.map(item => [item.id, item]));
  const links = graph.edges.filter(edge => edge.source === node.id || edge.target === node.id)
    .map(edge => ({ ...edge, node: nodes.get(edge.source === node.id ? edge.target : edge.source) }));
  links.sort((a, b) => b.sources.length - a.sources.length || a.node.label.localeCompare(b.node.label));
  const neighbors = [...new Map(links.map(item => [item.node.id, item.node])).values()].slice(0, 10);
  const w = canvas.clientWidth, h = canvas.clientHeight, ratio = Math.min(devicePixelRatio, 2);
  canvas.width = w * ratio;
  canvas.height = h * ratio;
  const ctx = canvas.getContext("2d");
  ctx.scale(ratio, ratio);
  const cx = w / 2, cy = h / 2;
  regions = [{ x: cx, y: cy, node }];
  for (const [index, item] of neighbors.entries()) {
    const angle = index / neighbors.length * Math.PI * 2 - Math.PI / 2;
    const x = cx + Math.cos(angle) * (w / 2 - Math.min(70, w / 4));
    const y = cy + Math.sin(angle) * (h / 2 - 28);
    regions.push({ x, y, node: item });
    ctx.strokeStyle = "#b7dbe8";
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(x, y);
    ctx.stroke();
  }
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "600 12px system-ui";
  for (const [index, point] of regions.entries()) {
    const name = point.node.label.length > 23 ? point.node.label.slice(0, 20) + "…" : point.node.label;
    const half = Math.min(72, ctx.measureText(name).width / 2 + 9);
    point.half = half;
    ctx.fillStyle = index ? "#e4f5fc" : "#007daa";
    ctx.beginPath();
    ctx.roundRect(point.x - half, point.y - 12, 2 * half, 24, 7);
    ctx.fill();
    ctx.fillStyle = index ? "#005778" : "#fff";
    ctx.fillText(name, point.x, point.y, half * 2 - 10);
  }
  $("graph-status").textContent = links.length + " relationships for " + node.label;
  $("connections").replaceChildren(button("Ask about " + node.label, () => {
    if (!$("board-choice").hidden) $("board-choice").elements.namedItem("board").value = node.id.startsWith("robo-pico:") || node.id === "board:Robo Pico" ? "robo-pico" : "maker-esp32";
    ask("What do the Cytron tutorials say about " + node.label + "?");
  }),
    ...links.map(link => {
      const details = make("details", null, "connection");
      details.append(make("summary", link.node.label + " · " + link.relation), button("Select entity", () => selectNode(link.node.id)),
        ...link.sources.flatMap(source => [make("blockquote", source.quote), sourceButton(source)]));
      return details;
    }));
}
$("network").onclick = event => {
  const rect = $("network").getBoundingClientRect();
  const hit = regions.find(item => Math.abs(item.x - (event.clientX - rect.left)) <= item.half &&
    Math.abs(item.y - (event.clientY - rect.top)) <= 13);
  if (hit) selectNode(hit.node.id);
};
new ResizeObserver(() => { if (graph && !$("graph-view").hidden) drawGraph(); }).observe($("network"));

function percent(value) { return value == null ? "—" : (value * 100).toFixed(1) + "%"; }
function table(headers, rows) {
  const wrap = make("div", null, "table-scroll");
  const node = make("table");
  const head = node.createTHead().insertRow();
  head.append(...headers.map(value => make("th", value)));
  const body = node.createTBody();
  for (const row of rows) body.insertRow().append(...row.map(value => make("td", value)));
  wrap.append(node);
  return wrap;
}
function panel(title, ...children) {
  const node = make("section", null, "panel report-panel");
  node.append(make("h2", title), ...children);
  return node;
}
async function loadEvaluation() {
  $("eval-status").textContent = "Loading the evaluation report…";
  try {
    const data = await get("/api/evaluation");
    if (data["robo-pico"]) {
      const rows = ["maker-esp32", "robo-pico"].map(board => {
        const scores = data[board];
        return [board, scores.questions, percent(scores.recall_at_5), percent(scores.citation_validity),
          scores.wrong_pins.length, scores.unanswered.length];
      });
      $("report").replaceChildren(panel("Local benchmark", table(
        ["Board", "Questions", "Held-out recall@5", "Citation validity", "Pin errors", "Unanswered"], rows)));
      $("eval-status").textContent = data.mode + " · " + data.questions + " questions · " +
        (data.passed ? "Local checks passed" : "Release blocked");
      return;
    }
    const retrieval = Object.entries(data.retrieval).map(([mode, scores]) => [
      labels[mode], percent(scores.recall_at_5), scores.mrr?.toFixed(3) ?? "—",
      percent(scores.context_recall_at_5), percent(scores.context_precision_at_5),
    ]);
    const gates = Object.entries(data.gates).map(([key, gate]) => [
      labels[key], percent(gate.actual), percent(gate.target), gate.passed ? "Pass" : "Blocked",
    ]);
    const judge = Object.entries(data.answers).map(([mode, scores]) => [
      labels[mode], percent(scores.correctness), percent(scores.evidence_supported), percent(scores.refusal_accuracy),
    ]);
    const failures = data.failures.map(failure => {
      const detail = make("details");
      detail.append(make("summary", failure.question), make("p", [
        failure.category,
        failure.retrieval?.recall_at_5 == null ? "" : "Recall@5 " + percent(failure.retrieval.recall_at_5),
        failure.answer?.reason,
      ].filter(Boolean).join(" · "), "status"));
      return detail;
    });
    const usage = data.usage;
    const latency = data.latency_ms;
    $("report").replaceChildren(
      panel(data.method === "live diagnostic" ? "Reranked diagnostic · baseline answers pending" : "Release gates", table(["Measure", "Result", "Target", "Status"], gates)),
      panel("Retrieval metrics", table(["Configuration", "Recall@5", "MRR", "RAGAS recall@5", "RAGAS precision@5"], retrieval)),
      panel("Model-judged answers", judge.length ?
        table(["Configuration", "Correctness", "Evidence support", "Refusals"], judge) :
        make("p", "Model judging has not run.", "status")),
      panel("Evaluation usage", make("p", [
        "Prompt tokens " + (usage.prompt_tokens ?? "—"), "Completion tokens " + (usage.completion_tokens ?? "—"),
        "Mean answer latency " + (latency.mean == null ? "—" : latency.mean + " ms"),
        "p95 " + (latency.p95 == null ? "—" : latency.p95 + " ms"),
        "Reported cost " + (usage.cost == null ? "—" : "$" + usage.cost.toFixed(4)),
      ].join(" · "), "status"),
      data.key_budget ? make("p", "Monthly OpenRouter spend $" + (data.key_budget.monthly_usage ?? 0).toFixed(4) +
        " of $" + data.key_budget.monthly_limit.toFixed(2), "status") : "",
      data.missing_cost_calls ? make("p", data.missing_cost_calls + " calls lacked a cost figure.", "status") : ""),
      panel("Failed questions (" + failures.length + ")", ...failures),
    );
    $("eval-status").textContent = [
      data.passed ? "Passed" : "Release blocked", data.method + " evaluation", data.questions + " questions",
      labels[data.selected], "Index " + data.version, "Commit " + data.commit.slice(0, 10),
    ].join(" · ");
  } catch (error) {
    $("eval-status").textContent = error.message;
  }
}

function route() {
  const hash = location.hash.slice(1);
  const view = views.has(hash) ? hash : "chat";
  for (const name of views) $(name + "-view").hidden = view !== name;
  for (const link of document.querySelectorAll("nav a")) {
    if (link.hash === "#" + view) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  if (view === "library") loadLibrary();
  if (view === "graph") loadGraph();
  if (view === "evaluation") loadEvaluation();
}
window.addEventListener("hashchange", route);
route();
preview(selected, false);
