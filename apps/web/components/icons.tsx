// Aetheris — Copyright (C) 2026 Ari Cummings
// SPDX-License-Identifier: AGPL-3.0-or-later (GNU Affero General Public License v3)
/** Line icons, square caps and joins (the house has no curves to speak of). 24-unit grid. */
const P = { fill: "none", stroke: "currentColor", strokeWidth: 1.75, strokeLinecap: "square" as const, strokeLinejoin: "miter" as const };
const svg = (d: React.ReactNode) =>
  function Icon(props: { title?: string }) {
    return (
      <svg viewBox="0 0 24 24" aria-hidden={props.title ? undefined : true} role={props.title ? "img" : undefined} aria-label={props.title}>
        {d}
      </svg>
    );
  };
export const SendIcon = svg(<path {...P} d="M4 12h14M13 6l6 6-6 6" />);
export const MicIcon = svg(<><rect {...P} x="9" y="3" width="6" height="11" /><path {...P} d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>);
export const StopIcon = svg(<rect {...P} x="6" y="6" width="12" height="12" />);
export const PauseIcon = svg(<path {...P} d="M8 5v14M16 5v14" />);
export const PlayIcon = svg(<path {...P} d="M7 5l12 7-12 7z" />);
export const BackIcon = svg(<path {...P} d="M15 5l-7 7 7 7" />);
export const GearIcon = svg(<><circle {...P} cx="12" cy="12" r="3" /><path {...P} d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1" /></>);
export const CopyIcon = svg(<><rect {...P} x="8" y="8" width="12" height="12" /><path {...P} d="M4 16V4h12" /></>);
export const SpeakerIcon = svg(<path {...P} d="M4 9h4l5-4v14l-5-4H4zM17 8a5 5 0 0 1 0 8" />);
export const InterruptIcon = svg(<><circle {...P} cx="12" cy="12" r="8" /><path {...P} d="M9 9l6 6M15 9l-6 6" /></>);
export const LogoutIcon = svg(<path {...P} d="M10 4H4v16h6M15 8l4 4-4 4M19 12H9" />);
export const PlusIcon = svg(<path {...P} d="M12 5v14M5 12h14" />);
export const ImageIcon = svg(<><rect {...P} x="3" y="5" width="18" height="14" /><path {...P} d="M3 16l5-5 4 4 3-3 6 6" /><circle {...P} cx="15.5" cy="9.5" r="1.5" /></>);
export const DownloadIcon = svg(<path {...P} d="M12 4v11M7 10l5 5 5-5M5 20h14" />);
export const XIcon = svg(<path {...P} d="M6 6l12 12M18 6L6 18" />);
export const ArchiveIcon = svg(<><rect {...P} x="3" y="4" width="18" height="4" /><path {...P} d="M5 8v12h14V8M10 12h4" /></>);
export const ActivityIcon = svg(<path {...P} d="M3 12h4l3-7 4 14 3-7h4" />);
