export const FREE_BOTTLE_CHARGE_PAISE = 100; // ₹1 per free/scheme bottle

export function formatINR(paise: number | undefined | null): string {
  const val = (paise ?? 0) / 100;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(val);
}

export function formatNumber(n: number | undefined | null): string {
  return new Intl.NumberFormat('en-IN').format(n ?? 0);
}

export function formatStockQty(bottles: number, bottlesPerCase: number): string {
  const bpc = Math.max(1, bottlesPerCase || 1);
  const abs = Math.abs(bottles);
  const cases = Math.floor(abs / bpc);
  const loose = abs % bpc;
  const sign = bottles < 0 ? '-' : '';
  if (cases > 0 && loose > 0) {
    return `${sign}${cases} Case${cases === 1 ? '' : 's'} + ${loose} Btl`;
  }
  if (cases > 0) {
    return `${sign}${cases} Case${cases === 1 ? '' : 's'}`;
  }
  return `${sign}${loose} Bottle${loose === 1 ? '' : 's'}`;
}

export function formatDateShort(isoDate: string | null | undefined): string {
  if (!isoDate) return '—';
  const d = new Date(isoDate.length === 10 ? `${isoDate}T00:00:00` : isoDate);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function rupeesToPaise(rupeesStr: string | number): number {
  const n = typeof rupeesStr === 'number' ? rupeesStr : Number(String(rupeesStr).replace(/,/g, ''));
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

export function paiseToRupeesInput(paise: number): string {
  return (paise / 100).toFixed(2);
}
