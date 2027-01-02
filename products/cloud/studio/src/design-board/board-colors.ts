import type { DesignBoardNoteColor, DesignBoardShapeColor } from '../../../shared/design-board';

/** One place for the canvas and the exported picture. */
export const NOTE_FILL: Record<DesignBoardNoteColor, string> = {
  yellow: '#fbe68a', orange: '#f9bd9c', red: '#f69b9b', pink: '#f8b4cf', purple: '#cbc1fb',
  blue: '#a6cdf9', teal: '#84e0cb', green: '#9adf98', gray: '#cfcfcf',
};

export const SHAPE_FILL: Record<DesignBoardShapeColor, string> = {
  none: 'transparent', yellow: '#f3d22b', orange: '#f0905f', red: '#ea6a6a', pink: '#ee86b1', purple: '#a99cf0',
  blue: '#70aef3', teal: '#35c8a8', green: '#5bc95e', gray: '#c4c4c4',
};

/** Lines and text need more depth than a surface to be seen. `none` follows the theme on the canvas. */
export const SHAPE_INK: Record<DesignBoardShapeColor, string> = {
  none: '#202020', yellow: '#a37b00', orange: '#c2560c', red: '#cf3b3b', pink: '#d6336c', purple: '#7a3fd1',
  blue: '#1a74ff', teal: '#0c8f76', green: '#3c9a2e', gray: '#7a7a7a',
};
