const PAGE_SIZE = 40;
const SAVED_LIST_STORAGE_KEY = "buscador-repuestos-lista-v1";

let allParts = [];
let databaseLoaded = false;
let currentPage = 1;
let currentResults = [];
let savedParts = loadSavedList();
let draggedSavedId = null;

const $ = (id) => document.getElementById(id);
const searchInput = $("search-input");
const statusFilter = $("status-filter");
const savedListElement = $("saved-list");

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

  if (avoid === "SI" || out === "SI") return "no-apto";
  if (avoid === "NO" && out === "NO") return "apto";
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

/* Búsqueda por código: 5 dígitos, 5 letras o 5 letras + números. */
function normalizePartCode(value) {
  return normalize(value).replace(/[^A-Z0-9]/g, "");
}
function getCodeSearchTerm(query) {
  const normalized = normalize(query).trim();
  const fullCode = normalized.match(/^([A-Z]{5})[\s-]?(\d{5})$/);
  if (fullCode) return fullCode[1] + fullCode[2];
  if (/^\d{5}$/.test(normalized)) return normalized;
  if (/^[A-Z]{5}$/.test(normalized)) return normalized;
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
  // Cada término puede aparecer en cualquier segmento de una palabra,
  // no necesariamente al principio. Ej.: ORNIL coincide con TORNILLO.
  return words.every(queryWord =>
    descriptionWords.some(descriptionWord => descriptionWord.includes(queryWord))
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

function makePartId(code, description) {
  return `${normalizePartCode(code)}|${normalize(description)}`;
}
function loadSavedList() {
  try {
    const stored = JSON.parse(localStorage.getItem(SAVED_LIST_STORAGE_KEY) || "[]");
    if (!Array.isArray(stored)) return [];
    return stored
      .filter(item => item && typeof item === "object")
      .map(item => ({
        id: clean(item.id) || makePartId(item.code, item.description),
        code: clean(item.code),
        description: clean(item.description),
        status: ["apto", "no-apto", "desconocido"].includes(item.status) ? item.status : "desconocido"
      }));
  } catch (error) {
    console.warn("No se pudo recuperar la lista guardada:", error);
    return [];
  }
}
function persistSavedList() {
  try {
    localStorage.setItem(SAVED_LIST_STORAGE_KEY, JSON.stringify(savedParts));
  } catch (error) {
    console.warn("No se pudo guardar la lista en este navegador:", error);
  }
}
function isPartSaved(part) {
  return savedParts.some(item => item.id === makePartId(getField(part, "Pieza"), getField(part, "Descripción")));
}
function addPartToList(part) {
  const code = getField(part, "Pieza");
  const description = getField(part, "Descripción");
  const id = makePartId(code, description);
  if (savedParts.some(item => item.id === id)) return;

  savedParts.push({ id, code, description, status: classify(part) });
  persistSavedList();
  renderSavedList();
  renderResults();
}

async function copyText(text) {
  const value = String(text ?? "");
  if (!value) return false;

  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch (error) {
    console.warn("El portapapeles moderno no está disponible:", error);
  }

  // Alternativa para navegadores que no permiten Clipboard API.
  const temporaryInput = document.createElement("textarea");
  temporaryInput.value = value;
  temporaryInput.setAttribute("readonly", "");
  temporaryInput.style.position = "fixed";
  temporaryInput.style.opacity = "0";
  document.body.appendChild(temporaryInput);
  temporaryInput.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch (error) {
    console.warn("No se pudo copiar el texto:", error);
  }
  temporaryInput.remove();
  return copied;
}
async function copyFromButton(button, value, successText = "¡Copiado!") {
  const originalText = button.textContent;
  const copied = await copyText(value);
  button.textContent = copied ? successText : "No se pudo copiar";
  button.classList.toggle("copy-success", copied);
  window.setTimeout(() => {
    button.textContent = originalText;
    button.classList.remove("copy-success");
  }, 1100);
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
    renderSavedList();
  } catch (error) {
    $("database-status").textContent = "No se pudo cargar la base de datos";
    $("results").innerHTML = `<div class="empty">${escapeHtml(error.message)}. Comprueba que repuestos.csv esté junto a index.html.</div>`;
    $("result-count").textContent = "Error al cargar los datos";
    renderSavedList();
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
      candidates = findByCodeFragment(codeFragment);
    } else {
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
    return selectedStatus === "todos" ||
      (selectedStatus === "aptos" && status === "apto") ||
      (selectedStatus === "no-aptos" && status === "no-apto") ||
      (selectedStatus === "desconocidos" && status === "desconocido");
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
    ? `Mostrando ${start + 1}–${Math.min(start + PAGE_SIZE, total)} de ${total.toLocaleString("es-CO")}.`
    : "No encontramos repuestos con esos criterios. Prueba otras palabras o verifica el código.";

  $("results").innerHTML = pageItems.length
    ? pageItems.map(renderResultRow).join("")
    : `<div class="empty">No hay resultados para mostrar.</div>`;

  $("page-label").textContent = `Página ${currentPage} de ${totalPages}`;
  $("prev-button").disabled = currentPage <= 1;
  $("next-button").disabled = currentPage >= totalPages;
}

function renderResultRow(part) {
  const status = classify(part);
  const code = getField(part, "Pieza");
  const description = getField(part, "Descripción");
  const statusLabel = status === "apto" ? "APTO" : status === "no-apto" ? "NO APTO" : "DESCONOCIDO";
  const statusClass = status === "apto" ? "good" : status === "no-apto" ? "bad" : "unknown";
  const alreadySaved = isPartSaved(part);

  return `<article class="result-row">
    <span class="code" title="${escapeHtml(code)}">${escapeHtml(displayValue(code))}</span>
    <span class="description" title="${escapeHtml(description)}">${escapeHtml(displayValue(description))}</span>
    <span class="pill ${statusClass}">${statusLabel}</span>
    <div class="result-actions">
      <button class="copy-button secondary" type="button" data-copy-result="${escapeHtml(code)}" title="Copiar código">Copiar</button>
      <button class="add-button" type="button" data-add-id="${escapeHtml(makePartId(code, description))}" ${alreadySaved ? "disabled" : ""}>${alreadySaved ? "En lista" : "+ Agregar"}</button>
    </div>
  </article>`;
}

function renderSavedList() {
  $("saved-count").textContent = `${savedParts.length.toLocaleString("es-CO")} ${savedParts.length === 1 ? "repuesto guardado" : "repuestos guardados"}`;
  $("clear-list-button").disabled = savedParts.length === 0;

  savedListElement.innerHTML = savedParts.length
    ? savedParts.map((item, index) => renderSavedItem(item, index)).join("")
    : `<div class="saved-empty">Todavía no has agregado repuestos.</div>`;
}

function renderSavedItem(item, index) {
  const statusLabel = item.status === "apto" ? "APTO" : item.status === "no-apto" ? "NO APTO" : "DESCONOCIDO";
  const statusClass = item.status === "apto" ? "good" : item.status === "no-apto" ? "bad" : "unknown";
  return `<article class="saved-item" draggable="true" data-saved-id="${escapeHtml(item.id)}">
    <div class="saved-item-main">
      <span class="drag-handle" aria-hidden="true" title="Arrastra para reordenar">⠿</span>
      <div class="saved-item-text">
        <strong title="${escapeHtml(item.code)}">${escapeHtml(displayValue(item.code))}</strong>
        <span title="${escapeHtml(item.description)}">${escapeHtml(displayValue(item.description))}</span>
      </div>
      <span class="pill ${statusClass} saved-status">${statusLabel}</span>
    </div>
    <div class="saved-item-actions">
      <button class="small-action secondary" type="button" data-copy-saved="code" data-saved-id="${escapeHtml(item.id)}">Copiar código</button>
      <button class="small-action secondary" type="button" data-copy-saved="description" data-saved-id="${escapeHtml(item.id)}">Copiar nombre</button>
      <button class="small-action remove-action" type="button" data-remove-saved="${escapeHtml(item.id)}">Quitar</button>
      <div class="move-actions" aria-label="Cambiar posición">
        <button class="move-button secondary" type="button" data-move-saved="up" data-saved-id="${escapeHtml(item.id)}" aria-label="Mover hacia arriba" ${index === 0 ? "disabled" : ""}>↑</button>
        <button class="move-button secondary" type="button" data-move-saved="down" data-saved-id="${escapeHtml(item.id)}" aria-label="Mover hacia abajo" ${index === savedParts.length - 1 ? "disabled" : ""}>↓</button>
      </div>
    </div>
  </article>`;
}

$("results").addEventListener("click", async event => {
  const copyButton = event.target.closest("[data-copy-result]");
  if (copyButton) {
    await copyFromButton(copyButton, copyButton.dataset.copyResult);
    return;
  }

  const addButton = event.target.closest("[data-add-id]");
  if (addButton && !addButton.disabled) {
    const selectedPart = allParts.find(part =>
      makePartId(getField(part, "Pieza"), getField(part, "Descripción")) === addButton.dataset.addId
    );
    if (selectedPart) addPartToList(selectedPart);
  }
});

savedListElement.addEventListener("click", async event => {
  const copyButton = event.target.closest("[data-copy-saved]");
  if (copyButton) {
    const item = savedParts.find(saved => saved.id === copyButton.dataset.savedId);
    if (!item) return;
    const value = copyButton.dataset.copySaved === "code" ? item.code : item.description;
    await copyFromButton(copyButton, value);
    return;
  }

  const removeButton = event.target.closest("[data-remove-saved]");
  if (removeButton) {
    savedParts = savedParts.filter(item => item.id !== removeButton.dataset.removeSaved);
    persistSavedList();
    renderSavedList();
    renderResults();
    return;
  }

  const moveButton = event.target.closest("[data-move-saved]");
  if (moveButton) {
    const index = savedParts.findIndex(item => item.id === moveButton.dataset.savedId);
    const targetIndex = moveButton.dataset.moveSaved === "up" ? index - 1 : index + 1;
    if (index >= 0 && targetIndex >= 0 && targetIndex < savedParts.length) {
      [savedParts[index], savedParts[targetIndex]] = [savedParts[targetIndex], savedParts[index]];
      persistSavedList();
      renderSavedList();
    }
  }
});

$("clear-list-button").addEventListener("click", () => {
  if (savedParts.length === 0) return;
  savedParts = [];
  persistSavedList();
  renderSavedList();
  renderResults();
});

savedListElement.addEventListener("dragstart", event => {
  const itemElement = event.target.closest(".saved-item");
  if (!itemElement) return;
  draggedSavedId = itemElement.dataset.savedId;
  itemElement.classList.add("dragging");
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", draggedSavedId);
  }
});
savedListElement.addEventListener("dragover", event => {
  const targetElement = event.target.closest(".saved-item");
  if (!draggedSavedId || !targetElement || targetElement.dataset.savedId === draggedSavedId) return;
  event.preventDefault();
  savedListElement.querySelectorAll(".drop-target").forEach(element => element.classList.remove("drop-target"));
  targetElement.classList.add("drop-target");
  if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
});
savedListElement.addEventListener("dragleave", event => {
  const targetElement = event.target.closest(".saved-item");
  if (targetElement && !targetElement.contains(event.relatedTarget)) targetElement.classList.remove("drop-target");
});
savedListElement.addEventListener("drop", event => {
  const targetElement = event.target.closest(".saved-item");
  if (!draggedSavedId || !targetElement) return;
  event.preventDefault();
  const fromIndex = savedParts.findIndex(item => item.id === draggedSavedId);
  let toIndex = savedParts.findIndex(item => item.id === targetElement.dataset.savedId);
  if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;

  const rect = targetElement.getBoundingClientRect();
  if (event.clientY > rect.top + rect.height / 2) toIndex += 1;
  const [movedItem] = savedParts.splice(fromIndex, 1);
  if (fromIndex < toIndex) toIndex -= 1;
  savedParts.splice(Math.max(0, Math.min(toIndex, savedParts.length)), 0, movedItem);
  draggedSavedId = null;
  persistSavedList();
  renderSavedList();
});
savedListElement.addEventListener("dragend", () => {
  draggedSavedId = null;
  savedListElement.querySelectorAll(".dragging, .drop-target").forEach(element => {
    element.classList.remove("dragging", "drop-target");
  });
});

searchInput.addEventListener("input", runSearch);
statusFilter.addEventListener("change", runSearch);
$("clear-button").addEventListener("click", () => {
  searchInput.value = "";
  statusFilter.value = "todos";
  runSearch();
});
$("prev-button").addEventListener("click", () => {
  if (currentPage > 1) {
    currentPage--;
    renderResults();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
});
$("next-button").addEventListener("click", () => {
  if (currentPage < Math.ceil(currentResults.length / PAGE_SIZE)) {
    currentPage++;
    renderResults();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
});

renderSavedList();
loadDatabase();
