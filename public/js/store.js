// The open statement lives in this browser only.
const KEY = 'finsight:statement';

// The weekly email: the address, and the key that lets this browser update or stop it.
const MAIL = 'finsight:email';

const get = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const drop = (key) => { try { localStorage.removeItem(key); } catch { /* storage is off */ } };

export const load = () => get(KEY);
export const clear = () => drop(KEY);
export const loadMail = () => get(MAIL);
export const clearMail = () => drop(MAIL);
export const saveMail = (mail) => { try { localStorage.setItem(MAIL, JSON.stringify(mail)); } catch { /* storage is off */ } };
export function save(statement) {
  try { localStorage.setItem(KEY, JSON.stringify(statement)); return true; } catch { clear(); return false; }
}
