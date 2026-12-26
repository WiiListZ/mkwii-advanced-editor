// Number boxes that cannot hold a value outside their limits: typing past the maximum stops at the
// maximum, a minus sign is refused where negative numbers are not allowed, and a number below the
// minimum (which may still be on its way to a valid one, like "5" before "50") is raised when the
// box loses focus. Arrow keys step the value within the limits.

import * as React from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { NumberStepper, splitLayoutClasses } from "@/components/ui/number-stepper";

const parse = (text: string) => Number(text.trim().replace(",", "."));
const format = (n: number) => String(Math.round(n * 1000) / 1000);

// What a keystroke may leave in the box.
export function clampTyped(text: string, min?: number, max?: number, integer = false) {
  let t = text.replace(/\s+/g, "");
  if (integer) t = t.replace(/[.,].*$/, "");
  if (min !== undefined && min >= 0) t = t.replace(/-/g, "");
  if (t === "" || t === "-" || t === "." || t === "-.") return t;
  const n = parse(t);
  if (!Number.isFinite(n)) return text.length < 24 && /^-?\d*[.,]?\d*(e-?\d*)?$/i.test(t) ? t : t.slice(0, -1);
  if (max !== undefined && n > max) return format(max);
  if (min !== undefined && n < min && n < 0) return format(min);
  return t;
}

export function clampValue(n: number, min?: number, max?: number, integer = false) {
  let v = integer ? Math.round(n) : n;
  if (min !== undefined) v = Math.max(min, v);
  if (max !== undefined) v = Math.min(max, v);
  return v;
}

type FieldProps = Omit<React.ComponentProps<typeof Input>, "value" | "onChange" | "min" | "max" | "step" | "type"> & {
  value: number; min?: number; max?: number; step?: number; integer?: boolean;
  onValue: (n: number) => void;
  // commit: the value is passed on when the box loses focus or Enter is pressed (one change per edit);
  // otherwise every valid keystroke passes it on (forms that read the value when confirmed).
  commit?: boolean;
};

export function NumberField({ value, min, max, step = 1, integer = false, onValue, commit = false, className, onKeyDown, onBlur, ...rest }: FieldProps) {
  const [text, setTextState] = React.useState(format(value));
  // The text as it is now, for the arrows' repeated steps between two renders.
  const current = React.useRef(text);
  const setText = (t: string) => { current.current = t; setTextState(t); };
  const input = React.useRef<HTMLInputElement>(null);
  const latest = React.useRef({ value, commit, onValue }); latest.current = { value, commit, onValue };
  React.useEffect(() => { if (parse(current.current) !== value) setText(format(value)); }, [value]);
  const finish = () => {
    if (current.current === format(value)) return; // left without a change
    const n = parse(current.current);
    if (!Number.isFinite(n) || current.current.trim() === "") { setText(format(value)); return; }
    const v = clampValue(n, min, max, integer);
    setText(format(v));
    if (v !== value) onValue(v);
  };
  // One step up or down from what the box shows. A box that commits passes the value on when the
  // stepping ends (one change, one Undo step); the others pass on every step.
  const stepBy = (direction: number, big: boolean, count = 1) => {
    const shown = parse(current.current), base = Number.isFinite(shown) ? shown : latest.current.value;
    const v = clampValue(base + direction * step * count * (big ? 10 : 1), min, max, integer);
    setText(format(v));
    if (!latest.current.commit) latest.current.onValue(v);
    return v;
  };
  const settle = () => {
    const { value: now, commit: committing, onValue: pass } = latest.current;
    const v = parse(current.current);
    if (committing && Number.isFinite(v) && v !== now) pass(v);
  };
  // Kept when the box is drawn again (every step does that): the last step must still be passed on.
  const idle = React.useRef<number | undefined>(undefined);
  React.useEffect(() => () => window.clearTimeout(idle.current), []);
  // The wheel steps the value of the box that has the focus (not of a box the page scrolls past).
  React.useEffect(() => {
    const el = input.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (document.activeElement !== el || !e.deltaY || el.disabled || el.readOnly) return;
      e.preventDefault();
      stepBy(e.deltaY < 0 ? 1 : -1, e.shiftKey);
      window.clearTimeout(idle.current);
      idle.current = window.setTimeout(settle, 350);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => { el.removeEventListener("wheel", wheel); };
  });
  const shown = parse(text), at = Number.isFinite(shown) ? shown : value;
  const { outer, inner } = splitLayoutClasses(className);
  return <div className={cn("relative", outer || "w-full")} data-number-field>
    <Input {...rest} ref={input} inputMode={integer && (min ?? 0) >= 0 ? "numeric" : "decimal"} value={text}
      aria-valuemin={min} aria-valuemax={max} title={rest.title ?? (min !== undefined || max !== undefined ? `From ${min ?? "−∞"} to ${max ?? "∞"}` : undefined)}
      className={cn("tabular-nums pr-5", inner, "w-full")}
      onChange={(e) => {
        const t = clampTyped(e.target.value, min, max, integer);
        setText(t);
        if (commit) return;
        const n = parse(t);
        if (t.trim() !== "" && Number.isFinite(n) && (min === undefined || n >= min) && (max === undefined || n <= max)) onValue(integer ? Math.round(n) : n);
      }}
      onBlur={(e) => { finish(); onBlur?.(e); }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          const v = stepBy(e.key === "ArrowUp" ? 1 : -1, e.shiftKey);
          if (commit && v !== value) onValue(v);
        }
        onKeyDown?.(e);
      }} />
    <NumberStepper disabled={!!rest.disabled || !!rest.readOnly} canUp={max === undefined || at < max} canDown={min === undefined || at > min} onStep={(d, big, count) => { stepBy(d, big, count); }} onDone={settle} />
  </div>;
}
