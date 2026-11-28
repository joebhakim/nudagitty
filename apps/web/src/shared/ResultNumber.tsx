import { createContext, useContext, type ReactNode } from "react";

/** Presentation preference only; never used by an estimator or editable input. */
export const FullPrecisionContext = createContext(false);

export function ResultNumber(props: {
  value: number | null | undefined;
  children: ReactNode;
  signed?: boolean;
  multiplier?: number;
  suffix?: string;
}) {
  const fullPrecision = useContext(FullPrecisionContext);
  if (!fullPrecision || props.value == null || !Number.isFinite(props.value)) return <>{props.children}</>;
  const value = props.value * (props.multiplier ?? 1);
  return <span className="full-precision-number">{props.signed && value >= 0 ? "+" : ""}{String(value)}{props.suffix}</span>;
}
