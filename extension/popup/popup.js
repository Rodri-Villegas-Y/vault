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
 * @param {Array<{id: string, title: string, accounts?: Array<{username: string}>}>} [state.matches] - Matching login items.
 */
export function renderState(container, state) {
  if (!container) return;

  const isLocked = state.state === "locked";
  const isAuthorized = !isLocked && state.authorized === true && (state.matches || []).length > 0;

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

  const authorizedIndicator = container.querySelector("#authorized-indicator");
  if (authorizedIndicator) {
    authorizedIndicator.style.display = isAuthorized ? "inline-flex" : "none";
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
          li.appendChild(renderMatchTitle(item));
          const accountSummary = renderAccountSummary(item);
          if (accountSummary) {
            li.appendChild(accountSummary);
          }
          matchesList.appendChild(li);
        }
      }
    }
  }
}

function renderMatchTitle(item) {
  const title = document.createElement("span");
  title.className = "match-title";
  title.textContent = item.title || "Login";
  return title;
}

function renderAccountSummary(item) {
  const accounts = Array.isArray(item?.accounts) ? item.accounts : [];
  if (accounts.length === 0) return null;

  const wrapper = document.createElement("div");
  wrapper.className = "match-accounts";
  wrapper.setAttribute("aria-label", "Cuentas disponibles");

  const count = document.createElement("span");
  count.className = "match-account-count";
  count.textContent = accounts.length === 1 ? "1 cuenta" : `${accounts.length} cuentas`;
  wrapper.appendChild(count);

  for (const account of accounts) {
    const username = document.createElement("span");
    username.className = "match-account-username";
    username.textContent = account?.username || "Cuenta sin usuario";
    wrapper.appendChild(username);
  }

  return wrapper;
}

// ---------------------------------------------------------------------------
// Runtime: when loaded as the popup
// ---------------------------------------------------------------------------

if (typeof chrome !== "undefined" && chrome.runtime) {
  document.addEventListener("DOMContentLoaded", () => {
    const container = document.getElementById("popup-root");

    const requestState = (tabId) => chrome.runtime.sendMessage(
      { action: "get_state", ...(tabId !== undefined ? { tabId } : {}) },
      (response) => {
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
      }
    );

    // Query the background SW for the active tab's scoped state.
    if (chrome.tabs?.query) {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        requestState(tabs?.[0]?.id);
      });
    } else {
      requestState();
    }
  });
}
