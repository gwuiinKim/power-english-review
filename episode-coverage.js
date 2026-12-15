// Shared import validation: never invent a broadcast ID for an unlisted date.
export function episodeCoverage(dates, episodes, today) {
  const linked = [], missing = [], pending = [];
  for (const date of [...new Set(dates)].sort()) {
    const id = episodes?.[date];
    if (typeof id === 'string' && /^\d+$/.test(id)) linked.push({date, id});
    else if (date >= today) pending.push(date);
    else missing.push(date);
  }
  return {linked, missing, pending};
}
