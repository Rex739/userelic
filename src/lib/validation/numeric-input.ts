/** Accept incomplete decimals while editing; submission validation checks precision and value. */
export function decimalInput(value: string): string | undefined {
  const normalized = value.replace(/,/g, ".");
  return /^\d*(?:\.\d*)?$/.test(normalized) ? normalized : undefined;
}

export function integerInput(value: string): boolean {
  return /^\d*$/.test(value);
}
