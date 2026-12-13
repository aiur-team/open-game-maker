const glyphs = {
  card: <path d="M7 3h8l4 4v14H7zM10 3v4M13 3v4" />,
  zip: (
    <>
      <path d="M6 3h8l4 4v14H6zM11 3v2h2v2h-2v2h2v2h-2" />
      <rect x="10" y="13" width="4" height="4" rx="1" />
    </>
  ),
  link: <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />,
  pack: <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9" />,
  warning: <path d="M12 3.5 22 20.5H2zM12 10v4.5M12 17.5v.01" />,
  licensed: (
    <>
      <circle cx="12" cy="12" r="9.5" />
      <path d="m7.5 12.5 3 3 6-6.5" />
    </>
  ),
};

export function HandheldGlyph({ name, size = 22 }: { name: keyof typeof glyphs; size?: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {glyphs[name]}
    </svg>
  );
}
