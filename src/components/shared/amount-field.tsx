import { useId } from "react";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { formatUnits, unitsToDecimal } from "@/lib/money";
import { decimalInput } from "@/lib/validation/numeric-input";

interface AmountFieldProps {
  label: string;
  code: string;
  decimals: number;
  value: string;
  onChange: (value: string) => void;
  /** Spendable balance in smallest units, when known. */
  balance?: bigint;
  error?: string;
  disabled?: boolean;
}

export function AmountField({ label, code, decimals, value, onChange, balance, error, disabled }: AmountFieldProps) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <div className="relative">
        <Input id={id} inputMode="decimal" autoComplete="off" placeholder="0.00" className="pr-20 tabular-numbers" value={value} disabled={disabled}
          aria-invalid={!!error} aria-describedby={`${id}-help`} onChange={(event) => { const next = decimalInput(event.target.value); if (next !== undefined) onChange(next); }} />
        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground">{code}</span>
      </div>
      <div id={`${id}-help`}>
        {error && <FieldError>{error}</FieldError>}
        {balance !== undefined && (
          <FieldDescription>
            Balance: {formatUnits(balance, decimals)} {code}{" "}
            {balance > 0n && <button type="button" className="view-link cursor-pointer" disabled={disabled} onClick={() => onChange(unitsToDecimal(balance, decimals))}>Use all</button>}
          </FieldDescription>
        )}
      </div>
    </Field>
  );
}
