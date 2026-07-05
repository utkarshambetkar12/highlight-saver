(function () {
  const BUBBLE_ID = "hls-save-bubble";
  let bubbleEl = null;
  let currentRange = null;
  let hideTimeout = null;

  // Wraps chrome.storage.local.get/set so that "Extension context invalidated"
  // errors (triggered when the extension is reloaded mid-session) are caught
  // silently instead of surfacing as uncaught exceptions.
  function storageGet(defaults, cb) {
    try { chrome.storage.local.get(defaults, cb); } catch { /* context gone */ }
  }
  function storageSet(obj, cb) {
    try { chrome.storage.local.set(obj, cb); } catch { /* context gone */ }
  }

  // --- URL normalisation (ignore hash, trailing slash) ---

  function normaliseUrl(url) {
    try {
      const u = new URL(url);
      u.hash = "";
      let path = u.pathname.replace(/\/+$/, "") || "/";
      return u.origin + path + u.search;
    } catch {
      return url;
    }
  }

  // --- XPath helpers ---

  function getXPath(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      const siblings = Array.from(node.parentNode.childNodes).filter(
        (n) => n.nodeType === Node.TEXT_NODE
      );
      const idx = siblings.indexOf(node) + 1;
      return `${getXPath(node.parentNode)}/text()[${idx}]`;
    }
    if (node === document.documentElement) return "/html";
    if (node === document.body) return "/html/body";
    if (!node.parentNode || node.parentNode === document) return "";
    const tag = node.tagName.toLowerCase();
    const siblings = Array.from(node.parentNode.children).filter(
      (el) => el.tagName === node.tagName
    );
    const idx = siblings.indexOf(node) + 1;
    return `${getXPath(node.parentNode)}/${tag}[${idx}]`;
  }

  function xpathToNode(xpath) {
    try {
      const result = document.evaluate(
        xpath,
        document,
        null,
        XPathResult.FIRST_ORDERED_NODE_TYPE,
        null
      );
      return result.singleNodeValue;
    } catch (e) {
      console.warn("[HLS] XPath eval failed:", xpath, e.message);
      return null;
    }
  }

  function rangeFromData(data) {
    const startNode = xpathToNode(data.startXPath);
    const endNode = xpathToNode(data.endXPath);
    if (!startNode || !endNode) return null;
    try {
      const range = document.createRange();
      range.setStart(startNode, data.startOffset);
      range.setEnd(endNode, data.endOffset);
      if (range.collapsed) return null;
      return range;
    } catch (e) {
      console.warn("[HLS] createRange failed:", e.message);
      return null;
    }
  }

  // Walk all text nodes and fuzzy-find `text` by normalising whitespace.
  function fuzzyFindRange(text) {
    const needle = text.replace(/\s+/g, " ").trim();

    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT,
      {
        acceptNode(node) {
          const parent = node.parentElement;
          if (!parent) return NodeFilter.FILTER_REJECT;
          // Skip script/style
          const tag = parent.tagName.toUpperCase();
          if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT")
            return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        },
      }
    );

    const nodes = [];
    let combined = "";
    let node;
    while ((node = walker.nextNode())) {
      nodes.push({ node, start: combined.length });
      combined += node.textContent;
    }

    // Normalise the combined text the same way.
    const normCombined = combined.replace(/\s+/g, " ");
    const idx = normCombined.indexOf(needle);
    if (idx === -1) return null;

    const end = idx + needle.length;

    // Map normalised offsets back to raw offsets in the node list.
    // normCombined[i] corresponds to combined[i] because we only collapse
    // runs of whitespace — a simple char-by-char walk is the safest mapping.
    function normToRaw(normIdx) {
      let norm = 0, raw = 0;
      while (raw < combined.length && norm < normIdx) {
        if (/\s/.test(combined[raw])) {
          // skip the rest of this whitespace run in raw
          while (raw < combined.length && /\s/.test(combined[raw])) raw++;
          norm++; // one space in normalised form
        } else {
          raw++;
          norm++;
        }
      }
      return raw;
    }

    const rawStart = normToRaw(idx);
    const rawEnd = normToRaw(end);

    let startNode, startOffset, endNode, endOffset;
    for (const { node: n, start } of nodes) {
      const nodeEnd = start + n.textContent.length;
      if (!startNode && nodeEnd > rawStart) {
        startNode = n;
        startOffset = rawStart - start;
      }
      if (!endNode && nodeEnd >= rawEnd) {
        endNode = n;
        endOffset = rawEnd - start;
        break;
      }
    }

    if (!startNode || !endNode) return null;
    try {
      const range = document.createRange();
      range.setStart(startNode, Math.max(0, startOffset));
      range.setEnd(endNode, Math.min(endNode.textContent.length, endOffset));
      if (range.collapsed) return null;
      return range;
    } catch {
      return null;
    }
  }

  // --- Highlight rendering ---

  let lastSavedHighlight = null; // track most recently saved highlight for inline summarize

  function getBubble() {
    // Recreate if the cached element is stale (missing expected structure).
    if (bubbleEl && !bubbleEl.querySelector(".hls-bubble-label")) {
      bubbleEl.remove();
      bubbleEl = null;
    }
    if (bubbleEl) return bubbleEl;
    bubbleEl = document.createElement("div");
    bubbleEl.id = BUBBLE_ID;
    bubbleEl.innerHTML = `
      <div class="hls-bubble-top">
        <span class="hls-dot"></span>
        <span class="hls-bubble-label">Save Highlight?</span>
        <button class="hls-inline-sum-btn" style="display:none">✦ Summarize</button>
        <button class="hls-inline-del-btn" style="display:none">✕ Delete</button>
      </div>
      <div class="hls-bubble-body" style="display:none"></div>
    `;
    document.documentElement.appendChild(bubbleEl);

    const top = bubbleEl.querySelector(".hls-bubble-top");
    top.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    top.addEventListener("click", (e) => {
      if (e.target.closest(".hls-inline-sum-btn") || e.target.closest(".hls-inline-del-btn")) return;
      onSaveClicked();
    });

    bubbleEl.querySelector(".hls-inline-sum-btn").addEventListener("click", onInlineSummarize);
    bubbleEl.querySelector(".hls-inline-del-btn").addEventListener("click", onInlineDelete);
    return bubbleEl;
  }

  function positionBubble(rect) {
    const bubble = getBubble();
    const top = window.scrollY + rect.top - bubble.offsetHeight - 8;
    const left =
      window.scrollX + rect.left + rect.width / 2 - bubble.offsetWidth / 2;
    bubble.style.top = `${Math.max(window.scrollY + 4, top)}px`;
    bubble.style.left = `${Math.max(window.scrollX + 4, left)}px`;
  }

  function showBubble(rect) {
    const bubble = getBubble();
    bubble.classList.remove("hls-saved");
    bubble.querySelector(".hls-bubble-label").textContent = "Save Highlight?";
    bubble.querySelector(".hls-inline-sum-btn").style.display = "none";
    bubble.querySelector(".hls-inline-del-btn").style.display = "none";
    bubble.querySelector(".hls-bubble-body").style.display = "none";
    bubble.querySelector(".hls-bubble-body").innerHTML = "";
    bubble.classList.add("hls-visible");
    positionBubble(rect);
    requestAnimationFrame(() => positionBubble(rect));
  }

  function hideBubble() {
    if (!bubbleEl) return;
    bubbleEl.classList.remove("hls-visible");
    currentRange = null;
  }

  function scheduleHide() {
    clearTimeout(hideTimeout);
    hideTimeout = setTimeout(hideBubble, 4000);
  }

  async function onInlineSummarize() {
    if (!lastSavedHighlight) return;
    const bubble = getBubble();
    const sumBtn = bubble.querySelector(".hls-inline-sum-btn");
    const body = bubble.querySelector(".hls-bubble-body");

    sumBtn.disabled = true;
    body.style.display = "flex";
    body.innerHTML = `<span class="hls-spinner"></span><span>Summarizing…</span>`;
    clearTimeout(hideTimeout); // don't hide while working

    chrome.storage.local.get({ openai_api_key: "" }, async (data) => {
      const apiKey = data.openai_api_key;
      if (!apiKey) {
        body.innerHTML = `<span class="hls-body-error">No API key — add one in the popup (⚙).</span>`;
        hideTimeout = setTimeout(hideBubble, 4000);
        sumBtn.disabled = false;
        return;
      }

      try {
        const resp = await fetch("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: "gpt-4o-mini",
            messages: [
              {
                role: "system",
                content:
                  "Summarize the user's highlighted text in one or two concise sentences. No commentary beyond the summary.",
              },
              { role: "user", content: lastSavedHighlight.text },
            ],
            temperature: 0.3,
            max_tokens: 120,
          }),
        });

        if (!resp.ok) {
          const err = await resp.json().catch(() => ({}));
          throw new Error(err?.error?.message || `Error ${resp.status}`);
        }

        const result = await resp.json();
        const summary =
          result?.choices?.[0]?.message?.content?.trim() || "No summary returned.";

        body.innerHTML = `<span>${summary}</span>`;
        sumBtn.style.display = "none";
        hideTimeout = setTimeout(hideBubble, 8000);

        // Persist summary so popup shows it too.
        chrome.storage.local.get({ highlights: [] }, (d) => {
          const updated = d.highlights.map((h) =>
            h.id === lastSavedHighlight.id ? { ...h, summary } : h
          );
          chrome.storage.local.set({ highlights: updated });
        });
      } catch (e) {
        body.innerHTML = `<span class="hls-body-error">Error: ${e.message}</span>`;
        sumBtn.disabled = false;
        hideTimeout = setTimeout(hideBubble, 4000);
      }
    });
  }

  // Declared here so onInlineDelete (below) and the restore section both share it.
  const restoredIds = new Set();

  function onInlineDelete() {
    if (!lastSavedHighlight) return;
    const id = lastSavedHighlight.id;

    // Remove all <mark> elements for this highlight from the DOM and unwrap their text.
    document.querySelectorAll(`mark.hls-highlight[data-hls-id="${id}"]`).forEach((mark) => {
      const parent = mark.parentNode;
      while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
      parent.removeChild(mark);
      parent.normalize();
    });

    chrome.storage.local.get({ highlights: [] }, (data) => {
      const highlights = data.highlights.filter((h) => h.id !== id);
      chrome.storage.local.set({ highlights });
    });

    restoredIds.delete(id);
    lastSavedHighlight = null;
    hideBubble();
  }

  // Collect all text nodes that fall (even partially) inside `range`.
  function getTextNodesInRange(range) {
    const ancestor =
      range.commonAncestorContainer.nodeType === Node.TEXT_NODE
        ? range.commonAncestorContainer.parentNode
        : range.commonAncestorContainer;

    const walker = document.createTreeWalker(ancestor, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        return range.intersectsNode(node)
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_REJECT;
      },
    });

    const nodes = [];
    let node;
    while ((node = walker.nextNode())) {
      const start = node === range.startContainer ? range.startOffset : 0;
      const end =
        node === range.endContainer ? range.endOffset : node.textContent.length;
      if (start < end) nodes.push({ node, start, end });
    }
    return nodes;
  }

  // Wrap each text node in the range with its own <mark> so cross-element
  // selections (spanning <div>, <p>, etc.) are always highlighted correctly.
  function wrapRangeWithHighlight(range, id) {
    try {
      const textNodes = getTextNodesInRange(range);
      if (textNodes.length === 0) return false;

      for (const { node, start, end } of textNodes) {
        // Split off any trailing text after the selection end.
        if (end < node.textContent.length) node.splitText(end);
        // Split off any leading text before the selection start.
        const target = start > 0 ? node.splitText(start) : node;

        const mark = document.createElement("mark");
        mark.className = "hls-highlight";
        if (id) mark.dataset.hlsId = id;
        target.parentNode.insertBefore(mark, target);
        mark.appendChild(target);
      }
      return true;
    } catch (e) {
      console.warn("[HLS] wrapRangeWithHighlight failed:", e.message);
      return false;
    }
  }

  // --- Save ---

  function onSaveClicked() {
    if (!currentRange) return;
    const text = currentRange.toString().trim();
    if (!text) return;

    let rangeData = null;
    try {
      rangeData = {
        startXPath: getXPath(currentRange.startContainer),
        startOffset: currentRange.startOffset,
        endXPath: getXPath(currentRange.endContainer),
        endOffset: currentRange.endOffset,
      };
      console.log("[HLS] Saved rangeData:", rangeData);
    } catch (e) {
      console.warn("[HLS] Could not capture rangeData:", e.message);
    }

    // Clone range NOW before the async storage call, in case it gets cleared.
    const rangeClone = currentRange.cloneRange();

    const highlight = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
      text,
      url: window.location.href,
      title: document.title || window.location.hostname,
      timestamp: Date.now(),
      rangeData,
    };

    chrome.storage.local.get({ highlights: [] }, (data) => {
      const highlights = data.highlights;
      highlights.unshift(highlight);
      chrome.storage.local.set({ highlights }, () => {
        lastSavedHighlight = highlight;
        const bubble = getBubble();
        bubble.classList.add("hls-saved");
        bubble.querySelector(".hls-bubble-label").textContent = "Saved!";
        bubble.querySelector(".hls-inline-sum-btn").style.display = "";
        bubble.querySelector(".hls-inline-sum-btn").disabled = false;
        bubble.querySelector(".hls-inline-del-btn").style.display = "";
        wrapRangeWithHighlight(rangeClone, highlight.id);
        window.getSelection().removeAllRanges();
        // Give the user time to click Summarize; fall back to hiding after 6s.
        clearTimeout(hideTimeout);
        hideTimeout = setTimeout(hideBubble, 6000);
      });
    });
  }

  // --- Restore highlights on load ---

  function tryRestoreOne(h) {
    if (restoredIds.has(h.id)) return true;

    // Skip if already marked in the DOM (e.g. double-call).
    if (document.querySelector(`mark[data-hls-id="${h.id}"]`)) {
      restoredIds.add(h.id);
      return true;
    }

    let range = null;

    if (h.rangeData) {
      range = rangeFromData(h.rangeData);
      if (range) console.log("[HLS] XPath restore succeeded for:", h.id);
      else console.log("[HLS] XPath restore failed, trying fuzzy for:", h.id);
    }

    if (!range) {
      range = fuzzyFindRange(h.text);
      if (range) console.log("[HLS] Fuzzy restore succeeded for:", h.id);
      else console.warn("[HLS] Could not restore highlight:", h.id, h.text.slice(0, 40));
    }

    if (range && wrapRangeWithHighlight(range, h.id)) {
      restoredIds.add(h.id);
      return true;
    }
    return false;
  }

  function restoreHighlightsForPage() {
    const currentUrl = normaliseUrl(window.location.href);
    chrome.storage.local.get({ highlights: [] }, (data) => {
      const pending = data.highlights.filter(
        (h) => normaliseUrl(h.url) === currentUrl && !restoredIds.has(h.id)
      );
      if (pending.length === 0) return;
      console.log(`[HLS] Attempting to restore ${pending.length} highlight(s)`);
      pending.forEach(tryRestoreOne);
    });
  }

  // Run immediately (content script runs at document_idle, body exists).
  restoreHighlightsForPage();

  // Fallback retries for SPAs / lazy-rendered content.
  setTimeout(restoreHighlightsForPage, 1000);
  setTimeout(restoreHighlightsForPage, 2500);

  // MutationObserver for SPA navigations and late-rendered content.
  let mutationTimer = null;
  let lastUrl = normaliseUrl(window.location.href);

  const observer = new MutationObserver(() => {
    const url = normaliseUrl(window.location.href);
    if (url !== lastUrl) {
      lastUrl = url;
      restoredIds.clear();
    }
    clearTimeout(mutationTimer);
    mutationTimer = setTimeout(restoreHighlightsForPage, 800);
  });

  observer.observe(document.body || document.documentElement, {
    childList: true,
    subtree: true,
  });

  // --- Click on a restored highlight → show summary bubble ---

  function showHighlightBubble(id, viewportRect) {
    chrome.storage.local.get({ highlights: [] }, (data) => {
      const highlight = data.highlights.find((h) => h.id === id);
      if (!highlight) return;

      lastSavedHighlight = highlight; // so onInlineSummarize works

      const bubble = getBubble();
      const sumBtn = bubble.querySelector(".hls-inline-sum-btn");
      const body = bubble.querySelector(".hls-bubble-body");

      bubble.classList.add("hls-saved");
      bubble.querySelector(".hls-bubble-label").textContent = "Highlight";

      const delBtn = bubble.querySelector(".hls-inline-del-btn");
      delBtn.style.display = "";

      if (highlight.summary) {
        sumBtn.style.display = "none";
        body.innerHTML = `<span>${highlight.summary}</span>`;
        body.style.display = "flex";
      } else {
        sumBtn.textContent = "✦ Summarize";
        sumBtn.disabled = false;
        sumBtn.style.display = "";
        body.style.display = "none";
        body.innerHTML = "";
      }

      // getBoundingClientRect is viewport-relative; add scroll to get page position.
      const absRect = {
        top: viewportRect.top + window.scrollY,
        left: viewportRect.left + window.scrollX,
        width: viewportRect.width,
        height: viewportRect.height,
      };

      bubble.classList.add("hls-visible");

      // Position after paint so offsetHeight is accurate.
      requestAnimationFrame(() => {
        const bh = bubble.offsetHeight;
        const bw = bubble.offsetWidth;
        bubble.style.top = `${Math.max(window.scrollY + 4, absRect.top - bh - 8)}px`;
        bubble.style.left = `${Math.max(window.scrollX + 4, absRect.left + absRect.width / 2 - bw / 2)}px`;
      });

      clearTimeout(hideTimeout);
      hideTimeout = setTimeout(hideBubble, highlight.summary ? 8000 : 6000);
    });
  }

  // Use event delegation — works for marks added dynamically by the restore logic.
  document.addEventListener("click", (e) => {
    const mark = e.target.closest("mark.hls-highlight");
    if (!mark || !mark.dataset.hlsId) return;
    e.stopPropagation();
    showHighlightBubble(mark.dataset.hlsId, mark.getBoundingClientRect());
  });

  // --- Selection handling ---

  document.addEventListener("mouseup", (e) => {
    if (bubbleEl && bubbleEl.contains(e.target)) return;
    // Let the highlight-click handler take over for clicks on existing marks.
    if (e.target.closest("mark.hls-highlight")) return;
    setTimeout(() => {
      const selection = window.getSelection();
      const text = selection ? selection.toString().trim() : "";
      if (!text || selection.isCollapsed) {
        hideBubble();
        return;
      }
      const range = selection.getRangeAt(0);
      currentRange = range;
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        hideBubble();
        return;
      }
      showBubble(rect);
      scheduleHide();
    }, 0);
  });

  document.addEventListener("mousedown", (e) => {
    if (bubbleEl && bubbleEl.contains(e.target)) return;
    if (e.target.closest("mark.hls-highlight")) return;
    hideBubble();
  });
  window.addEventListener("scroll", hideBubble, true);
  window.addEventListener("resize", hideBubble);
})();
