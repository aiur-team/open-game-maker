/** Why what is drawn can't be used yet, beside the map's buttons (editor-map-checks). It is only read, and read out. */
export function MapReason({ children }: { children?: string }) {
  return (
    <output className="map-reason">
      {children === undefined ? null : (
        <span>
          <svg
            viewBox="0 0 24 24"
            width={18}
            height={18}
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 4l9.5 16h-19z" />
            <path d="M12 10v4.5M12 17.4v.1" />
          </svg>
          {children}
        </span>
      )}
    </output>
  );
}
