const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

// Calendar date in India (YYYY-MM-DD), whatever timezone the server clock is in.
export function istDate(date) {
  return new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

// The moment the current day started in India.
export function istDayStart(now) {
  return new Date(`${istDate(now)}T00:00:00.000+05:30`);
}
