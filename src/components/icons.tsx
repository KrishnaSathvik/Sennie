const stroke = { fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" } as const;

const Icon = ({ size, children }: { size: number; children: React.ReactNode }) => (
  <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} aria-hidden="true">
    {children}
  </svg>
);

export const MicIcon = () => (
  <Icon size={28}>
    <g {...stroke}>
      <rect x="10" y="3.5" width="8" height="13" rx="4" />
      <path d="M5.5 13.5a8.5 8.5 0 0 0 17 0M14 22v3" />
    </g>
  </Icon>
);

export const StopIcon = () => (
  <Icon size={28}>
    <rect x="7" y="7" width="14" height="14" rx="3.5" fill="currentColor" />
  </Icon>
);

export const PlayIcon = () => (
  <Icon size={18}>
    <path fill="currentColor" d="M5 2.8v12.4c0 .8.9 1.2 1.5.8l9-6.2a1 1 0 0 0 0-1.6l-9-6.2c-.6-.4-1.5 0-1.5.8Z" />
  </Icon>
);

export const PauseIcon = () => (
  <Icon size={18}>
    <path fill="currentColor" d="M5.2 3h1.2a1.2 1.2 0 0 1 1.2 1.2v9.6A1.2 1.2 0 0 1 6.4 15H5.2A1.2 1.2 0 0 1 4 13.8V4.2A1.2 1.2 0 0 1 5.2 3Zm6.4 0h1.2A1.2 1.2 0 0 1 14 4.2v9.6a1.2 1.2 0 0 1-1.2 1.2h-1.2a1.2 1.2 0 0 1-1.2-1.2V4.2A1.2 1.2 0 0 1 11.6 3Z" />
  </Icon>
);

export const DownIcon = () => (
  <Icon size={14}>
    <path d="m3 5 4 4 4-4" {...stroke} />
  </Icon>
);

export const PlusIcon = () => (
  <Icon size={20}>
    <path d="M10 4v12M4 10h12" {...stroke} />
  </Icon>
);

export const CameraIcon = () => (
  <Icon size={24}>
    <path d="M4 8h3l2-3h6l2 3h3v11H4zM12 16.5a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Z" {...stroke} />
  </Icon>
);

export const FilmIcon = () => (
  <Icon size={24}>
    <path d="M3 6.5h12v11H3zM15 10.8l6-3.3v9l-6-3.3" {...stroke} />
  </Icon>
);

export const SoundIcon = () => (
  <Icon size={24}>
    <path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 10.5v3" {...stroke} />
  </Icon>
);

export const UploadIcon = () => (
  <Icon size={24}>
    <path d="M12 15.5V4M7.5 8.5 12 4l4.5 4.5M4 15v5h16v-5" {...stroke} />
  </Icon>
);

export const CloseIcon = () => (
  <Icon size={20}>
    <path d="m5 5 10 10M15 5 5 15" {...stroke} />
  </Icon>
);

export const TurnIcon = () => (
  <Icon size={24}>
    <path d="M4 10a8 8 0 0 1 14-3.5L20 9M20 4v5h-5M20 14a8 8 0 0 1-14 3.5L4 15M4 20v-5h5" {...stroke} />
  </Icon>
);

export const SendIcon = () => (
  <Icon size={20}>
    <path d="M10 16V4.5M5 9.5l5-5 5 5" {...stroke} />
  </Icon>
);

export const LockIcon = () => (
  <Icon size={16}>
    <path d="M3.5 7.5h9v6h-9zM5.5 7.5V5a2.5 2.5 0 0 1 5 0v2.5" {...stroke} strokeWidth={1.6} />
  </Icon>
);

export const NextIcon = () => (
  <Icon size={18}>
    <path d="m7 4 5 5-5 5" {...stroke} />
  </Icon>
);

export const BackIcon = () => (
  <Icon size={18}>
    <path d="m11 4-5 5 5 5" {...stroke} />
  </Icon>
);

export const MenuIcon = () => (
  <Icon size={20}>
    <path d="M3 6.5h14M3 13.5h9" {...stroke} />
  </Icon>
);

export const AutoIcon = () => (
  <Icon size={20}>
    <circle cx="10" cy="10" r="6.8" {...stroke} strokeWidth={1.6} />
    <path d="M10 3.2a6.8 6.8 0 0 1 0 13.6Z" fill="currentColor" />
  </Icon>
);

export const SunIcon = () => (
  <Icon size={20}>
    <g {...stroke} strokeWidth={1.6}>
      <circle cx="10" cy="10" r="3.4" />
      <path d="M10 2v1.6M10 16.4V18M2 10h1.6M16.4 10H18M4.3 4.3l1.2 1.2M14.5 14.5l1.2 1.2M4.3 15.7l1.2-1.2M14.5 5.5l1.2-1.2" />
    </g>
  </Icon>
);

