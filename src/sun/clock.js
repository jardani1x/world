/* Clock times at a place on the map. Pure; tested in Node. */
import tz from './lib/tz.js';

/** the time zone at a place, such as 'Asia/Singapore'; at sea a plain offset such as 'Etc/GMT-8' */
export function zoneAt(lon, lat) {
  try {
    const z = tz(Math.max(-90, Math.min(90, lat)), ((((lon + 180) % 360) + 360) % 360) - 180);
    new Intl.DateTimeFormat('en', { timeZone: z });
    return z;
  } catch {
    const h = Math.round(lon / 15); // this browser does not know the zone: the sun's own time, to the hour
    return h ? `Etc/GMT${h > 0 ? '-' : '+'}${Math.abs(h)}` : 'Etc/GMT';
  }
}
const formats = new Map();
function parts(ms, zone) {
  let f = formats.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formats.set(zone, f);
  }
  return Object.fromEntries(f.formatToParts(ms).map((p) => [p.type, +p.value]));
}
/** what the clock on the wall shows: { date: '2026-12-31', min: minutes since midnight, offset: minutes ahead of UTC } */
export function wall(ms, zone) {
  const p = parts(ms, zone),
    pad = (v) => String(v).padStart(2, '0');
  return {
    date: `${p.year}-${pad(p.month)}-${pad(p.day)}`,
    min: p.hour * 60 + p.minute,
    offset: Math.round(
      (Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000) /
        60000,
    ),
  };
}
/** the moment at which that clock shows this date and minute. A minute skipped in spring becomes the one after the gap */
export function moment(date, min, zone) {
  const [y, m, d] = date.split('-').map(Number),
    utc = Date.UTC(y, m - 1, d, 0, min);
  let ms = utc - wall(utc, zone).offset * 60000;
  ms = utc - wall(ms, zone).offset * 60000;
  return ms;
}
export const hm = (ms, zone) => {
  const { min } = wall(ms, zone);
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
};
export const offsetName = (min) => {
  const a = Math.abs(min);
  return `UTC${min < 0 ? '−' : '+'}${Math.floor(a / 60)}${a % 60 ? ':' + String(a % 60).padStart(2, '0') : ''}`;
};
const DIRS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
export const compass = (az) => DIRS[Math.round((((az % 360) + 360) % 360) / 45) % 8];
