// Geometry of the 270° dial, open at the bottom, in a 250 × 250 viewBox.

export const VIEWBOX = 250;
export const CENTRE = 125;
export const RADIUS = 110;
const START_DEG = 135;
const SWEEP_DEG = 270;

export interface Range {
  readonly min: number;
  readonly max: number;
}

export const TARGET_RANGE: Range = { min: 5, max: 32 };
export const CYLINDER_RANGE: Range = { min: 20, max: 70 };

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Where a value sits along the arc, from 0 at the start to 1 at the end. */
export function fractionOf(value: number, range: Range): number {
  return (clamp(value, range.min, range.max) - range.min) / (range.max - range.min);
}

/** The point on the arc at a fraction, optionally at another radius. */
export function pointAt(fraction: number, radius = RADIUS): readonly [number, number] {
  const rad = ((START_DEG + SWEEP_DEG * fraction) * Math.PI) / 180;
  return [CENTRE + radius * Math.cos(rad), CENTRE + radius * Math.sin(rad)];
}

/** An SVG path along the arc between two fractions. */
export function arcPath(from: number, to: number): string {
  const end = Math.max(to, from + 0.0001);
  const [x0, y0] = pointAt(from);
  const [x1, y1] = pointAt(end);
  const large = SWEEP_DEG * (end - from) > 180 ? 1 : 0;
  return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${RADIUS} ${RADIUS} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

/** The value in half degrees for a point in viewBox units; the gap snaps to the nearer end. */
export function valueAtPoint(x: number, y: number, range: Range): number {
  let angle = (Math.atan2(y - CENTRE, x - CENTRE) * 180) / Math.PI;
  if (angle < 0) angle += 360;
  let along = angle - START_DEG;
  if (along < 0) along += 360;
  if (along > SWEEP_DEG) along = along - SWEEP_DEG < (360 - SWEEP_DEG) / 2 ? SWEEP_DEG : 0;
  return halfDegrees(range.min + ((range.max - range.min) * along) / SWEEP_DEG);
}

export function halfDegrees(value: number): number {
  return Math.round(value * 2) / 2;
}

export function stepWithin(value: number, delta: number, range: Range): number {
  return halfDegrees(clamp(value + delta, range.min, range.max));
}
