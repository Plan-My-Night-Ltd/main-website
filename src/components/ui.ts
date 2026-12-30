// Shared button looks. Pills with generous padding and a light tracking, nothing louder.
const base =
  "inline-flex items-center justify-center rounded-full px-7 py-3.5 text-[0.9375rem] tracking-wide transition-colors disabled:cursor-not-allowed disabled:opacity-40";

export const button = {
  /** Warm white on Ink sections. */
  light: `${base} bg-white text-black hover:bg-stone`,
  /** Ink on warm white or bone sections. */
  dark: `${base} bg-black text-white hover:bg-picked`,
  /** True white, for the Google and Apple buttons: their brand rules don't allow our warm white. */
  provider: `${base} bg-[#fff] text-[#000] hover:bg-[#e8e8e8]`,
  /** Outline on Ink sections. */
  ghost: `${base} border border-white/35 text-white hover:border-white`,
  /** Outline on warm white or bone sections. */
  ghostDark: `${base} border border-black/25 text-black hover:border-black`,
};
