export function parseTokenAmount(value: string, decimals: number): bigint {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) {
    throw new Error('Token decimals must be an integer from 0 to 18.');
  }
  if (!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)) {
    throw new Error(`Invalid token amount: ${JSON.stringify(value)}.`);
  }

  const [whole = '', fraction = ''] = value.split('.');
  if (fraction.length > decimals) {
    throw new Error(`Token amount has more than ${decimals} decimal places.`);
  }

  const scale = 10n ** BigInt(decimals);
  const result = BigInt(whole) * scale + BigInt(fraction.padEnd(decimals, '0') || '0');
  if (result <= 0n) {
    throw new Error('Token amount must be greater than zero.');
  }
  return result;
}

export function formatTokenAmount(value: bigint, decimals: number): string {
  const scale = 10n ** BigInt(decimals);
  const whole = value / scale;
  const fraction = (value % scale).toString().padStart(decimals, '0').replace(/0+$/, '');
  return fraction.length === 0 ? whole.toString() : `${whole}.${fraction}`;
}
