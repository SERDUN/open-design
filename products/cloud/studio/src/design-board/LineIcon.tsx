/** Drawings for lining things up, on the board and inside a page. */
export const ARRANGE_ICONS = {
  left: 'M4 4v16M8 7h12v4H8zM8 14h7v4H8z',
  center: 'M12 3v3M12 11v2M12 18v3M6 6h12v5H6zM8 13h8v5H8z',
  right: 'M20 4v16M4 7h12v4H4zM9 14h7v4H9z',
  top: 'M4 4h16M7 8h4v12H7zM14 8h4v7h-4z',
  middle: 'M3 12h3M11 12h2M18 12h3M6 6h5v12H6zM13 8h5v8h-5z',
  bottom: 'M4 20h16M7 4h4v12H7zM14 9h4v7h-4z',
  spreadAcross: 'M4 4v16M20 4v16M10 8h4v8h-4z',
  spreadDown: 'M4 4h16M4 20h16M8 10h8v4H8z',
} as const;

export const LineIcon = ({ path }: { path: string }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={path} />
  </svg>
);
