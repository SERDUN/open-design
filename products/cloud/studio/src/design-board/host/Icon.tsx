import {
  RiAddLine, RiArrowDownSLine, RiArrowGoBackLine, RiArrowGoForwardLine, RiArrowLeftLine, RiArrowLeftSLine, RiArrowRightSLine,
  RiChat1Line, RiCloseLine, RiDeleteBinLine, RiDownload2Line, RiFileTextLine, RiFullscreenLine, RiLoader4Line, RiNodeTree, RiPlayLine, RiSubtractLine,
} from 'open-design-ui/icons';

const ICONS = {
  'arrow-left': RiArrowLeftLine,
  'chevron-down': RiArrowDownSLine,
  'chevron-left': RiArrowLeftSLine,
  'chevron-right': RiArrowRightSLine,
  close: RiCloseLine,
  comment: RiChat1Line,
  download: RiDownload2Line,
  'file-text': RiFileTextLine,
  maximize: RiFullscreenLine,
  minus: RiSubtractLine,
  nodes: RiNodeTree,
  play: RiPlayLine,
  plus: RiAddLine,
  redo: RiArrowGoForwardLine,
  spinner: RiLoader4Line,
  trash: RiDeleteBinLine,
  undo: RiArrowGoBackLine,
} as const;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  const Glyph = ICONS[name];
  return <Glyph size={size} aria-hidden />;
}
