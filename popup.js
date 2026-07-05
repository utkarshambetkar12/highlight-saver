// popup.js
// Renders saved highlights, handles deletion, and calls the OpenAI API
// for optional on-demand summaries.

const listEl = document.getElementById("hls-list");
const emptyStateEl = document.getElementById("hls-empty-state");
const countEl = document.getElementById("hls-count");
const itemTemplate = document.getElementById("hls-item-template");

const settingsBtn = document.getElementById("hls-settings-btn");
const settingsPanel = document.getElementById("hls-settings-panel");
const apiKeyInput = document.getElementById("hls-api-key");
const saveKeyBtn = document.getElementById("hls-save-key-btn");
const clearKeyBtn = document.getElementById("hls-clear-key-btn");
const keyStatusEl = document.getElementById("hls-key-status");

const OPENAI_MODEL = "gpt-4o-mini";

function formatDate(timestamp) {
  const d = new Date(timestamp);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" }) +
    " " + d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

function hostnameFromUrl(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function loadHighlights() {
  chrome.storage.local.get({ highlights: [] }, (data) => {
    renderList(data.highlights);
  });
}

function renderList(highlights) {
  listEl.innerHTML = "";
  countEl.textContent = highlights.length;

  if (highlights.length === 0) {
    emptyStateEl.classList.remove("hls-hidden");
    listEl.classList.add("hls-hidden");
    return;
  }

  emptyStateEl.classList.add("hls-hidden");
  listEl.classList.remove("hls-hidden");

  for (const highlight of highlights) {
    listEl.appendChild(buildItem(highlight));
  }
}

function buildItem(highlight) {
  const node = itemTemplate.content.firstElementChild.cloneNode(true);

  node.dataset.id = highlight.id;
  node.querySelector(".hls-item-text").textContent = highlight.text;

  const sourceEl = node.querySelector(".hls-item-source");
  sourceEl.textContent = hostnameFromUrl(highlight.url);
  sourceEl.title = highlight.url;

  const visitBtn = node.querySelector(".hls-visit-btn");
  visitBtn.href = highlight.url;

  node.querySelector(".hls-item-date").textContent = formatDate(highlight.timestamp);

  if (highlight.summary) {
    const summaryBox = node.querySelector(".hls-item-summary");
    summaryBox.classList.remove("hls-hidden");
    summaryBox.querySelector(".hls-summary-text").textContent = highlight.summary;
  }

  node.querySelector(".hls-delete-btn").addEventListener("click", () => {
    deleteHighlight(highlight.id);
  });

  node.querySelector(".hls-summarize-btn").addEventListener("click", (e) => {
    summarizeHighlight(highlight.id, node, e.currentTarget);
  });

  return node;
}

function deleteHighlight(id) {
  chrome.storage.local.get({ highlights: [] }, (data) => {
    const highlights = data.highlights.filter((h) => h.id !== id);
    chrome.storage.local.set({ highlights }, () => loadHighlights());
  });
}

function setSummaryOnHighlight(id, summary) {
  chrome.storage.local.get({ highlights: [] }, (data) => {
    const highlights = data.highlights.map((h) =>
      h.id === id ? { ...h, summary } : h
    );
    chrome.storage.local.set({ highlights });
  });
}

async function summarizeHighlight(id, itemNode, buttonEl) {
  chrome.storage.local.get({ openai_api_key: "" }, async (data) => {
    const apiKey = data.openai_api_key;
    if (!apiKey) {
      openSettings();
      keyStatusEl.textContent = "Add an OpenAI API key first to use Summarize.";
      keyStatusEl.style.color = "#c94a3c";
      return;
    }

    const text = itemNode.querySelector(".hls-item-text").textContent;
    const summaryBox = itemNode.querySelector(".hls-item-summary");
    const summaryTextEl = itemNode.querySelector(".hls-summary-text");

    buttonEl.disabled = true;
    buttonEl.textContent = "Summarizing…";
    summaryBox.classList.remove("hls-hidden");
    summaryTextEl.textContent = "Thinking…";

    try {
      const response = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: OPENAI_MODEL,
          messages: [
            {
              role: "system",
              content:
                "Summarize the user's highlighted text in one or two concise sentences. Do not add commentary beyond the summary.",
            },
            { role: "user", content: text },
          ],
          temperature: 0.3,
          max_tokens: 120,
        }),
      });

      if (!response.ok) {
        const errBody = await response.json().catch(() => ({}));
        throw new Error(errBody?.error?.message || `Request failed (${response.status})`);
      }

      const result = await response.json();
      const summary = result?.choices?.[0]?.message?.content?.trim() || "No summary returned.";
      summaryTextEl.textContent = summary;
      setSummaryOnHighlight(id, summary);
    } catch (err) {
      summaryTextEl.textContent = `Couldn't summarize: ${err.message}`;
    } finally {
      buttonEl.disabled = false;
      buttonEl.textContent = "Summarize";
    }
  });
}

// --- Settings panel ---

function openSettings() {
  settingsPanel.classList.remove("hls-hidden");
}

function toggleSettings() {
  settingsPanel.classList.toggle("hls-hidden");
}

function updateKeyUI(hasKey) {
  saveKeyBtn.style.display = hasKey ? "none" : "";
  clearKeyBtn.style.display = hasKey ? "" : "none";
}

function loadApiKeyIntoInput() {
  chrome.storage.local.get({ openai_api_key: "" }, (data) => {
    apiKeyInput.value = data.openai_api_key;
    updateKeyUI(!!data.openai_api_key);
  });
}

settingsBtn.addEventListener("click", toggleSettings);

saveKeyBtn.addEventListener("click", () => {
  const key = apiKeyInput.value.trim();
  if (!key) return;
  chrome.storage.local.set({ openai_api_key: key }, () => {
    keyStatusEl.style.color = "#1e7e34";
    keyStatusEl.textContent = "API key saved.";
    setTimeout(() => (keyStatusEl.textContent = ""), 2500);
    updateKeyUI(true);
  });
});

clearKeyBtn.addEventListener("click", () => {
  apiKeyInput.value = "";
  chrome.storage.local.set({ openai_api_key: "" }, () => {
    keyStatusEl.style.color = "#1e7e34";
    keyStatusEl.textContent = "API key cleared.";
    setTimeout(() => (keyStatusEl.textContent = ""), 2500);
    updateKeyUI(false);
  });
});

// --- Init ---
loadApiKeyIntoInput();
loadHighlights();

// Keep the popup in sync if highlights are added while it's open,
// or changed from another instance of the popup.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.highlights) {
    loadHighlights();
  }
});
