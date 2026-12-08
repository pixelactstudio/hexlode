/**
 * The run as it shows on the canvas: dots moving along the connections items pass through, a
 * progress ring and ticking counts on each node, and each node's share of the run time after it.
 * Each piece subscribes to its own connection or node, so a run never re-renders the canvas.
 */
import { motion, useAnimationFrame, useReducedMotion, useSpring, useTransform } from "motion/react";
import { createContext, useContext, useEffect, useRef, useSyncExternalStore } from "react";

import { type ConnectionFlow, flowDots, type NodeActivity, type RunWatch } from "#/features/studio/run-watch";
import { formatCount } from "#/lib/format";

export const RunWatchContext = createContext<RunWatch | null>(null);

const QUIET: ConnectionFlow = { active: false, rate: 0, items: 0 };
const IDLE: NodeActivity = {
  running: false,
  progress: 0,
  done: 0,
  skipped: 0,
  failed: 0,
  share: null,
};
const noSubscription = () => () => {};
/** The least room between moving dots, in canvas pixels. */
const DOT_SPACING = 32;

export function useConnectionFlow(id: string) {
  const watch = useContext(RunWatchContext);
  const read = () => watch?.connection(id) ?? QUIET;
  return useSyncExternalStore(watch?.subscribe ?? noSubscription, read, read);
}

export function useNodeActivity(id: string) {
  const watch = useContext(RunWatchContext);
  const read = () => watch?.node(id) ?? IDLE;
  return useSyncExternalStore(watch?.subscribe ?? noSubscription, read, read);
}

/** Items per second, short. */
export function formatRate(rate: number) {
  return `${rate >= 10 ? Math.round(rate) : rate.toFixed(1)}/s`;
}

function MovingDots({ path, rate }: { path: string; rate: number }) {
  const line = useRef<SVGPathElement>(null);
  const dots = useRef<(SVGCircleElement | null)[]>([]);
  const phase = useRef(0);
  const { seconds, count } = flowDots(rate);
  const timing = useRef(seconds);
  useEffect(() => {
    timing.current = seconds;
  }, [seconds]);
  useAnimationFrame((_time, delta) => {
    const element = line.current;
    if (!element) return;
    // Phase moves on by the time passed, so a new speed never makes the dots jump.
    phase.current = (phase.current + delta / 1000 / timing.current) % 1;
    const length = element.getTotalLength();
    // A short connection carries fewer dots, so they never crowd into a line.
    const shown = Math.max(1, Math.min(count, Math.floor(length / DOT_SPACING)));
    dots.current.forEach((dot, index) => {
      if (!dot) return;
      dot.setAttribute("visibility", index < shown ? "visible" : "hidden");
      const point = element.getPointAtLength(((phase.current + index / shown) % 1) * length);
      dot.setAttribute("cx", String(point.x));
      dot.setAttribute("cy", String(point.y));
    });
  });
  return (
    <g className="pointer-events-none">
      <path ref={line} d={path} fill="none" stroke="none" />
      {Array.from({ length: count }, (_, index) => (
        <circle
          // biome-ignore lint/suspicious/noArrayIndexKey: dots are interchangeable
          key={index}
          ref={(dot) => {
            dots.current[index] = dot;
          }}
          r={3.5}
          className="fill-accent"
        />
      ))}
    </g>
  );
}

/** Dots that travel along a connection while items pass, faster and denser as more do. */
export function FlowDots({ path, rate }: { path: string; rate: number }) {
  const reduced = useReducedMotion();
  return reduced ? null : <MovingDots path={path} rate={rate} />;
}

/** A small ring that fills as a node settles its items. */
export function ProgressRing({ progress, label }: { progress: number; label: string }) {
  return (
    <svg viewBox="0 0 20 20" className="size-4 shrink-0 -rotate-90" role="img" aria-label={label}>
      <title>{label}</title>
      <circle cx={10} cy={10} r={7.5} className="stroke-track fill-none" strokeWidth={3} />
      <motion.circle
        cx={10}
        cy={10}
        r={7.5}
        className="stroke-accent fill-none"
        strokeWidth={3}
        strokeLinecap="round"
        initial={false}
        animate={{ pathLength: Math.max(0.02, progress) }}
        transition={{ type: "spring", stiffness: 200, damping: 30 }}
      />
    </svg>
  );
}

/** A count that ticks up to its new value rather than jumping. */
export function TickingCount({ value }: { value: number }) {
  const reduced = useReducedMotion();
  const spring = useSpring(value, { stiffness: 260, damping: 40 });
  const text = useTransform(spring, (current) => formatCount(Math.round(current)));
  useEffect(() => {
    if (reduced) spring.jump(value);
    else spring.set(value);
  }, [reduced, spring, value]);
  return <motion.span>{text}</motion.span>;
}

/** A thin bar for a node's share of the run time. */
export function TimeShareBar({ share }: { share: number }) {
  return (
    <span className="bg-muted block h-1 overflow-hidden rounded-full">
      <motion.span
        className="bg-accent block h-full rounded-full"
        initial={{ width: 0 }}
        animate={{ width: `${Math.max(2, share * 100)}%` }}
        transition={{ type: "spring", stiffness: 160, damping: 30 }}
      />
    </span>
  );
}
