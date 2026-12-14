/**
 * Speed in metres per minute, rounded half-up to 2 decimals, with integer maths so
 * that 1234.565 never turns into 1234.56 through float error.
 * Distance is taken to the millimetre, flight time in milliseconds.
 */
export function speedMPerMin(distanceM: number, flightMs: number): number {
  if (flightMs <= 0) throw new Error('flight time must be positive');
  const mm = BigInt(Math.round(distanceM * 1000));
  // speed*100 = (mm/1000) / (ms/60000) * 100 = mm * 6000 / ms
  const num = mm * 6000n;
  const den = BigInt(flightMs);
  const hundredths = (2n * num + den) / (2n * den); // floor(x + 0.5)
  return Number(hundredths) / 100;
}
