export const colors = {
  bg: '#0d0f14',
  surface: '#1a1d26',
  surfaceAlt: '#232734',
  border: '#2c3040',
  text: '#f5f6fa',
  textDim: '#a0a6b8',
  accent: '#6ea8fe',
  accentDim: '#3d5a8a',
  danger: '#ff6b6b',
  success: '#51cf66',
};

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 };

export function formatDuration(ticks) {
  if (!ticks) return '';
  const totalSec = Math.floor(ticks / 10000000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  if (h > 0) return `${h} h ${m} min`;
  return `${m} min`;
}

export function formatBytes(bytes) {
  if (!bytes) return '0 o';
  const units = ['o', 'Ko', 'Mo', 'Go'];
  let i = 0;
  let v = bytes;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(1)} ${units[i]}`;
}