export const MoonIcon = () => (
  <Icon size={20}>
    <path d="M16.6 11.8A7 7 0 0 1 8.2 3.4a7 7 0 1 0 8.4 8.4Z" {...stroke} strokeWidth={1.6} />
  </Icon>
);

export const SideIcon = () => (
  <Icon size={20}>
    <g {...stroke} strokeWidth={1.6}>
      <rect x="2.5" y="3.5" width="15" height="13" rx="3" />
      <path d="M7.5 3.5v13" />
    </g>
  </Icon>
);

export const NewIcon = () => (
  <Icon size={20}>
    <path d="M10 3.5H5.5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V10M8 12l.5-2.5 6.8-6.8 2 2-6.8 6.8Z" {...stroke} strokeWidth={1.6} />
  </Icon>
);

export const PatternsIcon = () => (
  <Icon size={20}>
    <path d="M4 16.5v-5M10 16.5v-13M16 16.5V8" {...stroke} />
  </Icon>
);

export const SettingsIcon = () => (
  <Icon size={20}>
    <g {...stroke} strokeWidth={1.6}>
      <path d="M3 6.5h7M15 6.5h2M3 13.5h2M10 13.5h7" />
      <circle cx="12.5" cy="6.5" r="2.3" />
      <circle cx="7.5" cy="13.5" r="2.3" />
    </g>
  </Icon>
);

export const EditIcon = () => (
  <Icon size={14}>
    <path d="m3 11 .5-2.5L9.6 2.4l2 2-6.1 6.1Z" {...stroke} strokeWidth={1.5} />
  </Icon>
);

export const OpenLockIcon = () => (
  <Icon size={16}>
    <path d="M4.5 7.2V5a3.5 3.5 0 0 1 6.7-1.4M3.5 7.2h9v6.3h-9Z" {...stroke} strokeWidth={1.5} />
  </Icon>
);

export const SpeakIcon = () => (
  <Icon size={20}>
    <path d="M3.5 8v4h2.8l3.7 3V5L6.3 8ZM13 7.6a3.4 3.4 0 0 1 0 4.8M15.2 5.4a6.5 6.5 0 0 1 0 9.2" {...stroke} strokeWidth={1.7} />
  </Icon>
);

export const VoiceIcon = () => (
  <Icon size={20}>
    <path d="M3 8.5v3M6.5 5.5v9M10 3v14M13.5 6v8M17 8.5v3" {...stroke} strokeWidth={1.9} />
  </Icon>
);

export const MutedIcon = () => (
  <Icon size={28}>
    <g {...stroke}>
      <path d="M18 11V7.500a4 4 0 0 0-7.600-1.700M10 10.500v2a4 4 0 0 0 5.800 3.600M5.500 13.500a8.500 8.500 0 0 0 13.600 6.800M22.500 13.500a8.500 8.500 0 0 1-1.200 4.300M14 22v3M5 4l18 20" />
    </g>
  </Icon>
);

export const EndIcon = () => (
  <Icon size={28}>
    <path d="m8 8 12 12M20 8 8 20" {...stroke} strokeWidth={2.4} />
  </Icon>
);

export const ChatIcon = () => (
  <Icon size={20}>
    <path d="M4 4h12a1.500 1.500 0 0 1 1.500 1.500v7A1.500 1.500 0 0 1 16 14h-5.500L6.500 17v-3H4a1.500 1.500 0 0 1-1.500-1.500v-7A1.500 1.500 0 0 1 4 4Z" {...stroke} strokeWidth={1.6} />
  </Icon>
);

export const MailIcon = () => (
  <Icon size={20}>
    <path d="M4 5h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM3.4 6.2 10 11l6.6-4.8" {...stroke} strokeWidth={1.6} />
  </Icon>
);

export const ClockIcon = () => (
  <Icon size={20}>
    <path d="M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM10 6v4l2.600 1.600" {...stroke} strokeWidth={1.6} />
  </Icon>
);

export const AlertIcon = () => (
  <Icon size={20}>
    <path d="M10 3.500 17.500 16.500h-15ZM10 8.500v3.500M10 14.300v.1" {...stroke} strokeWidth={1.6} />
  </Icon>
);

export const PersonIcon = () => (
  <Icon size={20}>
    <path d="M10 9.500a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM4 17a6 6 0 0 1 12 0" {...stroke} strokeWidth={1.6} />
  </Icon>
);

