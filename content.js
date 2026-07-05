// content.js
// Runs on every page. Watches for text selections, shows a small
// "Save Highlight?" bubble near the selection, and persists saved
// highlights to chrome.storage.local when clicked.

(function () {
  const BUBBLE_ID = "hls-save-bubble";
  let bubbleEl = null;
  let currentRange = null;
  let hideTimeout = null;

  function getBubble() {
    if (bubbleEl) return bubbleEl;
    bubbleEl = document.createElement("div");
    bubbleEl.id = BUBBLE_ID;
    bubbleEl.innerHTML = `<span class="hls-dot"></span><span class="hls-label">Save Highlight?</span>`;
    document.documentElement.appendChild(bubbleEl);
    bubbleEl.addEventListener("mousedown", (e) => {
      // Prevent the page from clearing the selection before our click fires.
      e.preventDefault();
      e.stopPropagation();
    });
    bubbleEl.addEventListener("click", onSaveClicked);
    return bubbleEl;
  }

  function positionBubble(rect) {
    const bubble = getBubble();
    const top = window.scrollY + rect.top - bubble.offsetHeight - 8;
    const left = window.scrollX + rect.left + rect.width / 2 - bubble.offsetWidth / 2;
    bubble.style.top = `${Math.max(window.scrollY + 4, top)}px`;
    bubble.style.left = `${Math.max(window.scrollX + 4, left)}px`;
  }

  function showBubble(rect) {
    const bubble = getBubble();
    bubble.classList.remove("hls-saved");
    bubble.querySelector(".hls-label").textContent = "Save Highlight?";
    bubble.classList.add("hls-visible");
    // Position after it's visible so offsetWidth/offsetHeight are accurate.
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

  function wrapRangeWithHighlight(range) {
    try {
      const mark = document.createElement("mark");
      mark.className = "hls-highlight";
      range.surroundContents(mark);
      return true;
    } catch (err) {
      // Selection spans multiple elements/partial nodes; surroundContents
      // can't handle that safely. We still save the text, just skip the
      // visual on-page highlight in that case.
      return false;
    }
  }

  function onSaveClicked() {
    if (!currentRange) return;
    const text = currentRange.toString().trim();
    if (!text) return;

    const highlight = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
      text,
      url: window.location.href,
      title: document.title || window.location.hostname,
      timestamp: Date.now(),
    };

    chrome.storage.local.get({ highlights: [] }, (data) => {
      const highlights = data.highlights;
      highlights.unshift(highlight);
      chrome.storage.local.set({ highlights }, () => {
        const bubble = getBubble();
        bubble.classList.add("hls-saved");
        bubble.querySelector(".hls-label").textContent = "Saved!";
        wrapRangeWithHighlight(currentRange.cloneRange());
        window.getSelection().removeAllRanges();
        setTimeout(hideBubble, 900);
      });
    });
  }

  document.addEventListener("mouseup", (e) => {
    // Ignore clicks on our own bubble.
    if (bubbleEl && bubbleEl.contains(e.target)) return;

    // Let the browser finish updating the selection first.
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

  // Hide the bubble if the user starts a new interaction elsewhere,
  // scrolls away, or resizes the page.
  document.addEventListener("mousedown", (e) => {
    if (bubbleEl && bubbleEl.contains(e.target)) return;
    hideBubble();
  });
  window.addEventListener("scroll", hideBubble, true);
  window.addEventListener("resize", hideBubble);
})();
