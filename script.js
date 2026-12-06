const PAGE_SIZE = 40;
let allParts = [];
let fuse = null;
let currentPage = 1;
let currentResults = [];

const $ = (id) => document.getElementById(id);
const searchInput = $("search-input");
const statusFilter = $("status-filter");
const lineFilter = $("line-filter");

function clean(value) {
  return String(value ?? "").trim();
}
function normalize(value) {
  return clean(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
}
function getField(part, wanted) {
  const target = normalize(wanted);
  const key = Object.keys(part).find(k => normalize(k) === target);
  return key ? clean(part[key]) : "";
}
function classify(part) {
  const avoid = normalize(getField(part, "Evitar nuevos pedidos"));
  const out = normalize(getField(part, "Fuera de servicio"));
  if (!avoid || !out) return "desconocido";
  if (avoid === "NO" && out === "NO") return "apto";
  if (avoid === "SI" || out === "SI") return "no-apto";
  return "desconocido";
}
function displayValue(value) {
  return clean(value) || "No especificado";
}
function escapeHtml(value) {
  return clean(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[char]));
}

/*
 * Regla numérica estricta:
 * - Se extraen todos los grupos de dígitos escritos por el usuario.
 * - Cada grupo debe aparecer literalmente en la descripción O en el código.
 * - La búsqueda aproximada de Fuse.js se utiliza solamente para las palabras.
 * Ejemplo: "tornillo BCC 12x10" exige que "12" y "10" aparezcan en
 * la descripción o en el código; no basta con que Fuse.js considere
 * que el resultado es parecido.
 */
function splitSearchQuery(query) {
  const normalizedQuery = normalize(query);
  const numbers = normalizedQuery.match(/\d+/g) || [];
  const words = normalizedQuery
    .split(/\s+/)
    .filter(Boolean)
    .filter(token => !/\d/.test(token));
  return { numbers: [...new Set(numbers)], words };
}
function matchesAllNumbers(part, numbers) {
  if (numbers.length === 0) return true;
  const description = normalize(getField(part, "Descripción"));
  const code = normalize(getField(part, "Pieza"));
  return numbers.every(number => description.includes(number) || code.includes(number));
}

async function loadDatabase() {
  try {
    const response = await fetch("repuestos.csv");
    if (!response.ok) throw new Error("No se encontró repuestos.csv");
    const csvText = await response.text();
    const parsed = Papa.parse(csvText, { header: true, skipEmptyLines: "greedy" });
    if (parsed.errors.length) console.warn("Advertencias al leer CSV:", parsed.errors);
    allParts = parsed.data.filter(row => Object.values(row).some(value => clean(value)));
    fuse = new Fuse(allParts, {
      keys: [
        { name: "Pieza", weight: 0.45 },
        { name: "Descripción", weight: 0.35 },
        { name: "Proveedor sugerido", weight: 0.08 },
        { name: "Descripción larga", weight: 0.12 }
      ],
      threshold: 0.32,
      ignoreLocation: true,
      minMatchCharLength: 2,
      includeScore: true
    });
    $("database-status").textContent = `${allParts.length.toLocaleString("es-CO")} registros cargados`;
    populateLines();
    runSearch();
  } catch (error) {
    $("database-status").textContent = "No se pudo cargar la base de datos";
    $("results").innerHTML = `<div class="empty">${escapeHtml(error.message)}. Comprueba que repuestos.csv esté junto a index.html.</div>`;
    $("result-count").textContent = "Error al cargar los datos";
  }
}

function populateLines() {
  const lines = [...new Set(allParts.map(p => getField(p, "Línea de Producto")).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "es"));
  for (const line of lines) {
    const option = document.createElement("option");
    option.value = line;
    option.textContent = line;
    lineFilter.appendChild(option);
  }
}

function runSearch() {
  if (!fuse) return;
  const query = searchInput.value.trim();
  const { numbers, words } = splitSearchQuery(query);
  let candidates;

  if (!query) {
    candidates = allParts;
  } else if (words.length > 0) {
    // Primero se buscan las palabras con Fuse.js.
    candidates = fuse.search(words.join(" ")).map(result => result.item);
  } else {
    // Si el usuario escribió solamente números/códigos, no se aplica fuzzy.
    candidates = allParts;
  }

  // Los dígitos son obligatorios y deben coincidir literalmente.
  candidates = candidates.filter(item => matchesAllNumbers(item, numbers));

  const selectedStatus = statusFilter.value;
  const selectedLine = lineFilter.value;
  currentResults = candidates.filter(item => {
    const status = classify(item);
    const line = getField(item, "Línea de Producto");
    const statusOK = selectedStatus === "todos" || status === selectedStatus;
    const lineOK = !selectedLine || line === selectedLine;
    return statusOK && lineOK;
  });

  currentPage = 1;
  renderResults();
}