export const SparkIcon = () => (
  <Icon size={20}>
    <path d="M10 2.800c.6 4.600 2.600 6.600 7.200 7.200-4.600.6-6.600 2.600-7.200 7.200-.6-4.600-2.600-6.600-7.200-7.200 4.600-.6 6.600-2.600 7.200-7.200Z" {...stroke} strokeWidth={1.6} />
  </Icon>
);

export const LogOutIcon = () => (
  <Icon size={20}>
    <path d="M8 3.500H5a1.500 1.500 0 0 0-1.500 1.500v10A1.500 1.500 0 0 0 5 16.500h3M12.500 13.500 16 10l-3.500-3.500M16 10H8" {...stroke} strokeWidth={1.6} />
  </Icon>
);

const Thin = ({ d }: { d: string }) => (
  <Icon size={20}>
    <path d={d} {...stroke} strokeWidth={1.6} />
  </Icon>
);

export const CalendarIcon = () => <Thin d="M4 5h12a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM3 9h14M7 3v3.5M13 3v3.5" />;
export const NoteIcon = () => <Thin d="M8 14.5V4.5l8-1.5v10M8 14.5a2.3 2 0 1 1-4.6 0 2.3 2 0 0 1 4.6 0ZM16 13a2.3 2 0 1 1-4.6 0 2.3 2 0 0 1 4.6 0Z" />;
export const GameIcon = () => <Thin d="M6.5 5.5h7a4 4 0 0 1 3.900 3.200l.5 3.600a2.200 2.200 0 0 1-3.900 1.600L12.600 12.500H7.400L6 13.900a2.200 2.200 0 0 1-3.900-1.600l.5-3.600A4 4 0 0 1 6.500 5.500ZM7.200 7.700v2.600M5.900 9h2.600M12.800 9.700v.1M14.300 8.200v.1" />;
export const BookIcon = () => <Thin d="M10 5.5C8.5 4.2 6 3.8 3 4v11c3-.2 5.5.2 7 1.5 1.5-1.3 4-1.7 7-1.5V4c-3-.2-5.5.2-7 1.5ZM10 5.5v11" />;
export const GlobeIcon = () => <Thin d="M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM3 10h14M10 3c4 4.2 4 9.8 0 14M10 3c-4 4.2-4 9.8 0 14" />;
export const BrushIcon = () => <Thin d="M16.8 3.2c-4 1.6-6.8 4.2-8.6 7.6l1.8 1.6c3.4-2 5.8-5 6.8-9.2ZM8 11.2c-2.2 0-2.8 1.6-2.9 3.2 0 1-.8 1.7-1.9 2 3.4.9 6.7-.4 6.6-3.5" />;
export const PotIcon = () => <Thin d="M4.5 8.5h11V14a2.5 2.5 0 0 1-2.5 2.5H7A2.5 2.5 0 0 1 4.5 14ZM2.5 8.5h15M8 5.5c-.8-1 .8-1.6 0-2.7M12 5.5c-.8-1 .8-1.6 0-2.7" />;
export const PulseIcon = () => <Thin d="M2.5 10.5h3.3l2.2-6 3.8 11 2.3-5h3.4" />;
export const AskIcon = () => <Thin d="M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM8 8.2a2 2 0 1 1 2.9 1.8c-.6.3-.9.7-.9 1.4M10 13.8v.1" />;
export const QuizIcon = () => <Thin d="M4 3.5h12a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1ZM6.5 10.2l2.4 2.4 4.8-5" />;
export const CardsIcon = () => <Thin d="M3.5 7h9.5a1 1 0 0 1 1 1v7.5a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1ZM6 4h10.5a1 1 0 0 1 1 1v8" />;
export const ListIcon = () => <Thin d="m3 5.5 1.2 1.2L6.5 4.3M3 13.5l1.2 1.2 2.3-2.4M10 5.5h7M10 13.5h7" />;
export const TableIcon = () => <Thin d="M4 4h12a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM3 8.3h14M8.5 8.3V16" />;
export const ImageIcon = () => <Thin d="M4 4h12a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM3.5 14l3.8-4 3.2 3.2 2.2-2 3.8 3.6M13 7.6v.1" />;
export const NodesIcon = () => <Thin d="M7.5 3.5h5V7h-5ZM2.8 13h5v3.5h-5ZM12.2 13h5v3.5h-5ZM10 7v3M5.3 13v-3h9.4v3" />;
export const FileIcon = () => <Thin d="M5 3h6.5L15.5 7v10H5ZM11.5 3v4h4" />;
export const TrendIcon = () => <Thin d="M3 14.5 7.5 9.5l3 3L17 5.5M12.5 5.5H17V10" />;
