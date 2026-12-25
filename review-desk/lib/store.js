// Tiny localStorage wrapper for ReviewDesk drafts, reviewer identity and run state.
// All operations fail safe: a corrupted value returns null and never crashes the workbench.

const PREFIX = 'assurance-infiltrator.review.v1';

function key(name) {
  return `${PREFIX}.${name}`;
}

export function readJson(storage, name) {
  try {
    const raw = storage.getItem(key(name));
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function writeJson(storage, name, value) {
  try {
    storage.setItem(key(name), JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function removeKey(storage, name) {
  try {
    storage.removeItem(key(name));
    return true;
  } catch {
    return false;
  }
}

export function createReviewStore(storage) {
  return {
    loadAuditRun: () => readJson(storage, 'audit_run'),
    saveAuditRun: (run) => writeJson(storage, 'audit_run', run),
    loadState: () => readJson(storage, 'state'),
    saveState: (state) => writeJson(storage, 'state', state),
    loadDrafts: () => readJson(storage, 'drafts') || {},
    saveDrafts: (drafts) => writeJson(storage, 'drafts', drafts),
    loadReviewer: () => readJson(storage, 'reviewer') || null,
    saveReviewer: (reviewer) => writeJson(storage, 'reviewer', reviewer),
    loadDecisionLog: () => readJson(storage, 'decision_log'),
    saveDecisionLog: (log) => writeJson(storage, 'decision_log', log),
    clearAll: () => {
      for (const name of ['audit_run', 'state', 'drafts', 'reviewer', 'decision_log']) removeKey(storage, name);
    },
  };
}