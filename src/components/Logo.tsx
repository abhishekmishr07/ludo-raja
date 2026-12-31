export function MiniCrown({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={Math.round(size * 0.72)} viewBox="0 0 64 46" fill="none" aria-hidden="true">
      <path
        d="M7 33L4 12L19 22L32 6L45 22L60 12L57 33H7Z"
        fill="#D9911E"
        stroke="#5C3A0B"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      <rect x="7" y="33" width="50" height="7" rx="3.5" fill="#C98314" stroke="#5C3A0B" strokeWidth="2" />
      <circle cx="32" cy="5.5" r="3" fill="#F4EFE4" stroke="#5C3A0B" strokeWidth="1.2" />
      <circle cx="20" cy="36.5" r="1.8" fill="#2F5FA3" />
      <circle cx="32" cy="36.5" r="2" fill="#F4EFE4" />
      <circle cx="44" cy="36.5" r="1.8" fill="#2F5FA3" />
    </svg>
  );
}

/** Hero banner image saved at /hero-ludo-raja.jpg */
export function Logo() {
  return (
    <div className="brand-logo">
      <div className="hero-banner-wrap">
        <img
          src="/hero-ludo-raja.jpg"
          alt="Ludo Raja — Played With Love, Two Hearts One Game, Online 2 Player"
          className="hero-banner-img"
        />
      </div>
    </div>
  );
}
