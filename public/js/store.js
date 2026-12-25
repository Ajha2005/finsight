// The open statement lives in this browser only.
const KEY = 'finsight:statement';

export const load = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
export const clear = () => { try { localStorage.removeItem(KEY); } catch { /* storage is off */ } };
export function save(statement) {
  try { localStorage.setItem(KEY, JSON.stringify(statement)); return true; } catch { clear(); return false; }
}
