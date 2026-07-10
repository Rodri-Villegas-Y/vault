/**
 * Extension state machine.
 *
 * States: locked | unlocked | authorized | filling
 *
 * Transitions:
 *   locked    → unlocked   : nm_connected
 *   unlocked  → authorized : auth_granted
 *   authorized → filling    : fill_started
 *   filling   → unlocked   : fill_complete
 *   any       → locked     : nm_disconnected
 *
 * @module lib/state-machine
 */

// ---------------------------------------------------------------------------
// Valid states
// ---------------------------------------------------------------------------

const STATE_LOCKED = "locked";
const STATE_UNLOCKED = "unlocked";
const STATE_AUTHORIZED = "authorized";
const STATE_FILLING = "filling";

// ---------------------------------------------------------------------------
// Transition table: fromState → { event: toState }
// ---------------------------------------------------------------------------

const TRANSITIONS = {
  [STATE_LOCKED]: {
    nm_connected: STATE_UNLOCKED,
    // nm_disconnected from locked is idempotent (stays locked)
    nm_disconnected: STATE_LOCKED,
  },
  [STATE_UNLOCKED]: {
    nm_disconnected: STATE_LOCKED,
    auth_granted: STATE_AUTHORIZED,
    // idempotent transitions
    nm_connected: STATE_UNLOCKED,
  },
  [STATE_AUTHORIZED]: {
    nm_disconnected: STATE_LOCKED,
    fill_started: STATE_FILLING,
    // idempotent
    auth_granted: STATE_AUTHORIZED,
  },
  [STATE_FILLING]: {
    nm_disconnected: STATE_LOCKED,
    fill_complete: STATE_UNLOCKED,
    // idempotent
    fill_started: STATE_FILLING,
  },
};

// ---------------------------------------------------------------------------
// ExtensionState class
// ---------------------------------------------------------------------------

export class ExtensionState {
  constructor() {
    /** @type {string} */
    this._state = STATE_LOCKED;
  }

  /**
   * Get the current state.
   * @returns {string}
   */
  getState() {
    return this._state;
  }

  /**
   * Check if the extension is currently locked.
   * @returns {boolean}
   */
  isLocked() {
    return this._state === STATE_LOCKED;
  }

  /**
   * Check if the extension is currently unlocked.
   * @returns {boolean}
   */
  isUnlocked() {
    return this._state === STATE_UNLOCKED;
  }

  /**
   * Attempt a state transition.
   *
   * @param {string} event - The event name (nm_connected, nm_disconnected, etc.)
   * @returns {boolean} True if the transition was valid and applied.
   */
  transition(event) {
    const allowed = TRANSITIONS[this._state];
    if (!allowed) return false;

    const nextState = allowed[event];
    if (nextState === undefined) return false;

    this._state = nextState;
    return true;
  }

  /**
   * Reset to the locked state (e.g., on vault lock or NM port disconnect).
   */
  reset() {
    this._state = STATE_LOCKED;
  }
}

// Export state constants for external use.
export { STATE_LOCKED, STATE_UNLOCKED, STATE_AUTHORIZED, STATE_FILLING };
