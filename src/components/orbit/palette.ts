import type { ThemeName } from '../../lib/prefs';

export type OrbitKey = 'income' | 'spending' | 'savings' | 'accounts' | 'debt';

/**
 * One color per orbit, per theme — picked so the five rings stay distinct
 * from each other in every theme (the theme tokens alone would collide in
 * Emerald Luxe, where income and savings would both be mint). Shared by the
 * WebGL scene, the SVG fallback and the legend so all three always agree.
 */
export const ORBIT_PALETTE: Record<ThemeName, Record<OrbitKey, string>> = {
  midnight: { income: '#34D399', spending: '#A78BFA', savings: '#22D3EE', accounts: '#E6D3A3', debt: '#FB7185' },
  pearl: { income: '#059669', spending: '#6366F1', savings: '#0D9488', accounts: '#D97706', debt: '#E11D48' },
  emerald: { income: '#6EE7B7', spending: '#D5BD7A', savings: '#5EEAD4', accounts: '#F4F1E6', debt: '#FB8A8A' },
};

/** The core sphere's tint and glow per theme. */
export const CORE_PALETTE: Record<ThemeName, { tint: string; glow: string; rim: string }> = {
  midnight: { tint: '#8B5CF6', glow: '#7C3AED', rim: '#22D3EE' },
  pearl: { tint: '#C7D2FE', glow: '#818CF8', rim: '#5EEAD4' },
  emerald: { tint: '#10B981', glow: '#047857', rim: '#D5BD7A' },
};

export const ORBIT_ORDER: OrbitKey[] = ['income', 'spending', 'savings', 'accounts', 'debt'];
