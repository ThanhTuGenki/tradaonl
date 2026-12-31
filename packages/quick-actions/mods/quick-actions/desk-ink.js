// The tradaonl status row has no fill: it sits on the layout's desk. The Glow desk is a dark picture
// whatever the theme, so there the row's blocks (`hide-names`, `back-and-forward`, `quick-actions`,
// each with this same file) draw in Fantasy Glass's colors, light on dark, also under a light theme.
// With Plain (the theme's own gradient) and in other layouts the theme's colors stay.

export const DESK_INK = Object.freeze({
  foreground: "#ecebf3", muted: "#a9adc2", dim: "#6f7591", accent: "#cdb27a", working: "#d9b878",
  blocked: "#d88a8a", done: "#93aed8", ansi2: "#93c4a8", border: "#ffffff14", hover: "#ffffff0d",
  selected: "#ffffff14", raised: "#262b48",
});

/** The colors to draw with on the desk: `t` with DESK_INK over it on the Glow desk under a light
 * theme, else `t` itself. `options` is `layoutOptions()`, `dark` is `settings().dark`. */
export const deskInk = (t, options, dark) => (options?.desk === "glow" && dark === false ? { ...t, ...DESK_INK } : t);
