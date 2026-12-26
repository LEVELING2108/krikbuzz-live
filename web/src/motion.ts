/** Whether the fan asked their device for less motion, or the browser can't say. */
export const reducedMotion = () =>
  typeof window.matchMedia !== "function" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
