// Order is clockwise.
export const dotMotion = { step: 240, levels: [.86, .57, .24, .53], order: [0,1,3,2] };
export const dotSizes = { sm: 12, md: 14, lg: 20 };
export function dotGeometry(size: keyof typeof dotSizes | number = 'md') {
  const width = typeof size === 'number' ? size : dotSizes[size];
  const dot = Math.round(width * .36);
  return {width, dot, gap: width - 2 * dot};
}
