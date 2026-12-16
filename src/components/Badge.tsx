import { AskIcon, BookIcon, BrushIcon, CameraIcon, CardsIcon, ChatIcon, ClockIcon, FileIcon, GlobeIcon, ImageIcon, ListIcon, NodesIcon, NoteIcon, PatternsIcon, PotIcon, PulseIcon, QuizIcon, SoundIcon, SparkIcon, SpeakIcon, TableIcon } from "@/components/icons";
import type { ActivityKind } from "@/lib/activities";

type Picture = () => React.ReactNode;

const ACTIVITY: Record<ActivityKind, Picture> = {
  personal_conversation: ChatIcon,
  speaking_practice: SpeakIcon,
  interview_practice: SpeakIcon,
  language_learning: GlobeIcon,
  singing: NoteIcon,
  instrument_practice: NoteIcon,
  music_creation: NoteIcon,
  creative_project: BrushIcon,
  physical_activity: PulseIcon,
  cooking: PotIcon,
  learning: BookIcon,
  sound_identification: SoundIcon,
  visual_exploration: CameraIcon,
  general_question: AskIcon,
  other: SparkIcon,
};

/** By the name each kind of thing goes by, see src/lib/practice.ts. */
const MADE: Record<string, Picture> = {
  Music: NoteIcon, Tuner: SoundIcon, "Chord shapes": NoteIcon, Graph: PatternsIcon, Quiz: QuizIcon, Cards: CardsIcon, Checklist: ListIcon, Recipe: PotIcon, Table: TableIcon, Chart: PatternsIcon,
  Timeline: ClockIcon, Diagram: NodesIcon, "Marked photo": ImageIcon, Picture: ImageIcon, File: FileIcon,
};

/** A small picture on a soft square. The words beside it say the same, so nobody has to know the colour. */
export const Badge = ({ icon: Icon }: { icon: Picture }) => (
  <i className="badge" aria-hidden="true">
    <Icon />
  </i>
);
export const ActivityBadge = ({ kind }: { kind: ActivityKind }) => <Badge icon={ACTIVITY[kind]} />;
export const MadeBadge = ({ kind }: { kind: string }) => <Badge icon={MADE[kind] ?? SparkIcon} />;
