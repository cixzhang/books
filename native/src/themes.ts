// Full native theme palettes (build 10). Astryx RN has no web
// defineTheme() — docs/custom-themes.md: a native theme is a
// ThemeDefinition built with withTokenOverrides(base, {light, dark}).
// Each palette below names every color token the reader's Astryx
// surfaces can paint with — body/surface/card/popover/muted/highlight,
// text/icons (incl. disabled + semantic text/icon), accent + selected
// row fill, borders (incl. semantic), status + their on-colors (Badge
// info/success/warning/error), overlays, inverted/gray — for BOTH
// modes, instead of the old body+accent-only overrides on neutral.
// (Data/syntax/category tokens no used component reaches stay at the
// neutral base.) validate.py parses this file and asserts WCAG
// >= 4.5:1 for every text/icon token on every background token, the
// selected-row pair (textPrimary/textSecondary on accentMuted and
// the hover/pressed overlays, composited over surface/body), and the
// Badge pairs, in all 4 themes x light/dark. accentMuted is an alpha
// tint in every palette: neutral-dark's old opaque #474747 put the
// selected row's secondary text at 3.91:1.
import {neutralTheme, withTokenOverrides} from '@astryxdesign/react-native';
import type {ColorTokens, ThemeDefinition} from '@astryxdesign/react-native';

export const THEME_OPTIONS = [
  {slug: 'auto', label: 'Auto'},
  {slug: 'neutral', label: 'Neutral'},
  {slug: 'cindy-midnight', label: 'Midnight'},
  {slug: 'cindy-matcha', label: 'Matcha'},
  {slug: 'wada-garden', label: 'Wada'},
] as const;

type Palette = {light: Partial<ColorTokens>; dark: Partial<ColorTokens>};

