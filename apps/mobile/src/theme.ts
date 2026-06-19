/**
 * Quant OS design tokens — mirrors the web Tailwind palette exactly.
 */
export const Colors = {
  bgBase: '#0D1117',
  bgSurface: '#161B22',
  bgElevated: '#21262D',
  borderDefault: '#30363D',
  accentBlue: '#58A6FF',
  accentGreen: '#3FB950',
  accentOrange: '#F78166',
  accentYellow: '#E3B341',
  textPrimary: '#F0F6FC',
  textSecondary: '#8B949E',
} as const;

export const FontFamily = {
  sans: 'System',
  mono: 'Courier',
} as const;

export const Radius = {
  sm: 4,
  md: 8,
  lg: 12,
  xl: 16,
} as const;

export const Spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;
