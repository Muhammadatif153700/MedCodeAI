const key = 'medcodeai-intro-seen';
let seen = false;

export function hasSeenIntro() {
  try { return seen || sessionStorage.getItem(key) === '1'; }
  catch { return true; }
}

export function markIntroSeen() {
  seen = true;
  try { sessionStorage.setItem(key, '1'); } catch {}
}
