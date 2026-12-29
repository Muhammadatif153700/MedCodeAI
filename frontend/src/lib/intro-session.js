const keys = {
  landing: 'medcodeai-intro-seen',
  workspace: 'medcodeai-workspace-intro-seen',
};
const seen = new Set();

export function hasSeenIntro(scope = 'landing') {
  if (seen.has(scope)) return true;
  try { return sessionStorage.getItem(keys[scope]) === '1'; }
  catch { return true; }
}

export function markIntroSeen(scope = 'landing') {
  seen.add(scope);
  try { sessionStorage.setItem(keys[scope], '1'); } catch {}
}
