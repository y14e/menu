export const ARROW_STYLES = {
  bottom: { rotate: '45deg', side: 'top' },
  left: { rotate: '135deg', side: 'right' },
  right: { rotate: '315deg', side: 'left' },
  top: { rotate: '225deg', side: 'bottom' },
} as const;

export const PLACEMENTS = [
  'bottom',
  'bottom-end',
  'bottom-start',
  'left',
  'left-end',
  'left-start',
  'right',
  'right-end',
  'right-start',
  'top',
  'top-end',
  'top-start',
] as const;

export const TRANSFORM_ORIGINS = {
  bottom: '50% 0',
  'bottom-end': '100% 0',
  'bottom-start': '0 0',
  left: '100% 50%',
  'left-end': '100% 100%',
  'left-start': '100% 0',
  right: '0 50%',
  'right-end': '0 100%',
  'right-start': '0 0',
  top: '50% 100%',
  'top-end': '100% 100%',
  'top-start': '0 100%',
} as const;
