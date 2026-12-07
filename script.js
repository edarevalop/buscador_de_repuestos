const PAGE_SIZE = 40;
let allParts = [];
let databaseLoaded = false;
let currentPage = 1;
let currentResults = [];

const $ = (id) => document.getElementById(id);
const searchInput = $("search-input");
const statusFilter = $("status-filter");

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

  // Si cualquiera de las dos restricciones está en SÍ, el repuesto no es apto.
  if (avoid === "SI" || out === "SI") return "no-apto";
  // Solo es apto cuando ambas columnas están explícitamente en NO.
  if (avoid === "NO" && out === "NO") return "apto";
  // Vacíos o valores distintos de SÍ/NO no se consideran aptos ni no aptos.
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
 * Búsqueda por código:
 * A) exactamente 5 dígitos consecutivos.
 * B) exactamente 5 letras consecutivas.
 * C) 5 letras seguidas de uno o más dígitos.
 * D) código completo de 5 letras + 5 dígitos, con guion, espacio o sin separador.
 *
 * En cualquier otra consulta no se utiliza la columna Pieza.
 * Los números de una búsqueda normal deben aparecer literalmente
 * en la columna Descripción.
 */
function normalizePartCode(value) {
  return normalize(value).replace(/[^A-Z0-9]/g, "");
}
function getCodeSearchTerm(query) {
  const normalized = normalize(query).trim();

  // Código completo: ABCDE12345, ABCDE-12345 o ABCDE 12345.
  const fullCode = normalized.match(/^([A-Z]{5})[\s-]?(\d{5})$/);
  if (fullCode) return fullCode[1] + fullCode[2];

  // A) Cinco dígitos.
  if (/^\d{5}$/.test(normalized)) return normalized;

  // B) Cinco letras.
  if (/^[A-Z]{5}$/.test(normalized)) return normalized;

  // C) Cinco letras seguidas de uno o más dígitos.
  const lettersThenNumbers = normalized.match(/^([A-Z]{5})[\s-]?(\d+)$/);
  if (lettersThenNumbers) return lettersThenNumbers[1] + lettersThenNumbers[2];

  return null;
}
function splitSearchQuery(query) {
  const normalizedQuery = normalize(query);
  const numbers = normalizedQuery.match(/\d+/g) || [];
  const words = normalizedQuery
    .split(/[^A-Z0-9]+/)
    .filter(Boolean)
    .filter(token => !/\d/.test(token));

  return {
    words: [...new Set(words)],
    numbers: [...new Set(numbers)]
  };
}
function matchesAllWordsInDescription(part, words) {
  if (words.length === 0) return true;

  const description = normalize(getField(part, "Descripción"));
  const descriptionWords = description.match(/[A-Z0-9]+/g) || [];

  // Cada término buscado debe ser el comienzo de al menos una palabra
  // de la descripción. Los términos pueden aparecer en cualquier orden.
  return words.every(queryWord =>
    descriptionWords.some(descriptionWord => descriptionWord.startsWith(queryWord))
  );
}
function matchesAllNumbersInDescription(part, numbers) {
  if (numbers.length === 0) return true;
  const description = normalize(getField(part, "Descripción"));
  return numbers.every(number => description.includes(number));
}
function findByCodeFragment(codeFragment) {
  return allParts.filter(part =>
    normalizePartCode(getField(part, "Pieza")).includes(codeFragment)
  );
}

async function loadDatabase() {
  try {
    const response = await fetch("repuestos.csv");
    if (!response.ok) throw new Error("No se encontró repuestos.csv");
    const csvText = await response.text();
    const parsed = Papa.parse(csvText, { header: true, skipEmptyLines: "greedy" });
    if (parsed.errors.length) console.warn("Advertencias al leer CSV:", parsed.errors);
    allParts = parsed.data.filter(row => Object.values(row).some(value => clean(value)));
    databaseLoaded = true;
    $("database-status").textContent = `${allParts.length.toLocaleString("es-CO")} registros cargados`;
    runSearch();
  } catch (error) {
    $("database-status").textContent = "No se pudo cargar la base de datos";
    $("results").innerHTML = `<div class="empty">${escapeHtml(error.message)}. Comprueba que repuestos.csv esté junto a index.html.</div>`;
    $("result-count").textContent = "Error al cargar los datos";
  }
}

function runSearch() {
  if (!databaseLoaded) return;
  const query = searchInput.value.trim();
  let candidates;

  if (!query) {
    candidates = allParts;
  } else {
    const codeFragment = getCodeSearchTerm(query);

    if (codeFragment) {
      // Si coincide con un formato de código permitido, se busca solo en Pieza.
      candidates = findByCodeFragment(codeFragment);
    } else {
      // En búsquedas normales, todos los términos deben coincidir con
      // el comienzo de alguna palabra de la columna Descripción.
      // Los números deben aparecer literalmente en esa misma descripción.
      // La columna Pieza solo se consulta cuando se reconoce un formato de código.
      const { numbers, words } = splitSearchQuery(query);

      candidates = allParts.filter(item =>
        matchesAllWordsInDescription(item, words) &&
        matchesAllNumbersInDescription(item, numbers)
      );
    }
  }

  const selectedStatus = statusFilter.value;
  currentResults = candidates.filter(item => {
    const status = classify(item);
    const statusOK =
      selectedStatus === "todos" ||
      (selectedStatus === "aptos" && status === "apto") ||
      (selectedStatus === "no-aptos" && status === "no-apto") ||
      (selectedStatus === "desconocidos" && status === "desconocido");
    return statusOK;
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
    ? `Mostrando ${start + 1}–${Math.min(start + PAGE_SIZE, total)}. Puedes buscar por descripción o mediante los formatos de código admitidos.`
    : "No encontramos repuestos con esos criterios. Prueba otras palabras o verifica el código.";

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
$("clear-button").addEventListener("click", () => {
  searchInput.value = "";
  statusFilter.value = "todos";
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
