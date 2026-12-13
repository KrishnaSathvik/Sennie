export const quantile = (values: ArrayLike<number>, q: number): number => {
  const sorted = Float64Array.from(values).sort();
  const at = (sorted.length - 1) * q;
  const low = Math.floor(at);
  return sorted[low] + (sorted[Math.ceil(at)] - sorted[low]) * (at - low);
};

export const median = (values: ArrayLike<number>): number => quantile(values, 0.5);

/** Typical distance from the middle, scaled to read like a standard deviation. A few wild values do not move it. */
export const spread = (values: number[]): number => {
  const middle = median(values);
  return 1.4826 * median(values.map((value) => Math.abs(value - middle)));
};

export const total = (values: number[]): number => values.reduce((sum, value) => sum + value, 0);

/** Lets the health check and SIGTERM through during long sums. */
export const breathe = () => new Promise<void>((resolve) => setImmediate(resolve));
