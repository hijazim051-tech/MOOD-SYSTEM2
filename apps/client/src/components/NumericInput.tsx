import { useEffect, useRef, useState, type ComponentProps } from "react";

type Props = Omit<ComponentProps<"input">, "type"> & { showStepper?: boolean };

function ordinaryDigits(value: string) {
  return value.replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) % 16)).replace(/٫/g, ".");
}

export default function NumericInput({ value, defaultValue, step, min, max, showStepper, onChange, onFocus, onBlur, onKeyDown, inputMode, ...props }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  const [explicitZero, setExplicitZero] = useState(false);
  const [draft, setDraft] = useState("");
  const fractional = step === undefined || step === "any" || (Number(step) > 0 && Number(step) % 1 !== 0);
  const zero = value === 0 || value === "0";
  const displayed = value == null || (zero && !explicitZero) ? "" : ordinaryDigits(String(value));
  const text = editing ? draft : displayed;

  function validate(input: HTMLInputElement) {
    const number = Number(input.value);
    const invalid = input.value !== "" && (!Number.isFinite(number) ||
      (min !== undefined && number < Number(min)) || (max !== undefined && number > Number(max)));
    input.setCustomValidity(invalid ? "راجع الرقم المدخل والحد المسموح" : "");
  }

  useEffect(() => {
    if (!zero) setExplicitZero(false);
  }, [zero]);
  useEffect(() => {
    if (inputRef.current) validate(inputRef.current);
  });

  return <input {...props} ref={inputRef}
    type="text" dir="ltr" inputMode={inputMode ?? (fractional ? "decimal" : "numeric")}
    value={value === undefined ? undefined : text}
    defaultValue={value === undefined && defaultValue !== 0 && defaultValue !== "0" ? defaultValue : undefined}
    onFocus={event => {
      setDraft(event.currentTarget.value);
      setEditing(true);
      onFocus?.(event);
    }}
    onChange={event => {
      const raw = ordinaryDigits(event.currentTarget.value).replace(/[^0-9.\-]/g, "");
      const normalized = raw.replace(/(?!^)-/g, "");
      const [whole,...fraction] = normalized.split(".");
      const clean = fractional && fraction.length ? `${whole}.${fraction.join("")}` : whole;
      event.currentTarget.value = clean;
      setDraft(clean);
      setExplicitZero(clean !== "" && Number(clean) === 0);
      validate(event.currentTarget);
      onChange?.(event);
    }}
    onBlur={event => {
      setEditing(false);
      onBlur?.(event);
    }}
    onKeyDown={event => {
      if ((showStepper || event.altKey) && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
        event.preventDefault();
        const current = Number(event.currentTarget.value) || 0;
        const next = Math.min(max === undefined ? Infinity : Math.floor(Number(max)),
          Math.max(min === undefined ? -Infinity : Math.ceil(Number(min)), event.key === "ArrowUp" ? Math.floor(current) + 1 : Math.ceil(current) - 1));
        event.currentTarget.value = String(next);
        setDraft(String(next));
        setExplicitZero(next === 0);
        validate(event.currentTarget);
        onChange?.(event as unknown as React.ChangeEvent<HTMLInputElement>);
      }
      onKeyDown?.(event);
    }}
  />;
}
