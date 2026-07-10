/**
 * Popup script for the Vault browser extension.
 *
 * Queries the background service worker for the current vault state,
 * the active tab's domain, and any matching logins. Renders state
 * and matches in the popup DOM. All UI text is in Spanish.
 *
 * @module popup/popup
 */

// ---------------------------------------------------------------------------
// Public API (exported for testing)
// ---------------------------------------------------------------------------

/**
 * Render the popup state into a container element.
 *
 * @param {HTMLElement} container - The root container element.
 * @param {object} state - State object from background SW.
 * @param {string} state.state - "locked" | "unlocked" | "authorized" | "filling".
 * @param {string} [state.hostname] - The active tab's hostname.
 * @param {Array<{id: string, title: string}>} [state.matches] - Matching login items.
 */
export function renderState(container, state) {
  if (!container) return;

  const isLocked = state.state === "locked";

  // Domain display
  const domainLabel = container.querySelector("#domain-label");
  if (domainLabel) {
    domainLabel.textContent = state.hostname || "Dominio";
  }

  // State indicator
  const stateDot = container.querySelector("#state-dot");
  const stateText = container.querySelector("#state-text");
  if (stateDot) {
    stateDot.className = isLocked ? "dot locked" : "dot unlocked";
  }
  if (stateText) {
    stateText.textContent = isLocked ? "Bloqueado" : "Desbloqueado";
  }

  // Locked message visibility
  const lockedMsg = container.querySelector("#locked-message");
  if (lockedMsg) {
    lockedMsg.style.display = isLocked ? "flex" : "none";
  }

  // Matches section
  const noMatchesMsg = container.querySelector("#no-matches-msg");
  const matchesList = container.querySelector("#matches-list");

  if (isLocked) {
    // Hide matches when locked
    if (noMatchesMsg) noMatchesMsg.style.display = "none";
    if (matchesList) matchesList.style.display = "none";
  } else {
    const matches = state.matches || [];
    if (matches.length === 0) {
      if (noMatchesMsg) {
        noMatchesMsg.style.display = "block";
        noMatchesMsg.textContent = "Sin coincidencias";
      }
      if (matchesList) matchesList.style.display = "none";
    } else {
      if (noMatchesMsg) noMatchesMsg.style.display = "none";
      if (matchesList) {
        matchesList.style.display = "block";
        matchesList.innerHTML = "";
        for (const item of matches) {
          const li = document.createElement("li");
          li.className = "match-item";
          li.textContent = item.title;
          matchesList.appendChild(li);
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Runtime: when loaded as the popup
// ---------------------------------------------------------------------------

if (typeof chrome !== "undefined" && chrome.runtime) {
  document.addEventListener("DOMContentLoaded", () => {
    const container = document.getElementById("popup-root");

    // Query the background SW for current state
    chrome.runtime.sendMessage({ action: "get_state" }, (response) => {
      if (chrome.runtime.lastError) {
        console.error("[Vault Popup] Failed to query state:", chrome.runtime.lastError.message);
        // Show locked state on error
        renderState(container, { state: "locked" });
        return;
      }

      if (response) {
        renderState(container, response);
      } else {
        renderState(container, { state: "locked" });
      }
    });
  });
}
