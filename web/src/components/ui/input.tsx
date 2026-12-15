import * as React from "react";
import { cn } from "@/lib/utils";
import { NumberStepper, splitLayoutClasses } from "@/components/ui/number-stepper";

const base = "flex h-8 w-full min-w-0 rounded-md border border-input bg-black/20 px-2.5 py-1 text-[13px] shadow-xs transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 [&::-webkit-inner-spin-button]:appearance-none";

// A native number box gets the same arrows as NumberField: they step it with the browser's own
// stepUp / stepDown (its min, max and step), and tell React as typing would.
const NumberInput = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(({ className, ...props }, ref) => {
  const own = React.useRef<HTMLInputElement | null>(null);
  const setRef = (el: HTMLInputElement | null) => {
    own.current = el;
    if (typeof ref === "function") ref(el); else if (ref) ref.current = el;
  };
  const step = (direction: 1 | -1, big: boolean, count: number) => {
    const el = own.current;
    if (!el || el.disabled || el.readOnly) return;
    if (el.value === "" && el.min !== "") el.value = el.min;
    else try { if (direction > 0) el.stepUp(count * (big ? 10 : 1)); else el.stepDown(count * (big ? 10 : 1)); } catch { return; }
    el.dispatchEvent(new Event("input", { bubbles: true }));
  };
  // A box that applies its value when it loses the focus is told once the arrow is let go.
  const done = () => { own.current?.dispatchEvent(new Event("change", { bubbles: true })); };
  const { outer, inner } = splitLayoutClasses(className);
  return (
    <div className={cn("relative", outer || "w-full")} data-number-field>
      <input type="number" className={cn(base, "pr-5", inner, "w-full")} ref={setRef} {...props} />
      <NumberStepper disabled={!!props.disabled || !!props.readOnly} onStep={step} onDone={done} />
    </div>
  );
});
NumberInput.displayName = "NumberInput";

const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(({ className, type, ...props }, ref) => (
  type === "number" ? <NumberInput className={className} ref={ref} {...props} /> :
  <input
    type={type}
    className={cn(base, className)}
    ref={ref}
    {...props}
  />
));
Input.displayName = "Input";

export { Input };