function renderResults() {
  const total = currentResults.length;
  const start = (currentPage - 1) * PAGE_SIZE;
  const pageItems = currentResults.slice(start, start + PAGE_SIZE);
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  $("result-count").textContent = `${total.toLocaleString("es-CO")} resultados encontrados`;
  $("result-note").textContent = total
    ? `Mostrando ${start + 1}–${Math.min(start + PAGE_SIZE, total)}. Los números deben coincidir con la descripción o el código.`
    : "No encontramos repuestos con esos criterios. Prueba otras palabras o verifica los números.";

  $("results").innerHTML = pageItems.length
    ? pageItems.map(renderCard).join("")
    : `<div class="empty">No hay resultados para mostrar.</div>`;

  $("page-label").textContent = `Página ${currentPage} de ${totalPages}`;
  $("prev-button").disabled = currentPage <= 1;
  $("next-button").disabled = currentPage >= totalPages;
}

function renderCard(part) {
  const status = classify(part);
  const code = getField(part, "Pieza");
  const description = getField(part, "Descripción");
  const statusLabel = status === "apto" ? "APTO" : status === "no-apto" ? "NO APTO" : "ESTADO DESCONOCIDO";
  const statusClass = status === "apto" ? "good" : status === "no-apto" ? "bad" : "unknown";

  return `<article class="card">
    <div class="card-top">
      <span class="code">${escapeHtml(displayValue(code))}</span>
      <button class="copy" type="button" data-copy="${escapeHtml(code)}">Copiar código</button>
    </div>
    <div class="description">${escapeHtml(displayValue(description))}</div>
    <div class="pills">
      <span class="pill ${statusClass}">${statusLabel}</span>
      <span class="pill">UDM: ${escapeHtml(displayValue(getField(part, "UDM")))}</span>
    </div>
    <div class="details">
      <div>Proveedor: <b>${escapeHtml(displayValue(getField(part, "Proveedor sugerido")))}</b></div>
      <div>Línea: <b>${escapeHtml(displayValue(getField(part, "Línea de Producto")))}</b></div>
      <div>Evitar nuevos pedidos: <b>${escapeHtml(displayValue(getField(part, "Evitar nuevos pedidos")))}</b></div>
      <div>Fuera de servicio: <b>${escapeHtml(displayValue(getField(part, "Fuera de servicio")))}</b></div>
      <div>Tipo de artículo: <b>${escapeHtml(displayValue(getField(part, "Tipo de Artículo (cont.)")))}</b></div>
      <div>Tenencia obligatoria: <b>${escapeHtml(displayValue(getField(part, "Tenencia Obligatoria")))}</b></div>
    </div>
  </article>`;
}

$("results").addEventListener("click", async event => {
  const button = event.target.closest("[data-copy]");
  if (!button) return;
  try {
    await navigator.clipboard.writeText(button.dataset.copy);
    const oldText = button.textContent;
    button.textContent = "¡Copiado!";
    setTimeout(() => button.textContent = oldText, 1000);
  } catch {
    button.textContent = "No se pudo copiar";
  }
});

searchInput.addEventListener("input", runSearch);
statusFilter.addEventListener("change", runSearch);
lineFilter.addEventListener("change", runSearch);
$("clear-button").addEventListener("click", () => {
  searchInput.value = "";
  statusFilter.value = "todos";
  lineFilter.value = "";
  runSearch();
});
$("prev-button").addEventListener("click", () => {
  if (currentPage > 1) { currentPage--; renderResults(); window.scrollTo({ top: 0, behavior: "smooth" }); }
});
$("next-button").addEventListener("click", () => {
  if (currentPage < Math.ceil(currentResults.length / PAGE_SIZE)) {
    currentPage++; renderResults(); window.scrollTo({ top: 0, behavior: "smooth" });
  }
});

loadDatabase();
