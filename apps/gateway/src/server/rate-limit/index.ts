/**
 * Rate limiting — the in-memory sliding window behind the composition root's
 * `RateLimiter` port and the plugins' rate ceilings' synchronous `SlidingWindows`.
 * Handbook: docs/handbook/budget-and-mission-logs.md.
 */
export {
  SlidingWindowRateLimiter,
  type MillisClock,
  type SlidingWindowOptions,
  type SlidingWindows,
  type WindowProbe,
} from './sliding-window.ts';
