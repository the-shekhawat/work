// Stable colour per person so avatars are distinct without photos.
export function hue(name = '') {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}
export const avatarVars = (name) => {
  const h = hue(name);
  return { '--a': `hsl(${h} 70% 62%)`, '--b': `hsl(${(h + 50) % 360} 65% 48%)` };
};
export const initial = (name) => (name || '?').trim().charAt(0).toUpperCase();
