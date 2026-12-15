// The small up and down arrows inside the right edge of a number box. A click steps the value once;
// holding an arrow keeps stepping, faster the longer it is held; holding and moving the pointer up
// or down raises or lowers the value with it. Shift steps ten at a time. The arrows do not take the
// focus from the box (the keyboard has ↑ / ↓ already).

import * as React from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { cn } from "@/lib/utils";

// Classes that place a box in its row or grid belong to the wrapper that holds the box and its
// arrows; the others (height, text, colours…) stay on the box.
const LAYOUT = /^-?(w-|min-w-|max-w-|flex-|flex$|shrink|grow|basis-|col-|row-|self-|justify-self-|order-|m[trblxy]?-)/;
export function splitLayoutClasses(className?: string) {
  const outer: string[] = [], inner: string[] = [];
  for (const c of (className || "").split(/\s+/).filter(Boolean)) (LAYOUT.test(c.slice(c.lastIndexOf(":") + 1).replace(/^!/, "")) ? outer : inner).push(c);
  return { outer: outer.join(" "), inner: inner.join(" ") };
}

// Pixels the pointer moves before a press becomes a drag, and then for each step.
const DRAG_START = 4, DRAG_STEP = 4;

type Props = {
  // `count`: how many steps at once (a fast drag).
  onStep: (direction: 1 | -1, big: boolean, count: number) => void;
  // Called once the arrow is let go, after one or more steps.
  onDone?: () => void;
  canUp?: boolean; canDown?: boolean; disabled?: boolean; className?: string;
};

export function NumberStepper({ onStep, onDone, canUp = true, canDown = true, disabled, className }: Props) {
  const timer = React.useRef<number | undefined>(undefined);
  const release = React.useRef<(() => void) | null>(null);
  const [dragging, setDragging] = React.useState(false);
  const step = React.useRef(onStep); step.current = onStep;
  const done = React.useRef(onDone); done.current = onDone;
  React.useEffect(() => () => release.current?.(), []);
  const start = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || disabled) return;
    e.preventDefault(); // keep the focus where it is
    release.current?.();
    const strip = e.currentTarget, pointer = e.pointerId, big = e.shiftKey, y0 = e.clientY;
    // The strip keeps the pointer (and its cursor) however far it goes.
    try { strip.setPointerCapture(pointer); } catch { /* not a real pointer */ }
    // An arrow turned off at a limit does not step, but the value can still be dragged from it.
    const pressed = (e.target as HTMLElement).closest<HTMLElement>("[data-step]"), direction = pressed ? (pressed.dataset.step === "1" ? 1 : -1) : null;
    let steps = 0, drag = false, last = y0, rest = 0;
    const repeat = () => {
      step.current(direction!, big, 1);
      steps++;
      timer.current = window.setTimeout(repeat, steps < 6 ? 110 : steps < 20 ? 60 : 30);
    };
    // A click steps when it is let go; a longer press starts stepping, faster and faster.
    if (direction) timer.current = window.setTimeout(repeat, 280);
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      if (!drag) {
        if (Math.abs(ev.clientY - y0) < DRAG_START) return;
        drag = true; last = ev.clientY;
        window.clearTimeout(timer.current);
        setDragging(true);
        step.current(ev.clientY < y0 ? 1 : -1, ev.shiftKey, 1); steps++;
        return;
      }
      rest += (last - ev.clientY) / DRAG_STEP; last = ev.clientY;
      const count = Math.trunc(rest);
      if (!count) return;
      rest -= count;
      step.current(count > 0 ? 1 : -1, ev.shiftKey, Math.abs(count)); steps++;
    };
    const finish = (ev?: Event) => {
      window.clearTimeout(timer.current); timer.current = undefined;
      window.removeEventListener("pointermove", move);
      for (const type of ["pointerup", "pointercancel", "blur"]) window.removeEventListener(type, finish);
      release.current = null;
      try { strip.releasePointerCapture(pointer); } catch { /* already let go */ }
      setDragging(false);
      if (ev?.type === "pointerup" && direction && !steps) { step.current(direction, big, 1); steps++; }
      if (steps) done.current?.();
    };
    release.current = () => finish();
    window.addEventListener("pointermove", move);
    for (const type of ["pointerup", "pointercancel", "blur"]) window.addEventListener(type, finish);
  };
  const arrow = (direction: 1 | -1, enabled: boolean) => (
    <button type="button" tabIndex={-1} aria-label={direction > 0 ? "Increase" : "Decrease"} data-step={direction} disabled={disabled || !enabled}
      className="flex flex-1 cursor-[inherit] items-center justify-center text-muted-foreground hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-30"
      onContextMenu={(e) => e.preventDefault()}>
      {direction > 0 ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
    </button>
  );
  return (
    <div data-number-stepper onPointerDown={start} className={cn("absolute inset-y-px right-px flex w-4 flex-col overflow-hidden rounded-r-[5px] border-l border-input/60 touch-none", disabled ? "opacity-50" : "cursor-ns-resize", dragging && "bg-accent", className)}>
      {arrow(1, canUp)}
      {arrow(-1, canDown)}
    </div>
  );
}