export const THEME_PALETTES: Record<string, Palette> = {
  // Neutral: Astryx neutralTheme's own values, named explicitly so
  // the palette is validated like the other three — except
  // accentMuted, an alpha tint (see header: selected-row contrast).
  neutral: {
    light: {
      accent: '#1b1b1b', accentMuted: '#1b1b1b26', backgroundBody: '#f1f1f1',
      backgroundCard: '#ffffff', backgroundMuted: '#f1f1f1',
      backgroundPopover: '#ffffff', backgroundSurface: '#ffffff',
      backgroundYellow: '#fae19e', border: '#00000014',
      borderControl: '#848484', borderEmphasized: '#d4d4d4',
      error: '#b02a33', iconAccent: '#1b1b1b', iconPrimary: '#000000',
      iconSecondary: '#595959', info: '#0074e2', neutral: '#0000000f',
      onAccent: '#ffffff', onError: '#ffffff', success: '#198100',
      textAccent: '#1b1b1b', textPrimary: '#000000',
      textSecondary: '#474747', track: '#ccd3db', warning: '#ffce2f',
      backgroundGray: '#f1f1f1', backgroundInverted: '#000000', borderError: '#b02a3366',
      borderInfo: '#0074e266', borderSuccess: '#19810066', borderWarning: '#ffce2f66',
      iconDisabled: '#595959a6', iconError: '#b02a33', iconInfo: '#005aab',
      iconSuccess: '#146b00', iconWarning: '#7a5c00', onDark: '#ffffff',
      onInfo: '#ffffff', onLight: '#000000', onSuccess: '#ffffff',
      onWarning: '#000000', overlay: '#00000066', overlayHover: '#1b1b1b14',
      overlayPressed: '#1b1b1b1f', textDisabled: '#474747a6', textError: '#b02a33',
      textInfo: '#005aab', textSuccess: '#146b00', textWarning: '#7a5c00',
      tintHover: '#1b1b1b14',
    },
    dark: {
      accent: '#f1f1f1', accentMuted: '#f1f1f11a', backgroundBody: '#1b1b1b',
      backgroundCard: '#1b1b1b', backgroundMuted: '#1b1b1b',
      backgroundPopover: '#262626', backgroundSurface: '#262626',
      backgroundYellow: '#40351a', border: '#ffffff1a',
      borderControl: '#777777', borderEmphasized: '#525252',
      error: '#ff8a76', iconAccent: '#f1f1f1', iconPrimary: '#ffffff',
      iconSecondary: '#a8a8a8', info: '#6d9cfe', neutral: '#ffffff1a',
      onAccent: '#111111', onError: '#111111', success: '#64af4c',
      textAccent: '#f1f1f1', textPrimary: '#ffffff',
      textSecondary: '#a8a8a8', track: '#5a5e66', warning: '#ffce2f',
      backgroundGray: '#1b1b1b', backgroundInverted: '#ffffff', borderError: '#ff8a7666',
      borderInfo: '#6d9cfe66', borderSuccess: '#64af4c66', borderWarning: '#ffce2f66',
      iconDisabled: '#a8a8a8a6', iconError: '#ff8a76', iconInfo: '#7aa7fe',
      iconSuccess: '#6fbc57', iconWarning: '#ffce2f', onDark: '#ffffff',
      onInfo: '#111111', onLight: '#1b1b1b', onSuccess: '#111111',
      onWarning: '#111111', overlay: '#00000066', overlayHover: '#f1f1f114',
      overlayPressed: '#f1f1f11a', textDisabled: '#a8a8a8a6', textError: '#ff8a76',
      textInfo: '#7aa7fe', textSuccess: '#6fbc57', textWarning: '#ffce2f',
      tintHover: '#f1f1f114',
    },
  },
  // Cindy Midnight: warm paper + gold (sanguo / three-kingdoms pref).
  'cindy-midnight': {
    light: {
      accent: '#7d6234', accentMuted: '#7d623426', backgroundBody: '#faf6ee',
      backgroundCard: '#fffdf7', backgroundMuted: '#f3ecdd',
      backgroundPopover: '#fffdf7', backgroundSurface: '#fffdf7',
      backgroundYellow: '#f7e3ac', border: '#7d62342b',
      borderControl: '#8a7350', borderEmphasized: '#c4ae87',
      error: '#a82e26', iconAccent: '#7d6234', iconPrimary: '#2a2118',
      iconSecondary: '#6b5b43', info: '#3d5a80', neutral: '#7d62341a',
      onAccent: '#ffffff', onError: '#ffffff', success: '#3f6b2f',
      textAccent: '#6f562c', textPrimary: '#2a2118',
      textSecondary: '#5d4f3a', track: '#d8c9a8', warning: '#b7791f',
      backgroundGray: '#f3ecdd', backgroundInverted: '#2a2118', borderError: '#a82e2666',
      borderInfo: '#3d5a8066', borderSuccess: '#3f6b2f66', borderWarning: '#b7791f66',
      iconDisabled: '#6b5b43a6', iconError: '#a82e26', iconInfo: '#3d5a80',
      iconSuccess: '#3f6b2f', iconWarning: '#8a5a12', onDark: '#ffffff',
      onInfo: '#ffffff', onLight: '#2a2118', onSuccess: '#ffffff',
      onWarning: '#171106', overlay: '#00000066', overlayHover: '#7d623414',
      overlayPressed: '#7d62341f', textDisabled: '#5d4f3aa6', textError: '#a82e26',
      textInfo: '#3d5a80', textSuccess: '#3f6b2f', textWarning: '#8a5a12',
      tintHover: '#7d623414',
    },
    dark: {
      accent: '#c9a86a', accentMuted: '#c9a86a2e', backgroundBody: '#171410',
      backgroundCard: '#241e16', backgroundMuted: '#1e1913',
      backgroundPopover: '#262017', backgroundSurface: '#221c15',
      backgroundYellow: '#4a3a1a', border: '#c9a86a33',
      borderControl: '#a68d5f', borderEmphasized: '#6e5c3d',
      error: '#f09a8d', iconAccent: '#c9a86a', iconPrimary: '#f3ead9',
      iconSecondary: '#c9b995', info: '#9db8dd', neutral: '#c9a86a1f',
      onAccent: '#241a0c', onError: '#2a0f0a', success: '#9dc48a',
      textAccent: '#dcbc82', textPrimary: '#f3ead9',
      textSecondary: '#c9b995', track: '#4d4230', warning: '#e3b959',
      backgroundGray: '#1e1913', backgroundInverted: '#f3ead9', borderError: '#f09a8d66',
      borderInfo: '#9db8dd66', borderSuccess: '#9dc48a66', borderWarning: '#e3b95966',
      iconDisabled: '#c9b995a6', iconError: '#f09a8d', iconInfo: '#9db8dd',
      iconSuccess: '#9dc48a', iconWarning: '#e3b959', onDark: '#ffffff',
      onInfo: '#241a0c', onLight: '#171410', onSuccess: '#241a0c',
      onWarning: '#241a0c', overlay: '#00000066', overlayHover: '#c9a86a14',
      overlayPressed: '#c9a86a1a', textDisabled: '#c9b995a6', textError: '#f09a8d',
      textInfo: '#9db8dd', textSuccess: '#9dc48a', textWarning: '#e3b959',
      tintHover: '#c9a86a14',
    },
  },
  // Cindy Matcha: pale green paper + matcha accent (Alice pref).
  'cindy-matcha': {
    light: {
      accent: '#526e42', accentMuted: '#526e4226', backgroundBody: '#f6f8f1',
      backgroundCard: '#fdfff9', backgroundMuted: '#eaf0df',
      backgroundPopover: '#fdfff9', backgroundSurface: '#fdfff9',
      backgroundYellow: '#f2e6b3', border: '#526e422b',
      borderControl: '#72855f', borderEmphasized: '#b3c29d',
      error: '#a82e26', iconAccent: '#526e42', iconPrimary: '#22301c',
      iconSecondary: '#5a6b4e', info: '#3d5a80', neutral: '#526e421a',
      onAccent: '#ffffff', onError: '#ffffff', success: '#3d6b2f',
      textAccent: '#46603a', textPrimary: '#22301c',
      textSecondary: '#4c5c42', track: '#c3d0ae', warning: '#9a6b14',
      backgroundGray: '#eaf0df', backgroundInverted: '#22301c', borderError: '#a82e2666',
      borderInfo: '#3d5a8066', borderSuccess: '#3d6b2f66', borderWarning: '#9a6b1466',
      iconDisabled: '#5a6b4ea6', iconError: '#a82e26', iconInfo: '#3d5a80',
      iconSuccess: '#3d6b2f', iconWarning: '#7d560e', onDark: '#ffffff',
      onInfo: '#ffffff', onLight: '#22301c', onSuccess: '#ffffff',
      onWarning: '#ffffff', overlay: '#00000066', overlayHover: '#526e4214',
      overlayPressed: '#526e421f', textDisabled: '#4c5c42a6', textError: '#a82e26',
      textInfo: '#3d5a80', textSuccess: '#3d6b2f', textWarning: '#7d560e',
      tintHover: '#526e4214',
    },
    dark: {
      accent: '#9db98a', accentMuted: '#9db98a2e', backgroundBody: '#141a12',
      backgroundCard: '#1e281b', backgroundMuted: '#182016',
      backgroundPopover: '#202b1d', backgroundSurface: '#1c2419',
      backgroundYellow: '#45401c', border: '#9db98a33',
      borderControl: '#82976f', borderEmphasized: '#55684a',
      error: '#f09a8d', iconAccent: '#9db98a', iconPrimary: '#e6efdc',
      iconSecondary: '#b7c7a4', info: '#9db8dd', neutral: '#9db98a1f',
      onAccent: '#16210f', onError: '#2a0f0a', success: '#a5cc8f',
      textAccent: '#b3cda0', textPrimary: '#e6efdc',
      textSecondary: '#b7c7a4', track: '#3c4a34', warning: '#e3b959',
      backgroundGray: '#182016', backgroundInverted: '#e6efdc', borderError: '#f09a8d66',
      borderInfo: '#9db8dd66', borderSuccess: '#a5cc8f66', borderWarning: '#e3b95966',
      iconDisabled: '#b7c7a4a6', iconError: '#f09a8d', iconInfo: '#9db8dd',
      iconSuccess: '#a5cc8f', iconWarning: '#e3b959', onDark: '#ffffff',
      onInfo: '#16210f', onLight: '#141a12', onSuccess: '#16210f',
      onWarning: '#16210f', overlay: '#00000066', overlayHover: '#9db98a14',
      overlayPressed: '#9db98a1a', textDisabled: '#b7c7a4a6', textError: '#f09a8d',
      textInfo: '#9db8dd', textSuccess: '#a5cc8f', textWarning: '#e3b959',
      tintHover: '#9db98a14',
    },
  },
  // Wada Garden: rose paper + muted plum-rose accent.
  'wada-garden': {
    light: {
      accent: '#8f4f61', accentMuted: '#8f4f6126', backgroundBody: '#faf3f1',
      backgroundCard: '#fffafa', backgroundMuted: '#f4e6e2',
      backgroundPopover: '#fffafa', backgroundSurface: '#fffafa',
      backgroundYellow: '#f7e3ac', border: '#8f4f612b',
      borderControl: '#a87a7e', borderEmphasized: '#d3acae',
      error: '#a82e26', iconAccent: '#8f4f61', iconPrimary: '#33201f',
      iconSecondary: '#735356', info: '#4a5f86', neutral: '#8f4f611a',
      onAccent: '#ffffff', onError: '#ffffff', success: '#4a6b3a',
      textAccent: '#8a4c5d', textPrimary: '#33201f',
      textSecondary: '#65484a', track: '#dec0bd', warning: '#9a6b14',
      backgroundGray: '#f4e6e2', backgroundInverted: '#33201f', borderError: '#a82e2666',
      borderInfo: '#4a5f8666', borderSuccess: '#4a6b3a66', borderWarning: '#9a6b1466',
      iconDisabled: '#735356a6', iconError: '#a82e26', iconInfo: '#4a5f86',
      iconSuccess: '#4a6b3a', iconWarning: '#7d560e', onDark: '#ffffff',
      onInfo: '#ffffff', onLight: '#33201f', onSuccess: '#ffffff',
      onWarning: '#ffffff', overlay: '#00000066', overlayHover: '#8f4f6114',
      overlayPressed: '#8f4f611f', textDisabled: '#65484aa6', textError: '#a82e26',
      textInfo: '#4a5f86', textSuccess: '#4a6b3a', textWarning: '#7d560e',
      tintHover: '#8f4f6114',
    },
    dark: {
      accent: '#d09dab', accentMuted: '#d09dab2e', backgroundBody: '#1c1417',
      backgroundCard: '#291d23', backgroundMuted: '#22171c',
      backgroundPopover: '#2c2026', backgroundSurface: '#271b20',
      backgroundYellow: '#4a3a1c', border: '#d09dab33',
      borderControl: '#a87a88', borderEmphasized: '#75525e',
      error: '#f09a8d', iconAccent: '#d09dab', iconPrimary: '#f5e6e4',
      iconSecondary: '#d3acae', info: '#a9bddd', neutral: '#d09dab1f',
      onAccent: '#2a1218', onError: '#2a0f0a', success: '#a9c48f',
      textAccent: '#d8a3b1', textPrimary: '#f5e6e4',
      textSecondary: '#d3acae', track: '#4f363f', warning: '#e3b959',
      backgroundGray: '#22171c', backgroundInverted: '#f5e6e4', borderError: '#f09a8d66',
      borderInfo: '#a9bddd66', borderSuccess: '#a9c48f66', borderWarning: '#e3b95966',
      iconDisabled: '#d3acaea6', iconError: '#f09a8d', iconInfo: '#a9bddd',
      iconSuccess: '#a9c48f', iconWarning: '#e3b959', onDark: '#ffffff',
      onInfo: '#2a1218', onLight: '#1c1417', onSuccess: '#2a1218',
      onWarning: '#2a1218', overlay: '#00000066', overlayHover: '#d09dab14',
      overlayPressed: '#d09dab1a', textDisabled: '#d3acaea6', textError: '#f09a8d',
      textInfo: '#a9bddd', textSuccess: '#a9c48f', textWarning: '#e3b959',
      tintHover: '#d09dab14',
    },
  },
};

export function themeFor(slug?: string): ThemeDefinition {
  const palette = slug ? THEME_PALETTES[slug] : undefined;
  if (!palette) return neutralTheme;
  return {
    ...withTokenOverrides(neutralTheme, {
      light: {color: palette.light},
      dark: {color: palette.dark},
    }),
    name: slug ?? 'neutral',
  };
}
