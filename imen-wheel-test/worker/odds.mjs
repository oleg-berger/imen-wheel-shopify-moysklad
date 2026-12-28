// Self-contained so the dashboard preview can run the same calculation as the Worker.
// A lock protects the base percentage only. Availability is applied at draw time.
export function redistribute(rows, sector, percent) {
  const current = rows[sector].baseChance;
  const eligible = rows.filter(p => p.sector !== sector && !p.locked);
  const sum = eligible.reduce((n,p) => n + p.baseChance, 0);
  const left = sum + current - percent;
  if (!Number.isFinite(percent) || percent <= 0 || percent >= 100 ||
      Number(percent.toFixed(5)) !== percent || !eligible.length || left <= 0) return null;
  const next = rows.map(p => p.sector === sector ? percent :
    p.locked ? p.baseChance : p.baseChance * left / sum);
  // Keep every sector drawable and editable at the dashboard's precision.
  return next.every(n => n >= 0.00001 - 1e-12) ? next : null;
}
